from types import SimpleNamespace
import pytest
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from backend.nextpay_onboarding import quote_fee, register_nextpay_admin_routes


@pytest.mark.parametrize("gross,fee,np,lt", [(5000,200,200,0),(7500,300,300,0),(10000,400,300,100),(25000,1000,300,700),(50000,2000,300,1700),(101,4,4,0)])
def test_fee(gross,fee,np,lt):
    q = quote_fee(gross)
    assert (q["fee_centavos"],q["nextpay_centavos"],q["loyaltytree_centavos"]) == (fee,np,lt)
    assert q["merchant_net_centavos"] + np + lt == gross


@pytest.mark.parametrize("value", [True,0,-1,1.1,"100"])
def test_invalid_amount(value):
    with pytest.raises(ValueError):
        quote_fee(value)


class DB:
    def __init__(self): self.rows = {}
    def table(self, name): return Query(self)
class Query:
    def __init__(self, db): self.db = db; self.key = None; self.row = None
    def select(self, *_): return self
    def eq(self, _, key): self.key = key; return self
    def limit(self, *_): return self
    def upsert(self, row, **_): self.row = row; return self
    def execute(self):
        if self.row: self.db.rows[self.row["business_id"]] = self.row
        return SimpleNamespace(data=[self.db.rows[self.key]] if self.key in self.db.rows else [])


def test_business_isolation_and_no_activation():
    db = DB()
    app = FastAPI()
    def auth(request: Request):
        if request.headers.get("authorization") != "Bearer admin": raise HTTPException(401)
    register_nextpay_admin_routes(app, db=db, get_business=lambda p: {"id": {"a":1,"b":2}[p]} if p in {"a","b"} else None, require_admin=auth)
    c=TestClient(app)
    a="/api/v1/admin/businesses/a/nextpay"
    b="/api/v1/admin/businesses/b/nextpay"
    h={"Authorization":"Bearer admin"}
    assert c.get(a).status_code == 401
    assert c.get(a,headers=h).json()["fee_percent"] == 4
    assert c.put(a,headers=h,json={"state":"approval_recorded"}).status_code == 422
    r=c.put(a,headers=h,json={"state":"submitted","fee_percent":99,"collection_enabled":True})
    assert r.status_code == 200
    assert r.json()["fee_percent"] == 4 and not r.json()["collection_enabled"]
    assert c.get(b,headers=h).json()["state"] == "not_started"
    assert c.get(a,headers=h).json()["state"] == "submitted"
