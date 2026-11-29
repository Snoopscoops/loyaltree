"""Branch-scoped staff activity for the tracked counter-order workflow."""
from collections import Counter
from datetime import datetime, timedelta, timezone
from fastapi import Header, HTTPException, Query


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
                "days": days, "limit": 200, "truncated": len(events) >= 200}
