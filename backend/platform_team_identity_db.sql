-- Approved shared production identity deployment. Private schema only.
-- Does not enable sign-in or create auth users. Separate restricted DB login required.
BEGIN;
CREATE SCHEMA IF NOT EXISTS lt_team_identity;
REVOKE ALL ON SCHEMA lt_team_identity FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='lt_team_session_reader') THEN
  CREATE ROLE lt_team_session_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION lt_team_identity.session_is_active(p_user uuid,p_session uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
 WHERE s.id=p_session AND s.user_id=p_user AND (s.not_after IS NULL OR s.not_after>now())
 AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND u.raw_app_meta_data->'loyaltytree_team'='true'::jsonb);
$$;
REVOKE ALL ON FUNCTION lt_team_identity.session_is_active(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA lt_team_identity TO lt_team_session_reader;
GRANT EXECUTE ON FUNCTION lt_team_identity.session_is_active(uuid,uuid) TO lt_team_session_reader;
-- Provision a dedicated runtime login separately; do not expose this schema via Data API.
COMMIT;
