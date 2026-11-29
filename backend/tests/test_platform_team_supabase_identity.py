from datetime import datetime, timezone
from uuid import uuid4
from unittest.mock import Mock, MagicMock
import jwt
import pytest
from backend.platform_team_supabase_identity import build_supabase_team_identity
from backend.platform_team_session_lookup import build_session_lookup

URL="https://fixture.supabase.co"

def fixture():
    sub,sid=str(uuid4()),str(uuid4())
    now=int(datetime.now(timezone.utc).timestamp())
    claims=dict(sub=sub,session_id=sid,iss=URL+"/auth/v1",aud="authenticated",role="authenticated",is_anonymous=False,email="team@example.invalid",iat=now-5,exp=now+300,amr=[{"method":"password","timestamp":now-5}])
    user=dict(id=sub,email=claims["email"],email_confirmed_at="confirmed",app_metadata={"loyaltytree_team":True})
    client=Mock()
    client.get.return_value.json.return_value=user
    active=Mock(return_value=True)
    verify=build_supabase_team_identity(project_url=URL,publishable_key="fixture",session_is_active=active,client=client)
    return claims,user,client,active,verify

def token(claims):
    return jwt.encode(claims,"fixture-signing-key-never-used-in-production",algorithm="HS256")

def test_verified_user_and_live_session():
    claims,user,client,active,verify=fixture()
    raw=token(claims)
    c=verify(raw)
    assert c.subject==claims["sub"] and c.session_active
    active.assert_called_once_with(claims["sub"],claims["session_id"])
    assert client.get.call_args.kwargs["headers"]["Authorization"]=="Bearer "+raw
    active.return_value=False
    assert not verify(raw).session_active

@pytest.mark.parametrize("change",["issuer","anonymous","metadata","email","subject","refresh"])
def test_invalid_identity(change):
    claims,user,client,active,verify=fixture()
    if change=="issuer": claims["iss"]="https://wrong.invalid/auth/v1"
    if change=="anonymous": claims["is_anonymous"]=True
    if change=="metadata": user["app_metadata"]={}; user["user_metadata"]={"loyaltytree_team":True}
    if change=="email": user["email"]="other@example.invalid"
    if change=="subject": user["id"]=str(uuid4())
    if change=="refresh": claims["amr"]=[{"method":"token_refresh","timestamp":claims["iat"]}]
    with pytest.raises(ValueError): verify(token(claims))
    active.assert_not_called()

def test_provider_error_does_not_reach_session_lookup():
    claims,user,client,active,verify=fixture()
    client.get.return_value.raise_for_status.side_effect=RuntimeError("provider unavailable")
    with pytest.raises(RuntimeError): verify(token(claims))
    active.assert_not_called()

def test_restricted_lookup():
    conn=MagicMock()
    cur=conn.cursor.return_value.__enter__.return_value
    cur.fetchone.return_value=(True,)
    connect=Mock(return_value=conn)
    lookup=build_session_lookup(connect)
    assert not lookup("invalid","invalid")
    connect.assert_not_called()
    sub,sid=str(uuid4()),str(uuid4())
    assert lookup(sub,sid)
    assert cur.execute.call_args.args[1]==(sub,sid)
    conn.close.assert_called_once()
