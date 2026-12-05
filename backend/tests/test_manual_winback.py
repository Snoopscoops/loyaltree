from datetime import date
from unittest import TestCase
from unittest.mock import Mock, patch
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.manual_winback import register_manual_winback, resume_queued_notifications

TOKEN = "a" * 32
OFFER = {"reward_kind":"percent_discount", "discount_percent": 10, "inactivity_days": 30, "validity_days": 7}


class ManualWinbackTests(TestCase):
    def setUp(self):
        self.db = Mock()
        self.notify = Mock()
        self.app = FastAPI()
        def business_for(slug, authorization):
            if authorization != "Bearer owner" or slug != "my-business":
                raise HTTPException(403, "Not authorized.")
            return {"id": 7}
        register_manual_winback(self.app, db=self.db, business_for=business_for,
                                notify=self.notify, today=date.today)
        self.client = TestClient(self.app)
        self.path = "/api/v1/business/my-business/winback-coupons/"
        self.auth = {"Authorization": "Bearer owner"}

    def post(self, path, data, auth=None):
        return self.client.post(self.path + path, json=data, headers=self.auth if auth is None else auth)

    def test_owner_scope_enforced_before_preview(self):
        self.assertEqual(self.post("preview", OFFER, {}).status_code, 403)
        self.db.rpc.assert_not_called()

    def test_strict_terms_and_no_recipient_override(self):
        self.assertEqual(self.post("preview", {**OFFER, "discount_percent": True}).status_code, 400)
        self.assertEqual(self.post("preview", {**OFFER, "customer_ids": [1]}).status_code, 400)
        self.db.rpc.assert_not_called()

    def test_free_item_is_distinct_from_discount(self):
        offer = {"reward_kind":"free_item", "free_item":" Iced latte ", "inactivity_days":30, "validity_days":7}
        self.assertEqual(self.post("preview", {**offer, "discount_percent": 10}).status_code, 400)
        self.assertEqual(self.post("preview", {**offer, "free_item":"<b>"}).status_code, 400)
        self.db.rpc.assert_not_called()
        self.db.rpc.return_value.execute.return_value.data = {
            "status":"preview", "reward_label":"Free Iced latte", "eligible":1, "approval":TOKEN}
        self.assertEqual(self.post("preview", offer).json()["reward_label"], "Free Iced latte")
        self.db.rpc.assert_called_once_with("churn_manual_coupon_batch", {
            "p_business_id":7, "p_percent":None, "p_validity":7, "p_inactivity":30,
            "p_reward_kind":"free_item", "p_item":"Iced latte", "p_approval":None})
        self.notify.assert_not_called()

    @patch.dict("os.environ", {"MANUAL_WINBACK_COUPONS_ENABLED": "false"})
    def test_preview_is_read_only_and_rollout_gate_holds(self):
        self.db.rpc.return_value.execute.return_value.data = {"status": "preview", "eligible": 2, "approval": TOKEN}
        result = self.post("preview", OFFER)
        self.assertFalse(result.json()["issuance_ready"])
        self.db.rpc.assert_called_once_with("churn_manual_coupon_batch", {
            "p_business_id":7, "p_percent":10, "p_validity":7, "p_inactivity":30, "p_reward_kind":"percent_discount", "p_item":None, "p_approval":None})
        self.assertEqual(self.post("approve", {**OFFER, "approval": TOKEN}).status_code, 409)
        self.assertEqual(self.db.rpc.call_count, 1)
        self.notify.assert_not_called()

    @patch.dict("os.environ", {"MANUAL_WINBACK_COUPONS_ENABLED": "true"})
    def test_stale_confirmation_cannot_dispatch(self):
        self.db.rpc.return_value.execute.return_value.data = {"status": "stale", "issued": 0}
        self.assertEqual(self.post("approve", {**OFFER, "approval": TOKEN}).status_code, 409)
        self.notify.assert_not_called()

    @patch.dict("os.environ", {"MANUAL_WINBACK_COUPONS_ENABLED": "true"})
    @patch("backend.manual_winback.process_notifications")
    def test_outbox_dispatch_only_for_committed_issuance(self, process):
        self.db.rpc.return_value.execute.return_value.data = {
            "status": "processed", "issued": 1, "batch_id": TOKEN}
        self.assertEqual(self.post("approve", {**OFFER, "approval": TOKEN}).status_code, 200)
        process.assert_called_once()
        self.assertEqual(process.call_args.args[2], TOKEN)
        process.reset_mock()
        self.db.rpc.return_value.execute.return_value.data["issued"] = 0
        self.assertEqual(self.post("approve", {**OFFER, "approval": TOKEN}).status_code, 200)
        process.assert_not_called()

    @patch.dict("os.environ", {"MANUAL_WINBACK_COUPONS_ENABLED": "true"})
    @patch("backend.manual_winback.process_notifications")
    def test_recovery_covers_all_tiers_once_per_approved_batch(self, process):
        q = self.db.table.return_value.select.return_value
        q.eq.return_value = q
        q.gte.return_value = q
        q.in_.return_value = q
        q.order.return_value = q
        b1 = {"id": 7, "name": "Starter", "plan": "starter", "status": "ACTIVE"}
        b2 = {"id": 8, "name": "Growth", "plan": "growth", "status": "ACTIVE"}
        r1 = {"business_id": 7, "batch_key": "a", "businesses": b1}
        r2 = {"business_id": 8, "batch_key": "b", "businesses": b2}
        q.limit.return_value.execute.return_value.data = [r1, r1, r2]
        resume_queued_notifications(self.db, self.notify, date.today)
        q.in_.assert_called_once_with("businesses.plan", ["starter", "growth", "pro"])
        self.assertEqual([call.args[1:3] for call in process.call_args_list], [(b1,"a"),(b2,"b")])
        self.db.rpc.assert_not_called()  # recovery can never issue additional coupons

    def test_receipt_counts_provider_acceptance_separately(self):
        q = self.db.table.return_value.select.return_value
        q.eq.return_value = q
        q.limit.return_value.execute.return_value.data = [{"status": "submitted"}, {"status": "skipped"}]
        result = self.client.get(self.path + "batches/" + TOKEN, headers=self.auth)
        self.assertEqual(result.json(), {"issued": 2, "queued": 0, "processing": 0, "submitted": 1, "failed": 0, "skipped": 1})
