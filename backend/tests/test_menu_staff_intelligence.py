import unittest
from backend.menu_staff_intelligence import activity_metrics


def event(operation, minute, actor="cashier:1", order="a"):
    return {"operation": operation, "created_at": f"2026-11-29T10:{minute:02d}:00+00:00",
            "actor": actor, "order_public_id": order, "staff_name": actor}


class StaffMetricsTest(unittest.TestCase):
    def test_observed_durations_and_accounts(self):
        rows = [event("completed", 12, "manager:2"), event("ready", 8), event("preparing", 2)]
        result = activity_metrics(rows)
        self.assertEqual(result["preparation"], {"sample_size": 1, "average_seconds": 360.0})
        self.assertEqual(result["completion"], {"sample_size": 1, "average_seconds": 600.0})
        self.assertEqual(result["accounts"][0]["actor"], "manager:2")
        self.assertEqual(result["accounts"][0]["completed"], 1)

    def test_missing_and_reverse_timestamps(self):
        rows = [event("ready", 1), event("preparing", 2), event("completed", 4, order="b")]
        result = activity_metrics(rows)
        self.assertIsNone(result["preparation"]["average_seconds"])
        self.assertEqual(result["completion"]["sample_size"], 0)

    def test_empty_and_invalid(self):
        result = activity_metrics([{"operation": "ready", "created_at": "invalid", "order_public_id": "x"}])
        self.assertEqual(result["preparation"]["sample_size"], 0)
        self.assertEqual(activity_metrics([])["accounts"], [])
