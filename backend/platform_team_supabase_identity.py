"""Team-only Supabase Auth adapter. Requires a dedicated trusted identity project.
No legacy merchant authentication, user-editable metadata or unsigned local trust.
"""
from urllib.parse import urlsplit
from uuid import UUID
import jwt
import httpx
from .platform_team_auth import IdentityClaims

def build_supabase_team_identity(*, project_url, publishable_key, session_is_active, client=None):
    url=project_url.rstrip("/")
    parts=urlsplit(url)
    if parts.scheme!="https" or not parts.hostname or parts.username or parts.password or parts.path or parts.query or parts.fragment or not publishable_key:
        raise ValueError("Invalid team identity configuration")
    issuer=url+"/auth/v1"
    def verify(token):
        # Remote Auth server validates the exact token before any decoded claim
        # is trusted. Never use this parser alone as an authentication method.
        request=client.get if client is not None else httpx.get
        response=request(issuer+"/user",headers={"apikey":publishable_key,"Authorization":"Bearer "+token},timeout=5.0,follow_redirects=False)
        response.raise_for_status()
        user=response.json()
        claims=jwt.decode(token,options={"verify_signature":False})
        sub=str(UUID(claims["sub"]))
        sid=str(UUID(claims["session_id"]))
        if (user.get("id")!=sub or claims.get("iss")!=issuer or claims.get("aud")!="authenticated"
            or claims.get("role")!="authenticated" or claims.get("is_anonymous") is not False
            or not user.get("email_confirmed_at") or not user.get("email")
            or user.get("email").strip().lower()!=str(claims.get("email","")).strip().lower()
            or user.get("app_metadata",{}).get("loyaltytree_team") is not True):
            raise ValueError("Invalid team identity")
        # Only actual authentication events, not token refresh timestamps.
        stamps=[a["timestamp"] for a in claims.get("amr",[]) if isinstance(a,dict)
                and a.get("method") in {"password","otp","totp","magiclink"}
                and type(a.get("timestamp")) is int]
        if not stamps:
            raise ValueError("Authentication event missing")
        return IdentityClaims(sub,user["email"],True,issuer,"authenticated",claims["iat"],claims["exp"],max(stamps),session_is_active(sub,sid) is True)
    return verify
