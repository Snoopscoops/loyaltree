"""Bounded, feature-gated campaign maintenance. Never sends customer pushes."""
import os


def enabled():
    return os.getenv("LT_CAMPAIGN_EXPIRY_ENABLED") == "true"


def tick(db, log, *, batch_size=100):
    if not enabled():
        return {"outcome": "disabled"}
    try:
        result = db.rpc("campaign_expire_coupon_batch", {"p_limit": max(1,min(200,int(batch_size)))}).execute().data
        if not isinstance(result,dict):
            raise RuntimeError("Invalid expiry result")
        expired,skipped=int(result["expired"]),int(result["skipped"])
        if expired<0 or skipped<0 or expired+skipped>max(1,min(200,int(batch_size))):
            raise RuntimeError("Invalid expiry counters")
        queued=int(result["wallet_queued"])
        if not 0<=queued<=expired:
            raise RuntimeError("Invalid Wallet queue counter")
        stats={"outcome":"ok","expired":expired,"skipped":skipped,"queued":queued}
        log("campaign_expiry_tick","info",**stats)
        return stats
    except Exception as exc:
        stats={"outcome":"failed","error_type":type(exc).__name__}
        log("campaign_expiry_tick","warning",**stats)
        return stats


def daily_tick(db, log, *, batch_size=100, max_campaigns=10, after_id=0):
    """Keyset scan; SQL validates each occurrence against the database clock."""
    if os.getenv("LT_CAMPAIGN_DAILY_ENABLED") != "true":
        return {"outcome":"disabled","cursor":0}
    try:
        modes=["daily","weekly"]
        if os.getenv("LT_CAMPAIGN_ONCE_NOTICES_ENABLED") == "true":
            modes.append("once")
        rows=(db.table("campaigns").select("id")
              .in_("status",["active","scheduled"]).in_("scope",["nationwide","single_branch","selected_branches"])
              .in_("redemption_window->>mode",modes).gt("id",after_id)
              .order("id").limit(max(1,min(20,int(max_campaigns)))).execute().data)
        if not isinstance(rows,list):
            raise RuntimeError("Invalid campaign list")
        issued=queued=failures=0
        limit=max(1,min(200,int(batch_size)))
        for row in rows:
            try:
                result=db.rpc("campaign_issue_daily_batch",{"p_campaign_id":row["id"],"p_limit":limit}).execute().data
                n,q=int(result["issued"]),int(result["wallet_queued"])
                if not 0<=q<=n<=limit:
                    raise RuntimeError("Invalid daily counters")
                issued+=n
                queued+=q
            except Exception as exc:
                failures+=1
                log("campaign_daily_issue_failed","warning",campaign_id=row["id"],error_type=type(exc).__name__)
        stats={"outcome":"failed" if failures else "ok","issued":issued,"queued":queued,"failed":failures,"cursor":rows[-1]["id"] if rows else 0}
        log("campaign_daily_tick","warning" if failures else "info",**stats)
        return stats
    except Exception as exc:
        log("campaign_daily_tick","warning",outcome="failed",error_type=type(exc).__name__)
        return {"outcome":"failed","cursor":after_id}
