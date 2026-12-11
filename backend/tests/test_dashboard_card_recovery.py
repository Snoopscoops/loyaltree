"""Dashboard recovery regression tests; fake DB and email only."""
import copy
import os
import re
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend.menu_card_link import register_menu_card_routes, read_token, sign

class Query:
    def __init__(self, db):
        self.db, self.filters = db, []
    def select(self, *args): return self
    def eq(self, key, value):
        self.filters.append((key, value))
        return self
    def ilike(self, key, value):
        self.filters.append((key, value.lower()))
        return self
    def limit(self, *args): return self
    def execute(self):
        return SimpleNamespace(data=[r for r in self.db.customers if all(r.get(k) == v for k,v in self.filters)])

class DB:
    def __init__(self):
        self.customers = [
            dict(business_id=1, program_id=10, public_id="original", email="member@example.test", name="Member", stamp_count=7),
            dict(business_id=1, program_id=11, public_id="second", email="member@example.test", name="Member"),
            dict(business_id=2, program_id=10, public_id="other", email="member@example.test", name="Other")]
        self.challenges = {}
    def table(self, name):
        assert name == "customers"
        return Query(self)
    def rpc(self, action, data):
        key = (data["p_business"], data["p_customer"])
        success = False
        if action == "menu_contact_issue" and key not in self.challenges:
            self.challenges[key] = dict(data, attempts=0, consumed=False)
            success = True
        elif action == "menu_contact_verify":
            row = self.challenges.get(key)
            if row and not row["consumed"] and row["attempts"] < 5 and row["p_challenge"] == data["p_challenge"]:
                row["attempts"] += 1
                success = row["p_digest"] == data["p_digest"]
                row["consumed"] = success or row["attempts"] >= 5
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=success))

class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, {"LT_BENEFITS_AUTH_SECRET": "test-only-secret-for-dashboard-recovery-12345"})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.db, self.mail = DB(), []
        app = FastAPI()
        businesses = {"shop": dict(id=1, public_id="shop", status="ACTIVE"),
                      "other": dict(id=2, public_id="other", status="ACTIVE")}
        register_menu_card_routes(app, db=self.db, get_business=businesses.get,
            has_feature=lambda *args: False, on_hold=lambda *args: False,
            send_email=lambda *args: self.mail.append(args) or True, frontend_url="",
            get_program=lambda row, bid: {"public_id": "second" if row.get("program_id") == 11 else "default"})
        self.client = TestClient(app)
        self.path = "/api/v1/public/business/shop/card"
        self.email = "member@example.test"

    def issue(self, path=None):
        result = self.client.post((path or self.path)+"/request", json={"email": self.email})
        self.assertEqual(result.status_code, 200)
        code = re.search(r"<strong>([0-9]{6})</strong>", self.mail[-1][2]).group(1)
        return dict(email=self.email, challenge_id=result.json()["challenge_id"], code=code)

    def test_existing_card_without_menu_and_session_scope(self):
        before = copy.deepcopy(self.db.customers)
        body = self.issue()
        result = self.client.post(self.path+"/verify", json=body)
        self.assertEqual(result.status_code, 200)
        data = result.json()
        self.assertEqual(data["customer_public_id"], "original")
        self.assertEqual(data["expires_in"], 180*86400)
        self.assertGreaterEqual(read_token(data["token"], "dashboard_session")["exp"] - int(time.time()), 180*86400-2)
        headers = {"Authorization": "Bearer "+data["token"]}
        self.assertEqual(self.client.get(self.path, headers=headers).json()["customer_public_id"], "original")
        self.assertEqual(self.client.get(self.path.replace("shop", "other"), headers=headers).status_code, 401)
        self.assertEqual(self.client.get(self.path.replace("shop", "shop__p__second"), headers=headers).status_code, 401)
        self.assertEqual(self.client.post(self.path+"/verify", json=body).status_code, 401)
        self.assertEqual(self.db.customers, before)
        self.assertEqual(self.client.post("/api/v1/public/menu/shop/card/request", json={"email":self.email}).status_code,404)

    def test_wrong_code_limit(self):
        body = self.issue()
        wrong = dict(body, code="111111" if body["code"] != "111111" else "222222")
        for _ in range(5):
            self.assertEqual(self.client.post(self.path+"/verify", json=wrong).status_code,401)
        self.assertEqual(self.client.post(self.path+"/verify", json=body).status_code,401)

    def test_no_match_and_duplicate_fail_closed(self):
        self.db.customers.append(dict(self.db.customers[0], public_id="duplicate"))
        for email in (self.email,"missing@example.test"):
            result = self.client.post(self.path+"/request", json={"email":email})
            self.assertEqual(result.status_code,200)
            self.assertNotIn("customer_public_id",result.json())
            self.assertEqual(self.client.post(self.path+"/verify",json=dict(email=email,challenge_id=result.json()["challenge_id"],code="123456")).status_code,401)
        self.assertEqual(self.mail,[])

    def test_program_specific_recovery_and_expired_session(self):
        path=self.path.replace("shop","shop__p__second")
        body=self.issue(path)
        result=self.client.post(path+"/verify",json=body)
        self.assertEqual(result.json()["customer_public_id"],"second")
        claim=read_token(result.json()["token"],"dashboard_session")
        claim["exp"]=int(time.time())-1
        self.assertEqual(self.client.get(path,headers={"Authorization":"Bearer "+sign(claim)}).status_code,401)
