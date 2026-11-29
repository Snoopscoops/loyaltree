"""Private notification worker; independent of the web process.
Inbox and push are separate gates. Team push and iOS remain unavailable.
"""
import os,json
from .platform_notifications import NotificationRepository
from .platform_notification_worker import NotificationWorker
from .platform_notification_access import resolve_recipients
from .platform_merchant_push import build_merchant_device_resolver,build_merchant_sender,run_notification_batch
from .platform_feature_repository import FeatureRepository

def run(config,*,connect=None,source_db=None,sender_factory=None,limit=20):
    if config.get("LT_NOTIFICATION_WORKER_ENABLED")!="true":
        return {"status":"disabled"}
    if not 1<=limit<=50:raise ValueError("Invalid batch size")
    dsn=config.get("LT_MODULES_DATABASE_DSN")
    if not dsn:raise RuntimeError("Module connection required")
    if connect is None:
        import psycopg2
        connect=psycopg2.connect
    def db():return connect(dsn,connect_timeout=5)
    repository=NotificationRepository(db)
    features=FeatureRepository(db)
    def available(feature,business):
        return features.effective(feature,"merchant",business,ready=config.get("LT_READY_"+feature.upper())=="true")
    if config.get("LT_MERCHANT_ANDROID_PUSH_ENABLED")=="true":
        if not config.get("LT_NOTIFICATION_SOURCE_URL") or not config.get("LT_NOTIFICATION_SOURCE_KEY"):
            raise RuntimeError("Device source configuration required")
        if source_db is None:
            from supabase import create_client
            source_db=create_client(config["LT_NOTIFICATION_SOURCE_URL"],config["LT_NOTIFICATION_SOURCE_KEY"])
        devices,authorize=build_merchant_device_resolver(source_db,available)
        send=build_merchant_sender(config,**({"sender_factory":sender_factory} if sender_factory else {}))
        return {"status":"enabled",**run_notification_batch(repository,NotificationWorker(db),
            resolve=lambda cur,event:resolve_recipients(cur,event,devices),
            authorize_device=authorize,send=send,limit=limit)}
    # Inbox-only mode does not claim or cancel existing push jobs.
    stats={"status":"inbox_only","events":0,"inbox":0}
    for event in repository.pending(limit):
        stats["inbox"]+=repository.materialize(event,resolve_recipients=resolve_recipients)
        stats["events"]+=1
    return stats

def main():
    print(json.dumps(run(os.environ)))
    return 0

if __name__=="__main__":
    raise SystemExit(main())
