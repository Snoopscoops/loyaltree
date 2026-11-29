-- Review and test in disposable PostgreSQL before production migration.
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='lt_platform_api') THEN
  CREATE ROLE lt_platform_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION lt_platform_private.lt_platform_revoke_failed_delivery(p_subject text,p_invite uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_inv public.lt_platform_invites%ROWTYPE;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(719841,1);
 SELECT i.* INTO v_inv FROM public.lt_platform_invites i JOIN public.lt_platform_members m ON m.id=i.created_by WHERE i.id=p_invite AND m.auth_subject=p_subject FOR UPDATE OF i;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found' USING ERRCODE='P0002'; END IF;
 IF v_inv.accepted_at IS NULL AND v_inv.revoked_at IS NULL THEN
 UPDATE public.lt_platform_invites SET revoked_at=clock_timestamp() WHERE id=p_invite;
 INSERT INTO public.lt_platform_team_audit(actor_id,invite_id,action,detail) VALUES(v_inv.created_by,p_invite,'invite_revoked',jsonb_build_object('reason','delivery_unconfirmed'));
 END IF;
END $$;
ALTER FUNCTION lt_platform_private.lt_platform_create_invite(uuid,text,text,text[],text,timestamptz) SECURITY DEFINER;
ALTER FUNCTION lt_platform_private.lt_platform_accept_invite(text,text,text) SECURITY DEFINER;
ALTER FUNCTION lt_platform_private.lt_platform_change_member(uuid,uuid,text[],boolean) SECURITY DEFINER;
ALTER FUNCTION lt_platform_private.lt_platform_revoke_invite(uuid,uuid) SECURITY DEFINER;
REVOKE ALL ON FUNCTION lt_platform_private.lt_platform_revoke_failed_delivery(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA public,lt_platform_private TO lt_platform_api;
GRANT SELECT ON public.lt_platform_members,public.lt_platform_member_roles,public.lt_platform_delegations TO lt_platform_api;
CREATE POLICY lt_platform_api_read_members ON public.lt_platform_members FOR SELECT TO lt_platform_api USING (true);
CREATE POLICY lt_platform_api_read_roles ON public.lt_platform_member_roles FOR SELECT TO lt_platform_api USING (true);
CREATE POLICY lt_platform_api_read_delegations ON public.lt_platform_delegations FOR SELECT TO lt_platform_api USING (true);
GRANT EXECUTE ON FUNCTION lt_platform_private.lt_platform_create_invite(uuid,text,text,text[],text,timestamptz),lt_platform_private.lt_platform_accept_invite(text,text,text),lt_platform_private.lt_platform_change_member(uuid,uuid,text[],boolean),lt_platform_private.lt_platform_revoke_invite(uuid,uuid),lt_platform_private.lt_platform_revoke_failed_delivery(text,uuid) TO lt_platform_api;
-- No direct table write privileges, no login credentials, no grant to merchant roles.
-- A separately provisioned dedicated runtime login may inherit this role after review.
COMMIT;
