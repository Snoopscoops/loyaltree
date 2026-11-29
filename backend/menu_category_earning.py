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
            import os
            return {"rules": rows[0] if rows else {"stamps": default, "points": default},
                    "categories": categories(business["id"]),
                    "configuration_enabled": os.getenv("MENU_CATEGORY_EARNING_ENABLED", "").strip().lower() == "true"}
        except Exception as exc:
            raise HTTPException(503, "Category earning settings unavailable") from exc

    @app.put("/api/v1/business/{public_id}/menu-category-earning")
    def write_rules(public_id: str, payload: dict = Body(...), authorization: str = Header(default="")):
        business = owner_business(public_id, authorization)
        # Explicit release gate: leave off until both migrations and end-to-end
        # settlement tests are verified. Reads do not require this flag.
        import os
        from datetime import datetime, timezone
        if os.getenv("MENU_CATEGORY_EARNING_ENABLED", "").strip().lower() != "true":
            raise HTTPException(503, "Category earning configuration is not enabled yet")
        if set(payload) != {"stamps", "points"}:
            raise HTTPException(422, "Both stamp and point rules are required")
        try:
            known = [c["public_id"] for c in categories(business["id"])]
            rules = {k: normalize_rule(payload[k], known) for k in ("stamps", "points")}
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except Exception as exc:
            raise HTTPException(503, "Could not validate categories") from exc
        try:
            row = {"business_id": business["id"], **rules,
                   "updated_at": datetime.now(timezone.utc).isoformat()}
            db.table("menu_category_earning_rules").upsert(row, on_conflict="business_id").execute()
            return {"rules": rules}
        except Exception as exc:
            raise HTTPException(503, "Could not save earning rules") from exc


def settled_earning_amounts(order, total, *, points_on, stamps_on):
    """Use immutable completion-time rule snapshots, never today's settings.

    Historical orders have no snapshot and retain their original earning rules.
    Selected mode requires a complete canonical settled line payload. The
    current cash-only checkout has no monetary discount allocation: line_total
    is the net paid amount and the sum must match the finalized bill.
    """
    rules = order.get("earning_rules_snapshot")
    if rules is None:
        return total, stamps_on
    if not isinstance(rules, dict) or any(
        not isinstance(rules.get(k), dict) or rules[k].get("mode") not in ("all", "selected")
        or not isinstance(rules[k].get("category_ids"), list) for k in ("points", "stamps")
    ):
        raise ValueError("Invalid earning rule snapshot")
    selected = ((points_on and rules["points"]["mode"] == "selected")
                or (stamps_on and rules["stamps"]["mode"] == "selected"))
    if not selected:
        return total, stamps_on
    if order.get("payment_method") != "cash":
        raise ValueError("Selected categories require supported cash settlement")
    if order.get("batch_a_stock_tracked") and not order.get("checkout_reward_kind"):
        lines = order.get("_settled_lines")
    else:
        lines = order.get("items")
    if not isinstance(lines, list) or not lines:
        raise ValueError("Canonical settled lines unavailable")
    canonical = []
    subtotal = Decimal("0")
    for line in lines:
        if not isinstance(line, dict):
            raise ValueError("Invalid settled line")
        if line.get("voided"):
            continue
        try:
            net = Decimal(str(line["line_total"]))
        except (KeyError, InvalidOperation, TypeError, ValueError) as exc:
            raise ValueError("Invalid settled line amount") from exc
        if not net.is_finite() or net < 0:
            raise ValueError("Invalid settled line amount")
        subtotal += net
        canonical.append({**line, "net_line_total": net})
    if subtotal != Decimal(str(total)):
        raise ValueError("Settled lines do not reconcile to bill")
    points_total = eligible_spending(canonical, rules["points"], total) if points_on else Decimal("0")
    stamp_eligible = stamps_on and (rules["stamps"]["mode"] == "all" or eligible_spending(canonical, rules["stamps"], total) > 0)
    return float(points_total), stamp_eligible
