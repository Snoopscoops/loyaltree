# Apple Geofencing Phase 2 — Manila Dec 10, 2026

Staged on consolidated PR #81. No deployment, migration, provider broadcast or customer data change.

## Changes
- Pass-level maxDistance; locations contain latitude, longitude, relevantText only. One radius applies to all locations in a pass, including existing configured regional highlights. Apple OS may use a smaller system-defined distance.
- Refresh on meaningful enabled, pin, radius or message changes; persist business revision. No refresh on unchanged config.
- Validate stored coordinates and reject foreign/inactive branch assignments; deduplicate rounded coordinates and retain existing region/plan filters.
- Paginate customer refresh in pages of 200. A production refresh wakes registered passes, not a location-triggered broadcast. Large audience latency, full pagination/retry and highlighted-business cross-refresh still need review.
- Existing geofence test endpoint now dry-run only; no Apple pushes or Google class notifications. Google class location verification is read-only. UI must clearly communicate dry-run; a future scoped real-device test requires explicit approval.
- Initial offline suite: 84/84 PASS on run 48346176931, commit 4047c49a3b9f4555a364084eaa809487fddd8cd2. Additional filtering test run 48346427154 on commit 148803da5c4d0166f8c588a8f5be7e83eb7f9c13, outcome pending at record creation.

## Remaining
- Verify actual signed pass schema and cache refresh end to end, including highlight changes and branch plan changes.
- Review legacy branchless pin handling and owner UI copy for radius/frequency. No guarantee of per-day or per-week notification counts in Apple Wallet.
- Add simulated near/far/exit/re-entry model; cannot verify Apple OS lock-screen behavior without a device. Confirm live credentials separately.
- No Wallet-only foot traffic tracking: location relevance occurs on device; no entry/exit event is sent to LoyaltyTree. Phase 6 requires separate opt-in tracking.
- Sources: https://developer.apple.com/documentation/walletpasses/pass and https://developer.apple.com/documentation/WalletPasses/showing-a-pass-on-the-lock-screen

Production approval remains separate.

## Follow-up repair and verification
- Confirmed GitHub Actions 48346427154 and 48351181868 successful, including compilation and scoped refresh in 200/200/1 pages.
- CI 48351670027 passed with actual pass-builder relevance block, malformed legacy frequency fields, and merchant-scoped customer preview tests. Intermediate commit 0dd0fb0 had a failed Apple run; the subsequent test-fixture update and full rerun passed.
- Website diagnostics now visible under Automations: read-only settings and configuration check via a separate GET /geofence/preview endpoint (legacy backend cannot accidentally turn this into a POST broadcast). No send or write buttons added. Radius and repeat-frequency limits explicitly explained.
- Optional customer_public_id preview is scoped to the authenticated business; foreign customer returns 404, database failure 503. This is not a real test notification. Google class check remains read-only.
- Added cache invalidation regression on radius, pin, and enable changes. Final CI for commit 174c84927395b3dc775fb871d84f0fc59e778992 must be verified before release.
- Open gates: signed live pass retrieval and physical iPhone entry/exit/re-entry; no simulator can verify actual Wallet lock-screen presentation. Cross-highlight and plan/branch-change propagation, legacy branchless settings review, and refresh failures/retry/durability require separate review before deployment. Native UI wording will be included in the approved app phase, without a new build now.
- No database migration, provider pushes, production deployment, or mobile builds. Keep Phase 2 partially verified until the remaining gates are evidenced; proceed to independent Phase 3 analysis without marking Phase 2 complete.
