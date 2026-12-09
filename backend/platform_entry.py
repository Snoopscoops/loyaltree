"""Opt-in startup module; ordinary production continues to use main:app."""
import sys
from pathlib import Path
import main as application
from main import app, send_email, require_owner_session, verify_staff_session_token, safe_get_business

sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from backend.platform_team_runtime import register_platform_team

def certificate_read():
    from datetime import datetime, timezone
    credentials=application.get_apple_pass_credentials()
    if not credentials:return {"status":"unavailable"}
    now=datetime.now(timezone.utc)
    output={"status":"observed"}
    for label,cert in (("pass_signing",credentials[1]),("wwdr",credentials[2])):
        expires=cert.not_valid_after_utc
        start=cert.not_valid_before_utc
        output[label]={"expires_at":expires.isoformat(),"days_remaining":(expires-now).days,
                       "valid_at_observation":start<=now<expires}
    return output

register_platform_team(app,send_email=send_email,monitoring_source=lambda:application.supabase,certificate_read=certificate_read,legacy_admin=application.require_admin,merchant_adapters={
    "require_owner":require_owner_session,
    "verify_staff_token":verify_staff_session_token,
    "get_business":safe_get_business,
})
