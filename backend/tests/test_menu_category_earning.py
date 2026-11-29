import unittest
from decimal import Decimal
from backend.menu_category_earning import eligible_spend


class CategoryEarningTest(unittest.TestCase):
    def setUp(self):
        self.lines = [
            {"category_public_id": "coffee", "line_total": 120},
            {"category_public_id": "food", "line_total": 80},
            {"line_total": 50},
        ]

    def test_legacy(self):
        self.assertEqual(eligible_spend(self.lines, 250), Decimal("250"))

    def test_mixed(self):
        self.assertEqual(eligible_spend(self.lines, 250, ["coffee"]), Decimal("120"))

    def test_empty_and_unknown(self):
        self.assertEqual(eligible_spend(self.lines, 250, []), 0)
        self.assertEqual(eligible_spend(self.lines, 250, ["other"]), 0)

    def test_cap_and_duplicates(self):
        self.assertEqual(eligible_spend(self.lines, 100, ["coffee", "coffee"]), 100)

    def test_invalid_money_and_policy(self):
        for invalid in ("NaN", "-1", "Infinity", "1.001"):
            with self.assertRaises(ValueError):
                eligible_spend(self.lines, invalid, ["coffee"])
        with self.assertRaises(ValueError):
            eligible_spend(self.lines, 250, "coffee")

    def test_missing_lines(self):
        with self.assertRaises(ValueError):
            eligible_spend(None, 250, ["coffee"])
