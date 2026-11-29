import os
from uuid import uuid4
import pytest
import psycopg2
from fastapi import HTTPException
from backend.support_repository import SupportRepository
from backend.support_intake import Merchant

def test_chat_lifecycle():
    dsn=os.environ.get("LT_DISPOSABLE_SUPPORT_DSN")
    if not dsn: pytest.skip("Disposable test database required")
    def connect(): return psycopg2.connect(dsn)
    conn=connect()
    try:
        with conn,conn.cursor() as cur:
            cur.execute("INSERT INTO public.businesses(id) VALUES(991001),(991002)")
            cur.execute("INSERT INTO public.lt_platform_members(auth_subject,display_name,email) VALUES('fixture-support-lead','Fixture Lead','lead@fixture.invalid'),('fixture-agent','Fixture Agent','agent@fixture.invalid') RETURNING id,auth_subject")
            ids={subject:str(id) for id,subject in cur.fetchall()}
            cur.execute("INSERT INTO public.lt_platform_member_roles(member_id,role) VALUES(%s,'support_lead'),(%s,'support_agent')",(ids["fixture-support-lead"],ids["fixture-agent"]))
    finally: conn.close()
    def restricted():
        return psycopg2.connect(dsn,options="-c role=lt_modules_api")
    repo=SupportRepository(restricted)
    merchant=Merchant(991001,"fixture-merchant","branch-a")
    other=Merchant(991002,"fixture-merchant","branch-a")
    rid=str(uuid4())
    created=repo.create_ticket(merchant,"technical","Test issue","Help",rid,"Please describe the issue")
    tid=created["id"]
    assert repo.create_ticket(merchant,"technical","Test issue","Help",rid,"Please describe the issue")["id"]==tid
    assert len(repo.merchant_history(merchant,tid,0))==2
    with pytest.raises(HTTPException) as denied: repo.merchant_history(other,tid,0)
    assert denied.value.status_code==404
    assert repo.team_list("fixture-agent")==[]
    repo.assign("fixture-support-lead",tid,ids["fixture-agent"])
    assert repo.team_list("fixture-agent")[0]["id"]==tid
    private=repo.team_message("fixture-agent",tid,"Private note",str(uuid4()),True)
    public=repo.team_message("fixture-agent",tid,"Public reply",str(uuid4()),False)
    assert [m["body"] for m in repo.merchant_history(merchant,tid,0)]==["Help","Please describe the issue","Public reply"]
    assert len(repo.team_history("fixture-agent",tid,0))==4
    with pytest.raises(HTTPException): repo.mark_merchant_read(merchant,tid,private["id"])
    repo.mark_merchant_read(merchant,tid,public["id"])
    assert repo.merchant_list(merchant)[0]["unread"]==0
    repo.set_resolved("fixture-agent",tid,True)
    with pytest.raises(HTTPException): repo.merchant_message(merchant,tid,"Again",str(uuid4()))
    repo.set_resolved("fixture-agent",tid,False)
    assert repo.merchant_message(merchant,tid,"Again",str(uuid4()))["id"]>public["id"]
    conn=connect()
    try:
        with conn,conn.cursor() as cur:
            cur.execute("SELECT kind,count(*) FROM public.lt_notification_events WHERE target_id=%s GROUP BY kind",(tid,))
            assert dict(cur.fetchall())=={"support_message":3,"support_assignment":1}
    finally: conn.close()
