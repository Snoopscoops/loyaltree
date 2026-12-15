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
COMMIT;
