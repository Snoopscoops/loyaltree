from datetime import datetime,timezone
import pytest
from backend.weekly_recap_scheduler import run_tick,configured_tick

class Publisher:
    def __init__(self):self.saved=set()
    def publish(self,business,branch,week,report,recipients):
        key=(business,branch,week)
        if key in self.saved:return False
        self.saved.add(key);return True

def test_tick():
    publisher=Publisher();calls=[]
    def source(business,branch,start,end):
        calls.append(business)
        if business==3:raise RuntimeError()
        return dict(snapshot_complete=True,orders=[],enrollments=None,redemptions=None)
    kwargs=dict(scopes=[(1,""),(2,"a"),(3,""),(4,"")],source=source,publisher=publisher,
        is_enabled=lambda b,k:b!=2,is_published=lambda b,k,w:(b,k,w) in publisher.saved,batch_size=1)
    early=datetime(2026,11,27,23,59,tzinfo=timezone.utc)
    due=datetime(2026,11,28,0,0,tzinfo=timezone.utc)
    assert run_tick(now=early,**kwargs)["status"]=="not_due"
    assert not calls
    first=run_tick(now=due,**kwargs)
    assert first["status"]=="retry_required"
    assert {r["business_id"]:r["status"] for r in first["results"]}=={1:"published",2:"disabled",3:"retry_required",4:"published"}
    calls.clear()
    second=run_tick(now=due,**kwargs)
    assert calls==[3]
    assert {r["business_id"]:r["status"] for r in second["results"]}=={1:"already_published",2:"disabled",3:"retry_required",4:"already_published"}

def test_default_off_and_empty_roster():
    args=dict(source=None,publisher=None,is_enabled=None,is_published=None)
    assert configured_tick(config={},**args)["status"]=="disabled"
    with pytest.raises(ValueError):configured_tick(config={"LT_RECAP_SCHEDULER_ENABLED":"true"},**args)
