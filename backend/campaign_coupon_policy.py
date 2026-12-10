"""Shared campaign schedule and checkout pricing policy.

A date range is inclusive; daily intervals are half-open, and an overnight
interval belongs to the day on which it starts. Philippine merchant time.
This module does not reserve, spend, or issue coupons.
"""
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from zoneinfo import ZoneInfo
import re
import os

MANILA = ZoneInfo("Asia/Manila")
HHMM = re.compile(r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
CENT = Decimal("0.01")


def normalize_window(raw):
    if raw is None:
        return {"mode": "all_day"}
    if not isinstance(raw, dict):
        raise ValueError("Invalid campaign hours.")
    mode = raw.get("mode", "all_day")
    if mode == "all_day":
        return {"mode": mode}
    if mode not in ("once", "daily", "weekly"):
        raise ValueError("Choose a supported campaign schedule.")
    if raw.get("full_day") is True:
        result = {"mode": mode, "full_day": True}
    else:
        start, end = raw.get("start_time"), raw.get("end_time")
        if not isinstance(start, str) or not isinstance(end, str) or not HHMM.fullmatch(start) or not HHMM.fullmatch(end) or start == end:
            raise ValueError("Choose two different valid times.")
        result = {"mode": mode, "start_time": start, "end_time": end}
    if mode == "weekly":
        days = raw.get("weekdays")
        if not isinstance(days, list) or not days or any(type(d) is not int or not 0 <= d <= 6 for d in days):
            raise ValueError("Select valid weekdays (Monday=0).")
        result["weekdays"] = sorted(set(days))
    return result


def campaign_window(start_date, end_date, raw=None, *, now=None):
    """Return upcoming/available/outside_hours/expired/invalid.

    For a one-time window the start is on the first date and the end is on
    the last date. For recurring windows the final overnight interval may
    end on the morning following the last eligible date.
    """
    try:
        first, last = date.fromisoformat(str(start_date)), date.fromisoformat(str(end_date))
        if last < first:
            raise ValueError("Reversed dates")
        spec = normalize_window(raw)
        instant = now or datetime.now(timezone.utc)
        if instant.tzinfo is None:
            raise ValueError("Timezone required")
        local = instant.astimezone(MANILA)
        day = local.date()
        if spec["mode"] == "all_day":
            return "upcoming" if day < first else "expired" if day > last else "available"
        if spec.get("full_day"):
            if day < first: return "upcoming"
            if day > last: return "expired"
            if spec["mode"] == "weekly" and day.weekday() not in spec["weekdays"]: return "outside_hours"
            return "available"
        begin = time.fromisoformat(spec["start_time"])
        finish = time.fromisoformat(spec["end_time"])
        start = datetime.combine(first, begin, MANILA)
        end = datetime.combine(last, finish, MANILA)
        if spec["mode"] == "once":
            if end < start and first == last:
                end += timedelta(days=1)
            if end <= start:
                return "invalid"
            return "upcoming" if local < start else "expired" if local >= end else "available"
        overnight = finish < begin
        if overnight:
            end += timedelta(days=1)
        if local < start:
            return "upcoming"
        if local >= end:
            return "expired"
        anchor = day - timedelta(days=1) if overnight and local.time() < finish else day
        if not first <= anchor <= last:
            return "outside_hours"
        if spec["mode"] == "weekly" and anchor.weekday() not in spec["weekdays"]:
            return "outside_hours"
        clock = local.time()
        inside = (clock >= begin or clock < finish) if overnight else begin <= clock < finish
        return "available" if inside else "outside_hours"
    except (ValueError, TypeError, OverflowError):
        return "invalid"


def campaign_discount(issue, gross_amount, *, scoped_amount=None):
    """Calculate fixed/percent discount using canonical, server-priced amounts.

    Product-restricted coupons need a verified structured eligible subtotal.
    Text terms cannot be silently interpreted as a whole-cart discount.
    """
    def money(v):
        try:
            x = Decimal(str(v))
            if x.is_finite() and 0 <= x <= Decimal("1000000000") and x == x.quantize(CENT):
                return x.quantize(CENT)
        except (InvalidOperation, ValueError, TypeError):
            pass
        raise ValueError("Invalid amount")
    gross = money(gross_amount)
    minimum = money(issue.get("min_redemption_spend") or 0)
    if gross <= 0 or gross < minimum:
        raise ValueError("Minimum purchase not met")
    if str(issue.get("applicable_product_text") or "").strip() and scoped_amount is None:
        raise ValueError("Product eligibility requires verification")
    eligible = gross if scoped_amount is None else money(scoped_amount)
    if not 0 < eligible <= gross:
        raise ValueError("No eligible purchase")
    value = money(issue.get("reward_value"))
    kind = issue.get("reward_type")
    if value <= 0:
        raise ValueError("Invalid discount")
    if kind == "percent_discount" and value <= 100:
        discount = (eligible * value / 100).quantize(CENT, rounding=ROUND_HALF_UP)
    elif kind == "fixed_discount":
        discount = min(value, eligible)
    else:
        raise ValueError("This reward requires a separate fulfillment rule")
    if discount <= 0:
        raise ValueError("No discount")
    return {"gross": gross, "discount": discount, "total": gross - discount}


def menu_campaign_coupons(db, business_id, customer_id, *, now=None):
    """Read-only list for the authenticated card's own issued coupons.

    Never expose another merchant's coupon or make a coupon selectable
    before the transactional checkout reservation is installed.
    """
    instant = now or datetime.now(timezone.utc)
    oldest = (instant.astimezone(MANILA).date() - timedelta(days=1)).isoformat()
    issues = (db.table("campaign_coupon_issues").select("*")
              .eq("business_id", business_id).eq("customer_id", customer_id)
              .eq("status", "issued").gte("expires_at", oldest)
              .order("issued_at").limit(100).execute().data or [])
    ids = list(dict.fromkeys(str(i["coupon_public_id"]) for i in issues if i.get("coupon_public_id")))
    if not ids:
        return []
    coupons = (db.table("coupons").select("public_id,reward_text,status")
               .eq("business_id", business_id).eq("customer_id", customer_id)
               .eq("status", "active").in_("public_id", ids).execute().data or [])
    by_id = {str(c["public_id"]): c for c in coupons}
    result = []
    for issue in issues:
        key = str(issue.get("coupon_public_id") or "")
        coupon = by_id.get(key)
        if not coupon:
            continue
        window = issue.get("redemption_window")
        state = campaign_window(issue.get("starts_at"), issue.get("expires_at"), window, now=instant)
        if state in ("invalid", "expired"):
            continue
        spec = normalize_window(window)
        details = [f"Valid {issue['starts_at']} to {issue['expires_at']}"]
        if spec["mode"] != "all_day" and not spec.get("full_day"):
            details.append(f"{spec['start_time']}–{spec['end_time']} PHT")
        if state != "available":
            details.append("Not yet available" if state == "upcoming" else "Outside promo hours")
        selectable = (os.getenv("LT_CAMPAIGN_CHECKOUT_ENABLED") == "true" and state == "available"
                      and issue.get("reward_type") in ("percent_discount", "fixed_discount")
                      and not str(issue.get("applicable_product_text") or "").strip())
        result.append({"kind": "campaign_coupon" if selectable else "coupon", "id": key, "name": str(coupon.get("reward_text") or "Campaign coupon")[:140],
                       "detail": " · ".join(details), "available": state == "available",
                       "selectable": selectable, "campaign_coupon": True, "availability": state})
    return result
