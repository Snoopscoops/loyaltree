\set ON_ERROR_STOP on
\ir ../geofence_schedule_sync.draft.sql
SET ROLE service_role;
DO $$
DECLARE r record; n integer;
BEGIN
 SELECT * INTO r FROM public.lt_geofence_schedule_claim(81001,'revision1','00000000-0000-4000-8000-000000000001');
 IF r.customer_cursor<>0 OR r.complete THEN RAISE EXCEPTION 'claim initial state'; END IF;
 SELECT count(*) INTO n FROM public.lt_geofence_schedule_claim(81001,'revision2','00000000-0000-4000-8000-000000000002');
 IF n<>0 THEN RAISE EXCEPTION 'live lease stolen'; END IF;
 IF public.lt_geofence_schedule_finish(81001,'revision1','00000000-0000-4000-8000-000000000002',25,true,false) THEN RAISE EXCEPTION 'wrong lease accepted'; END IF;
 IF NOT public.lt_geofence_schedule_finish(81001,'revision1','00000000-0000-4000-8000-000000000001',25,true,false) THEN RAISE EXCEPTION 'checkpoint failure'; END IF;
 SELECT * INTO r FROM public.lt_geofence_schedule_claim(81001,'revision1','00000000-0000-4000-8000-000000000002');
 IF r.customer_cursor<>25 OR NOT r.google_done THEN RAISE EXCEPTION 'restart lost checkpoint'; END IF;
 IF NOT public.lt_geofence_schedule_finish(81001,'revision1','00000000-0000-4000-8000-000000000002',27,true,true) THEN RAISE EXCEPTION 'finish failure'; END IF;
 SELECT count(*) INTO n FROM public.lt_geofence_schedule_claim(81001,'revision1','00000000-0000-4000-8000-000000000003');
 IF n<>0 THEN RAISE EXCEPTION 'completed work repeated'; END IF;
 SELECT * INTO r FROM public.lt_geofence_schedule_claim(81001,'revision2','00000000-0000-4000-8000-000000000003');
 IF r.customer_cursor<>0 OR r.google_done THEN RAISE EXCEPTION 'transition did not reset'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_table_privilege('authenticated','public.lt_geofence_schedule_sync','SELECT') OR has_function_privilege('anon','public.lt_geofence_schedule_claim(integer,text,uuid)','EXECUTE') THEN RAISE EXCEPTION 'public access leak'; END IF;
END $$;
