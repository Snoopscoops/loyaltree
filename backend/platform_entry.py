"""Opt-in startup module; ordinary production continues to use main:app."""
import sys
from pathlib import Path
from main import app, send_email, require_owner_session, verify_staff_session_token, safe_get_business

sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from backend.platform_team_runtime import register_platform_team

register_platform_team(app,send_email=send_email,merchant_adapters={
    "require_owner":require_owner_session,
    "verify_staff_token":verify_staff_session_token,
    "get_business":safe_get_business,
})
