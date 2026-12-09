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
