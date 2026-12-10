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
