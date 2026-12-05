-- Requires churn_discount_manual_v5.sql. Applies only to owner-approved coupons.
-- The legacy automatic reminder schedule and its plan rules are unchanged.
BEGIN;
CREATE OR REPLACE FUNCTION public.churn_manual_coupon_batch(
  p_business_id bigint, p_percent integer, p_validity integer,
  p_inactivity integer, p_reward_kind text, p_item text, p_approval text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE

 local_day date := (now() AT TIME ZONE 'Asia/Manila')::date;
 candidate record; consent public.churn_marketing_consent%ROWTYPE;
 member public.customers%ROWTYPE; activity_day date; cap integer;
 campaign_key text; campaign_id_value bigint; coupon_key text; issue_id_value bigint;
 source_key text; expiry date; issued_count integer := 0;
 chosen jsonb; fingerprint text; offer_label text;

BEGIN
 IF p_reward_kind IS NULL OR p_reward_kind NOT IN ('percent_discount','free_item')
    OR (p_reward_kind='percent_discount' AND (p_percent IS NULL OR p_percent NOT BETWEEN 1 AND 100 OR p_item IS NOT NULL))
    OR (p_reward_kind='free_item' AND (p_percent IS NOT NULL OR p_item IS NULL OR btrim(p_item)<>p_item
        OR char_length(p_item) NOT BETWEEN 2 AND 80 OR p_item ~ '[[:cntrl:]<>]'))
    OR p_validity IS NULL OR p_validity NOT BETWEEN 1 AND 30
    OR p_inactivity IS NULL OR p_inactivity NOT BETWEEN 7 AND 365 THEN
   RAISE EXCEPTION 'Invalid coupon terms' USING ERRCODE='22023';
 END IF;
 offer_label := CASE WHEN p_reward_kind='free_item' THEN 'Free '||p_item ELSE p_percent||'% off' END;
 -- Serialize manual approvals per business, without touching scheduled settings.
 IF p_approval IS NOT NULL THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('manual-winback:'||p_business_id,0));
   PERFORM 1 FROM public.churn_discount_settings WHERE business_id=p_business_id FOR UPDATE;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.businesses WHERE id=p_business_id AND status='ACTIVE' AND lower(btrim(plan)) IN ('starter','growth','pro')) THEN
   RETURN jsonb_build_object('issued',0,'status','ineligible_business');
 END IF;
 SELECT greatest(0,least(25,coalesce((SELECT daily_limit FROM public.churn_discount_settings WHERE business_id=p_business_id),25))-count(*))::integer INTO cap FROM public.churn_discount_claims
   WHERE business_id=p_business_id AND claim_day=local_day;
 expiry := local_day+p_validity-1;
 -- Limit candidates per invocation and
 -- exclude previously claimed episodes before limiting.
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'last_day',x.last_day) ORDER BY x.last_day,x.id),'[]'::jsonb) INTO chosen
 FROM (
   SELECT c.id, a.last_day FROM public.customers c
   JOIN public.churn_marketing_consent m ON m.customer_id=c.id AND m.business_id=c.business_id
   JOIN public.loyalty_programs p ON p.id=c.program_id AND p.business_id=c.business_id
   CROSS JOIN LATERAL (
     SELECT max(day_value) AS last_day FROM (
       SELECT (max(s.created_at) AT TIME ZONE 'Asia/Manila')::date AS day_value FROM public.stamp_events s WHERE s.business_id=c.business_id AND s.customer_id=c.id
       UNION ALL SELECT (max(e.created_at) AT TIME ZONE 'Asia/Manila')::date FROM public.points_events e WHERE e.business_id=c.business_id AND e.customer_id=c.id
       UNION ALL SELECT (max(o.created_at) AT TIME ZONE 'Asia/Manila')::date FROM public.menu_counter_orders o WHERE o.business_id=c.business_id AND o.member_customer_public_id=c.public_id AND o.status<>'cancelled' AND o.payment_status='paid' AND o.payment_method='cash'
       UNION ALL SELECT (max(t.transacted_at) AT TIME ZONE 'Asia/Manila')::date FROM public.pos_transactions t WHERE t.business_id=c.business_id AND t.customer_id=c.id AND t.transaction_type='sale' AND t.status='loyalty_applied'
     ) events
   ) a
   WHERE c.business_id=p_business_id AND m.allowed IS TRUE AND m.notice_version='winback-v1' AND m.verified_email=lower(btrim(c.email))
     AND p.is_active IS TRUE AND p.card_type IN ('stamp','points')
     AND a.last_day<=local_day-p_inactivity
     AND NOT EXISTS(SELECT 1 FROM public.churn_discount_claims cl WHERE cl.business_id=c.business_id AND cl.customer_id=c.id AND cl.activity_date=a.last_day)
   ORDER BY a.last_day,c.id LIMIT cap
 ) x;
 fingerprint := md5(jsonb_build_array(p_business_id,local_day,p_percent,p_validity,p_inactivity,p_reward_kind,p_item,chosen)::text);
 IF p_approval IS NULL THEN
   RETURN jsonb_build_object('status','preview','approval',fingerprint,'eligible',jsonb_array_length(chosen),'expires_at',expiry,'daily_remaining',cap,'reward_label',offer_label);
 END IF;
 IF p_approval IS DISTINCT FROM fingerprint OR chosen='[]'::jsonb THEN
   RETURN jsonb_build_object('status','stale','issued',0);
 END IF;
 -- Never substitute new recipients between preview and confirmation.
 FOR candidate IN SELECT * FROM jsonb_to_recordset(chosen) AS x(id bigint,last_day date)
 LOOP
   SELECT * INTO member FROM public.customers WHERE id=candidate.id AND business_id=p_business_id FOR UPDATE;
   IF NOT FOUND THEN CONTINUE; END IF;
   SELECT * INTO consent FROM public.churn_marketing_consent WHERE business_id=p_business_id AND customer_id=member.id FOR UPDATE;
   IF NOT FOUND OR consent.allowed IS NOT TRUE OR consent.notice_version<>'winback-v1' OR consent.verified_email IS DISTINCT FROM lower(btrim(member.email)) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.loyalty_programs WHERE id=member.program_id AND business_id=p_business_id AND is_active IS TRUE AND card_type IN ('stamp','points')) THEN CONTINUE; END IF;
   SELECT max(day_value) INTO activity_day FROM (
      SELECT (max(s.created_at) AT TIME ZONE 'Asia/Manila')::date AS day_value FROM public.stamp_events s WHERE s.business_id=p_business_id AND s.customer_id=member.id
      UNION ALL SELECT (max(e.created_at) AT TIME ZONE 'Asia/Manila')::date FROM public.points_events e WHERE e.business_id=p_business_id AND e.customer_id=member.id
      UNION ALL SELECT (max(o.created_at) AT TIME ZONE 'Asia/Manila')::date FROM public.menu_counter_orders o WHERE o.business_id=p_business_id AND o.member_customer_public_id=member.public_id AND o.status<>'cancelled' AND o.payment_status='paid' AND o.payment_method='cash'
      UNION ALL SELECT (max(t.transacted_at) AT TIME ZONE 'Asia/Manila')::date FROM public.pos_transactions t WHERE t.business_id=p_business_id AND t.customer_id=member.id AND t.transaction_type='sale' AND t.status='loyalty_applied'
   ) events;
   IF activity_day IS DISTINCT FROM candidate.last_day OR activity_day>local_day-p_inactivity THEN CONTINUE; END IF;
   INSERT INTO public.churn_discount_claims(business_id,customer_id,activity_date,claim_day)
     VALUES(p_business_id,member.id,activity_day,local_day) ON CONFLICT DO NOTHING;
   IF NOT FOUND THEN CONTINUE; END IF;
   -- Ended qualification prevents the existing mass-grant and purchase paths
   -- from distributing personalized vouchers. Coupon dates remain independent.
   campaign_key := md5('manual-winback:'||p_business_id||':'||fingerprint);
   INSERT INTO public.campaigns(public_id,business_id,name,scope,status,qualifying_start_date,qualifying_end_date,qualification_type,reward_type,reward_value,reward_label,applicable_product_text,coupon_start_date,coupon_end_date,automation_kind)
     VALUES(campaign_key,p_business_id,'Owner-approved win-back','nationwide','ended',local_day-1,local_day-1,'any_purchase',p_reward_kind,p_percent,offer_label,p_item,local_day,expiry,'winback') ON CONFLICT(public_id) DO NOTHING;
   SELECT id INTO STRICT campaign_id_value FROM public.campaigns WHERE public_id=campaign_key AND business_id=p_business_id AND automation_kind='winback';
   coupon_key := replace(gen_random_uuid()::text,'-','');
   source_key := 'manual-winback:'||member.id||':'||activity_day;
   INSERT INTO public.coupons(public_id,business_id,customer_id,reward_text,reward_type,status,starts_at,expires_at,source,source_ref,created_at)
     VALUES(coupon_key,p_business_id,member.id,offer_label,p_reward_kind,'active',local_day,expiry,'campaign','campaign:'||campaign_key||':'||source_key,now());
   INSERT INTO public.campaign_coupon_issues(public_id,campaign_id,business_id,customer_id,coupon_public_id,source_transaction_id,reward_type,reward_value,applicable_product_text,status,starts_at,expires_at)
     VALUES(replace(gen_random_uuid()::text,'-',''),campaign_id_value,p_business_id,member.id,coupon_key,source_key,p_reward_kind,p_percent,p_item,'issued',local_day,expiry) RETURNING id INTO issue_id_value;
   INSERT INTO public.campaign_activity(campaign_id,campaign_issue_id,business_id,customer_id,activity_type,source_transaction_id,metadata)
     VALUES(campaign_id_value,issue_id_value,p_business_id,member.id,'coupon_issued',source_key,jsonb_build_object('coupon_public_id',coupon_key,'automation_kind','winback'));
   UPDATE public.churn_discount_claims SET status='issued',coupon_public_id=coupon_key WHERE business_id=p_business_id AND customer_id=member.id AND activity_date=activity_day;
   -- Existing durable queue is part of the transaction, not a best-effort push.
   INSERT INTO public.wallet_sync_jobs(business_id,customer_id,reason,status,attempts,next_attempt_at)
     VALUES(p_business_id,member.id,'churn_coupon_issued','pending',0,now());
   issued_count := issued_count+1;
   INSERT INTO public.winback_coupon_notifications
       (business_id,customer_id,batch_key,coupon_public_id,reward_label,expires_at)
     VALUES(p_business_id,member.id,fingerprint,coupon_key,offer_label,expiry);
 END LOOP;
 RETURN jsonb_build_object('issued',issued_count,'status','processed','batch_id',fingerprint,'skipped',jsonb_array_length(chosen)-issued_count);
END $$;
REVOKE ALL ON FUNCTION public.churn_manual_coupon_batch(bigint,integer,integer,integer,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.churn_manual_coupon_batch(bigint,integer,integer,integer,text,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
