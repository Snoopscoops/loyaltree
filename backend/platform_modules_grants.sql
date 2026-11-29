-- Draft; run only after all module schema migrations on an isolated database.
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='lt_modules_api') THEN
   CREATE ROLE lt_modules_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 END IF;
END $$;
GRANT USAGE ON SCHEMA public TO lt_modules_api;
GRANT SELECT ON public.lt_platform_members,public.lt_platform_member_roles,public.lt_platform_delegations TO lt_modules_api;
CREATE POLICY lt_modules_members_read ON public.lt_platform_members FOR SELECT TO lt_modules_api USING(true);
CREATE POLICY lt_modules_roles_read ON public.lt_platform_member_roles FOR SELECT TO lt_modules_api USING(true);
CREATE POLICY lt_modules_delegations_read ON public.lt_platform_delegations FOR SELECT TO lt_modules_api USING(true);
GRANT SELECT,INSERT,UPDATE ON public.lt_support_tickets,public.lt_support_reads,public.lt_platform_feature_rules,public.lt_notification_inbox,public.lt_notification_push TO lt_modules_api;
GRANT SELECT,INSERT ON public.lt_support_messages,public.lt_support_assignment_events,public.lt_notification_events,public.lt_platform_feature_audit TO lt_modules_api;
GRANT SELECT ON public.lt_weekly_recaps TO lt_modules_api;
GRANT USAGE ON SEQUENCE public.lt_support_messages_id_seq,public.lt_support_assignment_events_id_seq TO lt_modules_api;
-- Restricted server connection, not a client identity. The API must still enforce
-- actor and tenant boundaries transactionally; no role membership granted to users.
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['lt_support_tickets','lt_support_reads','lt_platform_feature_rules','lt_notification_inbox','lt_notification_push'] LOOP
  EXECUTE format('CREATE POLICY lt_modules_runtime ON public.%I FOR ALL TO lt_modules_api USING(true) WITH CHECK(true)',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['lt_support_messages','lt_support_assignment_events','lt_notification_events','lt_platform_feature_audit'] LOOP
  EXECUTE format('CREATE POLICY lt_modules_read ON public.%I FOR SELECT TO lt_modules_api USING(true)',t);
  EXECUTE format('CREATE POLICY lt_modules_insert ON public.%I FOR INSERT TO lt_modules_api WITH CHECK(true)',t);
 END LOOP;
END $$;
GRANT UPDATE(materialized_at) ON public.lt_notification_events TO lt_modules_api;
CREATE POLICY lt_modules_events_materialize ON public.lt_notification_events FOR UPDATE TO lt_modules_api USING(true) WITH CHECK(true);
CREATE POLICY lt_modules_recaps_read ON public.lt_weekly_recaps FOR SELECT TO lt_modules_api USING(true);
COMMIT;
