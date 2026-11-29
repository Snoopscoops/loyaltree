from datetime import datetime, timezone
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.menu_order_insights import owner_home_metrics, register_menu_order_insight_routes


class Query:
    def __init__(self, db, table):
        self.db = db
        self.table = table
        self.filters = []

    def select(self, columns, *, count, head):
        assert columns == "id"
        assert count == "exact"
        assert head is True
        return self

    def eq(self, key, value):
        self.filters.append(("eq", key, value))
        return self

    def gte(self, key, value):
        self.filters.append(("gte", key, value))
        return self

    def lt(self, key, value):
        self.filters.append(("lt", key, value))
        return self

    def execute(self):
        self.db.calls.append((self.table, self.filters))
        value = self.db.counts.get(self.table)
        if isinstance(value, Exception):
            raise value
        return SimpleNamespace(count=value)


class Database:
    def __init__(self, **counts):
        self.counts = counts
        self.calls = []

    def table(self, name):
        return Query(self, name)


def test_manila_midnight_and_exact_scope():
    db = Database(customers=1201, redemption_events=3)
    result = owner_home_metrics(db, 7, now=datetime(2026, 11, 29, 16, 1, tzinfo=timezone.utc))
    assert result == {
        "date": "2026-11-30", "timezone": "Asia/Manila",
        "customer_count": 1201, "rewards_today": 3, "partial": False,
    }
    assert db.calls == [
        ("customers", [("eq", "business_id", 7)]),
        ("redemption_events", [("eq", "business_id", 7),
          ("gte", "created_at", "2026-11-29T16:00:00+00:00"),
          ("lt", "created_at", "2026-11-30T16:00:00+00:00")]),
    ]


def test_zero_is_confirmed_and_failure_independent():
    db = Database(customers=0, redemption_events=RuntimeError("unavailable"))
    result = owner_home_metrics(db, 7)
    assert result["customer_count"] == 0
    assert result["rewards_today"] is None
    assert result["partial"]
    db = Database(customers=None, redemption_events=0)
    result = owner_home_metrics(db, 7)
    assert result["customer_count"] is None
    assert result["rewards_today"] == 0
    assert result["partial"]


def test_route_owner_only_and_no_cache():
    db = Database(customers=12, redemption_events=2)
    app = FastAPI()

    def require_owner(slug, authorization):
        if slug != "alpha" or authorization != "Bearer owner-alpha":
            raise HTTPException(403, "Forbidden")

    register_menu_order_insight_routes(app, db=db, get_business=lambda slug: {"id": 7},
                                      require_owner=require_owner)
    client = TestClient(app)
    assert client.get("/api/v1/business/alpha/home-metrics").status_code == 403
    assert client.get("/api/v1/business/beta/home-metrics", headers={"Authorization": "Bearer owner-alpha"}).status_code == 403
    assert db.calls == []
    res = client.get("/api/v1/business/alpha/home-metrics", headers={"Authorization": "Bearer owner-alpha"})
    assert res.status_code == 200
    assert res.headers["Cache-Control"] == "no-store"
    assert res.json()["customer_count"] == 12
    assert res.json()["rewards_today"] == 2
