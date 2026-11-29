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
