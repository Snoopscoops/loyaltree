-- Owner reward-stamp edits: balance and both audit records commit together.
BEGIN;
CREATE OR REPLACE FUNCTION public.owner_reward_stamp_edit_v1(
 p_business integer,p_customer integer,p_program integer,p_expected_count integer,
 p_expected_cycle integer,p_patch jsonb,p_rewards jsonb,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE
 c public.customers%ROWTYPE;
 p public.loyalty_programs%ROWTYPE;
 old_count integer;
 new_count integer;
 available jsonb;
 patch jsonb;
 assignments text;
 transaction_ref uuid;
BEGIN
 SELECT * INTO c FROM public.customers WHERE id=p_customer AND business_id=p_business FOR UPDATE;
 IF NOT FOUND OR coalesce(c.stamp_count,0)<>p_expected_count OR coalesce(c.card_cycle,1)<>p_expected_cycle
    OR (c.program_id IS NOT NULL AND c.program_id IS DISTINCT FROM p_program) THEN
   RETURN jsonb_build_object('ok',false,'reason','card_changed');
 END IF;
 SELECT * INTO p FROM public.loyalty_programs WHERE id=p_program AND business_id=p_business FOR SHARE;
 IF NOT FOUND OR p.card_type NOT IN ('stamp','hybrid') THEN
   RETURN jsonb_build_object('ok',false,'reason','program_changed');
 END IF;
 IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR NOT (p_patch ? 'stamp_count')
    OR jsonb_typeof(p_rewards) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rewards)=0 THEN
   RAISE EXCEPTION 'invalid stamp edit';
 END IF;
 IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) AS k(key) WHERE key NOT IN (
    'name','address','age','age_bracket','phone','email','birthday','birthday_month','birthday_day',
    'occupation','gender','last_order_date','stamp_count','points_balance','multipass_sessions_remaining',
    'membership_status','membership_start_date','membership_expires_at','vip_points','tier_stamp_count',
    'vip_manual_tier_id','employee_id_number','employee_position','employee_start_date','reward_unlocked','updated_at'
 )) THEN RAISE EXCEPTION 'invalid customer patch field'; END IF;
 old_count:=coalesce(c.stamp_count,0);
 new_count:=(p_patch->>'stamp_count')::integer;
 IF new_count IS NULL OR new_count<0 THEN RAISE EXCEPTION 'invalid stamp balance'; END IF;
 SELECT coalesce(jsonb_agg(item ORDER BY (item->>'stamps')::integer),'[]'::jsonb) INTO available
 FROM jsonb_array_elements(p_rewards) AS items(item)
 WHERE (item->>'stamps')::integer<=new_count AND NOT EXISTS (
   SELECT 1 FROM public.stamp_reward_claims x WHERE x.business_id=p_business AND x.customer_id=p_customer
   AND x.card_cycle=coalesce(c.card_cycle,1) AND x.milestone_id=item->>'id'
 );
 patch:=p_patch||jsonb_build_object('reward_unlocked',jsonb_array_length(available)>0,'updated_at',now());
 SELECT string_agg(format('%I = src.%I',key,key),', ' ORDER BY key) INTO assignments FROM jsonb_object_keys(patch) AS k(key);
 EXECUTE format('UPDATE public.customers AS dst SET %s FROM jsonb_populate_record(NULL::public.customers,$1) AS src WHERE dst.id=$2 AND dst.business_id=$3 RETURNING dst.*',assignments)
 INTO c USING patch,p_customer,p_business;
 IF new_count<>old_count THEN
   INSERT INTO public.stamp_adjustments(business_id,customer_id,delta,old_count,new_count,reason)
   VALUES(p_business,p_customer,new_count-old_count,old_count,new_count,left(coalesce(nullif(trim(p_reason),''),'Owner correction'),200));
   INSERT INTO public.transaction_audit(business_id,customer_id,actor_type,action,status,delta,balance_before,balance_after,reason,metadata,response_json,completed_at)
   VALUES(p_business,p_customer,'owner','stamp_adjust','success',new_count-old_count,old_count,new_count,
     left(coalesce(nullif(trim(p_reason),''),'Owner correction'),200),
     jsonb_build_object('source','owner_manual_stamp_edit','card_type',p.card_type,'card_cycle',coalesce(c.card_cycle,1)),
     jsonb_build_object('stamp_count',new_count,'reward_unlocked',c.reward_unlocked,'available_rewards',available),now())
   RETURNING transaction_id INTO transaction_ref;
 END IF;
 RETURN jsonb_build_object('ok',true,'customer',to_jsonb(c),'available_rewards',available,'delta',new_count-old_count,'transaction_id',transaction_ref);
END $$;
REVOKE ALL ON FUNCTION public.owner_reward_stamp_edit_v1(integer,integer,integer,integer,integer,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.owner_reward_stamp_edit_v1(integer,integer,integer,integer,integer,jsonb,jsonb,text) TO service_role;
COMMIT;
NOTIFY pgrst,'reload schema';
