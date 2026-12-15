# NextPay per-business onboarding
- Fixed merchant QRPH MDR: 4%, subject to the provider minimum fee. The estimate is not a commission calculation.
- Reconcile commission amounts actually credited by the provider; never infer revenue from the gross merchant fee or initiate a second deduction.
- Super Admin > Businesses > business details > NextPay QRPH. Record onboarding progress and provider identifiers separately. Approval is a manual record, not provider verification.
- Production connectivity: set NEXTAPI_ENVIRONMENT=production and provider-issued live NEXTAPI_CLIENT_ID and NEXTAPI_CLIENT_SECRET on the backend only. Use the admin-only GET /api/v1/admin/nextpay/connection to test authentication through the real GET /v2/merchants API. An authenticated response does not prove production scope; verify credentials with the provider.
- The draft SQL requires explicit migration approval. Existing PayMongo subscription and order-ahead paths are unchanged. No merchant creation, checkout, payout, commission transfer or collection activation is provided by this phase.
- Next: verify provider-side merchant mappings, persist authenticated webhook events with deduplication, reconcile provider postings/allocations, and gate checkout release on regression and provider verification.
