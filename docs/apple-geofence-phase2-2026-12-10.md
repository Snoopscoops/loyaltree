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
