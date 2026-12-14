import unittest
import os
from types import SimpleNamespace
from fastapi import HTTPException
from unittest.mock import patch
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import staff_pin_security as staff
import password_security


class StaffPinSecurityTests(unittest.TestCase):
    pepper = b"a" * 32

    @classmethod
    def setUpClass(cls):
        cls.digest = staff.hash_staff_pin("0042", cls.pepper)

    def test_hash_random_salt_and_leading_zeroes(self):
        other = staff.hash_staff_pin("0042", self.pepper)
        self.assertNotEqual(self.digest, other)
        self.assertTrue(staff.verify_staff_pin("0042", self.digest, self.pepper))
        self.assertFalse(staff.verify_staff_pin("0043", self.digest, self.pepper))
        self.assertFalse(staff.verify_staff_pin("0042", self.digest, b"b" * 32))
        self.assertFalse(staff.verify_staff_pin("42", self.digest, self.pepper))
        self.assertLessEqual(len(self.digest), 255)

    def test_reject_legacy_malformed_and_pass_the_hash(self):
        for value in (None, "0042", "staff-v1:0042", "staff-v1:pbkdf2_sha256$bad"):
            self.assertFalse(staff.verify_staff_pin("0042", value, self.pepper))
        self.assertFalse(staff.verify_staff_pin(self.digest, self.digest, self.pepper))

    def test_invalid_configuration_and_input(self):
        with self.assertRaises(ValueError):
            staff.hash_staff_pin("0042", b"weak")
        for pin in ("123", "123456789", "１２３４", "abcd", 1234):
            with self.assertRaises(ValueError):
                staff.hash_staff_pin(pin, self.pepper)

    def test_identity_scope_and_ambiguity(self):
        a = dict(id=1, business_id=9, role="cashier", is_active=True, pin_hash=self.digest)
        b = dict(a, id=2)
        others = [dict(a, id=3, business_id=8), dict(a, id=4, is_active=False),
                  dict(a, id=5, role="owner")]
        with patch.object(staff, "verify_staff_pin", return_value=True) as verify:
            self.assertEqual(staff.select_verified_staff([a, *others], "0042", self.pepper,
                                                         business_id=9), a)
            self.assertEqual(verify.call_count, 1)
            self.assertIsNone(staff.select_verified_staff([a, b], "0042", self.pepper,
                                                        business_id=9))
            self.assertEqual(staff.select_verified_staff([a, b], "0042", self.pepper,
                                                         business_id=9, staff_id=2), b)

    def test_hash_work_limit_propagates(self):
        with patch.object(password_security, "hash_owner_password_sync",
                          side_effect=password_security.PasswordWorkBusy("busy")):
            with self.assertRaises(password_security.PasswordWorkBusy):
                staff.hash_staff_pin("0042", self.pepper)


class StagedCredentialTests(unittest.TestCase):
    pepper = b"b" * 32

    @classmethod
    def setUpClass(cls):
        cls.digest = staff.hash_staff_pin("0042", cls.pepper)

    def row(self, **changes):
        return dict(id=1, business_id=9, email="person@example.invalid", role="cashier",
                    is_active=True, pin="0042", pin_hash=None, **{}) | changes

    def test_legacy_requires_explicit_opt_in_and_active_staff(self):
        row = self.row()
        self.assertFalse(staff.verify_staged_credential(row, "0042"))
        self.assertTrue(staff.verify_staged_credential(row, "0042", allow_legacy=True))
        self.assertFalse(staff.verify_staged_credential(self.row(is_active=False), "0042", allow_legacy=True))
        self.assertFalse(staff.verify_staged_credential(self.row(role="owner"), "0042", allow_legacy=True))

    def test_versioned_hash_never_falls_back(self):
        row = self.row(pin="9999", pin_hash=self.digest)
        with patch.dict(os.environ, {"LT_STAFF_PIN_PEPPER": self.pepper.hex()}):
            self.assertTrue(staff.verify_staged_credential(row, "0042", allow_legacy=True))
            self.assertFalse(staff.verify_staged_credential(row, "9999", allow_legacy=True))
            self.assertFalse(staff.verify_staged_credential(self.row(pin_hash="staff-v1:broken"), "0042", allow_legacy=True))
        with patch.dict(os.environ, {"LT_STAFF_PIN_PEPPER": ""}):
            with self.assertRaises(staff.StaffPinConfigurationError):
                staff.verify_staged_credential(row, "9999", allow_legacy=True)

    def test_dual_write_and_missing_configuration(self):
        with patch.dict(os.environ, {"LT_STAFF_PIN_PEPPER": self.pepper.hex()}):
            fields = staff.credential_fields("0042", business_id=9)
            self.assertEqual(fields["pin"], "0042")
            self.assertTrue(staff.verify_staff_pin("0042", fields["pin_hash"], self.pepper))
        with patch.dict(os.environ, {"LT_STAFF_PIN_PEPPER": ""}):
            self.assertEqual(staff.credential_fields("0042"), {"pin": "0042"})
            with self.assertRaises(staff.StaffPinConfigurationError):
                staff.credential_fields("0042", business_id=9, previous_hash=self.digest)

    def query(self, rows):
        class Q:
            def select(self, *args): return self
            def eq(self, *args): return self
            def ilike(self, *args): return self
            def limit(self, *args): return self
            def execute(self): return SimpleNamespace(data=rows)
        return Q()

    def test_email_scope_and_ambiguity(self):
        good = self.row()
        other = self.row(id=2, business_id=8)
        wrong_email = self.row(id=3, email="other@example.invalid")
        self.assertEqual(staff.lookup_email_staff(self.query([good, other, wrong_email]),
                         good["email"], "0042", business_id=9, allow_legacy=True), good)
        with self.assertRaises(HTTPException) as caught:
            staff.lookup_email_staff(self.query([good, self.row(id=2)]),
                                      good["email"], "0042", allow_legacy=True)
        self.assertEqual(caught.exception.status_code, 409)

    def test_pin_only_ambiguity_rejected(self):
        good = self.row()
        db = SimpleNamespace(table=lambda name: self.query([good, self.row(id=2)]))
        with self.assertRaises(HTTPException) as caught:
            staff.lookup_legacy_pin(db, 9, "0042")
        self.assertEqual(caught.exception.status_code, 409)
        db = SimpleNamespace(table=lambda name: self.query([good, self.row(id=2, is_active=False)]))
        self.assertEqual(staff.lookup_legacy_pin(db, 9, "0042").data, [good])


