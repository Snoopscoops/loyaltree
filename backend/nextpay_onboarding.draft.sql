-- DRAFT: apply only after explicit migration approval. No payments or existing rows changed.
BEGIN;
CREATE TABLE IF NOT EXISTS public.merchant_nextpay_onboarding (
    business_id bigint PRIMARY KEY REFERENCES public.businesses(id) ON DELETE RESTRICT,
    state text NOT NULL DEFAULT 'not_started' CHECK (state IN
        ('not_started','documents_pending','submitted','verification_pending','approval_recorded','restricted')),
    merchant_id uuid UNIQUE,
    account_id uuid UNIQUE,
    note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (state <> 'approval_recorded' OR (merchant_id IS NOT NULL AND account_id IS NOT NULL))
);
ALTER TABLE public.merchant_nextpay_onboarding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_nextpay_onboarding FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.merchant_nextpay_onboarding TO service_role;
COMMENT ON TABLE public.merchant_nextpay_onboarding IS 'Admin-recorded NextPay onboarding; never authorizes collection or payouts.';
CREATE TABLE IF NOT EXISTS public.merchant_nextpay_webhook_events (
    delivery_id text PRIMARY KEY CHECK (length(delivery_id) BETWEEN 1 AND 200),
    event_name text NOT NULL CHECK (event_name IN ('v2.payment_intent.succeeded','v2.payment_intent.canceled','v2.payment_instrument.payment_received','v2.payment_instrument.payment_settled')),
    resource_id uuid,
    account_id uuid,
    amount_centavos bigint CHECK (amount_centavos BETWEEN 0 AND 9000000000000),
    requires_review boolean NOT NULL DEFAULT true CHECK (requires_review),
    received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nextpay_events_account_received_idx ON public.merchant_nextpay_webhook_events(account_id, received_at DESC);
ALTER TABLE public.merchant_nextpay_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_nextpay_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.merchant_nextpay_webhook_events TO service_role;
COMMENT ON TABLE public.merchant_nextpay_webhook_events IS 'Signed webhook delivery inbox; not a financial ledger. No raw payloads or customer details.';
COMMIT;
