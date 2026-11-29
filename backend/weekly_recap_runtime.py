"""Explicit worker entrypoint. Never run inside web server startup.
External scheduler must invoke main only after approved role and configuration setup.
"""
import os,json
from .weekly_recap_scheduler import configured_tick
from .weekly_recap_source import build_order_source
from .weekly_recap_publisher import RecapPublisher
from .platform_feature_repository import FeatureRepository

def run(config,*,db=None,connect=None,now=None):
    if config.get("LT_RECAP_SCHEDULER_ENABLED")!="true":
        return {"status":"disabled","results":[]}
    if config.get("LT_READY_WEEKLY_RECAPS")!="true":raise RuntimeError("Recap release gate closed")
    keys=("LT_RECAP_DATABASE_DSN","LT_MODULES_DATABASE_DSN","LT_RECAP_SOURCE_URL","LT_RECAP_SOURCE_KEY")
    if any(not config.get(k) for k in keys):raise RuntimeError("Recap worker configuration incomplete")
    if config["LT_RECAP_DATABASE_DSN"]==config["LT_MODULES_DATABASE_DSN"]:raise RuntimeError("Separate publisher connection required")
    if connect is None:
        import psycopg2
        connect=psycopg2.connect
    if db is None:
        from supabase import create_client
        db=create_client(config["LT_RECAP_SOURCE_URL"],config["LT_RECAP_SOURCE_KEY"])
    def write():return connect(config["LT_RECAP_DATABASE_DSN"],connect_timeout=5)
    def read():return connect(config["LT_MODULES_DATABASE_DSN"],connect_timeout=5)
    publisher=RecapPublisher(write)
    features=FeatureRepository(read)
    # Refund/enrollment sources have not been reconciled. Preserve availability
    # markers, never substitute zero. No email or push delivery requested here;
    # the atomic publication event will feed the authenticated inbox.
    source=build_order_source(db,refund_lookup=lambda row:None,
        recipient_lookup=lambda *_:(),allow_unknown_revenue=True)
    def enabled(business,branch):
        return features.effective("weekly_recaps","merchant",business,ready=True)
    def published(business,branch,week):
        with publisher.transaction() as cur:
            cur.execute("SELECT 1 FROM public.lt_weekly_recaps WHERE business_id=%s AND branch_key=%s AND week_start=%s LIMIT 1",(business,branch,week))
            return cur.fetchone() is not None
    return configured_tick(config=config,source=source,publisher=publisher,is_enabled=enabled,is_published=published,now=now)

def main():
    result=run(os.environ)
    # Only aggregate counts, not tenant identities, credentials or revenue.
    from collections import Counter
    print(json.dumps({"status":result["status"],"counts":dict(Counter(r["status"] for r in result["results"]))}))
    return 1 if result["status"]=="retry_required" else 0

if __name__=="__main__":
    raise SystemExit(main())
