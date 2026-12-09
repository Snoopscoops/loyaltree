# Phase 4 — Notification workers (Dec 10 Manila)
Retain original five-task phase; no paid service creation, deployment, migration, environment flag changes, or live pushes.

## Low-cost path
Render Hobby workspace does not require Pro to use paid compute. Dedicated workers and cron services are paid; free web instances sleep after 15 minutes of inbound inactivity. Sources: https://render.com/docs/free , https://render.com/docs/cronjobs , https://render.com/pricing .
Optional existing-web-process worker requires BOTH LT_NOTIFICATION_WORKER_ENABLED=true and LT_NOTIFICATION_WEB_LOOP_ENABLED=true, defaults off. It polls one bounded batch (3 events and up to 3 push jobs) then waits 60 seconds, skips under memory pressure, logs heartbeat and errors, and uses existing DB leases. It adds no new Render service but consumes existing compute. No new keepalive traffic; old keepalive code left unchanged. It is not a guarantee of timely delivery on sleeping free compute. Run the existing standalone batch command python -m backend.platform_notification_runtime under an approved independent scheduler if required; do not enable concurrent scheduler modes without review. Supabase Cron/Edge Functions is an alternative, not implemented here.

## Changes
- Delivery logs after state transaction commit: job/event/business IDs, outcome, attempts, error type, unconfirmed delivery. Terminal FCM UNREGISTERED cancels current job instead of retrying. Existing five-attempt exponential retry and leases retained; at-least-once semantics, client deduplication required.
- Web poller startup/shutdown isolated and disabled by default. Memory pressure guard. Bounded batch and no overlapping batches per process. Shutdown cancellation cannot stop a synchronous in-flight thread immediately; lease recovery remains necessary.
- Tests for disabled flags, failure recovery, memory skip, and terminal invalid-device response in disposable DB.

## Remaining gates
- Verify latest CI and actual Render compute type / environment / database role / queue migrations and retention before enabling anything.
- Existing platform worker serves weekly recaps and support events, Android owner push only. Staff notice inbox delivery queue integration, native iOS/team push and other Wallet/automation workers remain separate. No claim that all notifications now use this worker.
- Existing inbox-only materialization does not backfill push jobs on later activation; explicit rollout plan needed.
- Physical-device testing, live credential validation, runtime resource and queue lag measurements, durable monitoring and approval before enabling.
