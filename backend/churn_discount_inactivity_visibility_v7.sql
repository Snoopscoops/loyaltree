-- Requires churn_discount_manual_all_tiers_v6.sql. No customer records are changed.
BEGIN;
CREATE OR REPLACE FUNCTION public.winback_recorded_activity(p_business_id bigint,p_customer_id bigint,p_today date)
RETURNS TABLE(customer_id bigint,last_day date)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH visits AS (
   SELECT e.customer_id::bigint AS cid, (e.created_at AT TIME ZONE 'Asia/Manila')::date AS day
   FROM public.stamp_events e WHERE e.business_id=p_business_id AND (p_customer_id IS NULL OR e.customer_id=p_customer_id)
   UNION ALL
   SELECT e.customer_id,(e.created_at AT TIME ZONE 'Asia/Manila')::date
   FROM public.points_events e WHERE e.business_id=p_business_id AND (p_customer_id IS NULL OR e.customer_id=p_customer_id)
   UNION ALL
   SELECT e.customer_id,coalesce(e.service_date,(e.created_at AT TIME ZONE 'Asia/Manila')::date)
   FROM public.membership_events e WHERE e.business_id=p_business_id AND (p_customer_id IS NULL OR e.customer_id=p_customer_id)
   UNION ALL
   SELECT e.customer_id,(e.created_at AT TIME ZONE 'Asia/Manila')::date
   FROM public.multipass_events e WHERE e.business_id=p_business_id AND e.action='used' AND (p_customer_id IS NULL OR e.customer_id=p_customer_id)
   UNION ALL
   SELECT e.customer_id,(e.created_at AT TIME ZONE 'Asia/Manila')::date
   FROM public.vip_events e WHERE e.business_id=p_business_id AND e.action IN ('sale','vip_sale','tier_points_sale','tier_stamp','vip_tier_stamp')
     AND (p_customer_id IS NULL OR e.customer_id=p_customer_id)
   UNION ALL
   SELECT e.customer_id,(e.created_at AT TIME ZONE 'Asia/Manila')::date
   FROM public.employee_attendance_events e WHERE e.business_id=p_business_id AND e.action='time_in' AND (p_customer_id IS NULL OR e.customer_id=p_customer_id)
   UNION ALL
   SELECT c.id,(o.created_at AT TIME ZONE 'Asia/Manila')::date
   FROM public.menu_counter_orders o
   JOIN public.customers c ON c.business_id=o.business_id AND c.public_id=o.member_customer_public_id
   WHERE o.business_id=p_business_id AND o.status NOT IN ('cancelled','voided','refunded') AND o.payment_status='paid'
     AND (p_customer_id IS NULL OR c.id=p_customer_id)
   UNION ALL
   SELECT t.customer_id,(t.transacted_at AT TIME ZONE 'Asia/Manila')::date
   FROM public.pos_transactions t WHERE t.business_id=p_business_id AND t.transaction_type='sale' AND t.status='loyalty_applied'
     AND (p_customer_id IS NULL OR t.customer_id=p_customer_id)
 )
 SELECT cid,max(day) FROM visits WHERE cid IS NOT NULL AND day<=p_today GROUP BY cid
$$;
REVOKE ALL ON FUNCTION public.winback_recorded_activity(bigint,bigint,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.winback_recorded_activity(bigint,bigint,date) TO service_role;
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
 chosen jsonb; fingerprint text; offer_label text; summary jsonb;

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
 -- Counts use every customer in the business, across programs/branches.
 -- Coupon eligibility is narrower and remains capped per approval/day.
 WITH last_activity AS MATERIALIZED (
   SELECT a.customer_id, a.last_day FROM public.winback_recorded_activity(p_business_id,NULL,local_day) a
 ), inactive AS MATERIALIZED (
   SELECT c.id, a.last_day,
      coalesce(m.allowed IS TRUE AND m.notice_version='winback-v1'
        AND m.verified_email=lower(btrim(c.email)),false) AS opted_in,
      coalesce(p.is_active IS TRUE AND p.card_type IN ('stamp','points'),false) AS supported_program
   FROM public.customers c
   LEFT JOIN last_activity a ON a.customer_id=c.id
   LEFT JOIN public.churn_marketing_consent m ON m.customer_id=c.id AND m.business_id=c.business_id
   LEFT JOIN public.loyalty_programs p ON p.id=c.program_id AND p.business_id=c.business_id
   WHERE c.business_id=p_business_id AND coalesce(a.last_day,
      ((c.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Manila')::date)<=local_day-p_inactivity
 ), ready AS MATERIALIZED (
   SELECT i.id,i.last_day FROM inactive i
   WHERE i.last_day IS NOT NULL AND i.opted_in AND i.supported_program
     AND NOT EXISTS (SELECT 1 FROM public.churn_discount_claims cl
       WHERE cl.business_id=p_business_id AND cl.customer_id=i.id
         AND (cl.activity_date=i.last_day OR cl.claim_day>=i.last_day))
 ), batch_rows AS (
   SELECT id,last_day FROM ready ORDER BY last_day,id LIMIT cap
 )
 SELECT
   (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'last_day',last_day)
      ORDER BY last_day,id),'[]'::jsonb) FROM batch_rows),
   jsonb_build_object('inactive_total',count(*),
      'previously_active',count(*) FILTER (WHERE last_day IS NOT NULL),
      'never_active',count(*) FILTER (WHERE last_day IS NULL),
      'inactive_without_opt_in',count(*) FILTER (WHERE NOT opted_in),
      'eligible_before_daily_limit',(SELECT count(*) FROM ready))
 INTO chosen,summary FROM inactive;
 fingerprint := md5(jsonb_build_array(p_business_id,local_day,p_percent,p_validity,p_inactivity,p_reward_kind,p_item,chosen)::text);
 IF p_approval IS NULL THEN
   RETURN jsonb_build_object('status','preview','approval',fingerprint,'eligible',jsonb_array_length(chosen),'expires_at',expiry,'daily_remaining',cap,'reward_label',offer_label,'inactivity',summary);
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
   SELECT a.last_day INTO activity_day
   FROM public.winback_recorded_activity(p_business_id,member.id,local_day) a;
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
