"""Exercise actual module routing with fixture identities and disposable database.
Identity provider itself is deliberately not contacted.
"""
import os
from uuid import uuid4
import pytest
import psycopg2
from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient
from backend.platform_module_runtime import register_modules
from backend.platform_team_routes import VerifiedSession

def test_module_api():
    dsn=os.environ.get("LT_DISPOSABLE_SUPPORT_DSN")
    if not dsn:pytest.skip("Disposable test database required")
    def connect(value,**kwargs):
        assert value=="fixture-modules"
        return psycopg2.connect(dsn,options="-c role=lt_modules_api",**kwargs)
    app=FastAPI()
    def verify(token):
        return {"role":"owner","business_public_id":token} if token in {"fixture-one","fixture-two","fixture-expired"} else None
    def require_owner(slug,authorization):
        if slug=="fixture-expired":raise HTTPException(401,"Session expired")
    def business(slug):
        return {"id":{"fixture-one":993001,"fixture-two":993002}[slug]} if slug in {"fixture-one","fixture-two"} else None
    def team(authorization:str=Header(default="")):
        if authorization!="Bearer fixture-team":raise HTTPException(401,"Team sign-in required")
        return VerifiedSession("fixture-api-team","fixture-api@fixture.invalid",True,True)
    conn=psycopg2.connect(dsn)
    try:
        with conn,conn.cursor() as cur:
            cur.execute("INSERT INTO public.businesses(id) VALUES(993001),(993002)")
            cur.execute("INSERT INTO public.lt_platform_members(auth_subject,display_name,email) VALUES('fixture-api-team','Fixture API Team','fixture-api@fixture.invalid') RETURNING id")
            member=cur.fetchone()[0]
            cur.execute("INSERT INTO public.lt_platform_member_roles(member_id,role) VALUES(%s,'super_admin')",(member,))
            for feature in ("support_chat","weekly_recaps","notification_center"):
                cur.execute("INSERT INTO public.lt_platform_feature_rules(feature,audience,business_id,enabled,updated_by) VALUES(%s,'merchant',NULL,true,%s) ON CONFLICT DO NOTHING",(feature,member))
            cur.execute("INSERT INTO public.lt_platform_feature_rules(feature,audience,business_id,enabled,updated_by) VALUES('support_chat','team',NULL,true,%s) ON CONFLICT DO NOTHING",(member,))
    finally:conn.close()
    args=dict(connect=connect,team_session=team,require_owner=require_owner,verify_staff_token=verify,get_business=business)
    assert register_modules(app,config={},**args) is False
    assert register_modules(app,config={"LT_MODULES_ENABLED":"true","LT_MODULES_DATABASE_DSN":"fixture-modules",
        "LT_READY_SUPPORT_CHAT":"true","LT_READY_WEEKLY_RECAPS":"true","LT_READY_NOTIFICATION_CENTER":"true"},**args)
    client=TestClient(app)
    one={"Authorization":"Bearer fixture-one"};two={"Authorization":"Bearer fixture-two"};staff={"Authorization":"Bearer fixture-team"}
    root="/api/v1/support/merchant/tickets"
    assert client.get(root).status_code==401
    assert client.get(root,headers=staff).status_code==403
    assert client.get(root,headers={"Authorization":"Bearer fixture-expired"}).status_code==401
    assert client.get("/api/v1/business-tools/status",headers=one).json()["features"]["support_chat"]
    body={"category":"technical","subject":"Fixture","body":"Example","request_id":str(uuid4())}
    created=client.post(root,headers=one,json=body)
    assert created.status_code==201,created.text
    tid=created.json()["id"]
    assert client.get(root+"/"+tid+"/messages",headers=two).status_code==404
    assert client.post(root,headers=one,json={**body,"business_id":993002}).status_code==422
    assert client.get("/api/v1/support/team/tickets",headers=one).status_code==401
    assert client.get("/api/v1/support/team/tickets",headers=staff).status_code==200
    assert client.get("/api/v1/weekly-recaps",headers=two).status_code==200
    assert client.get("/api/v1/notifications",headers=one).status_code==200
    assert client.get("/api/v1/platform/notifications",headers=one).status_code==401
    assert client.get("/api/v1/platform/features",headers=one).status_code==401
    disabled=client.post("/api/v1/platform/features",headers=staff,json={"feature":"support_chat","audience":"merchant","business_id":993001,"enabled":False,"reason":"Fixture kill switch"})
    assert disabled.status_code==200,disabled.text
    assert client.get(root,headers=one).status_code==403
    assert client.get(root,headers=two).status_code==200
