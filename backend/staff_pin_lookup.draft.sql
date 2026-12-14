-- DRAFT ONLY. Additive; no staff credential or customer balance is modified.
BEGIN;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS pin_lookup text;
CREATE INDEX IF NOT EXISTS lt_staff_pin_lookup_idx ON public.staff(business_id,pin_lookup)
WHERE pin_lookup IS NOT NULL;
COMMIT;
