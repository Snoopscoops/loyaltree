-- Draft: apply after platform_team.sql and platform_team_transactions.sql.
BEGIN;
CREATE OR REPLACE FUNCTION lt_platform_private.lt_platform_change_member(p_actor uuid,p_target uuid,p_roles text[],p_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_target public.lt_platform_members%ROWTYPE; v_old_roles text[]; v_roles text[];
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(719841,1);
 IF p_actor IS NULL OR p_target IS NULL OR p_actor=p_target OR p_active IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.lt_platform_members m JOIN public.lt_platform_member_roles r ON r.member_id=m.id WHERE m.id=p_actor AND m.active AND r.role='super_admin')
 THEN RAISE EXCEPTION 'Membership change not authorized' USING ERRCODE='42501'; END IF;
 IF p_roles IS NULL OR cardinality(p_roles)=0 OR EXISTS(SELECT 1 FROM unnest(p_roles) r WHERE r IS NULL OR r NOT IN ('super_admin','operations_admin','finance_admin','technical_admin','support_lead','support_agent','sales_accounts','analyst'))
 THEN RAISE EXCEPTION 'Invalid roles' USING ERRCODE='22023'; END IF;
 SELECT array_agg(DISTINCT r ORDER BY r) INTO v_roles FROM unnest(p_roles) r;
 SELECT * INTO v_target FROM public.lt_platform_members WHERE id=p_target FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Member not found' USING ERRCODE='P0002'; END IF;
 SELECT array_agg(role ORDER BY role) INTO v_old_roles FROM public.lt_platform_member_roles WHERE member_id=p_target;
 IF v_target.active AND 'super_admin'=ANY(v_old_roles) AND (NOT p_active OR NOT ('super_admin'=ANY(v_roles))) AND NOT EXISTS(
 SELECT 1 FROM public.lt_platform_members m JOIN public.lt_platform_member_roles r ON r.member_id=m.id WHERE m.active AND m.id<>p_target AND r.role='super_admin')
 THEN RAISE EXCEPTION 'Last active super admin' USING ERRCODE='23514'; END IF;
 DELETE FROM public.lt_platform_member_roles WHERE member_id=p_target AND NOT (role=ANY(v_roles));
 INSERT INTO public.lt_platform_member_roles(member_id,role) SELECT p_target,unnest(v_roles) ON CONFLICT DO NOTHING;
 IF NOT p_active OR NOT ('operations_admin'=ANY(v_roles)) THEN
 DELETE FROM public.lt_platform_delegations WHERE member_id=p_target;
 END IF;
 UPDATE public.lt_platform_members SET active=p_active WHERE id=p_target;
 IF v_old_roles IS DISTINCT FROM v_roles THEN
 INSERT INTO public.lt_platform_team_audit(actor_id,target_id,action,detail) VALUES(p_actor,p_target,'roles_changed',jsonb_build_object('before',v_old_roles,'after',v_roles));
 END IF;
 IF v_target.active IS DISTINCT FROM p_active THEN
 INSERT INTO public.lt_platform_team_audit(actor_id,target_id,action) VALUES(p_actor,p_target,CASE WHEN p_active THEN 'account_reactivated' ELSE 'account_suspended' END);
 END IF;
END $$;
CREATE OR REPLACE FUNCTION lt_platform_private.lt_platform_revoke_invite(p_actor uuid,p_invite uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_inv public.lt_platform_invites%ROWTYPE;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(719841,1);
 SELECT * INTO v_inv FROM public.lt_platform_invites WHERE id=p_invite FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found' USING ERRCODE='P0002'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.lt_platform_members m JOIN public.lt_platform_member_roles r ON r.member_id=m.id WHERE m.id=p_actor AND m.active AND r.role='super_admin')
 THEN RAISE EXCEPTION 'Revocation not authorized' USING ERRCODE='42501'; END IF;
 IF v_inv.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'Invitation already accepted' USING ERRCODE='23514'; END IF;
 IF v_inv.revoked_at IS NULL THEN
 UPDATE public.lt_platform_invites SET revoked_at=clock_timestamp() WHERE id=p_invite;
 INSERT INTO public.lt_platform_team_audit(actor_id,invite_id,action) VALUES(p_actor,p_invite,'invite_revoked');
 END IF;
END $$;
REVOKE ALL ON FUNCTION lt_platform_private.lt_platform_change_member(uuid,uuid,text[],boolean),lt_platform_private.lt_platform_revoke_invite(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- No runtime write/execute grants until isolated SQL tests and auth integration.
-- API must enforce fresh authentication and derive actor from verified session.
COMMIT;
