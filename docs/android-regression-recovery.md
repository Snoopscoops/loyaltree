# Android regression recovery — acceptance gate

Build from commit containing this patch using existing working Gradle scaffold and original resources. No production promotion before compiling and acceptance.

- Home customer metric uses successful stats data independently of revenue analytics. Rewards today uses the owner-scoped /home-metrics endpoint with exact Manila-day recorded redemption counts; unavailable is shown as —, never a fabricated zero or UTC bucket.
- Restore Home POI entry; direct customer, product, staff and business reports; separate Support Chat, Recaps, Help Center and Notification Center navigation. Disabled services remain explicit; no bypass of feature flags or employee authentication.
- Menu category rewards scoped to owner and existing program eligibility API. Stock +/- edits a draft opening quantity, not committed stock; save is explicit, preserve reservations and consumed quantities. Shared and variant pools remain independent.
- Preserve original logo asset, remove circular clipping; check launcher on-device before release.
- Redemption uses explicit confirmation, exact prize IDs, idempotency key, server response and fresh card state. Verify scan and order checkout separately. Do not change server milestone semantics without verified business requirements.

Required: Android compile, owner/manager/cashier login, logo parity, Home metrics including no revenue tracking and plan-limited cases, POI routes, narrow analytics labels, staff activity and shift, category selection and inventory, point and stamp redemption, wallet sync. Verify support, recaps, notifications and team login only after production runtime activation. No iOS build or distribution until Android acceptance passes.
