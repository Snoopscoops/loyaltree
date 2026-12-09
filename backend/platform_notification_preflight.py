"""Opt-in, no-delivery production diagnostics. Never read or log device tokens.
This only tests existing web credentials, not the separate worker source.
"""
from .menu_order_push import FcmSender, load_credentials

def run_preflight(config, *, source_factory=None, sender_factory=FcmSender):
    result={"source":"not_configured","firebase":"not_configured"}
    try:
        if config.get("SUPABASE_URL") and config.get("SUPABASE_KEY"):
            if source_factory is None:
                from supabase import create_client
                source_factory=create_client
            db=source_factory(config["SUPABASE_URL"],config["SUPABASE_KEY"])
            # HEAD with exact count: no customer device data enters the runtime result.
            devices=db.table("owner_app_devices").select("id,business_id,role,platform,token",count="exact",head=True).eq("role","owner").eq("platform","android").execute()
            businesses=db.table("businesses").select("id,public_id",count="exact",head=True).execute()
            if type(devices.count) is not int or type(businesses.count) is not int:
                raise RuntimeError("Source count unavailable")
            result.update(source="ok",android_owner_devices=devices.count,businesses=businesses.count)
    except Exception as exc:
        result.update(source="failed",source_error_type=type(exc).__name__)
    try:
        info=load_credentials(config)
        if info:
            sender=sender_factory(info,project_id=config.get("FIREBASE_PROJECT_ID") or info.get("project_id"))
            # FCM validate_only explicitly forbids delivery. No registration token or customer target.
            response=sender.post(sender.url,json={"validate_only":True,"message":{"topic":"loyaltytree-phase4-diagnostic-no-delivery","data":{"type":"diagnostic"}}},
                headers={"Authorization":"Bearer "+sender.access_token(),"Content-Type":"application/json; charset=UTF-8"})
            status=int(response.status_code)
            result.update(firebase="ok" if status==200 else "failed",firebase_http_status=status)
    except Exception as exc:
        result.update(firebase="failed",firebase_error_type=type(exc).__name__)
    return result
