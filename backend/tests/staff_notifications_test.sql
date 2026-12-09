\set ON_ERROR_STOP on
CREATE TABLE public.branches(id bigint PRIMARY KEY,business_id bigint NOT NULL,public_id text,is_active boolean);
CREATE TABLE public.staff(id bigint PRIMARY KEY,business_id bigint NOT NULL,branch_id bigint,role text,is_active boolean);
GRANT SELECT,UPDATE ON public.staff TO service_role;
GRANT SELECT ON public.branches TO service_role;
INSERT INTO public.businesses(id) VALUES(81001),(81002);
INSERT INTO public.branches VALUES(81001,81001,'north',true),(81002,81001,'south',true),(81003,81002,'foreign',true);
INSERT INTO public.staff VALUES(81001,81001,81001,'manager',true),(81002,81001,81001,'cashier',true),
 (81003,81001,81002,'cashier',true),(81004,81001,81001,'cashier',false),(81005,81002,81003,'cashier',true);
\ir ../staff_notifications.sql
SET ROLE service_role;
DO $$
DECLARE result record; notice uuid; n integer;
BEGIN
 SELECT * INTO result FROM public.lt_staff_notice_create(81001,'manager',81001,'north','00000000-0000-4000-8000-000000000001','Title','Body');
 notice:=result.notice_id;
 IF result.recipient_count<>1 OR result.duplicate THEN RAISE EXCEPTION 'incorrect recipient selection'; END IF;
 SELECT * INTO result FROM public.lt_staff_notice_create(81001,'manager',81001,'north','00000000-0000-4000-8000-000000000001','Title','Body');
 IF result.notice_id<>notice OR NOT result.duplicate THEN RAISE EXCEPTION 'idempotency failed'; END IF;
 BEGIN
  PERFORM public.lt_staff_notice_create(81001,'manager',81001,'south','00000000-0000-4000-8000-000000000002','Title','Body');
  RAISE EXCEPTION 'other branch allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.lt_staff_notice_create(81001,'cashier',81002,'north','00000000-0000-4000-8000-000000000002','Title','Body');
  RAISE EXCEPTION 'cashier allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 SELECT count(*) INTO n FROM public.lt_staff_notice_inbox(81001,81002,50);
 IF n<>1 THEN RAISE EXCEPTION 'missing notice'; END IF;
 IF public.lt_staff_notice_read(81001,81003,notice) THEN RAISE EXCEPTION 'wrong reader'; END IF;
 IF NOT public.lt_staff_notice_read(81001,81002,notice) THEN RAISE EXCEPTION 'read failed'; END IF;
 UPDATE public.staff SET branch_id=81002 WHERE id=81002;
 SELECT count(*) INTO n FROM public.lt_staff_notice_inbox(81001,81002,50);
 IF n<>0 THEN RAISE EXCEPTION 'moved staff retained access'; END IF;
 SELECT * INTO result FROM public.lt_staff_notice_create(81001,'owner',NULL,'','00000000-0000-4000-8000-000000000003','Title','Body');
 IF result.recipient_count<>3 THEN RAISE EXCEPTION 'incorrect owner recipients'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_table_privilege('authenticated','public.lt_staff_notices','SELECT') OR
 has_function_privilege('anon','public.lt_staff_notice_create(bigint,text,bigint,text,uuid,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'public access leak'; END IF;
END $$;
