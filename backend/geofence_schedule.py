"""Manila daily schedule and bounded durable Wallet sync reconciliation.
No location tracking and no promotional messages. Wallet controls final display.
"""
import hashlib
import json
import os
import re
from uuid import uuid4
from datetime import datetime,timezone
from zoneinfo import ZoneInfo
MANILA=ZoneInfo("Asia/Manila")
TIME=re.compile(r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
def valid_time(value):
    return isinstance(value,str) and TIME.fullmatch(value) is not None

def schedule_public(raw,now=None):
    enabled=raw.get("schedule_enabled") is True
    start=raw.get("start_time","09:00");end=raw.get("end_time","22:00")
    valid=valid_time(start) and valid_time(end) and start!=end
    active=bool(raw.get("enabled"))
    if enabled:
        t=(now or datetime.now(timezone.utc)).astimezone(MANILA).strftime("%H:%M")
        active=active and valid and (start<=t<end if start<end else t>=start or t<end)
    return dict(schedule_enabled=enabled,start_time=start if valid_time(start) else "09:00",
        end_time=end if valid_time(end) else "22:00",schedule_managed=raw.get("schedule_managed") is True,
        schedule_available=os.getenv("LT_GEOFENCE_SCHEDULE_ENABLED")=="true",
        effective_enabled=bool(active),timezone="Asia/Manila",schedule_valid=not enabled or valid)

def merge_schedule(old,enabled,start,end,*,available):
    if enabled is None and start is None and end is None:
        return {k:old[k] for k in ("schedule_enabled","start_time","end_time","schedule_managed") if k in old}
    if not available:raise ValueError("Daily scheduling is not activated yet.")
    prev=schedule_public(old)
    enabled=prev["schedule_enabled"] if enabled is None else enabled
    start=prev["start_time"] if start is None else start
    end=prev["end_time"] if end is None else end
    if not valid_time(start) or not valid_time(end) or start==end:
        raise ValueError("Choose different valid start and end times.")
    return dict(schedule_enabled=bool(enabled),start_time=start,end_time=end,schedule_managed=True)

def revision(raw,active):
    return hashlib.sha256(json.dumps({"active":active,**{k:raw.get(k) for k in ("enabled","message","radius_meters","pins","schedule_enabled","start_time","end_time")}},sort_keys=True,default=str).encode()).hexdigest()

class ScheduleWorker:
    """One business/page per tick. Persist cursor after successful enqueue;
    existing Wallet retry queue handles provider retries. At-least-once on crash.
    """
    def __init__(self,db,business,has_plan,google,verify,enqueue,log):
        self.db=db;self.business=business;self.has_plan=has_plan;self.google=google;self.verify=verify;self.enqueue=enqueue;self.log=log;self.cursor=0
    def tick(self):
        db=self.db()
        if not db:return
        rows=db.table("businesses").select("id,geofence_config").eq("geofence_config->>schedule_managed","true").gt("id",self.cursor).order("id").limit(20).execute().data
        if not isinstance(rows,list):raise RuntimeError("Business lookup unavailable")
        if not rows:
            self.cursor=0;return
        for row in rows:
            bid=row["id"];self.cursor=bid
            raw=row.get("geofence_config") or {}
            business=self.business(bid)
            if not business:continue
            business={**business,"geofence_config":raw}
            active=schedule_public(raw)["effective_enabled"] and self.has_plan(business,"geofence_notifications")
            rev=revision(raw,active)
            entries=db.table("lt_geofence_schedule_sync").select("revision,customer_cursor,google_done,complete").eq("business_id",bid).limit(1).execute().data
            if entries and entries[0]["revision"]==rev and entries[0]["complete"]:continue
            lease=str(uuid4())
            claimed=db.rpc("lt_geofence_schedule_claim",dict(p_business_id=bid,p_revision=rev,p_lease=lease)).execute().data
            if not claimed:continue
            state=claimed[0]
            if not state["google_done"]:
                self.google(business)
                results=self.verify(business)
                # A missing class is not a failed existing class; no observations are unknown.
                state["google_done"]=bool(results) and all(x.get("status")==404 or (x.get("status")==200 and x.get("matched")) for x in results)
            customers=db.table("customers").select("id").eq("business_id",bid).gt("id",state["customer_cursor"]).order("id").limit(25).execute().data
            if not isinstance(customers,list):raise RuntimeError("Customer lookup unavailable")
            queued=0
            for customer in customers:
                result=self.enqueue(customer,business,reason="geofence_schedule")
                if result.get("status")!="queued":break
                state["customer_cursor"]=customer["id"];queued+=1
            state["complete"]=state["google_done"] and len(customers)<25 and queued==len(customers)
            saved=db.rpc("lt_geofence_schedule_finish",dict(p_business_id=bid,p_revision=rev,p_lease=lease,
                p_customer_cursor=state["customer_cursor"],p_google_done=state["google_done"],p_complete=state["complete"])).execute().data
            if saved is not True:
                self.log("geofence_schedule_tick","warning",business_slug=business.get("public_id"),outcome="lease_lost")
                return
            self.log("geofence_schedule_tick","info" if state["complete"] else "warning",business_slug=business.get("public_id"),
                effective_enabled=active,queued=queued,google_verified=state["google_done"],outcome="queued" if state["complete"] else "pending")
            return
