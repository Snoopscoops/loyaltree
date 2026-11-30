"""Unregistered platform team API. Wire only to verified identity and transaction adapters."""
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ConfigDict
from .platform_team_permissions import Principal, allowed, can_invite
from .platform_team_invites import create_invite, normalized_email, token_digest

@dataclass(frozen=True)
class VerifiedSession:
    subject: str
    email: str
    email_verified: bool
    fresh_auth: bool

class InviteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(max_length=254)
    display_name: str = Field(min_length=1,max_length=100)
    roles: set[str] = Field(min_length=1,max_length=8)

class AcceptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(min_length=43,max_length=43)

class MemberRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    roles: set[str] = Field(min_length=1,max_length=8)
    active: bool

def build_team_router(*, verified_session: Callable, repository, send_invitation: Callable, invitations_enabled: bool = True):
    """Repository must enforce permissions atomically and return sanitized records.
    verified_session must verify issuer, audience, expiry, revocation and freshness.
    Never mount with a mock provider or a client-supplied identity.
    """
    router = APIRouter(prefix="/api/v1/platform/team", tags=["platform-team"])

    def session(s=Depends(verified_session)):
        if not isinstance(s, VerifiedSession) or not s.subject or not s.email_verified:
            raise HTTPException(401,"Verified session required")
        return s

    def administrator(s: VerifiedSession, permission: str):
        p = repository.principal(s.subject)
        if not isinstance(p, Principal) or p.subject != s.subject or not allowed(p,permission):
            raise HTTPException(403,"Access denied")
        return p

    def fresh(s):
        if not s.fresh_auth:
            raise HTTPException(403,"Reauthentication required")

    @router.get("/me")
    def me(s=Depends(session)):
        return repository.current_member(s.subject)

    @router.get("/members")
    def members(s=Depends(session)):
        administrator(s,"team.roles")
        return repository.list_members(s.subject)

    @router.post("/invitations",status_code=201)
    def invite(body: InviteRequest,s=Depends(session)):
        fresh(s)
        p=repository.principal(s.subject)
        roles=frozenset(body.roles)
        if not isinstance(p,Principal) or p.subject != s.subject or not can_invite(p,roles,fresh_auth=s.fresh_auth):
            raise HTTPException(403,"Access denied")
        if not invitations_enabled:
            raise HTTPException(503,"Team invitations are temporarily paused")
        try:
            draft, raw = create_invite(p,body.email,body.display_name,roles,fresh_auth=True,now=datetime.now(timezone.utc))
        except ValueError as exc:
            raise HTTPException(400,"Invalid invitation") from exc
        # Persistence must recheck inviter authorization under transaction lock.
        invite_id=repository.create_invitation(s.subject,draft)
        try:
            send_invitation(draft.email,raw,draft.expires_at)
        except Exception:
            # Do not log tokens or transport exception bodies; revoke on delivery failure.
            repository.revoke_failed_delivery(s.subject,invite_id)
            raise HTTPException(503,"Invitation delivery could not be confirmed") from None
        return {"id":str(invite_id),"status":"invited"}

    @router.post("/invitations/accept")
    def accept(body: AcceptRequest,s=Depends(session)):
        fresh(s)
        if not invitations_enabled:
            raise HTTPException(503,"Team invitations are temporarily paused")
        try:
            digest=token_digest(body.token)
            email=normalized_email(s.email)
        except ValueError:
            raise HTTPException(400,"Invalid invitation") from None
        member_id=repository.accept_invitation(digest,s.subject,email)
        return {"id":str(member_id),"status":"active"}

    @router.patch("/members/{member_id}")
    def change(member_id: str,body: MemberRequest,s=Depends(session)):
        fresh(s)
        administrator(s,"team.roles")
        # Repository validates UUID, allowed roles, self-change and last-admin protection.
        repository.change_member(s.subject,member_id,frozenset(body.roles),body.active)
        return {"status":"updated"}

    @router.post("/invitations/{invite_id}/revoke")
    def revoke(invite_id: str,s=Depends(session)):
        fresh(s)
        administrator(s,"team.invite")
        repository.revoke_invitation(s.subject,invite_id)
        return {"status":"revoked"}

    return router
