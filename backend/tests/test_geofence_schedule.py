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
