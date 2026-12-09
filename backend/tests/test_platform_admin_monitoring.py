from datetime import datetime, timezone, timedelta
from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend.platform_admin_monitoring import aggregate,classify,build_monitoring_router
from backend.platform_team_routes import VerifiedSession
from backend.platform_team_permissions import Principal
NOW=datetime(2026,12,10,1,tzinfo=timezone.utc)

def test_growth_deduplicates_cards_and_excludes_adjustments():
    businesses=[dict(id=1,name="Alpha",status="ACTIVE",created_at="2026-08-01"),dict(id=2,name="Demo",status="ACTIVE",is_demo=True,created_at="2026-08-01")]
    ids=[dict(id=11,business_id=1,created_at="2026-12-09T16:00:00Z"),dict(id=12,business_id=1,created_at="2026-10-01T00:00:00Z")]
    cards=[dict(id=21,business_id=1,identity_id=11),dict(id=22,business_id=1,identity_id=11)]
    events=[dict(id=1,business_id=1,customer_id=21,status="success",action="stamp_add",created_at="2026-12-09T16:00:00Z"),dict(id=2,business_id=1,customer_id=22,status="success",action="points_sale",created_at="2026-12-09T17:00:00Z"),dict(id=3,business_id=1,customer_id=22,status="success",action="points_adjust",created_at="2026-12-09T18:00:00Z")]
    report=aggregate(businesses,ids,cards,events,[],NOW)
    b=report["businesses"][0]
    assert report["summary"]["business_count"]==1
    assert b["customers"]==2 and b["new_today"]==1 and b["events_today"]==2
    assert b["active_members_30d"]==1 and b["repeat_active_days_30d"]==0
    assert b["returning_enrolled_members_30d"]==0 and len(b["daily"])==30
    assert "identity_id" not in str(report) and "customer_id" not in str(report)

def test_trend_does_not_confuse_inactivity_and_sparse_data():
    day=NOW.replace(hour=0)
    old=day-timedelta(days=61)
    assert classify(old,day,0,0,0,0,0,0)=="inactive"
    assert classify(day,day,0,0,0,0,0,0)=="limited_data"
    assert classify(old,day,5,20,5,3,20,10)=="progressing"
    assert classify(old,day,3,10,3,5,10,20)=="needs_attention"
    assert classify(old,day,5,10,5,3,10,20)=="stable_or_mixed"

def test_route_requires_verified_super_admin_before_read():
    class Repo:
        def principal(self,subject):return Principal(subject,frozenset({"technical_admin"}),True)
    def forbidden():raise AssertionError("Unauthorized source access")
    app=FastAPI()
    app.include_router(build_monitoring_router(lambda:VerifiedSession("a","unused",True,False),Repo(),forbidden,forbidden,forbidden,{}))
    assert TestClient(app).get("/api/v1/platform/monitoring/businesses").status_code==403
    assert TestClient(app).get("/api/v1/platform/monitoring/health").status_code==403

def test_existing_admin_monitoring_requires_original_guard(monkeypatch):
    from fastapi import Header, HTTPException
    from backend import platform_admin_monitoring as m
    app=FastAPI()
    calls=[]
    def guard(authorization:str=Header(default="")):
        if authorization!="Bearer fixture-admin":raise HTTPException(401,"Admin authentication required")
        return True
    def source():
        calls.append("read")
        return object()
    monkeypatch.setattr(m,"growth",lambda db,now:{"summary":{"business_count":66},"businesses":[]})
    monkeypatch.setattr(m,"health",lambda db,config,queue_read,certificate_read,now:{"signals":{},"queue":{"status":"observed"}})
    app.include_router(m.build_legacy_admin_monitoring_router(guard,source,lambda:{},lambda:{},{}))
    client=TestClient(app)
    for path in ("businesses","health"):
        url="/api/v1/admin/monitoring/"+path
        assert client.get(url).status_code==401
        assert client.get(url,headers={"Authorization":"Bearer fixture-owner"}).status_code==401
        assert client.get(url,headers={"Authorization":"Bearer fixture-team"}).status_code==401
    assert calls==[]
    response=client.get("/api/v1/admin/monitoring/businesses",headers={"Authorization":"Bearer fixture-admin"})
    assert response.status_code==200 and response.json()["summary"]["business_count"]==66
    assert response.headers["cache-control"]=="no-store"
    assert client.get("/api/v1/admin/monitoring/health",headers={"Authorization":"Bearer fixture-admin"}).status_code==200
    assert calls==["read","read"]
