import base64
import hashlib
import hmac
import json
import time
from types import SimpleNamespace
from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend.nextpay_onboarding import normalize_payment_event, register_nextpay_admin_routes

ACCOUNT = "ad5f8922-4189-40db-ab2e-3af36c0daf15"
RESOURCE = "af45f0bb-35d2-42c6-8fc5-6fd8ed5fae33"
KEY = b"local-test-only-secret-not-real"
SECRET = "whsec_" + base64.b64encode(KEY).decode()

def payload():
    return {"event": "v2.payment_intent.succeeded", "payload": {
        "id": RESOURCE, "account_id": ACCOUNT, "amount": 25000, "customer_name": "private"}}

def signed(raw, ident="msg_example", timestamp=None):
    ts = str(int(time.time()) if timestamp is None else timestamp)
    signature = base64.b64encode(hmac.new(KEY, (ident+"."+ts+".").encode()+raw, hashlib.sha256).digest()).decode()
    return {"svix-id":ident,"svix-timestamp":ts,"svix-signature":"v1,"+signature,"Content-Type":"application/json"}

class DB:
    def __init__(self): self.rows={}; self.fail=False
    def table(self, name): return self
    def upsert(self, row, **kwargs):
        assert kwargs == {"on_conflict":"delivery_id","ignore_duplicates":True}
        if self.fail: raise RuntimeError("unavailable")
        self.rows.setdefault(row["delivery_id"],row)
        return self
    def execute(self): return SimpleNamespace(data=[])

def test_signed_inbox(monkeypatch):
    monkeypatch.setenv("NEXTAPI_ENVIRONMENT","production")
    monkeypatch.setenv("NEXTAPI_WEBHOOK_SECRET", SECRET)
    db=DB()
    app=FastAPI()
    register_nextpay_admin_routes(app,db=db,get_business=lambda _:None,require_admin=lambda:True)
    client=TestClient(app)
    raw=json.dumps(payload()).encode()
    headers=signed(raw)
    assert client.post("/webhooks/nextapi",content=raw).status_code==401
    assert client.post("/webhooks/nextapi",content=raw+b" ",headers=headers).status_code==401
    assert client.post("/webhooks/nextapi",content=raw,headers=signed(raw,timestamp=int(time.time())-900)).status_code==401
    assert client.post("/webhooks/nextapi",content=raw,headers=headers).status_code==200
    assert client.post("/webhooks/nextapi",content=raw,headers=headers).status_code==200
    assert len(db.rows)==1
    row=db.rows["msg_example"]
    assert row["account_id"]==ACCOUNT and row["amount_centavos"]==25000
    assert row["requires_review"] and "customer_name" not in row
    db.fail=True
    assert client.post("/webhooks/nextapi",content=raw,headers=signed(raw,"msg_other")).status_code==503
    monkeypatch.delenv("NEXTAPI_WEBHOOK_SECRET")
    assert client.post("/webhooks/nextapi",content=raw,headers=headers).status_code==503

def test_ambiguous_event_never_invents_amount():
    event={"event":"v2.payment_instrument.payment_received","payload":{"amount":True}}
    row=normalize_payment_event(event,"msg_example")
    assert row["amount_centavos"] is None and row["account_id"] is None and row["requires_review"]
