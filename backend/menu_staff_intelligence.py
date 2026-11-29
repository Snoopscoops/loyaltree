"""Branch-scoped staff activity for the tracked counter-order workflow."""
from collections import Counter
from datetime import datetime, timedelta, timezone
from fastapi import Header, HTTPException, Query


def activity_metrics(events):
    """Summarize observed events only; never impute missing durations."""
    accounts = {}
    orders = {}
    def parse(value):
        try:
            stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return stamp if stamp.tzinfo else None
        except (AttributeError, TypeError, ValueError):
            return None
    for event in events:
        actor = event.get("actor")
        operation = event.get("operation")
        if actor:
            row = accounts.setdefault(actor, {"actor": actor, "name": event.get("staff_name") or actor,
                                               "actions": 0, "completed": 0})
            row["actions"] += 1
            row["completed"] += int(operation == "completed")
        stamp = parse(event.get("created_at"))
        order = event.get("order_public_id")
        if stamp and order and operation in ("preparing", "ready", "completed"):
            stages = orders.setdefault(order, {})
            stages[operation] = min(stamp, stages.get(operation, stamp))
    def duration(target):
        seconds = [(row[target] - row["preparing"]).total_seconds()
                   for row in orders.values()
                   if target in row and "preparing" in row and row[target] >= row["preparing"]]
        return {"sample_size": len(seconds),
                "average_seconds": round(sum(seconds) / len(seconds), 1) if seconds else None}
    return {"preparation": duration("ready"), "completion": duration("completed"),
            "accounts": sorted(accounts.values(), key=lambda row: (-row["completed"], -row["actions"], row["actor"]))}


def register_menu_staff_intelligence(app, *, db, operator):
    @app.get("/api/v1/business/{public_id}/menu-orders/staff-intelligence")
    def staff_intelligence(public_id: str, days: int = Query(7, ge=1, le=90),
                           branch: str = "", authorization: str = Header(default="")):
        business, scope = operator(public_id, authorization, allow=("owner", "manager"))
        locked = scope.get("branch") or ""
        if locked and branch and branch != locked:
            raise HTTPException(403, "You can only see your own branch.")
        branch = locked or branch
        since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        try:
            # Scope at the database before limiting, so another branch cannot
            # crowd out the requested branch or leak its order metadata.
            args = {"p_business_id": business["id"], "p_branch": branch or None,
                    "p_since": since}
            events = db.rpc("menu_staff_activity_read", args).execute().data or []
        except Exception as exc:
            raise HTTPException(503, "Staff activity is temporarily unavailable.") from exc
        totals = Counter()
        for event in events:
            totals[event["operation"]] += 1
        return {"events": events, "recent_action_counts": dict(totals),
                "metrics": activity_metrics(events), "days": days, "limit": 200, "truncated": len(events) >= 200}
