-- Isolated PostgreSQL only. No real auth identities.
BEGIN;
DO $$
BEGIN
 PERFORM set_config('request.jwt.claims','{"role":"anon"}',true);
 PERFORM lt_team_gateway.deny_employee_direct_data_api();
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM lt_team_gateway.deny_employee_direct_data_api();
 PERFORM set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000001","app_metadata":{"loyaltytree_team":true}}',true);
 BEGIN
  PERFORM lt_team_gateway.deny_employee_direct_data_api();
  RAISE EXCEPTION 'Employee direct access not blocked';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000001","user_metadata":{"loyaltytree_team":true}}',true);
 PERFORM lt_team_gateway.deny_employee_direct_data_api();
 INSERT INTO auth.users(id,raw_app_meta_data) VALUES('00000000-0000-0000-0000-000000000001','{"loyaltytree_team":true}');
 PERFORM set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000001","app_metadata":{}}',true);
 BEGIN
  PERFORM lt_team_gateway.deny_employee_direct_data_api();
  RAISE EXCEPTION 'Stale employee claim not blocked';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
