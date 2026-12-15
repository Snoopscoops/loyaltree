# NextPay per-business onboarding (phase 1)
- Negotiated QRPH fee: 4% merchant-funded. No fee is added to customer checkout.
- Quote function models the agreed Option 2: NextPay up to PHP 3 from the 4%, remaining amount to LoyaltyTree. For amounts below PHP 75, NextPay receives the full rounded fee. Reconcile actual provider fees before any commission transfer.
- Super Admin > Businesses > business details > NextPay QRPH. Record each business's onboarding progress and provider identifiers separately. Approval is a manual record, not provider verification.
- The draft SQL requires explicit approval before execution. No migration, merchant creation, QRPH checkout, payout, commission transfer or live activation is performed by this change.
- Existing PayMongo subscription and order-ahead paths are intentionally unchanged. Legacy owner payment setup is not an active NextPay checkout. Next phase: verified sandbox adapter, webhook signature verification, provider-confirmed merchant/account mapping, idempotent checkout/reconciliation, and owner UI release.
