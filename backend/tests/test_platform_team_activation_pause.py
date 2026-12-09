from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend.platform_team_runtime import register_platform_team
from backend.platform_team_routes import build_team_router, VerifiedSession
from backend.platform_team_permissions import Principal
import pytest

CONFIG = {"LT_PLATFORM_TEAM_ENABLED": "true", "LT_TEAM_AUTH_URL": "https://test.supabase.co", "LT_TEAM_AUTH_PUBLISHABLE_KEY": "sb_publishable_test", "LT_TEAM_IDENTITY_DSN": "identity", "LT_TEAM_DATABASE_DSN": "membership", "LT_TEAM_PORTAL_ORIGIN": "https://example.com"}

def forbidden(*args, **kwargs):
    raise AssertionError("Unexpected database or email access")

def test_tracking_unverified_is_fail_closed_by_default():
    with pytest.raises(RuntimeError, match="configuration incomplete"):
        register_platform_team(FastAPI(), send_email=forbidden, connect=forbidden, env=CONFIG)

def test_explicit_pause_allows_config_without_email_delivery():
    app = FastAPI()
    assert register_platform_team(app, send_email=forbidden, connect=forbidden, env={**CONFIG, "LT_TEAM_INVITATIONS_DISABLED":"true"})
    response = TestClient(app).get("/api/v1/platform/team/sign-in-config")
    assert response.status_code == 200
    assert TestClient(app).get("/api/v1/platform/team/me").status_code in (401, 403)

def test_pause_rejects_invitation_accept_before_repository_call():
    app = FastAPI()
    app.include_router(build_team_router(verified_session=lambda: VerifiedSession("subject","owner@example.com",True,True), repository=object(), send_invitation=forbidden, invitations_enabled=False))
    response = TestClient(app).post("/api/v1/platform/team/invitations/accept", json={"token":"a"*43})
    assert response.status_code == 503


def test_runtime_signin_config_exposes_only_public_fields():
    app=FastAPI()
    assert register_platform_team(app,send_email=forbidden,connect=forbidden,env={**CONFIG,"LT_TEAM_INVITATIONS_DISABLED":"true","LT_PHASE5_MONITORING_ENABLED":"true"},monitoring_source=lambda:None)
    result=TestClient(app).get("/api/v1/platform/team/sign-in-config").json()
    assert result=={"auth_origin":"https://test.supabase.co","publishable_key":"sb_publishable_test","modules_enabled":False,"monitoring_enabled":True}

def test_existing_admin_monitoring_mounts_only_when_explicitly_enabled():
    from fastapi import Header, HTTPException
    def guard(authorization:str=Header(default="")):
        if authorization!="Bearer admin":raise HTTPException(401,"Admin required")
    for enabled in ("false","true"):
        app=FastAPI()
        register_platform_team(app,send_email=forbidden,connect=forbidden,env={**CONFIG,"LT_TEAM_INVITATIONS_DISABLED":"true","LT_PHASE5_MONITORING_ENABLED":enabled},monitoring_source=forbidden,legacy_admin=guard)
        client=TestClient(app)
        for path in ("businesses","health"):
            assert client.get("/api/v1/admin/monitoring/"+path).status_code==(401 if enabled=="true" else 404)
