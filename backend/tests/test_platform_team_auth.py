from dataclasses import replace
from datetime import datetime, timezone
import pytest
from fastapi import FastAPI, Depends
from fastapi.testclient import TestClient
from backend.platform_team_auth import IdentityClaims, build_verified_team_session

def fixture(**changes):
    now=int(datetime.now(timezone.utc).timestamp())
    return replace(IdentityClaims("team-user","team@example.invalid",True,"team-issuer","team-api",now-10,now+300,now-10,True),**changes)

def client_for(claims):
    calls=[]
    def verify(token):
        calls.append(token)
        if token!="fixture-token":
            raise ValueError("bad signature")
        return claims
    dep=build_verified_team_session(verify_identity=verify,issuer="team-issuer",audience="team-api")
    app=FastAPI()
    @app.get("/check")
    def check(session=Depends(dep)):
        return {"subject":session.subject,"fresh":session.fresh_auth}
    return TestClient(app),calls

def test_valid_and_fresh():
    client,calls=client_for(fixture())
    r=client.get("/check",headers={"Authorization":"Bearer fixture-token"})
    assert r.status_code==200 and r.json()=={"subject":"team-user","fresh":True}
    assert calls==["fixture-token"]

@pytest.mark.parametrize("changes",[
    {"issuer":"merchant"},{"audience":"other"},{"email_verified":False},
    {"session_active":False},{"subject":""},{"email":""},{"expires_at":1},
    {"issued_at":True},{"authenticated_at":0}
])
def test_invalid_claims(changes):
    client,_=client_for(fixture(**changes))
    assert client.get("/check",headers={"Authorization":"Bearer fixture-token"}).status_code==401

def test_legacy_and_missing_rejected_before_verifier():
    client,calls=client_for(fixture())
    for value in ("","Bearer admin-token-fixture","Basic fixture-token","Bearer multiple tokens"):
        assert client.get("/check",headers={"Authorization":value}).status_code==401
    assert not calls

def test_old_authentication_not_fresh():
    now=int(datetime.now(timezone.utc).timestamp())
    client,_=client_for(fixture(authenticated_at=now-600))
    r=client.get("/check",headers={"Authorization":"Bearer fixture-token"})
    assert r.status_code==200 and r.json()["fresh"] is False

def test_verifier_failure_is_generic():
    client,_=client_for(fixture())
    r=client.get("/check",headers={"Authorization":"Bearer invalid"})
    assert r.status_code==401 and "bad signature" not in r.text
