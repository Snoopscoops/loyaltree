"""Private notification worker; independent of the web process.
Inbox and push are separate gates. Team push and iOS remain unavailable.
"""
import os,json,asyncio,time
from .platform_notifications import NotificationRepository
from .platform_notification_worker import NotificationWorker
from .platform_notification_access import resolve_recipients
from .platform_merchant_push import build_merchant_device_resolver,build_merchant_sender,run_notification_batch
from .platform_feature_repository import FeatureRepository
from .platform_notification_source import build_restricted_source

def run(config,*,connect=None,source_db=None,sender_factory=None,limit=20,log=None):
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
        source_dsn=config.get("LT_NOTIFICATION_SOURCE_DSN")
        if not source_dsn or source_dsn in {dsn,config.get("LT_TEAM_DATABASE_DSN"),config.get("LT_TEAM_IDENTITY_DSN")}:
            raise RuntimeError("Dedicated notification source connection required")
        # Injected lookup is test-only; ordinary production uses restricted SQL.
        lookup=source_db if source_db is not None else build_restricted_source(connect,source_dsn)
        devices,authorize=build_merchant_device_resolver(lookup,available)
        send=build_merchant_sender(config,**({"sender_factory":sender_factory} if sender_factory else {}))
        return {"status":"enabled",**run_notification_batch(repository,NotificationWorker(db,log=log),
            resolve=lambda cur,event:resolve_recipients(cur,event,devices),
            authorize_device=authorize,send=send,limit=limit)}
    # Inbox-only mode does not claim or cancel existing push jobs.
    stats={"status":"inbox_only","events":0,"inbox":0}
    for event in repository.pending(limit):
        stats["inbox"]+=repository.materialize(event,resolve_recipients=resolve_recipients)
        stats["events"]+=1
    return stats

def web_worker_enabled(config):
    return (config.get("LT_NOTIFICATION_WORKER_ENABLED")=="true"
            and config.get("LT_NOTIFICATION_WEB_LOOP_ENABLED")=="true")

async def web_worker_loop(config,*,log,run_once=run,sleep=asyncio.sleep,paused=lambda:False):
    """Single bounded batch at a time per web process, no keep-alive pings.
    Durable DB leases protect concurrent instances. A restart may interrupt
    a batch; the queue is recovered on the next run, not kept in memory.
    """
    if not web_worker_enabled(config):
        return
    preflight_pending=config.get('LT_NOTIFICATION_PREFLIGHT_ENABLED')=='true'
    while True:
        started=time.monotonic()
        try:
            if paused():
                log("notification_worker_tick","info",outcome="memory_pressure_skip")
            else:
                if preflight_pending:
                    preflight_pending=False
                    try:
                        from .platform_notification_preflight import run_preflight
                        diagnostic=await asyncio.to_thread(run_preflight,config)
                        log("notification_worker_preflight","info",**diagnostic)
                    except Exception as exc:
                        log("notification_worker_preflight","warning",outcome="failed",error_type=type(exc).__name__)
                result=await asyncio.to_thread(run_once,config,limit=3,log=log)
                log("notification_worker_tick","info",outcome=result.get("status","unknown"),
                    elapsed_ms=round((time.monotonic()-started)*1000),
                    **{k:int(result.get(k,0)) for k in ("events","inbox","sent","retry","failed","cancelled","lease_lost")})
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log("notification_worker_tick","warning",outcome="failed",error_type=type(exc).__name__)
        await sleep(60)

def main():
    print(json.dumps(run(os.environ)))
    return 0

if __name__=="__main__":
    raise SystemExit(main())
