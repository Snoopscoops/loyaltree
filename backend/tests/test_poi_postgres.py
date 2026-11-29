"""POI migrations on the same isolated PostgreSQL fixture as Batch A."""
from backend.tests.test_menu_order_adjustments_postgres import (
    pg, original, line, suborder, transition, concurrent_calls, assert_error,
    BUSINESS, BRANCH, ACTOR,
)
import pytest
from backend.menu_category_earning import eligible_spend


@pytest.fixture
def poi(pg):
    pg.query("CREATE TABLE staff (id bigint PRIMARY KEY, business_id bigint NOT NULL, name text)")
    pg.query("INSERT INTO staff VALUES (31,41,'Test cashier')")
    pg.query("GRANT SELECT ON staff TO service_role")
    pg.migrate("menu_category_earning.sql")
    pg.migrate("menu_staff_intelligence.sql")
    pg.migrate("menu_bill_settlement_v1.sql")
    return pg


def test_grouped_category_lines(poi):
    root = original(poi, dict(line(price=100), category_public_id="coffee"))
    child = suborder(poi, root, dict(line("tea", price=50), category_public_id="tea"))["order"]["public_id"]
    cancelled = suborder(poi, root, dict(line(price=30), category_public_id="coffee"))["order"]["public_id"]
    transition(poi, cancelled, "cancelled", reason="Changed mind")
    for order in (child, root):
        transition(poi, order, "paid")
        result = transition(poi, order, "completed")
    loyalty = result["loyalty_order"]
    assert loyalty["total"] == 150
    assert len(loyalty["items"]) == 2
    assert eligible_spend(loyalty["items"], loyalty["total"], ["coffee"]) == 100


def test_atomic_staff_audit_and_scope(poi):
    root = original(poi, line())
    transition(poi, root, "paid")
    results = concurrent_calls(lambda: transition(poi, root, "preparing"),
                               lambda: transition(poi, root, "preparing"))
    assert sorted(result["changed"] for result in results) == [False, True]
    transition(poi, root, "ready")
    transition(poi, root, "completed")
    events = poi.query("SELECT operation,actor,staff_name FROM menu_staff_activity_read(%s,%s,now()-interval '1 day')",
                       (BUSINESS, BRANCH), role="service_role")
    assert sorted(event[0] for event in events) == ["completed", "paid", "preparing", "ready"]
    assert all(event[1:] == (ACTOR, "Test cashier") for event in events)
    assert not poi.query("SELECT * FROM menu_staff_activity_read(%s,%s,now()-interval '1 day')",
                         (BUSINESS, "branch-b"), role="service_role")
    assert not poi.query("SELECT * FROM menu_staff_activity_read(%s,%s,now()-interval '1 day')",
                         (42, None), role="service_role")
    for role in ("anon", "authenticated"):
        assert_error(poi, "42501", lambda: poi.query(
            "SELECT * FROM menu_staff_activity_read(%s,%s,now()-interval '1 day')",
            (BUSINESS, BRANCH), role=role))


def test_legacy_transition_audit(poi):
    old = line()
    old.pop("line_id")
    root = original(poi, old)
    transition(poi, root, "paid")
    for target in ("preparing", "ready", "completed", "completed"):
        result = poi.call("menu_staff_legacy_transition", BUSINESS, BRANCH, root, target, ACTOR)
        assert result["status"] == target
    assert poi.query("SELECT count(*) FROM menu_counter_order_adjustments WHERE order_public_id=%s AND operation='completed'",
                     (root,)) == [(1,)]


@pytest.fixture
def shifts(poi):
    poi.migrate("menu_staff_shifts.sql")
    return poi


def test_shift_idempotency_and_concurrency(shifts):
    def clock_in():
        return shifts.call("menu_staff_shift_clock", BUSINESS, 31, "Test cashier",
                           "cashier", BRANCH, "in", None)
    first, second = concurrent_calls(clock_in, clock_in)
    assert isinstance(first, dict) and isinstance(second, dict), (first, second)
    assert first["id"] == second["id"]
    assert_error(shifts, "23514", lambda: shifts.call(
        "menu_staff_shift_clock", BUSINESS, 31, "Test cashier", "cashier",
        "branch-b", "in", None))
    def clock_out():
        return shifts.call("menu_staff_shift_clock", BUSINESS, 31, "Test cashier",
                           "cashier", BRANCH, "out", first["id"])
    ended, repeated = concurrent_calls(clock_out, clock_out)
    assert isinstance(ended, dict) and isinstance(repeated, dict), (ended, repeated)
    assert ended["clock_out"] and ended["clock_out"] == repeated["clock_out"]
    assert clock_in()["id"] != first["id"]


def test_shift_report_scope_and_permissions(shifts):
    active = shifts.call("menu_staff_shift_clock", BUSINESS, 31, "Test cashier",
                         "cashier", BRANCH, "in", None)
    since = "2026-01-01T00:00:00+00:00"
    report = shifts.call("menu_staff_shift_report", BUSINESS, BRANCH, since)
    assert [row["id"] for row in report["shifts"]] == [active["id"]]
    assert not shifts.call("menu_staff_shift_report", BUSINESS, "branch-b", since)["shifts"]
    assert not shifts.call("menu_staff_shift_report", 42, None, since)["shifts"]
    assert_error(shifts, "P0002", lambda: shifts.call(
        "menu_staff_shift_clock", BUSINESS, 32, "Other cashier", "cashier",
        BRANCH, "out", active["id"]))
    for role in ("anon", "authenticated"):
        assert_error(shifts, "42501", lambda: shifts.call(
            "menu_staff_shift_report", BUSINESS, BRANCH, since, role=role))
        assert_error(shifts, "42501", lambda: shifts.query(
            "SELECT * FROM public.menu_staff_shifts", role=role))
