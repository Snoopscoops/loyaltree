-- Draft, apply only with explicit migration approval.
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='lt_recap_publisher') THEN
  CREATE ROLE lt_recap_publisher NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 END IF;
END $$;
GRANT USAGE ON SCHEMA public TO lt_recap_publisher;
GRANT SELECT,INSERT ON public.lt_weekly_recaps,public.lt_weekly_recap_deliveries,public.lt_notification_events TO lt_recap_publisher;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['lt_weekly_recaps','lt_weekly_recap_deliveries','lt_notification_events'] LOOP
  EXECUTE format('CREATE POLICY lt_recap_publish_read ON public.%I FOR SELECT TO lt_recap_publisher USING(true)',t);
  EXECUTE format('CREATE POLICY lt_recap_publish_insert ON public.%I FOR INSERT TO lt_recap_publisher WITH CHECK(true)',t);
 END LOOP;
END $$;
COMMIT;
