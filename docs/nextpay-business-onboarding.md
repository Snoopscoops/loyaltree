# NextPay per-business onboarding
- Fixed merchant QRPH MDR: 4%, subject to the provider minimum fee. The estimate is not a commission calculation.
- Reconcile commission amounts actually credited by the provider; never infer revenue from the gross merchant fee or initiate a second deduction.
- Super Admin > Businesses > business details > NextPay QRPH. Record onboarding progress and provider identifiers separately. Approval is a manual record, not provider verification.
- Production connectivity: set NEXTAPI_ENVIRONMENT=production and provider-issued live NEXTAPI_CLIENT_ID and NEXTAPI_CLIENT_SECRET on the backend only. Use the admin-only GET /api/v1/admin/nextpay/connection to test authentication through the real GET /v2/merchants API. An authenticated response does not prove production scope; verify credentials with the provider.
- The draft SQL requires explicit migration approval. Existing PayMongo subscription and order-ahead paths are unchanged. No merchant creation, checkout, payout, commission transfer or collection activation is provided by this phase.
- Next: verify provider-side merchant mappings, persist authenticated webhook events with deduplication, reconcile provider postings/allocations, and gate checkout release on regression and provider verification.

## Signed payment event inbox
- Register POST /webhooks/nextapi with the provider only after deploying and approving the migration. Save the provider-issued NEXTAPI_WEBHOOK_SECRET in the backend environment. Subscribe to v2.payment_intent.succeeded, v2.payment_intent.canceled, v2.payment_instrument.payment_received and v2.payment_instrument.payment_settled.
- Verify raw request bytes with the official Svix SDK. Acknowledge supported events only after durable insert; duplicate delivery IDs are ignored. Unknown account/amount fields require reconciliation. No raw payload or personal data is persisted. Admin can view recent events by saved account mapping.
- This inbox cannot mark orders paid, compute revenue, or trigger payouts. Provider-confirmed account ownership, transaction-level deduplication and postings reconciliation remain release gates. No sandbox or live calls are initiated by code changes.
