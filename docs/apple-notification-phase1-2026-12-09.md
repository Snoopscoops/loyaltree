# Apple Wallet Phase 1 repair record — 2026-12-09 (Manila)

Status: PARTIAL — review branch only. No production deployment, database migration, certificate rotation or customer pushes.

## Evidence
- Production Render deployment: af0ed791ba4d7fda3595c70384fcb33a162660f4 (Dec 5). Repair branch based on main 6b1e9a2862a7beb466be4e97b5b61e7a59f3e7e5; compare all intervening changes before deploying.
- 908 registrations / 823 unique tokens / 569 serials; one registered pass topic.
- 724 accepted APNs delivery rows (provider acceptance, not device display).
- 128 unique registered tokens without matching outbox row, including 37 recently registered and 9 with a dirty timestamp. Not proof of failure.
- 774 completed wallet sync jobs, no pending rows at audit.
- 112 HTTP 503 errors on updated-pass route Nov 29–Dec 5. Bounded build queue can return 503, but actual cause not established. Do not blindly increase concurrency.

## Implemented on branch
- Car-lending conditional retrieval now includes the dirty timestamp used in update listing.
- Failed registration lookup returns retryable 503 rather than false 204.
- Failed announcement audience lookup returns retryable 503 rather than unscoped fallback.
- Standard pass cache fingerprint includes geofence config when present in business record (full geofence refresh belongs to Phase 2).
- Read-only certificate metadata/key/topic/team diagnostic script; no credential output.
- Three isolated source regression tests added; not yet executed.

## Remaining Phase 1 gates
- Run certificate script in authorized Render runtime: python tools/apple_certificate_check.py. Check full trust chain and actual APNs connectivity separately. Do not share secrets.
- Test registration rotation and unmatched-token history; no blind resend.
- Repeated announcements: design durable per-announcement notification revision before enqueue, including explicitly targeted resend, no duplicate on automatic retry. Existing notified_at is written after send and cannot safely serve as pre-send revision; older announcements may not be current pass content. Do not add random timestamps or invisible characters. Review persistence/migration separately.
- Review preferences: 68 NULL push_enabled, one true; main.py has no direct references to push_enabled. Establish intended merchant preference semantics before enforcement; no bulk toggles.
- Investigate build saturation with sanitized route diagnostics and controlled workload; preserve bounded worker limits.
- Test all card types and event paths: stamps, points, rewards, coupon/campaign, birthday, ready orders, expiry, lending; Google regression; retry/stale-token handling.
- Run python -m unittest backend.tests.test_apple_phase1_regression backend.tests.test_apple_delivery backend.tests.test_wallet_queue_delivery backend.tests.test_wallet_push_outcomes from repo root. Run broader existing suite and compilation.
- Controlled physical iPhone test with designated account; APNs 200 is not confirmation of receipt.
- Deployment requires explicit approval, verified CI, comparison to live commit and rollback plan.

Phase 2 geofencing payload and refresh trigger fixes, app registration, workers and UI are not included.

## Follow-up implementation and verification (Manila Dec 10)
- 69/69 tests passed on 47f262f153024b81f166d095d31ded018066f6ee, run 48344245924.
- Later 75-test run 48344857264: six new eligibility tests passed; one cache warmup failed because CI runner memory pressure was not isolated. Corrected fixture to seed under explicit non-pressure, then assert real synthetic pressure.
- Fixed duplicate points auxiliaryFields key, order-ready %@ format, stable membership expiry reminder key, and stable available rewards/coupons display.
- Explicit push_enabled=false now suppresses standard loyalty Wallet change messages while preserving pass data and location relevance; true/NULL/missing preserve previous behavior. No database updates. Legacy individual preferences in LoyaltySettings.jsx are not persisted by current config handler; do not claim full preference UI enforcement.
- Apple Wallet HIG (https://developer.apple.com/design/human-interface-guidelines/wallet) limits change messages to time-critical updates and explicitly discourages marketing. Do not force repeat promotional alerts with artificial field revisions. Existing announcement behavior remains a separate policy/product review; no new marketing alerts added. Birthday/campaign/reward availability is displayed, not guaranteed as a dedicated lock-screen alert.
- Certificate diagnostic checks leaf signature against configured intermediate, dates, topic, team and key match. Synthetic certificate tests added; live certificate validity and trusted chain still require authorized environment execution.
- Consolidated isolated CI run 48345358315 started on 757c7b3b039d76af19feefad6b664a03b5811221. Its outcome must be checked before approval. The display model is not Apple OS simulation and cannot certify lock-screen display.
- No production deployment or migration. Historical 503 root cause is still unconfirmed; bounded queue and memory limits intentionally preserved. Live capacity, full device delivery and actual certificate validity remain release gates.

- Verified final code simulation run 48345358315: Ran 80 tests; OK. Compilation and all selected tests passed. Subsequent changes to this record are documentation only.
