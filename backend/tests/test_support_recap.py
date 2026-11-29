from datetime import datetime, timedelta, timezone
from backend.platform_team_permissions import Principal
from backend.support_team_policy import can_read, can_reply, can_assign, eligible_assignment
from backend.weekly_recap import previous_week, summarize, comparison

def actor(role,active=True):
    return Principal("employee",frozenset({role}),active)

def test_support_scope():
    ticket={"assigned_agent":"a","category":"billing","status":"open"}
    assert can_reply(actor("finance_admin"),"a",ticket)
    assert not can_read(actor("finance_admin"),"b",ticket)
    assert not can_reply(actor("technical_admin"),"a",ticket)
    assert not can_reply(actor("support_agent",False),"a",ticket)
    assert can_reply(actor("support_lead"),"b",ticket)
    assert can_assign(actor("operations_admin"))
    assert not can_assign(actor("support_agent"))
    assert not can_reply(actor("super_admin"),"a",dict(ticket,status="resolved"))
    assert eligible_assignment(actor("technical_admin"),"technical")
    assert not eligible_assignment(actor("analyst"),"technical")

def test_week_and_report():
    start,end=previous_week(datetime(2026,11,29,16,1,tzinfo=timezone.utc))
    assert start.isoformat()=="2026-11-23T00:00:00+08:00"
    assert end.isoformat()=="2026-11-30T00:00:00+08:00"
    order=dict(id=1,business_id=10,branch_id=2,at=start,status="completed",
      linked_customer_id="private-id",payment_method="cash",payment_confirmed=True,
      total_centavos=20000,refunded_centavos=5000,lines=[dict(product_id=4,name="Coffee",quantity=2)])
    orders=[order,dict(order,id=2,payment_method="qrph"),dict(order,id=3,branch_id=3),
        dict(order,id=4,business_id=11),dict(order,id=5,at=end),dict(order,id=6,status="cancelled")]
    report=summarize(business_id=10,branch_id=2,start=start,end=end,orders=orders,enrollments=[])
    assert report["completed_orders"]==2
    assert report["revenue_centavos"]==15000
    assert report["repeat_buyers"]==1 and report["linked_buyers"]==1
    assert report["top_products"][0]["quantity"]==4
    assert report["enrollments"]==0 and report["redemptions"] is None
    assert "private-id" not in str(report)
    assert len(report["daily_revenue"])==7
    assert comparison(100,0)["percent"] is None
    assert comparison(None,0)["status"]=="unavailable"
    assert comparison(150,100)["percent"]==50.0

def test_missing_data():
    start,end=previous_week(datetime.now(timezone.utc))
    report=summarize(business_id=10,branch_id=None,start=start,end=end,orders=None)
    assert report["revenue_centavos"] is None and report["completed_orders"] is None
