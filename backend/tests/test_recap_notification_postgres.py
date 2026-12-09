"""Disposable PostgreSQL only; mock transport, never contact Firebase."""
import os
from datetime import date
import pytest
import psycopg2
from fastapi import HTTPException
from backend.weekly_recap_publisher import RecapPublisher
from backend.weekly_recap_routes import RecapArchive,RecapOwner
from backend.platform_notifications import NotificationRepository
from backend.platform_notification_access import resolve_recipients,authorized
from backend.platform_notification_worker import NotificationWorker

def test_recap_notification_lifecycle():
    dsn=os.environ.get("LT_DISPOSABLE_SUPPORT_DSN")
    if not dsn:pytest.skip("Disposable test database required")
    def admin():return psycopg2.connect(dsn)
    def modules():return psycopg2.connect(dsn,options="-c role=lt_modules_api")
    def publisher_db():return psycopg2.connect(dsn,options="-c role=lt_recap_publisher")
    with admin() as conn,conn.cursor() as cur:
        cur.execute("INSERT INTO public.businesses(id) VALUES(992001),(992002)")
    conn.close()
    pub=RecapPublisher(publisher_db)
    archive=RecapArchive(modules)
    owner=RecapOwner(992001,"owner:992001",frozenset(),True)
    other=RecapOwner(992002,"owner:992002",frozenset(),True)
    limited=RecapOwner(992001,"owner:992001",frozenset({"b"}))
    week=date(2026,11,21)
    report={"business_id":992001,"branch_id":"a","completed_orders":2,"revenue_centavos":None}
    assert pub.publish(992001,"a",week,report)
    assert not pub.publish(992001,"a",week,report)
    records=archive.list_reports(owner,"a",12)
    assert len(records)==1
    rid=records[0]["id"]
    assert archive.get_report(owner,rid)["report"]==report
    assert archive.list_reports(other,"a",12)==[]
    with pytest.raises(HTTPException):archive.get_report(other,rid)
    with pytest.raises(HTTPException):archive.get_report(limited,rid)
    with pytest.raises(HTTPException):
        with pub.transaction() as cur:cur.execute("DELETE FROM public.lt_weekly_recaps WHERE id=%s",(rid,))
    with pytest.raises(HTTPException):
        with archive.transaction() as cur:cur.execute("UPDATE public.lt_weekly_recaps SET version=2 WHERE id=%s",(rid,))
    notifications=NotificationRepository(modules)
    with modules() as conn,conn.cursor() as cur:
        cur.execute("SELECT id FROM public.lt_notification_events WHERE target_id=%s",(rid,))
        event=str(cur.fetchone()[0])
    conn.close()
    def resolver(cur,evt):
        return resolve_recipients(cur,evt,devices=lambda *_:("fixture-sent","fixture-revoked","fixture-retry","fixture-unregistered"))
    assert notifications.materialize(event,resolve_recipients=resolver)==1
    assert notifications.materialize(event,resolve_recipients=resolver)==0
    def inbox(subject):
        return notifications.inbox(audience="merchant",subject=subject,authorized=lambda cur,e:authorized(cur,"merchant",subject,e))
    assert len(inbox(owner.subject))==1 and inbox(owner.subject)[0]["type"]=="weekly_recap"
    assert inbox(other.subject)==[]
    logs=[]
    worker=NotificationWorker(modules,log=lambda *a,**k:logs.append((a,k)))
    jobs=worker.claim(10)
    assert len(jobs)==4
    assert not worker.claim(10)
    sent=[]
    def authorize(cur,audience,subject,key,e):
        return key if key!="fixture-revoked" and authorized(cur,audience,subject,e) else None
    def send(token,payload):
        sent.append((token,payload))
        assert "revenue_centavos" not in payload
        return "unregistered" if token=="fixture-unregistered" else token=="fixture-sent"
    results={j["device_key"]:worker.deliver(j,authorize_device=authorize,send=send) for j in jobs}
    assert results=={"fixture-sent":"sent","fixture-revoked":"cancelled","fixture-retry":"retry","fixture-unregistered":"cancelled"}
    assert len(sent)==3
    assert any(k.get("reason")=="device_unregistered" for _,k in logs)
    assert "fixture-unregistered" not in str(logs)
    assert worker.deliver(jobs[0],authorize_device=authorize,send=send)=="lease_lost"
    with admin() as conn,conn.cursor() as cur:
        cur.execute("UPDATE public.lt_notification_push SET state='leased',attempts=5,lease_until=now()-interval '1 second' WHERE device_key='fixture-retry'")
    conn.close()
    assert worker.claim(10)==[]
    with modules() as conn,conn.cursor() as cur:
        cur.execute("SELECT state FROM public.lt_notification_push WHERE device_key='fixture-retry'")
        assert cur.fetchone()[0]=="failed"
    conn.close()
