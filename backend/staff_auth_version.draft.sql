-- DRAFT ONLY: apply after compatibility review and explicit approval.
-- Existing staff sessions start at version zero. Sensitive account changes
-- revoke prior tokens atomically; no PINs or customer balances are modified.
BEGIN;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS auth_version bigint NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.lt_staff_auth_version_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.pin IS DISTINCT FROM OLD.pin
     OR NEW.pin_hash IS DISTINCT FROM OLD.pin_hash
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.permissions IS DISTINCT FROM OLD.permissions THEN
    NEW.auth_version := OLD.auth_version + 1;
  ELSE
    NEW.auth_version := OLD.auth_version;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.lt_staff_auth_version_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lt_staff_auth_version_guard() TO service_role;
DROP TRIGGER IF EXISTS lt_staff_auth_version_guard ON public.staff;
CREATE TRIGGER lt_staff_auth_version_guard BEFORE UPDATE ON public.staff
FOR EACH ROW EXECUTE FUNCTION public.lt_staff_auth_version_guard();
COMMIT;
