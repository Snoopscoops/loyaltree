"""Dedicated platform identity boundary; no merchant or legacy admin token fallback."""
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable
from fastapi import Header, HTTPException
from .platform_team_routes import VerifiedSession

@dataclass(frozen=True)
class IdentityClaims:
    subject: str
    email: str
    email_verified: bool
    issuer: str
    audience: str
    issued_at: int
    expires_at: int
    authenticated_at: int
    session_active: bool

def build_verified_team_session(*, verify_identity: Callable[[str], IdentityClaims],
                                issuer: str, audience: str,
                                fresh_seconds: int = 300, max_lifetime_seconds: int = 3600):
    if not issuer or not audience or not 0 < fresh_seconds <= max_lifetime_seconds <= 86400:
        raise ValueError("Invalid identity configuration")
    def dependency(authorization: str = Header(default="")):
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer" or not token or len(token)>8192 or token.startswith("admin-token-") or any(c.isspace() for c in token):
            raise HTTPException(401,"Team authentication required")
        try:
            c = verify_identity(token)
            now = int(datetime.now(timezone.utc).timestamp())
            if not isinstance(c, IdentityClaims) or c.issuer != issuer or c.audience != audience:
                raise ValueError("Invalid identity")
            if c.email_verified is not True or c.session_active is not True or not c.subject or not c.email:
                raise ValueError("Invalid identity")
            if any(type(t) is not int for t in (c.issued_at,c.expires_at,c.authenticated_at)):
                raise ValueError("Invalid timestamps")
            if not 0 < c.authenticated_at <= c.issued_at <= now < c.expires_at or c.expires_at-c.issued_at>max_lifetime_seconds:
                raise ValueError("Invalid timestamps")
            return VerifiedSession(c.subject,c.email,True,now-c.authenticated_at<=fresh_seconds)
        except Exception:
            raise HTTPException(401,"Team authentication required") from None
    return dependency
# verify_identity must cryptographically verify tokens with a dedicated team
# identity provider, validate session revocation online and return trusted claims.
# No production provider is configured here; this module is not mounted.
