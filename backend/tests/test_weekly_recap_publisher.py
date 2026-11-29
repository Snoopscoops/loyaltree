from datetime import datetime, timezone
import pytest
from backend.weekly_recap_publisher import generate_batch
from backend.weekly_recap_routes import RecapArchive, RecapOwner
from fastapi import HTTPException

class Publisher:
    def __init__(self): self.saved={}
    def publish(self,business,branch,week,report,recipients):
        key=(business,branch,week)
        if key in self.saved:return False
        self.saved[key]=report
        return True

def source(business,branch,start,end):
    return dict(snapshot_complete=True,orders=[],enrollments=[],redemptions=None)

def test_schedule_and_retry():
    p=Publisher()
    before=datetime(2026,11,29,23,59,tzinfo=timezone.utc)
    after=datetime(2026,11,30,0,0,tzinfo=timezone.utc)
    assert generate_batch(now=before,scopes=[(1,"")],source=source,publisher=p)==[]
    assert generate_batch(now=after,scopes=[(1,"")],source=source,publisher=p)[0]["status"]=="published"
    assert generate_batch(now=after,scopes=[(1,"")],source=source,publisher=p)[0]["status"]=="already_published"
    assert generate_batch(now=after,scopes=[(2,"")],source=lambda *args: {},publisher=p)[0]["status"]=="retry_required"
    report=next(iter(p.saved.values()))
    assert report["comparisons"]["revenue_centavos"]["percent"] is None
    assert report["comparisons"]["redemptions"]["status"]=="unavailable"
    with pytest.raises(ValueError):generate_batch(now=after,scopes=[(1,""),(2,"")],source=source,publisher=p,max_batch=1)

def test_scope():
    limited=RecapOwner(1,"owner",frozenset({"a"}))
    RecapArchive._scope(limited,"a")
    for key in ("","b"):
        with pytest.raises(HTTPException):RecapArchive._scope(limited,key)
