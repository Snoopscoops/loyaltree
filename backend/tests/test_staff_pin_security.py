import unittest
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


if __name__ == "__main__":
    unittest.main()
