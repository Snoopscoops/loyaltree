"""Opt-in startup module; ordinary production continues to use main:app."""
import sys
from pathlib import Path
from main import app, send_email

sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from backend.platform_team_runtime import register_platform_team

register_platform_team(app,send_email=send_email)
