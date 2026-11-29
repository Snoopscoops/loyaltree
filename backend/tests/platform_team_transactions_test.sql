-- Run only in a disposable PostgreSQL database after the three team SQL files.
BEGIN;
DO $$
DECLARE a uuid; b uuid; i uuid; c uuid; d text := repeat('a',64);
BEGIN
 INSERT INTO public.lt_platform_members(auth_subject,display_name,email) VALUES('fixture-admin','Fixture Admin','admin@example.invalid') RETURNING id INTO a;
 INSERT INTO public.lt_platform_member_roles VALUES(a,'super_admin');
 i:=lt_platform_private.lt_platform_create_invite(a,'agent@example.invalid','Fixture Agent',ARRAY['support_agent'],d,clock_timestamp()+interval '48 hours');
 BEGIN
  PERFORM lt_platform_private.lt_platform_accept_invite(d,'fixture-agent','wrong@example.invalid');
  RAISE EXCEPTION 'Wrong email accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 b:=lt_platform_private.lt_platform_accept_invite(d,'fixture-agent','agent@example.invalid');
 IF NOT EXISTS(SELECT 1 FROM public.lt_platform_member_roles WHERE member_id=b AND role='support_agent') THEN RAISE EXCEPTION 'Role missing'; END IF;
 BEGIN
  PERFORM lt_platform_private.lt_platform_accept_invite(d,'fixture-agent','agent@example.invalid');
  RAISE EXCEPTION 'Replay accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM lt_platform_private.lt_platform_create_invite(b,'bad@example.invalid','Bad',ARRAY['super_admin'],repeat('b',64),clock_timestamp()+interval '1 hour');
  RAISE EXCEPTION 'Unauthorized invite accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM lt_platform_private.lt_platform_change_member(a,b,ARRAY['finance_admin','support_agent'],true);
 IF (SELECT count(*) FROM public.lt_platform_member_roles WHERE member_id=b)<>2 THEN RAISE EXCEPTION 'Role change failed'; END IF;
 PERFORM lt_platform_private.lt_platform_change_member(a,b,ARRAY['support_agent'],false);
 IF EXISTS(SELECT 1 FROM public.lt_platform_members WHERE id=b AND active) THEN RAISE EXCEPTION 'Suspension failed'; END IF;
 BEGIN
  PERFORM lt_platform_private.lt_platform_change_member(a,a,ARRAY['support_agent'],false);
  RAISE EXCEPTION 'Self change accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 i:=lt_platform_private.lt_platform_create_invite(a,'revoked@example.invalid','Revoked',ARRAY['support_agent'],repeat('c',64),clock_timestamp()+interval '1 hour');
 PERFORM lt_platform_private.lt_platform_revoke_invite(a,i);
 BEGIN
  PERFORM lt_platform_private.lt_platform_accept_invite(repeat('c',64),'fixture-revoked','revoked@example.invalid');
  RAISE EXCEPTION 'Revoked invite accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM public.lt_platform_team_audit WHERE target_id=b AND action='account_suspended') THEN RAISE EXCEPTION 'Audit missing'; END IF;
 IF has_function_privilege('anon','lt_platform_private.lt_platform_accept_invite(text,text,text)','EXECUTE') OR has_function_privilege('authenticated','lt_platform_private.lt_platform_accept_invite(text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Public activation exposed'; END IF;
 IF has_schema_privilege('anon','lt_platform_private','USAGE') OR has_schema_privilege('authenticated','lt_platform_private','USAGE') THEN RAISE EXCEPTION 'Private schema exposed'; END IF;
 IF NOT has_function_privilege('lt_platform_api','lt_platform_private.lt_platform_accept_invite(text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Dedicated role cannot execute'; END IF;
 IF has_table_privilege('lt_platform_api','public.lt_platform_members','INSERT') THEN RAISE EXCEPTION 'Direct membership write exposed'; END IF;
END $$;
ROLLBACK;
