from types import SimpleNamespace
import pytest
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from backend.nextpay_onboarding import quote_fee, register_nextpay_admin_routes


@pytest.mark.parametrize("gross,fee,net", [(5000,300,4700),(7500,300,7200),(10000,400,9600),(25000,1000,24000),(50000,2000,48000),(101,300,None)])
def test_fee(gross,fee,net):
    q = quote_fee(gross)
    assert q["fee_centavos"] == fee and q["merchant_net_centavos"] == net
    assert "loyaltytree_centavos" not in q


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


def test_production_read_only_connection(monkeypatch):
    from backend import nextpay_onboarding as module
    monkeypatch.delenv("NEXTAPI_ENVIRONMENT", raising=False)
    assert module.check_production_connection()["state"] == "production_not_configured"
    monkeypatch.setenv("NEXTAPI_ENVIRONMENT", "production")
    monkeypatch.delenv("NEXTAPI_CLIENT_ID", raising=False)
    monkeypatch.delenv("NEXTAPI_CLIENT_SECRET", raising=False)
    assert module.check_production_connection()["state"] == "credentials_missing"
    monkeypatch.setenv("NEXTAPI_CLIENT_ID", "dummy-id")
    monkeypatch.setenv("NEXTAPI_CLIENT_SECRET", "dummy-secret")
    class Client:
        def __init__(self, **kwargs): assert kwargs["follow_redirects"] is False
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def get(self, url, **kwargs):
            assert url == "https://api.partners.nextpay.world/v2/merchants"
            assert kwargs["auth"] == ("dummy-id", "dummy-secret")
            return SimpleNamespace(status_code=200, json=lambda: [])
    monkeypatch.setattr(module.httpx, "Client", Client)
    assert module.check_production_connection() == {"state":"authenticated","scope_verified":False}
