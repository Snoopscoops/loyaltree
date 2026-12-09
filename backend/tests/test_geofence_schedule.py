from datetime import datetime,timezone
import pytest
from backend.geofence_schedule import schedule_public,merge_schedule,revision
def at(h,m=0):return datetime(2026,12,10,h,m,tzinfo=timezone.utc)
def test_manila_boundaries_and_overnight():
    raw=dict(enabled=True,schedule_enabled=True,start_time="09:00",end_time="22:00")
    assert not schedule_public(raw,at(0,59))["effective_enabled"]
    assert schedule_public(raw,at(1))["effective_enabled"]
    assert not schedule_public(raw,at(14))["effective_enabled"]
    raw.update(start_time="22:00",end_time="05:00")
    assert schedule_public(raw,at(15))["effective_enabled"]
    assert not schedule_public(raw,at(21))["effective_enabled"]
    raw["enabled"]=False
    assert not schedule_public(raw,at(15))["effective_enabled"]
def test_invalid_and_legacy_config():
    assert schedule_public({"enabled":True})["effective_enabled"]
    assert not schedule_public(dict(enabled=True,schedule_enabled=True,start_time="bad"))["effective_enabled"]
    with pytest.raises(ValueError):merge_schedule({},True,"09:00","09:00",available=True)
    with pytest.raises(ValueError):merge_schedule({},True,"09:00","22:00",available=False)
    old=merge_schedule({},True,"09:00","22:00",available=True)
    assert merge_schedule(old,None,None,None,available=False)==old
    assert revision(old,True)!=revision(old,False)


def test_worker_checkpoints_and_provider_failure():
    from types import SimpleNamespace
    from backend.geofence_schedule import ScheduleWorker
    raw=dict(enabled=True,schedule_managed=True)
    state={};queued=[];logs=[];claimed=[];allow=[False]
    class Query:
        def __init__(self,name):self.name=name;self.after=0
        def select(self,*a):return self
        def eq(self,*a):return self
        def gt(self,key,value):self.after=value;return self
        def order(self,*a):return self
        def limit(self,*a):return self
        def execute(self):
            rows=([dict(id=1,geofence_config=raw)] if self.after==0 else []) if self.name=="businesses" else ([dict(id=i) for i in range(self.after+1,min(28,self.after+26))] if self.name=="customers" else ([dict(state)] if state else []))
            return SimpleNamespace(data=rows)
    class DB:
        def table(self,name):return Query(name)
        def rpc(self,name,args):
            if name.endswith("claim"):
                claimed.append(args)
                if state.get("revision")!=args["p_revision"]:
                    state.clear();state.update(revision=args["p_revision"],customer_cursor=0,google_done=False,complete=False)
                result=[dict(state)]
            else:
                state.update(customer_cursor=args["p_customer_cursor"],google_done=args["p_google_done"],complete=args["p_complete"])
                result=True
            return SimpleNamespace(execute=lambda:SimpleNamespace(data=result))
    db=DB()
    def enqueue(c,b,reason):queued.append(c["id"]);return {"status":"queued"}
    w=ScheduleWorker(lambda:db,lambda bid:dict(id=bid,public_id="fixture"),lambda *a:True,lambda b:None,
        lambda b:[dict(status=200,matched=allow[0])],enqueue,lambda *a,**k:logs.append(k))
    w.tick();assert state["customer_cursor"]==25 and not state["complete"]
    w=ScheduleWorker(lambda:db,lambda bid:dict(id=bid,public_id="fixture"),lambda *a:True,lambda b:None,
        lambda b:[dict(status=200,matched=True)],enqueue,lambda *a,**k:logs.append(k))
    w.tick();assert state["complete"] and state["customer_cursor"]==27
    assert queued==list(range(1,28))
    w.tick();w.tick();assert len(queued)==27
    raw["enabled"]=False;w.tick();w.tick();assert state["customer_cursor"]==25 and len(queued)==52
