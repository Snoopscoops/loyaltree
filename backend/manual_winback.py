"""Explicit owner approval only. Transport is called after the coupon commits."""
import os
import re
from concurrent.futures import ThreadPoolExecutor
from fastapi import BackgroundTasks, Body, Header, HTTPException

_BATCH = re.compile(r"[a-f0-9]{32}\Z")


def manual_issuance_enabled():
    # Separate rollout gate; never modify the scheduler's release hold.
    return os.getenv("MANUAL_WINBACK_COUPONS_ENABLED") == "true"


def terms(payload, approved=False):
    kind = payload.get("reward_kind")
    if kind not in ("percent_discount", "free_item"):
        raise HTTPException(400, "Choose a percentage discount or free item.")
    reward_field = "discount_percent" if kind == "percent_discount" else "free_item"
    fields = {"reward_kind", reward_field, "validity_days", "inactivity_days"}
    if set(payload) != (fields | ({"approval"} if approved else set())):
        raise HTTPException(400, "Provide one reward, coupon terms and, for issuance, a preview approval.")
    for key, low, high in [("validity_days", 1, 30), ("inactivity_days", 7, 365)]:
        if type(payload[key]) is not int or not low <= payload[key] <= high:
            raise HTTPException(400, f"Invalid {key}.")
    percent = payload.get("discount_percent")
    item = payload.get("free_item")
    if kind == "percent_discount" and (type(percent) is not int or not 1 <= percent <= 100):
        raise HTTPException(400, "Enter a discount from 1% to 100%.")
    if kind == "free_item":
        if not isinstance(item, str) or not 2 <= len(item.strip()) <= 80 or any(
                not character.isprintable() or character in "<>" for character in item.strip()):
            raise HTTPException(400, "Enter the exact item name (2–80 characters).")
        item = item.strip()
    if approved and (not isinstance(payload["approval"], str) or not _BATCH.fullmatch(payload["approval"])):
        raise HTTPException(400, "Preview recipients before approving.")
    return {"p_percent": percent, "p_validity": payload["validity_days"],
            "p_inactivity": payload["inactivity_days"], "p_reward_kind": kind,
            "p_item": item, "p_approval": payload.get("approval")}


def process_notifications(db, business, batch, notify, today):
    """Claim each queued job once. Never automatically retry an ambiguous send."""
    table = "winback_coupon_notifications"
    business_id = business["id"]
    try:
        items = db.table(table).select("*").eq("business_id", business_id).eq(
            "batch_key", batch).eq("status", "queued").limit(25).execute().data or []
    except Exception:
        return

    def one(row):
        coupon_id = row["coupon_public_id"]
        def job():
            return db.table(table)
        try:
            claimed = job().update({"status": "processing"}).eq("business_id", business_id).eq(
                "coupon_public_id", coupon_id).eq("status", "queued").execute().data or []
            if not claimed:
                return
        except Exception:
            return
        outcome = "failed"
        try:
            customer_id = row["customer_id"]
            customer = (db.table("customers").select("public_id,email").eq("business_id", business_id)
                        .eq("id", customer_id).limit(1).execute().data or [{}])[0]
            consent = (db.table("churn_marketing_consent").select("allowed,verified_email,notice_version")
                       .eq("business_id", business_id).eq("customer_id", customer_id)
                       .limit(1).execute().data or [{}])[0]
            coupon = (db.table("coupons").select("status").eq("business_id", business_id)
                      .eq("customer_id", customer_id).eq("public_id", coupon_id)
                      .limit(1).execute().data or [{}])[0]
            email = str(customer.get("email") or "").strip().lower()
            if (not email or not customer.get("public_id") or consent.get("allowed") is not True
                    or consent.get("notice_version") != "winback-v1" or consent.get("verified_email") != email
                    or coupon.get("status") != "active" or str(row["expires_at"]) < today().isoformat()):
                outcome = "skipped"
            else:
                result = notify(business, customer, row)
                if result in ("submitted", "skipped"):
                    outcome = result
        except Exception:
            pass
        try:
            job().update({"status": outcome}).eq("business_id", business_id).eq(
                "coupon_public_id", coupon_id).eq("status", "processing").execute()
        except Exception:
            pass  # Dashboard treats unresolved submissions as unconfirmed.

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(one, items))


def resume_queued_notifications(db, notify, today):
    """Recover queued jobs across all supported plans without issuing new coupons."""
    if not manual_issuance_enabled():
        return
    try:
        rows = (db.table("winback_coupon_notifications")
                .select("business_id,batch_key,businesses!inner(id,name,status,plan)")
                .eq("status", "queued").gte("expires_at", today().isoformat())
                .eq("businesses.status", "ACTIVE")
                .in_("businesses.plan", ["starter", "growth", "pro"])
                .order("created_at").limit(25).execute().data or [])
    except Exception:
        return
    batches = {(row["business_id"], row["batch_key"]): row["businesses"] for row in rows}
    for (_, batch), business in batches.items():
        process_notifications(db, business, batch, notify, today)


def register_manual_winback(app, *, db, business_for, notify, today):
    path = "/api/v1/business/{public_id}/winback-coupons"

    def run(business, values):
        try:
            result = db.rpc("churn_manual_coupon_batch", {
                "p_business_id": business["id"], **values}).execute().data
            if not isinstance(result, dict):
                raise ValueError("Malformed result")
            return result
        except Exception as exc:
            raise HTTPException(503, "Win-Back coupons are unavailable. Check campaign history before retrying approval.") from exc

    @app.post(path + "/preview")
    def preview(public_id: str, payload: dict = Body(...), authorization: str = Header(default="")):
        business = business_for(public_id, authorization)
        result = run(business, terms(payload))
        if result.get("status") != "preview":
            raise HTTPException(403, "Win-Back coupons require an active Starter, Growth, or Pro plan.")
        return {**result, "issuance_ready": manual_issuance_enabled()}

    @app.post(path + "/approve")
    def approve(public_id: str, background_tasks: BackgroundTasks, payload: dict = Body(...),
                authorization: str = Header(default="")):
        business = business_for(public_id, authorization)
        values = terms(payload, approved=True)
        if not manual_issuance_enabled():
            raise HTTPException(409, "Live Win-Back coupon issuance is not enabled.")
        result = run(business, values)
        if result.get("status") == "stale":
            raise HTTPException(409, "The recipient list or coupon date changed. Preview again before approving.")
        if result.get("status") != "processed":
            raise HTTPException(403, "Win-Back coupons require an active Starter, Growth, or Pro plan.")
        if result["issued"]:
            background_tasks.add_task(process_notifications, db, business, result["batch_id"], notify, today)
        return result

    @app.get(path + "/batches/{batch_id}")
    def receipt(public_id: str, batch_id: str, authorization: str = Header(default="")):
        business = business_for(public_id, authorization)
        if not _BATCH.fullmatch(batch_id):
            raise HTTPException(404, "Batch not found.")
        try:
            rows = (db.table("winback_coupon_notifications").select("status")
                    .eq("business_id", business["id"]).eq("batch_key", batch_id).limit(25).execute().data or [])
        except Exception as exc:
            raise HTTPException(503, "Notification status is unavailable.") from exc
        if not rows:
            raise HTTPException(404, "Batch not found.")
        return {"issued": len(rows), **{state: sum(r["status"] == state for r in rows)
                for state in ("queued", "processing", "submitted", "failed", "skipped")}}
