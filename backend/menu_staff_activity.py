"""Staff-only digital menu order timelines and transactional legacy transitions."""
from fastapi import Header, HTTPException
try:
    from .menu_order_access import check_order_branch
    from .menu_order_adjustment_routes import counter_order_actor, read_counter_order
except ImportError:
    from menu_order_access import check_order_branch
    from menu_order_adjustment_routes import counter_order_actor, read_counter_order


def legacy_staff_transition(db, business, scope, order, target):
    response = db.rpc("menu_staff_legacy_transition", {
        "p_business_id": business["id"], "p_branch": order.get("branch_public_id"),
        "p_order_public_id": order["public_id"], "p_target": target,
        "p_actor": counter_order_actor(scope),
    }).execute()
    if not isinstance(response.data, dict) or response.data.get("public_id") != order["public_id"]:
        raise RuntimeError("Order transition not confirmed")
    return response.data


def register_staff_activity_routes(app, *, db, operator):
    @app.get("/api/v1/business/{public_id}/menu-orders/{order_public_id}/activity")
    def activity(public_id: str, order_public_id: str, authorization: str = Header(default="")):
        business, scope = operator(public_id, authorization)
        order = read_counter_order(db, business, scope, order_public_id)
        bid = business["id"]
        try:
            current = (db.table("menu_order_staff_activity")
                .select("action,actor_role,staff_id,actor_name,occurred_at,previous_status,resulting_status")
                .eq("business_id", bid).eq("order_public_id", order_public_id)
                .order("occurred_at").order("id").limit(501).execute().data or [])
            historical = (db.table("menu_counter_order_adjustments")
                .select("operation,actor,created_at").eq("business_id", bid)
                .eq("order_public_id", order_public_id).order("created_at")
                .limit(501).execute().data or [])
            ids = set()
            for event in historical:
                actor = event.get("actor") or ""
                role, _, identifier = actor.partition(":")
                if role in ("manager", "cashier") and identifier.isdigit():
                    ids.add(int(identifier))
            names = {}
            if ids:
                staff = (db.table("staff").select("id,name").eq("business_id", bid)
                         .in_("id", sorted(ids)).execute().data or [])
                names = {r["id"]: r.get("name") for r in staff}
        except Exception as exc:
            raise HTTPException(503, "Order activity is temporarily unavailable") from exc
        events = [{"action": "received", "actor_role": "customer",
                   "actor_name": None, "occurred_at": order.get("created_at"),
                   "identity_source": "order_creation"}]
        events.extend({**e, "identity_source": "recorded_at_action"} for e in current[:500])
        for e in historical[:500]:
            role, _, identifier = (e.get("actor") or "").partition(":")
            staff_id = int(identifier) if role in ("manager", "cashier") and identifier.isdigit() else None
            name = names.get(staff_id) if staff_id is not None else ("Owner" if role == "owner" else None)
            events.append({"action": e.get("operation"), "actor_role": role if role in ("owner","manager","cashier","customer","system") else "unknown",
                           "staff_id": staff_id, "actor_name": name, "occurred_at": e.get("created_at"),
                           "identity_source": "current_staff_directory" if staff_id is not None else "legacy_actor"})
        events.sort(key=lambda e: str(e.get("occurred_at") or ""))
        return {"order_public_id": order_public_id, "events": events,
                "truncated": len(current)>500 or len(historical)>500,
                "historical_coverage": "Only recorded actions are shown."}
