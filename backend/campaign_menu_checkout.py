"""Gated cash-menu coupon quotes. No provider/payment calls."""
import os
import hashlib
import json
from fastapi import HTTPException
try:
    from .campaign_coupon_policy import campaign_window,campaign_discount
except ImportError:
    from campaign_coupon_policy import campaign_window,campaign_discount


def enabled():
    return os.getenv("LT_CAMPAIGN_CHECKOUT_ENABLED") == "true"


def is_coupon(selection):
    return isinstance(selection,dict) and selection.get("kind")=="campaign_coupon"


def _rows(query):
    return query.execute().data or []


def quote(db,business,customer,selection,branch,items,total):
    if not enabled():
        raise HTTPException(409,"Campaign coupon checkout is not available yet.")
    key=str(selection.get("id") or "")
    if not key or len(key)>100 or not customer or str(customer.get("business_id"))!=str(business["id"]):
        raise HTTPException(409,"Reconnect your card and choose a coupon.")
    bid,cid=business["id"],customer["id"]
    try:
        c=_rows(db.table("coupons").select("*").eq("business_id",bid).eq("customer_id",cid).eq("public_id",key).eq("status","active").eq("source","campaign").limit(1))
        i=_rows(db.table("campaign_coupon_issues").select("*").eq("business_id",bid).eq("customer_id",cid).eq("coupon_public_id",key).eq("status","issued").limit(1))
        if not c or not i:
            raise HTTPException(409,"Coupon is no longer available.")
        c,i=c[0],i[0]
        ca=_rows(db.table("campaigns").select("*").eq("business_id",bid).eq("id",i["campaign_id"]).limit(1))
        br=_rows(db.table("branches").select("id,is_active").eq("business_id",bid).eq("public_id",branch).limit(1))
        if not ca or ca[0].get("status") in ("draft","paused") or ca[0].get("automation_kind")=="winback" or not br or br[0].get("is_active") is False:
            raise HTTPException(409,"Coupon or branch unavailable.")
        if ca[0].get("scope")!="nationwide" and not _rows(db.table("campaign_branches").select("branch_id").eq("campaign_id",i["campaign_id"]).eq("branch_id",br[0]["id"]).limit(1)):
            raise HTTPException(409,"Coupon is not valid at this branch.")
        if campaign_window(i.get("starts_at"),i.get("expires_at"),i.get("redemption_window"))!="available":
            raise HTTPException(409,"Coupon is outside its redemption hours.")
        if c.get("starts_at")!=i.get("starts_at") or c.get("expires_at")!=i.get("expires_at"):
            raise HTTPException(409,"Coupon validity mismatch.")
        if _rows(db.table("menu_campaign_coupon_holds").select("order_public_id").eq("coupon_id",c["id"]).eq("status","held").limit(1)):
            raise HTTPException(409,"Coupon already reserved.")
        if float(c.get("min_purchase_amount") or 0)>float(total):
            raise HTTPException(409,"Minimum purchase not met.")
        amounts=campaign_discount(i,total)
        result={k:float(v) for k,v in amounts.items()}
        canonical=[{k:v for k,v in line.items() if k!="line_id"} for line in items]
        token=hashlib.sha256(json.dumps({"business":bid,"customer":cid,"coupon":key,"branch":branch,"items":canonical,"amounts":result},sort_keys=True,separators=(",",":"),default=str).encode()).hexdigest()
        return {**result,"mode":i["reward_type"],"quote_token":token,"name":str(c.get("reward_text") or "Campaign coupon")[:120]}
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(409,str(exc)) from exc
    except Exception as exc:
        raise HTTPException(503,"Coupon eligibility could not be verified.") from exc


def require_quote(result,provided):
    if not provided or provided!=result["quote_token"]:
        raise HTTPException(409,"Coupon quote changed. Refresh and confirm the total.")


def place(db,business,customer,row,selection,quoted):
    saved=db.rpc("menu_place_campaign_coupon_order",{
        "p_business_id":business["id"],"p_customer_id":customer["id"],"p_order":row,
        "p_coupon_public_id":selection["id"],"p_expected_total":quoted["total"]
    }).execute().data
    if not isinstance(saved,dict) or not saved.get("public_id") or saved.get("checkout_reward_kind")!="coupon":
        raise RuntimeError("Coupon order was not confirmed.")
    return saved
