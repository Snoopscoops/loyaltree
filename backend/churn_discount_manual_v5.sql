-- Apply after churn_discount_issuance_v4.sql. No release flags changed.
BEGIN;
-- Replace only the original campaign offer-type/value rules; retain all
-- date, percentage, ownership and qualification constraints.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid='public.campaigns'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%buy_one_take_one%'
  LOOP
    EXECUTE format('ALTER TABLE public.campaigns DROP CONSTRAINT %I',c.conname);
  END LOOP;
END $$;
ALTER TABLE public.campaigns
  ADD CONSTRAINT campaigns_reward_type_check CHECK
    (reward_type IN ('percent_discount','fixed_discount','buy_one_take_one','free_item')),
  ADD CONSTRAINT campaigns_reward_terms_check CHECK (
    reward_type='buy_one_take_one'
    OR (reward_type='free_item' AND reward_value IS NULL
        AND nullif(btrim(applicable_product_text),'') IS NOT NULL)
    OR (reward_type IN ('percent_discount','fixed_discount')
        AND reward_value IS NOT NULL AND reward_value>0)
  );
CREATE TABLE IF NOT EXISTS public.winback_coupon_notifications (
  business_id bigint NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  customer_id bigint NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  batch_key text NOT NULL,
  coupon_public_id text PRIMARY KEY,
  reward_label text NOT NULL CHECK (char_length(reward_label) BETWEEN 1 AND 160),
  expires_at date NOT NULL,
  status text NOT NULL DEFAULT 'queued'
     CHECK (status IN ('queued','processing','submitted','failed','skipped')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS winback_coupon_notification_batch
  ON public.winback_coupon_notifications(business_id,batch_key);
ALTER TABLE public.winback_coupon_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.winback_coupon_notifications FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.winback_coupon_notifications TO service_role;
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
 IF NOT EXISTS (SELECT 1 FROM public.businesses WHERE id=p_business_id AND status='ACTIVE' AND plan='pro') THEN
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
-- The site redeems Win-Back coupons atomically and computes the discount from
-- the issued percentage, never from numbers supplied by the client.
CREATE OR REPLACE FUNCTION public.churn_redeem_manual_coupon(
 p_business_id bigint,p_customer_id bigint,p_coupon_id text,p_branch_id bigint,
 p_staff_id bigint,p_gross numeric,p_free_item_confirmed boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 v public.coupons%ROWTYPE; i public.campaign_coupon_issues%ROWTYPE;
 local_day date := (now() AT TIME ZONE 'Asia/Manila')::date;
 discount numeric; total numeric;
BEGIN
 SELECT * INTO v FROM public.coupons WHERE business_id=p_business_id AND customer_id=p_customer_id
   AND public_id=p_coupon_id AND source='campaign' FOR UPDATE;
 IF NOT FOUND OR v.status<>'active' OR v.starts_at>local_day OR v.expires_at<local_day THEN
   RETURN jsonb_build_object('status','unavailable');
 END IF;
 SELECT x.* INTO i FROM public.campaign_coupon_issues x
   JOIN public.campaigns c ON c.id=x.campaign_id AND c.business_id=x.business_id
   WHERE x.business_id=p_business_id AND x.customer_id=p_customer_id AND x.coupon_public_id=p_coupon_id
   AND c.automation_kind='winback' AND x.source_transaction_id LIKE 'manual-winback:%' AND x.reward_type IN ('percent_discount','free_item') AND x.status='issued'
   AND x.starts_at<=local_day AND x.expires_at>=local_day FOR UPDATE OF x;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF i.reward_type='free_item' THEN
   IF p_free_item_confirmed IS NOT TRUE THEN
     RETURN jsonb_build_object('status','confirm_free_item');
   END IF;
   IF p_gross IS NOT NULL OR nullif(btrim(i.applicable_product_text),'') IS NULL THEN
     RETURN jsonb_build_object('status','unavailable');
   END IF;
   discount := NULL;
   total := NULL;
 ELSE
   IF p_gross IS NULL OR p_gross<=0 OR p_gross>999999999999 OR p_gross<>round(p_gross,2) THEN
     RETURN jsonb_build_object('status','invalid_total');
   END IF;
   IF i.reward_value IS NULL OR i.reward_value NOT BETWEEN 1 AND 100 OR p_gross<i.min_redemption_spend THEN
     RETURN jsonb_build_object('status','unavailable');
   END IF;
   discount := round(p_gross*i.reward_value/100,2);
   total := p_gross-discount;
 END IF;
 UPDATE public.coupons SET status='redeemed',redeemed_at=now(),redeemed_by_staff_id=p_staff_id WHERE id=v.id;
 UPDATE public.campaign_coupon_issues SET status='redeemed',redemption_branch_id=p_branch_id,
   redeemed_at=now(),redemption_gross_amount=p_gross,discount_amount=discount,redemption_net_amount=total WHERE id=i.id;
 INSERT INTO public.campaign_activity(campaign_id,campaign_issue_id,business_id,customer_id,branch_id,activity_type,gross_amount,discount_amount,metadata)
   VALUES(i.campaign_id,i.id,p_business_id,p_customer_id,p_branch_id,'coupon_redeemed',p_gross,discount,
          jsonb_build_object('coupon_public_id',p_coupon_id,'net_amount',total,'free_item',i.applicable_product_text));
 RETURN jsonb_build_object('status','redeemed','discount',discount,'net',total);
END $$;
REVOKE ALL ON FUNCTION public.churn_redeem_manual_coupon(bigint,bigint,text,bigint,bigint,numeric,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.churn_redeem_manual_coupon(bigint,bigint,text,bigint,bigint,numeric,boolean) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
