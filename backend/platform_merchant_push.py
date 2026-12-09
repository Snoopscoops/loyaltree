"""Merchant Android only. Team devices require a separate enrollment flow.
No FCM credentials or device token stored in the notification queue.
"""
from .platform_notification_access import authorized
from .menu_order_push import FcmSender,load_credentials

def build_merchant_device_resolver(db,feature_ready):
    def eligible(cur,audience,subject,event):
        business=event["business_id"]
        feature="weekly_recaps" if event["kind"]=="weekly_recap" else "support_chat"
        return (audience=="merchant" and subject=="owner:"+str(business)
            and feature_ready("notification_center",business)
            and feature_ready(feature,business)
            and authorized(cur,audience,subject,event))
    def rows(business):
        response=(db.table("owner_app_devices").select("id,business_id,role,platform,token")
            .eq("business_id",business).eq("role","owner").eq("platform","android").limit(200).execute())
        if not isinstance(response.data,list):raise RuntimeError("Device lookup unavailable")
        return [r for r in response.data if r.get("business_id")==business and r.get("role")=="owner"
                and r.get("platform")=="android" and r.get("token") and r.get("id") is not None]
    def devices(cur,audience,subject,event):
        if not eligible(cur,audience,subject,event):return ()
        return tuple(str(r["id"]) for r in rows(event["business_id"]))
    def authorize_device(cur,audience,subject,key,event):
        if not eligible(cur,audience,subject,event):return None
        found=[r for r in rows(event["business_id"]) if str(r["id"])==key]
        if len(found)!=1:return None
        businesses=db.table("businesses").select("public_id").eq("id",event["business_id"]).limit(1).execute().data
        if not businesses or not businesses[0].get("public_id"):return None
        return {"token":found[0]["token"],"business":str(businesses[0]["public_id"])}
    return devices,authorize_device

def build_merchant_sender(environ,*,sender_factory=FcmSender):
    info=load_credentials(environ)
    if not info:raise RuntimeError("Firebase configuration unavailable")
    sender=sender_factory(info,project_id=environ.get("FIREBASE_PROJECT_ID") or info.get("project_id"))
    def send(device,payload):
        if payload.get("audience")!="merchant" or payload.get("type") not in {"support_message","weekly_recap"}:
            return False
        data={**payload,"business":device["business"]}
        result=sender.send(device["token"],data,platform="android")
        return "unregistered" if result=="unregistered" else result=="ok"
    return send

def run_notification_batch(repository,worker,*,resolve,authorize_device,send,limit=20):
    if not 1<=limit<=50:raise ValueError("Invalid batch limit")
    stats={"events":0,"inbox":0,"sent":0,"retry":0,"failed":0,"cancelled":0,"lease_lost":0}
    for event_id in repository.pending(limit):
        stats["inbox"]+=repository.materialize(event_id,resolve_recipients=resolve)
        stats["events"]+=1
    # Lease one job at a time to avoid expiring a batch during FCM requests.
    for _ in range(limit):
        jobs=worker.claim(1)
        if not jobs:break
        state=worker.deliver(jobs[0],authorize_device=authorize_device,send=send)
        stats[state]+=1
    return stats
