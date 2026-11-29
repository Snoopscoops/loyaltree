"""Branch-scoped staff activity for the tracked counter-order workflow."""
from collections import Counter
from datetime import datetime, timedelta, timezone
from fastapi import Header, HTTPException, Query


def activity_metrics(events):
    """Summarize observed events only; never impute missing durations."""
    accounts = {}
    orders = {}
    account_orders = {}
    account_stages = {}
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
            if operation:
                counts = row.setdefault("action_counts", {})
                counts[operation] = counts.get(operation, 0) + 1
            if event.get("order_public_id"):
                account_orders.setdefault(actor, set()).add(event["order_public_id"])
        stamp = parse(event.get("created_at"))
        order = event.get("order_public_id")
        if stamp and order and operation in ("preparing", "ready", "completed"):
            stages = orders.setdefault(order, {})
            stages[operation] = min(stamp, stages.get(operation, stamp))
            if actor:
                account_stages.setdefault(order, {}).setdefault(operation, []).append((stamp, actor))
    def duration(target):
        seconds = [(row[target] - row["preparing"]).total_seconds()
                   for row in orders.values()
                   if target in row and "preparing" in row and row[target] >= row["preparing"]]
        return {"sample_size": len(seconds),
                "average_seconds": round(sum(seconds) / len(seconds), 1) if seconds else None}
    # Credit elapsed time only when the earliest recorded start and target
    # belong unambiguously to the same account. Shared workflows remain team metrics.
    samples = {}
    for order, stages in account_stages.items():
        for target in ("ready", "completed"):
            if "preparing" not in stages or target not in stages:
                continue
            start = min(t for t, _ in stages["preparing"])
            finish = min(t for t, _ in stages[target])
            if finish < start:
                continue
            starters = {a for t, a in stages["preparing"] if t == start}
            finishers = {a for t, a in stages[target] if t == finish}
            if len(starters) == 1 and starters == finishers:
                actor = next(iter(starters))
                samples.setdefault((actor, target), []).append((finish - start).total_seconds())
    for actor, row in accounts.items():
        row["distinct_orders"] = len(account_orders.get(actor, ()))
        for target, field in (("ready", "same_account_preparation"), ("completed", "same_account_completion")):
            values = samples.get((actor, target), [])
            row[field] = {"sample_size": len(values),
                          "average_seconds": round(sum(values) / len(values), 1) if values else None}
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

    @app.get("/api/v1/business/{public_id}/menu-orders/{order_public_id}/staff-activity")
    def order_staff_activity(public_id: str, order_public_id: str,
                             authorization: str = Header(default="")):
        business, scope = operator(public_id, authorization, allow=("owner", "manager"))
        business_id = business["id"]
        try:
            query = db.table("menu_counter_orders").select("public_id,branch_public_id").eq(
                "business_id", business_id).eq("public_id", order_public_id)
            if scope.get("branch"):
                query = query.eq("branch_public_id", scope["branch"])
            orders = query.limit(1).execute().data or []
            if not orders:
                raise HTTPException(404, "Order not found")
            events = db.table("menu_counter_order_adjustments").select(
                "operation,actor,created_at").eq("business_id", business_id).eq(
                "order_public_id", order_public_id).order("created_at", desc=True).limit(201).execute().data or []
            staff_ids = {e["actor"].split(":", 1)[1] for e in events
                         if isinstance(e.get("actor"), str) and ":" in e["actor"]
                         and e["actor"].split(":", 1)[1].isdigit()}
            names = {}
            if staff_ids:
                rows = db.table("staff").select("id,name").eq("business_id", business_id).in_(
                    "id", sorted(staff_ids)).execute().data or []
                names = {str(row["id"]): row.get("name") for row in rows}
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(503, "Order staff activity is temporarily unavailable.") from exc
        result = []
        for event in events[:200]:
            actor = event.get("actor") or ""
            role = actor.split(":", 1)[0]
            name = "Owner" if actor == "owner" else names.get(actor.partition(":")[2])
            result.append({"operation": event["operation"], "role": role,
                           "staff_name": name or "Unidentified operator",
                           "created_at": event["created_at"]})
        return {"events": result, "truncated": len(events) > 200}


    @app.get("/api/v1/business/{public_id}/staff-shifts/me")
    def own_shift(public_id: str, authorization: str = Header(default="")):
        business, scope = operator(public_id, authorization, allow=("manager", "cashier"), need_branch=False)
        try:
            rows = db.table("menu_staff_shifts").select("*").eq("business_id", business["id"]).eq(
                "staff_id", scope["staff_id"]).is_("clock_out", "null").limit(1).execute().data or []
        except Exception as exc:
            raise HTTPException(503, "Shift status is temporarily unavailable.") from exc
        return {"active_shift": rows[0] if rows else None, "assigned_branch": scope.get("branch") or ""}

    @app.post("/api/v1/business/{public_id}/staff-shifts/clock")
    def clock_shift(public_id: str, payload: dict, authorization: str = Header(default="")):
        from uuid import UUID
        business, scope = operator(public_id, authorization, allow=("manager", "cashier"), need_branch=False)
        action = payload.get("action")
        branch = scope.get("branch") or ""
        shift_id = None
        if action == "in":
            if not branch:
                raise HTTPException(403, "Ask the owner to assign your branch before clocking in.")
        elif action == "out":
            try:
                shift_id = str(UUID(str(payload.get("shift_id"))))
            except (TypeError, ValueError):
                raise HTTPException(400, "A valid active shift ID is required.")
        else:
            raise HTTPException(400, "Choose clock in or clock out.")
        try:
            result = db.rpc("menu_staff_shift_clock", {
                "p_business_id": business["id"], "p_staff_id": scope["staff_id"],
                "p_name": scope.get("name") or "", "p_role": scope["role"],
                "p_branch": branch, "p_action": action, "p_shift_id": shift_id
            }).execute().data
        except Exception as exc:
            code = getattr(exc, "code", "")
            if code in ("23514", "23505"):
                raise HTTPException(409, "An incompatible active shift exists.") from exc
            if code == "P0002":
                raise HTTPException(404, "Shift not found.") from exc
            raise HTTPException(503, "Shift update could not be confirmed.") from exc
        if not isinstance(result, dict) or not result.get("id"):
            raise HTTPException(503, "Shift update could not be confirmed.")
        return {"shift": result}


    @app.get("/api/v1/business/{public_id}/staff-shifts/report")
    def shift_report(public_id: str, days: int = Query(7, ge=1, le=90),
                     branch: str = "", authorization: str = Header(default="")):
        business, scope = operator(public_id, authorization, allow=("owner", "manager"))
        locked = scope.get("branch") or ""
        if locked and branch and locked != branch:
            raise HTTPException(403, "You can only see your own branch.")
        try:
            result = db.rpc("menu_staff_shift_report", {
                "p_business_id": business["id"], "p_branch": locked or branch or None,
                "p_since": (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
            }).execute().data
        except Exception as exc:
            raise HTTPException(503, "Shift report is temporarily unavailable.") from exc
        if not isinstance(result, dict) or not isinstance(result.get("shifts"), list):
            raise HTTPException(503, "Shift report is temporarily unavailable.")
        return result


    @app.post("/api/v1/business/{public_id}/staff-shifts/{shift_id}/correction")
    def correct_shift(public_id: str, shift_id: str, payload: dict,
                      authorization: str = Header(default="")):
        from uuid import UUID
        business, _ = operator(public_id, authorization, allow=("owner",))
        try:
            shift_id = str(UUID(shift_id))
            def timestamp(key, nullable=False):
                value = payload[key]
                if nullable and value is None:
                    return None
                if not isinstance(value, str) or len(value) > 64:
                    raise ValueError()
                parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
                if parsed.tzinfo is None:
                    raise ValueError()
                return parsed.isoformat()
            params = {"p_business_id": business["id"], "p_shift_id": shift_id,
                      "p_expected_in": timestamp("expected_in"),
                      "p_expected_out": timestamp("expected_out", True),
                      "p_new_in": timestamp("new_in"), "p_new_out": timestamp("new_out")}
            reason = payload.get("reason")
            if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 500:
                raise ValueError()
            params["p_reason"] = reason.strip()
        except (KeyError, ValueError, TypeError, OverflowError):
            raise HTTPException(400, "Provide valid timezone-aware timestamps and a correction reason.")
        try:
            result = db.rpc("menu_staff_shift_correct", params).execute().data
        except Exception as exc:
            code = getattr(exc, "code", "")
            if code == "23514":
                raise HTTPException(409, "Shift changed or overlaps another shift. Refresh and review.") from exc
            if code == "22023":
                raise HTTPException(400, "Invalid attendance correction.") from exc
            if code == "P0002":
                raise HTTPException(404, "Shift not found.") from exc
            raise HTTPException(503, "Correction could not be confirmed.") from exc
        if not isinstance(result, dict) or not result.get("correction_id"):
            raise HTTPException(503, "Correction could not be confirmed.")
        return result

    @app.get("/api/v1/business/{public_id}/staff-shifts/{shift_id}/corrections")
    def shift_corrections(public_id: str, shift_id: str, authorization: str = Header(default="")):
        from uuid import UUID
        business, _ = operator(public_id, authorization, allow=("owner",))
        try:
            shift_id = str(UUID(shift_id))
        except ValueError:
            raise HTTPException(400, "Invalid shift ID.")
        try:
            rows = db.table("menu_staff_shift_corrections").select("*").eq(
                "business_id", business["id"]).eq("shift_id", shift_id).order(
                "recorded_at", desc=True).limit(201).execute().data or []
        except Exception as exc:
            raise HTTPException(503, "Correction history is unavailable.") from exc
        return {"corrections": rows[:200], "truncated": len(rows) > 200}
