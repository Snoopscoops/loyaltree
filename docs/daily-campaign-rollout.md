# Daily campaign production rollout
Release candidate: PR #90. Do not activate until final head checks pass and an operator approves production migration/deployment.
 
## Migration order
1. backend/campaign_time_windows.draft.sql
2. backend/menu_campaign_coupon_holds.draft.sql
3. backend/menu_campaign_coupon_order.draft.sql
4. backend/menu_campaign_coupon_finalize_dispatch.draft.sql
5. backend/campaign_coupon_expiry.draft.sql
6. backend/campaign_daily_issuance.draft.sql
7. backend/campaign_daily_redeem.draft.sql
8. backend/campaign_pos_commit.draft.sql

Preflight: confirm production schema/constraints, existing cash finalizer body, backend-only usage of pos_commit_coupon and any other client callers before changing its execute grants. Snapshot existing function definitions and grants in restricted release records, confirm backup/recovery, and use a short lock timeout. Do not perform data cleanup or send customer test notifications. Apply only with production approval. Post-migration verify columns, RLS, trigger/function definitions and service-role-only RPC grants using catalog reads, not live issuance/redemption.

## Deploy and activate
- Merge verified PR head and deploy Render backend and Vercel website with publication, daily issuance, expiry and campaign checkout flags disabled. Confirm live commit, readiness, no new errors, and existing loyalty/order paths remain healthy.
- Confirm `LT_CAMPAIGN_EXPIRY_ENABLED`, `LT_CAMPAIGN_DAILY_ENABLED`, `LT_CAMPAIGN_CHECKOUT_ENABLED`, `LT_CAMPAIGN_DAILY_PUBLISH_ENABLED` remain off until readiness checks pass.
- Activate expiry, daily issuance and checkout only after assessing existing legacy campaign records and backlog capacity; publish gate last. Verify owner API capability, worker heartbeats, queue metrics and errors. No test pushes to live members. Actual device delivery timing/silence remains unconfirmed without a controlled device.
- Campaign daily windows use Philippine time, one coupon per member per occurrence, end-exclusive. Prior valid cash/confirmed sale holds may finish after closing; new redemptions must be blocked.
- Daily issue/expiration Wallet refreshes use silent queue reasons. Google uses DO_NOT_NOTIFY; Apple AVAILABLE NOW field has no changeMessage. APNs wake-up is not a marketing alert. Other independently changed pass fields may still cause their usual notifications.
- Feature scope: fixed/percentage cash checkout, nationwide or selected participating branches. No QRPH/card integration, unsupported timed types, or Android/iOS releases.

## Stop/rollback
Disable publish/issuance first if there is a failure. Do not remove hold/ledger triggers or checkout completion functions while active orders exist. Preserve issued and redeemed records, reconcile pending holds with payment state, and verify before reverting code or SQL. Keep current live notifications unchanged. Record exact release SHA, deployment IDs, migration results and observed worker counters.

## Updated owner-approved schedule contract
- New campaigns include all loyalty members; no purchase qualification. Optional minimum spend applies at redemption. Existing campaigns keep their original rules.
- One-time: one coupon per member across the entire date range, optionally timed. Persist one notice job per issued coupon; Google uses a stable message ID; Apple has a separate stable campaign notice field. Recurring issue and every expiry use silent refresh reasons. No user-controlled notification toggle.
- Daily and selected weekdays: one coupon per member per occurrence, optional hours, Manila-local date and end-exclusive. Weekdays Monday=0 through Sunday=6. Existing date-only campaign rows are excluded from the expiry worker.
- Keep LT_CAMPAIGN_ONCE_NOTICES_ENABLED off until Google retry/idempotency behavior and Apple field-change notification behavior (including first field installation on existing passes) are verified on controlled devices. Do not claim delivery merely because a provider accepts a refresh. Do not send customer test pushes. Existing date-only legacy campaigns remain supported.
- New automated campaigns currently support fixed and percentage discounts; product-specific and free-item/B1T1 checkout remain outside this release.
