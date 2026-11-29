"""Pure category eligibility calculation for canonical, settled order lines.

This module does not change existing awards until explicitly wired to the
settlement and program configuration paths.
"""
from decimal import Decimal, InvalidOperation


def normalize_rule(rule, known_categories):
    """Validate an owner-provided rule against tenant-owned category IDs."""
    if not isinstance(rule, dict) or rule.get("mode") not in ("all", "selected"):
        raise ValueError("Invalid earning mode")
    ids = rule.get("category_ids", [])
    if not isinstance(ids, list) or any(not isinstance(x, str) or not x for x in ids):
        raise ValueError("Invalid categories")
    if not set(ids).issubset(set(known_categories)):
        raise ValueError("Unknown category")
    return {"mode": rule["mode"], "category_ids": sorted(set(ids)) if rule["mode"] == "selected" else []}


def eligible_spending(lines, rule, settled_total):
    """Return eligible net amount for one reward type.

    Caller must supply server-priced, non-voided lines for the entire settled
    bill, with category_public_id and net_line_total captured authoritatively.
    Missing classification in selected mode never qualifies. No proportional
    discount guessing: require allocated net amounts.
    """
    total = Decimal(str(settled_total))
    if not total.is_finite() or total < 0:
        raise ValueError("Invalid settled total")
    if rule is None or rule.get("mode") == "all":
        return total
    if rule.get("mode") != "selected":
        raise ValueError("Invalid earning mode")
    ids = set(rule.get("category_ids", []))
    amount = Decimal("0")
    for line in lines:
        if line.get("voided") or line.get("is_reward"):
            continue
        if line.get("category_public_id") not in ids:
            continue
        try:
            net = Decimal(str(line["net_line_total"]))
        except (KeyError, InvalidOperation, TypeError, ValueError) as exc:
            raise ValueError("Missing canonical net amount") from exc
        if not net.is_finite() or net < 0:
            raise ValueError("Invalid net line amount")
        amount += net
    if amount > total:
        raise ValueError("Eligible amount exceeds settled total")
    return amount


def register_category_earning_routes(app, *, db, owner_business):
    from fastapi import Body, Header, HTTPException

    def categories(business_id):
        rows = (db.table("order_ahead_categories").select("public_id,name")
                .eq("business_id", business_id).execute().data or [])
        return [{"public_id": str(r["public_id"]), "name": r.get("name") or "Category"}
                for r in rows if r.get("public_id")]

    @app.get("/api/v1/business/{public_id}/menu-category-earning")
    def read_rules(public_id: str, authorization: str = Header(default="")):
        business = owner_business(public_id, authorization)
        try:
            rows = (db.table("menu_category_earning_rules").select("stamps,points")
                    .eq("business_id", business["id"]).limit(1).execute().data or [])
            default = {"mode": "all", "category_ids": []}
            return {"rules": rows[0] if rows else {"stamps": default, "points": default},
                    "categories": categories(business["id"])}
        except Exception as exc:
            raise HTTPException(503, "Category earning settings unavailable") from exc

    @app.put("/api/v1/business/{public_id}/menu-category-earning")
    def write_rules(public_id: str, payload: dict = Body(...), authorization: str = Header(default="")):
        business = owner_business(public_id, authorization)
        # Do not expose active rule writes before the settlement engine is wired.
        raise HTTPException(503, "Category earning configuration is not enabled yet")
