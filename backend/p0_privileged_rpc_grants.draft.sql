-- DRAFT ONLY. Do not apply until all callers and ownership checks are approved.
-- Exact signatures from read-only production catalog; no function body changes.
BEGIN;
DO $acl$
DECLARE
  signature text;
  fn regprocedure;
  targets text[] := ARRAY[
    'public.activate_gift_card_atomic(integer,bigint)',
    'public.bind_gift_card_wallet_atomic(bigint,text,text,text)',
    'public.claim_gift_card_atomic(bigint,text,text,text,text,text,integer)',
    'public.claim_wallet_sync_jobs(integer)',
    'public.confirm_order_ahead_payment_with_capacity(bigint,text,text)',
    'public.create_order_ahead_order_with_capacity(text,integer,integer,integer,text,text,timestamp with time zone,text,numeric,numeric,integer)',
    'public.menu_servings_order_trigger()',
    'public.next_special_business_invoice_number()',
    'public.next_special_business_receipt_number()',
    'public.pos_commit_points_redemption(uuid,text)',
    'public.pos_mark_redemption_discount_applied(uuid,text,jsonb)',
    'public.pos_release_benefit(uuid,text)',
    'public.pos_release_coupon(uuid,text)',
    'public.pos_release_points_redemption(uuid,text)',
    'public.pos_reserve_coupon(integer,uuid,integer,uuid,integer,integer,integer,text,text,numeric,integer)',
    'public.pos_reserve_points_redemption(integer,uuid,integer,integer,integer,text,text,integer,numeric,numeric,numeric,integer)',
    'public.pos_reverse_points_redemption(uuid,text)',
    'public.redeem_gift_card_atomic(integer,bigint,numeric,integer,integer,integer,text,text)',
    'public.reserve_announcement_quota(integer,timestamp with time zone,integer,uuid)'
  ];
BEGIN
  FOREACH signature IN ARRAY targets LOOP
    fn := to_regprocedure(signature);
    IF fn IS NULL OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=fn AND prosecdef) THEN
      RAISE EXCEPTION 'Audited function missing or changed: %',signature;
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY targets LOOP
    fn := to_regprocedure(signature);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',fn);
    IF has_function_privilege('anon',fn,'EXECUTE') OR
       has_function_privilege('authenticated',fn,'EXECUTE') OR
       NOT has_function_privilege('service_role',fn,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected effective function privileges: %',signature;
    END IF;
  END LOOP;
END;
$acl$;
COMMIT;
