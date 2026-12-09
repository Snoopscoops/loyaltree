# Phase 3 — Owner / Staff notifications (December 10 Manila)

Original master checklist Phase 3, 8 tasks; retain original numbering. Only owners and managers may manually send customer announcements. Managers limited to their current active branch; cashiers can still receive operational notifications. Separate internal staff manual messages not yet implemented/verified.

## Evidence and changes
- Existing announcement route guard and current manager branch lookup confirmed. Five authorization regression tests passed in GitHub Actions 48352677514, commit f5c009e.
- Structured notification_authorization and notification_attempt events with business, role, scope, branch, outcome, error type and request ID. Existing push summary now omits announcement copy, keeps provider counts and outcome.
- order_notification_summary includes operation ID, order/branch, attempted, accepted, failed, muted, missing registrations, unregistered devices, cleanup failures, platform counts and elapsed time. Device registration/removal events omit credentials. Provider acceptance is not delivery confirmation.
- Staff delivery now fails closed if current staff access lookup fails; owner remains eligible. No saved-scope fallback to potentially disabled or transferred staff. Stale registration cleanup scoped to business. Operational order creation remains independent of push failure.
- Existing monitoring queue persists these events to system_events if configured; bounded queue/storage failures can lose persisted records. Render stdout is fallback; live storage and retention remain unverified. No schema change. No raw announcement text or raw provider exceptions in new events. Existing legacy logging paths still require audit.
- Added authorization, logging and failure-path regressions and CI steps. Final CI for c068d7389ea65a69dfe9fe2e16b98807a59fe162 needs confirmation.
- Remaining: internal manual staff message scope, real FCM/APNs credential and device tests, foreground/background/locked and sound checks, provider retry/durability and worker logs, native UI permissions, monitoring read access and retention. No production sends, migration, deployment or mobile builds.

## Follow-up: internal staff notices
- Phase 3 previous consolidated Apple, POI and support/team CI all passed on 8da2bd5 (48353726150 / 48353726128 / 48353726156).
- Added disabled-by-default `LT_STAFF_NOTICES_ENABLED` backend endpoints for internal staff notices. Owners may choose all business staff or an active branch; managers must target their current assigned branch; cashiers cannot create. Staff can read only their own snapshotted inbox while active and still in the matching branch. Owners are senders, not recipients in this initial inbox design; manager-to-owner messaging needs a separate product decision.
- Draft `backend/staff_notifications.sql` uses transactionally snapshotted recipients, per-sender idempotency, server-only RPC access and RLS. No production migration applied. No FCM delivery in this API; return status explicitly inbox_only. Native/website UI and durable push worker integration remain separate.
- Staff notice audit records include role, branch, notice ID, counts, duplicate status and safe failure classes; not message contents. No client-provided actor accepted.
- New API and disposable PostgreSQL tests plus iOS payload tests are part of support CI. Verify run for aa646b9 and later before merging. Production schema permissions and actual device tests still outstanding.
- No deployment, live sends, migration or mobile build.
