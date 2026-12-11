"""Regression tests without live database or Wallet requests."""
import ast
from pathlib import Path
from datetime import datetime
from types import SimpleNamespace
from typing import List
import pytest

SOURCE = (Path(__file__).resolve().parents[1] / "main.py").read_text()
TREE = ast.parse(SOURCE)

class Conflict(Exception):
    def __init__(self, status_code, detail):
        self.status_code = status_code
        super().__init__(detail)

class DB:
    def __init__(self, claims, row):
        self.claims = claims
        self.row = dict(row)
        self.updates = []
    def table(self, name):
        return Query(self, name)

class Query:
    def __init__(self, db, name):
        self.db, self.name = db, name
        self.filters, self.payload = {}, None
    def select(self, *_):
        return self
    def eq(self, key, value):
        self.filters[key] = value
        return self
    def update(self, payload):
        self.payload = payload
        return self
    def execute(self):
        if self.name == "stamp_reward_claims":
            assert self.filters == {"business_id": 14, "customer_id": 263, "card_cycle": 1}
            return SimpleNamespace(data=[{"milestone_id": x} for x in self.db.claims])
        assert self.name == "customers"
        assert self.filters["business_id"] == 14
        if not all(self.db.row.get(k) == v for k,v in self.filters.items()):
            return SimpleNamespace(data=[])
        self.db.updates.append(self.payload)
        self.db.row.update(self.payload)
        return SimpleNamespace(data=[dict(self.db.row)])

REWARDS = [{"id": "middle", "stamps": 5}, {"id": "final", "stamps": 10}]
CUSTOMER = {"id":263,"business_id":14,"card_cycle":1,"stamp_count":10,"reward_unlocked":True,"points_balance":99}
PROGRAM = {"card_type":"stamp","stamp_reset_after_final":True}

def load_reset(db):
    fn = next(n for n in TREE.body if isinstance(n, ast.FunctionDef) and n.name == "reset_completed_standalone_stamp_cycle")
    env = {"supabase":db, "List":List, "datetime":datetime, "HTTPException":Conflict,
           "card_cycle_signup_fields":lambda p: {"card_cycle":1,"card_started_at":"2026-12-11","card_expires_at":None}}
    exec(compile(ast.Module(body=[fn], type_ignores=[]), "<stamp reset>", "exec"), env)
    return env[fn.name]

def test_final_claim_resets_and_preserves_other_balances():
    db = DB(["middle","final"], CUSTOMER)
    result = load_reset(db)(CUSTOMER, PROGRAM, REWARDS)
    assert result["stamp_count"] == 0
    assert result["card_cycle"] == 2
    assert result["reward_unlocked"] is False
    assert result["points_balance"] == 99
    assert db.claims == ["middle","final"]
    assert len(db.updates) == 1
    assert load_reset(db)(result, PROGRAM, REWARDS)["card_cycle"] == 2
    assert len(db.updates) == 1

@pytest.mark.parametrize("claims,program,count", [
    (["middle"],PROGRAM,10),
    (["final"],PROGRAM,10),
    (["middle","final"],PROGRAM,5),
    (["middle","final"],{**PROGRAM,"stamp_reset_after_final":False},10),
    (["middle","final"],{**PROGRAM,"card_type":"hybrid"},10),
])
def test_does_not_reset_ineligible_cards(claims,program,count):
    customer = {**CUSTOMER,"stamp_count":count}
    db = DB(claims,customer)
    assert load_reset(db)(customer,program,REWARDS) == customer
    assert not db.updates

def test_stale_request_cannot_reset_new_cycle():
    db = DB(["middle","final"],{**CUSTOMER,"card_cycle":2,"stamp_count":3})
    with pytest.raises(Conflict) as exc:
        load_reset(db)(CUSTOMER,PROGRAM,REWARDS)
    assert exc.value.status_code == 409
    assert db.row["stamp_count"] == 3

def test_cashier_uses_returned_balance_and_calls_stamp_endpoint():
    assert 'stampBtn.addEventListener("click",doStamp)' in SOURCE
    assert 'DATA.business_public_id+"/stamp"' in SOURCE
    assert 'stampCount=d.stamp_count;rewardUnlocked=!!d.reward_unlocked;' in SOURCE
    assert 'stampCount=Number(d.stamp_count);rewardUnlocked=!!d.reward_unlocked;' in SOURCE
