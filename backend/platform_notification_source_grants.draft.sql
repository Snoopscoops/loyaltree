-- REVIEW DRAFT: apply only after owner approval, then provision the separate
-- login credential privately. No credentials, client grants or feature changes.
BEGIN;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='lt_notification_source_read') THEN
   RAISE EXCEPTION 'Review existing notification source role before applying';
 END IF;
 CREATE ROLE lt_notification_source_read NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
END $$;
-- Existing production tables already use RLS. Refuse to apply otherwise.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname IN ('owner_app_devices','businesses') AND NOT c.relrowsecurity) THEN
   RAISE EXCEPTION 'Source tables require RLS';
 END IF;
END $$;
GRANT USAGE ON SCHEMA public TO lt_notification_source_read;
GRANT SELECT(id,business_id,role,platform,token,alerts_on) ON public.owner_app_devices TO lt_notification_source_read;
GRANT SELECT(id,public_id) ON public.businesses TO lt_notification_source_read;
CREATE POLICY lt_notification_source_owner_android ON public.owner_app_devices FOR SELECT TO lt_notification_source_read
 USING(role='owner' AND platform='android' AND alerts_on IS TRUE);
CREATE POLICY lt_notification_source_business ON public.businesses FOR SELECT TO lt_notification_source_read
 USING(EXISTS(SELECT 1 FROM public.owner_app_devices d WHERE d.business_id=businesses.id));
COMMIT;
