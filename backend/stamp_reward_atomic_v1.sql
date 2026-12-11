-- Draft migration: requires production approval before backend deployment.
-- No historical claims are removed. Existing duplicates cause a safe failure.
BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS stamp_reward_claim_once_per_cycle_uidx
 ON public.stamp_reward_claims(business_id,customer_id,card_cycle,milestone_id);

-- Service-only RPC. The API authenticates owner/staff and normalizes the
-- configured rewards before calling. Lock the customer before checking,
-- claiming, and advancing its cycle in one database transaction.
CREATE OR REPLACE FUNCTION public.redeem_standalone_stamp_atomic(
 p_business integer,p_customer integer,p_program integer,p_cycle integer,
 p_count integer,p_rewards jsonb,p_milestone text,p_staff integer,p_branch integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp
AS $$
DECLARE
 c public.customers%ROWTYPE;
 p public.loyalty_programs%ROWTYPE;
 r jsonb;
 available jsonb;
 do_reset boolean;
 today date := (now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
 SELECT * INTO c FROM public.customers WHERE id=p_customer AND business_id=p_business FOR UPDATE;
 IF NOT FOUND OR c.program_id IS DISTINCT FROM p_program OR
    coalesce(c.card_cycle,1)<>p_cycle OR coalesce(c.stamp_count,0)<>p_count THEN
   RETURN jsonb_build_object('ok',false,'reason','card_changed');
 END IF;
 SELECT * INTO p FROM public.loyalty_programs WHERE id=p_program AND business_id=p_business FOR SHARE;
 IF NOT FOUND OR p.card_type IS DISTINCT FROM 'stamp' THEN
   RETURN jsonb_build_object('ok',false,'reason','program_changed');
 END IF;
 IF jsonb_typeof(p_rewards) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rewards)=0 THEN
   RETURN jsonb_build_object('ok',false,'reason','invalid_rewards');
 END IF;
 SELECT item INTO r FROM jsonb_array_elements(p_rewards) AS items(item)
 WHERE (item->>'stamps')::integer<=p_count AND NOT EXISTS (
   SELECT 1 FROM public.stamp_reward_claims x WHERE x.business_id=p_business
   AND x.customer_id=p_customer AND x.card_cycle=p_cycle AND x.milestone_id=item->>'id'
 ) ORDER BY (item->>'stamps')::integer LIMIT 1;
 IF r IS NULL OR r->>'id' IS DISTINCT FROM p_milestone THEN
   RETURN jsonb_build_object('ok',false,'reason','reward_unavailable');
 END IF;
 INSERT INTO public.stamp_reward_claims(business_id,customer_id,card_cycle,milestone_id,
    milestone_stamps,reward_name,staff_id,branch_id,redeemed_at)
 VALUES(p_business,p_customer,p_cycle,p_milestone,(r->>'stamps')::integer,
    r->>'reward_name',p_staff,p_branch,now());
 SELECT coalesce(jsonb_agg(item ORDER BY (item->>'stamps')::integer),'[]'::jsonb) INTO available
 FROM jsonb_array_elements(p_rewards) AS items(item)
 WHERE (item->>'stamps')::integer<=p_count AND NOT EXISTS (
   SELECT 1 FROM public.stamp_reward_claims x WHERE x.business_id=p_business
   AND x.customer_id=p_customer AND x.card_cycle=p_cycle AND x.milestone_id=item->>'id'
 );
 do_reset := p.stamp_reset_after_final IS DISTINCT FROM false AND NOT EXISTS (
   SELECT 1 FROM jsonb_array_elements(p_rewards) AS items(item)
   WHERE (item->>'stamps')::integer>p_count OR NOT EXISTS (
     SELECT 1 FROM public.stamp_reward_claims x WHERE x.business_id=p_business
     AND x.customer_id=p_customer AND x.card_cycle=p_cycle AND x.milestone_id=item->>'id'
   )
 );
 IF do_reset THEN
   UPDATE public.customers SET stamp_count=0,card_cycle=p_cycle+1,reward_unlocked=false,
      card_started_at=today,card_expires_at=CASE WHEN p.card_expiration_enabled
      THEN today+greatest(1,least(3650,coalesce(p.card_validity_days,365))) ELSE NULL END,
      last_card_reset_at=now(),updated_at=now()
   WHERE id=p_customer AND business_id=p_business RETURNING * INTO c;
   available:='[]'::jsonb;
 ELSE
   UPDATE public.customers SET reward_unlocked=jsonb_array_length(available)>0,updated_at=now()
   WHERE id=p_customer AND business_id=p_business RETURNING * INTO c;
 END IF;
 RETURN jsonb_build_object('ok',true,'stamp_count',c.stamp_count,'card_cycle',c.card_cycle,
   'reward_unlocked',c.reward_unlocked,'card_started_at',c.card_started_at,'card_expires_at',c.card_expires_at,
   'last_card_reset_at',c.last_card_reset_at,'updated_at',c.updated_at,'available_rewards',available);
END $$;
REVOKE ALL ON FUNCTION public.redeem_standalone_stamp_atomic(integer,integer,integer,integer,integer,jsonb,text,integer,integer)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_standalone_stamp_atomic(integer,integer,integer,integer,integer,jsonb,text,integer,integer)
 TO service_role;
COMMIT;
NOTIFY pgrst,'reload schema';
