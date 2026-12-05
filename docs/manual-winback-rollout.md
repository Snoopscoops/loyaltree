# Main site · manual Win-Back coupons

Owner Dashboard → Notifications → Automations. Active Starter, Growth, and Pro businesses can
preview either a percentage discount or one named free item, and choose its validity. A free item is a staff-confirmed counter handover without a purchase requirement or automatic POS line-item adjustment. One approval issues single-use
campaign coupons, then queues individual Google Wallet messages. The legacy
scheduled coupon issuance remains disabled. The existing text-only nudges are
unchanged. Apple Wallet can refresh the coupon display, not send the promotion.

Coupon eligibility is based on supported, recorded activity and owner approval. Verified, explicit promo consent is required only for Wallet notifications; an in-account coupon without consent never enqueues a pass update or notification. The inactivity breakdown counts every customer record in the business who meets the selected window, including older signups with no recorded activity. Coupon eligibility and verified promo consent remain separate. Activity uses recorded visits and paid linked orders; staff balance adjustments and new signups alone are not visits.
The preview is capped at
25 per business per day (or the configured lower cap); approval cannot expand
the preview. A new activity episode can qualify again. Coupon dates use the
existing Manila loyalty-date basis. Keep issuance disabled if the deployment's
LOYALTY_TIMEZONE differs from Asia/Manila; first align the database calendar
with the configured store policy.

The checkout path for v5 coupons is the main site's campaign coupon redemption,
not the StoreHub Companion redemption-code flow. The RPC validates the coupon
and records a server-priced single-use redemption in one database transaction.
Google's acceptance of a message is not proof of phone delivery.

## Release order
1. In staging verify pre-existing enterprise campaigns and churn migrations
   v1–v4; apply churn_discount_manual_v5.sql and then churn_discount_manual_all_tiers_v6.sql and churn_discount_inactivity_visibility_v7.sql, then churn_discount_coupon_notice_split_v8.sql there.
2. Deploy the backend and frontend to staging. Keep
   MANUAL_WINBACK_COUPONS_ENABLED unset/false by default.
3. On a dedicated staging business, use an explicitly opted-in test member
   with a saved Google Wallet pass and known last activity. Enable the flag
   only in staging. Verify preview, approval, pass notice, correct amount
   and second-redemption rejection. Repeat with a named free item, checking staff confirmation, no numeric discount, matching notification text, and rejection on a duplicate redemption. Verify an opted-out member can receive the coupon without a pass update or notification. Verify a returned member is excluded from issuance. Test a member without a saved Google pass.
4. Get separate approval for the production migration and deploy. Verify
   schema/preview with the flag still off. Review purchase-history coverage,
   regional calendar settings, and device results before enabling issuance.
   Disabling the flag prevents new approvals and recovery sends; it does not
   revoke coupons customers already received.

## Local checks
- `PYTHONDONTWRITEBYTECODE=1 python -m unittest backend.tests.test_manual_winback backend.tests.test_churn_discount_policy`
- `node backend/tests/test_manual_winback_sql.mjs` with PGlite importable,
  or set PGLITE_MODULE to its dist/index.js.
- `npm test && npm run build` in frontend. The existing
  `/dev/owner-dashboard.html?design=legacy` development fixture simulates
  the flow without contacting production.
