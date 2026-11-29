"""Invitation primitives. Persistence and atomic consumption are required separately."""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets

try:
    from .platform_team_permissions import Principal, can_invite, ROLES
except ImportError:
    from platform_team_permissions import Principal, can_invite, ROLES

@dataclass(frozen=True)
class InviteDraft:
    email: str
    display_name: str
    roles: frozenset[str]
    token_digest: str
    expires_at: datetime

def normalized_email(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("Invalid email")
    value = value.strip().lower()
    if len(value) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
        raise ValueError("Invalid email")
    return value

def token_digest(token: str) -> str:
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise ValueError("Invalid invitation")
    return hashlib.sha256(token.encode("ascii")).hexdigest()

def create_invite(actor: Principal, email: str, display_name: str, roles: frozenset[str], *,
                  fresh_auth: bool, now: datetime, ttl: timedelta = timedelta(hours=48)):
    if not can_invite(actor, roles, fresh_auth=fresh_auth):
        raise PermissionError("Not authorized to invite")
    if now.tzinfo is None or not timedelta(0) < ttl <= timedelta(days=7):
        raise ValueError("Invalid expiration")
    if not isinstance(display_name, str) or not 1 <= len(display_name.strip()) <= 100:
        raise ValueError("Invalid name")
    email = normalized_email(email)
    raw = secrets.token_urlsafe(32)
    return InviteDraft(email, display_name.strip(), roles, token_digest(raw), now + ttl), raw

def validate_acceptance(draft: InviteDraft, token: str, *, verified_email: str,
                        email_verified: bool, subject: str, now: datetime,
                        accepted: bool, revoked: bool) -> bool:
    if not email_verified or not isinstance(subject, str) or not subject.strip() or len(subject) > 255:
        return False
    if accepted or revoked or now.tzinfo is None or draft.expires_at.tzinfo is None or now >= draft.expires_at:
        return False
    if not draft.roles or not draft.roles <= ROLES:
        return False
    try:
        return normalized_email(verified_email) == draft.email and hmac.compare_digest(token_digest(token), draft.token_digest)
    except ValueError:
        return False
# The caller must obtain identity and freshness from verified authentication,
# revalidate the inviter's current authorization, lock the invitation and
# consume it with membership creation and audit in one transaction.
# Never log or persist the raw token or accept a client-selected subject.