class StaffSessionTests(unittest.TestCase):
    def setUp(self):
        self.claims = dict(staff_id=11, role="cashier", branch_id=1, name="Old")
        self.row = dict(id=11, business_id=9, role="cashier", is_active=True, branch_id=5,
                        auth_version=0, name="Current", businesses=dict(public_id="demo", status="ACTIVE"))

    def db(self, rows):
        class Q:
            def select(self, *args): return self
            def eq(self, *args): return self
            def limit(self, *args): return self
            def execute(self): return SimpleNamespace(data=rows)
        return SimpleNamespace(table=lambda name: Q())

    def test_refresh_and_pre_migration_token(self):
        result = staff.resolve_staff_session(self.db([self.row]), "demo", self.claims)
        self.assertEqual((result["business_id"], result["branch_id"], result["name"]), (9,5,"Current"))

    def test_revoke_changed_version_role_business_and_inactive(self):
        for changes in (dict(auth_version=1), dict(role="manager"), dict(is_active=False),
                        dict(businesses=dict(public_id="other", status="ACTIVE")),
                        dict(businesses=dict(public_id="demo", status="DISABLED"))):
            with self.subTest(changes=changes), self.assertRaises(HTTPException) as caught:
                staff.resolve_staff_session(self.db([self.row | changes]), "demo", self.claims)
            self.assertEqual(caught.exception.status_code, 401)
        updated = self.row | dict(auth_version=1)
        self.assertEqual(staff.resolve_staff_session(self.db([updated]), "demo",
                         self.claims | dict(staff_auth_version=1))["branch_id"], 5)

    def test_unavailable_db_fails_closed(self):
        with self.assertRaises(HTTPException) as caught:
            staff.resolve_staff_session(self.db(None), "demo", self.claims)
        self.assertEqual(caught.exception.status_code, 503)


class DurableAttemptTests(unittest.TestCase):
    def test_atomic_rpc_result_is_enforced_without_raw_identity(self):
        from unittest.mock import Mock
        db = Mock()
        env = {"LT_STAFF_DURABLE_LIMITS":"1", "LT_STAFF_PIN_PEPPER":(b"c"*32).hex()}
        with patch.dict(os.environ, env):
            db.rpc.return_value.execute.return_value.data = 0
            staff.reserve_attempt(db, "staff_email", " Test@example.invalid ")
            first = db.rpc.call_args.args[1]
            self.assertEqual(len(first["p_key"]), 64)
            self.assertNotIn("example", str(first))
            staff.reserve_attempt(db, "staff_email", "test@example.invalid")
            self.assertEqual(db.rpc.call_args.args[1], first)
            db.rpc.return_value.execute.return_value.data = 29
            with self.assertRaises(HTTPException) as caught:
                staff.reserve_attempt(db, "staff_email", "test@example.invalid")
            self.assertEqual(caught.exception.status_code, 429)
            self.assertEqual(caught.exception.headers["Retry-After"], "29")
            db.rpc.return_value.execute.side_effect = RuntimeError("Database offline")
            with self.assertRaises(HTTPException) as caught:
                staff.reserve_attempt(db, "staff_email", "test@example.invalid")
            self.assertEqual(caught.exception.status_code, 503)

    def test_disabled_staging_flag_does_not_call_db(self):
        from unittest.mock import Mock
        db = Mock()
        with patch.dict(os.environ, {"LT_STAFF_DURABLE_LIMITS":"0"}):
            staff.reserve_attempt(db, "staff_email", "test@example.invalid")
        db.rpc.assert_not_called()


class HashOnlyTests(unittest.TestCase):
    def test_keyed_lookup_tenant_scope_and_case_compatibility(self):
        pepper = b"k"*32
        self.assertEqual(staff.pin_lookup_digest("0042", 9, pepper), staff.pin_lookup_digest("0042", 9, pepper))
        self.assertNotEqual(staff.pin_lookup_digest("0042", 9, pepper), staff.pin_lookup_digest("0042", 10, pepper))
        env = {"LT_STAFF_HASH_ONLY":"1", "LT_STAFF_DURABLE_LIMITS":"1", "LT_STAFF_PIN_PEPPER":pepper.hex()}
        with patch.dict(os.environ, env):
            fields = staff.credential_fields("0042", business_id=9)
            self.assertIsNone(fields["pin"])
            self.assertTrue(staff.verify_staged_credential(dict(fields,role="CASHIER",is_active=True),"0042"))
            self.assertFalse(staff.verify_staged_credential(dict(pin="0042",role="cashier",is_active=True),"0042",allow_legacy=True))
        with patch.dict(os.environ, dict(env,LT_STAFF_DURABLE_LIMITS="0")):
            with self.assertRaises(staff.StaffPinConfigurationError):
                staff.credential_fields("0042",business_id=9)


if __name__ == "__main__":
    unittest.main()
