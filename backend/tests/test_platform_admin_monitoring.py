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


def test_feature_adoption_and_retention_cohorts():
    b=[dict(id=1,name="Alpha",status="ACTIVE",created_at="2026-08-01"),
       dict(id=2,name="Beta",status="ACTIVE",created_at="2026-08-01"),
       dict(id=3,name="Demo",status="ACTIVE",is_demo=True)]
    ids=[dict(id=i,business_id=1,created_at="2026-08-01T00:00:00Z") for i in (11,12,13)]
    cards=[dict(id=i+10,business_id=1,identity_id=i) for i in (11,12,13)]
    events=[dict(business_id=1,customer_id=c,status="success",action=a,created_at=d) for c,a,d in [
        (21,"stamp_add","2026-10-30T00:00:00Z"),
        (22,"points_sale","2026-10-30T00:00:00Z"),
        (21,"stamp_add","2026-11-20T00:00:00Z"),
        (23,"points_sale","2026-12-09T17:00:00Z")]]
    orders=[dict(business_id=bid,status=status,payment_status=payment,created_at="2026-12-09T17:00:00Z") for bid,status,payment in [
        (1,"completed","paid"),(1,"cancelled","paid"),(1,"ready","paid"),(2,"completed","unpaid"),(3,"completed","paid")]]
    campaigns=[dict(id=101,business_id=1,status="active"),dict(id=102,business_id=2,status="draft")]
    issues=[dict(business_id=bid,campaign_id=cid,status=status,issued_at=dt) for bid,cid,status,dt in [
        (1,101,"redeemed","2026-12-01T00:00:00Z"),(1,101,"issued","2026-12-01T00:00:00Z"),
        (1,101,"expired","2026-12-01T00:00:00Z"),(1,101,"cancelled","2026-12-01T00:00:00Z"),
        (1,101,"redeemed","2026-10-01T00:00:00Z"),(2,101,"redeemed","2026-12-01T00:00:00Z")]]
    result=aggregate(b,ids,cards,events,[],NOW,orders=orders,campaigns=campaigns,issues=issues)
    alpha,beta=result["businesses"]
    assert alpha["activity_retention_pct"]==50.0 and alpha["retained_members"]==1
    assert beta["activity_retention_pct"] is None
    assert alpha["stamp_events_30d"]==1 and alpha["points_events_30d"]==1
    assert alpha["menu_paid_completed_30d"]==1 and beta["menu_paid_completed_30d"]==0
    assert alpha["published_campaigns"]==1 and beta["published_campaigns"]==0
    assert alpha["campaign_issued_30d"]==4 and alpha["campaign_redeemed_30d"]==1
    assert alpha["campaign_redemption_pct"]==25.0 and beta["campaign_redemption_pct"] is None
    assert alpha["campaign_expired_recorded_30d"]==1 and alpha["campaign_cancelled_30d"]==1
    assert alpha["campaign_open_recorded_30d"]==1
    assert result["summary"]["campaign_redemption_pct"]==25.0
    assert result["summary"]["activity_retention_pct"]==50.0
    assert result["summary"]["merchants_using_menu_30d"]==1
    assert result["summary"]["merchants_issuing_campaigns_30d"]==1
    assert "identity_id" not in str(result) and "customer_id" not in str(result)
