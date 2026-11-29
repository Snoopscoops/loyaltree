-- Draft, apply after platform_team.sql in an isolated database first.
-- Only a trusted backend may call these routines. The backend must derive
-- actor and verified identity from its authentication provider, never request JSON.
BEGIN;
CREATE SCHEMA IF NOT EXISTS lt_platform_private;
REVOKE ALL ON SCHEMA lt_platform_private FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION lt_platform_private.lt_platform_inviter_allowed(p_actor uuid,p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(cardinality(p_roles)>0 AND NOT EXISTS (
 SELECT 1 FROM unnest(p_roles) r WHERE r IS NULL OR r NOT IN
 ('super_admin','operations_admin','finance_admin','technical_admin','support_lead','support_agent','sales_accounts','analyst'))
 AND EXISTS (SELECT 1 FROM public.lt_platform_members m WHERE m.id=p_actor AND m.active AND (
 EXISTS (SELECT 1 FROM public.lt_platform_member_roles r WHERE r.member_id=m.id AND r.role='super_admin')
 OR (p_roles=ARRAY['support_agent']::text[] AND
 EXISTS (SELECT 1 FROM public.lt_platform_member_roles r WHERE r.member_id=m.id AND r.role='operations_admin') AND
 EXISTS (SELECT 1 FROM public.lt_platform_delegations d WHERE d.member_id=m.id AND d.permission='team.invite_support_agent'))
 )),false);
$$;
CREATE OR REPLACE FUNCTION lt_platform_private.lt_platform_create_invite(p_actor uuid,p_email text,p_name text,p_roles text[],p_digest text,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_now timestamptz;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(719841,1);
 v_now:=clock_timestamp();
 IF NOT lt_platform_private.lt_platform_inviter_allowed(p_actor,p_roles) THEN RAISE EXCEPTION 'Invitation not authorized' USING ERRCODE='42501'; END IF;
 IF p_expires IS NULL OR p_expires<=v_now OR p_expires>v_now+interval '7 days' OR
 p_email IS NULL OR length(btrim(p_email)) NOT BETWEEN 3 AND 254 OR
 p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 100 OR
 p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN
 RAISE EXCEPTION 'Invalid invitation' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.lt_platform_members WHERE lower(btrim(email))=lower(btrim(p_email))) THEN
 RAISE EXCEPTION 'Membership already exists' USING ERRCODE='23505'; END IF;
 INSERT INTO public.lt_platform_invites(email,display_name,token_digest,created_by,created_at,expires_at)
 VALUES(lower(btrim(p_email)),btrim(p_name),p_digest,p_actor,v_now,p_expires) RETURNING id INTO v_id;
 INSERT INTO public.lt_platform_invite_roles(invite_id,role) SELECT v_id,r FROM (SELECT DISTINCT unnest(p_roles) r) x;
 INSERT INTO public.lt_platform_team_audit(actor_id,invite_id,action) VALUES(p_actor,v_id,'invite_created');
 RETURN v_id;
END $$;
CREATE OR REPLACE FUNCTION lt_platform_private.lt_platform_accept_invite(p_digest text,p_subject text,p_verified_email text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_inv public.lt_platform_invites%ROWTYPE; v_id uuid; v_roles text[]; v_now timestamptz;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(719841,1);
 SELECT * INTO v_inv FROM public.lt_platform_invites WHERE token_digest=p_digest FOR UPDATE;
 v_now:=clock_timestamp();
 IF NOT FOUND OR v_inv.accepted_at IS NOT NULL OR v_inv.revoked_at IS NOT NULL OR v_inv.expires_at<=v_now
 OR p_verified_email IS NULL OR lower(btrim(p_verified_email))<>v_inv.email
 OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 255 THEN
 RAISE EXCEPTION 'Invalid invitation' USING ERRCODE='42501'; END IF;
 SELECT array_agg(role ORDER BY role) INTO v_roles FROM public.lt_platform_invite_roles WHERE invite_id=v_inv.id;
 IF NOT lt_platform_private.lt_platform_inviter_allowed(v_inv.created_by,v_roles) THEN RAISE EXCEPTION 'Invalid invitation' USING ERRCODE='42501'; END IF;
 INSERT INTO public.lt_platform_members(auth_subject,display_name,email)
 VALUES(p_subject,v_inv.display_name,v_inv.email) RETURNING id INTO v_id;
 INSERT INTO public.lt_platform_member_roles(member_id,role) SELECT v_id,unnest(v_roles);
 UPDATE public.lt_platform_invites SET accepted_at=v_now,accepted_by=v_id WHERE id=v_inv.id;
 INSERT INTO public.lt_platform_team_audit(actor_id,target_id,invite_id,action) VALUES(v_id,v_id,v_inv.id,'invite_accepted');
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION lt_platform_private.lt_platform_inviter_allowed(uuid,text[]),lt_platform_private.lt_platform_create_invite(uuid,text,text,text[],text,timestamptz),lt_platform_private.lt_platform_accept_invite(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
-- Deliberately disabled: no execute or table write grants until the dedicated
-- trusted transaction execution role and verified session adapter are reviewed.
-- All future role/revocation mutations must acquire the same advisory lock.
COMMIT;
