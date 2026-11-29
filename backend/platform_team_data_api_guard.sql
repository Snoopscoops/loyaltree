-- Draft, do not activate pgrst.db_pre_request until live verification and
-- GraphQL/Storage/Realtime access review are complete.
BEGIN;
CREATE SCHEMA IF NOT EXISTS lt_team_gateway;
REVOKE ALL ON SCHEMA lt_team_gateway FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION lt_team_gateway.deny_employee_direct_data_api()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE claims jsonb; subject uuid;
BEGIN
 claims:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
 -- Preserve non-employee service/anonymous traffic. No caller-provided headers.
 IF claims->>'role' IS DISTINCT FROM 'authenticated' THEN RETURN; END IF;
 IF claims->'app_metadata'->'loyaltytree_team'='true'::jsonb THEN
  RAISE insufficient_privilege USING MESSAGE='Use the LoyaltyTree team API';
 END IF;
 IF claims->>'sub' IS NULL THEN RETURN; END IF;
 BEGIN
  subject:=(claims->>'sub')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN
  RETURN;
 END;
 IF EXISTS(SELECT 1 FROM auth.users u WHERE u.id=subject AND u.raw_app_meta_data->'loyaltytree_team'='true'::jsonb) THEN
  RAISE insufficient_privilege USING MESSAGE='Use the LoyaltyTree team API';
 END IF;
END $$;
REVOKE ALL ON FUNCTION lt_team_gateway.deny_employee_direct_data_api() FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA lt_team_gateway TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION lt_team_gateway.deny_employee_direct_data_api() TO anon,authenticated,service_role;
-- Explicit activation (not part of this migration):
-- ALTER ROLE authenticator SET pgrst.db_pre_request='lt_team_gateway.deny_employee_direct_data_api';
-- NOTIFY pgrst, 'reload config';
COMMIT;
