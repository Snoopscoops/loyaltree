-- V6 staged and tested. No existing order, stock or customer data is changed.
CREATE TABLE IF NOT EXISTS public.menu_checkout_reward_rules_v6 (
  business_id bigint NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  program_id integer NOT NULL REFERENCES public.loyalty_programs(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('points_prize','stamp_reward')),
  reward_id text NOT NULL CHECK(length(reward_id) BETWEEN 1 AND 100),
  mode text NOT NULL CHECK(mode IN ('manual','free_item','fixed_discount','percentage_discount')),
  value numeric(14,2) NOT NULL DEFAULT 0 CHECK(value>=0),
  scope text NOT NULL CHECK(scope IN ('all','selected')),
  item_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(item_ids)='array'),
  category_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(category_ids)='array'),
  PRIMARY KEY(business_id,program_id,kind,reward_id),
  CHECK((mode IN ('manual','free_item') AND value=0) OR (mode='fixed_discount' AND value>0) OR (mode='percentage_discount' AND value>0 AND value<=100)),
  CHECK((scope='all' AND jsonb_array_length(item_ids)=0 AND jsonb_array_length(category_ids)=0) OR
        (scope='selected' AND jsonb_array_length(item_ids)+jsonb_array_length(category_ids)>0))
);
ALTER TABLE public.menu_checkout_reward_rules_v6 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.menu_checkout_reward_rules_v6 FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.menu_checkout_reward_rules_v6 TO service_role;
CREATE OR REPLACE FUNCTION public.menu_reward_validate_items_v6(p_original jsonb, p_discounted jsonb, p_total numeric, p_reward_name text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_old jsonb; v_new jsonb; v_reward jsonb; v_count integer; v_index integer;
  v_gross numeric; v_net numeric; v_discount numeric; v_total numeric:=0;
BEGIN
  IF jsonb_typeof(p_original) IS DISTINCT FROM 'array' OR jsonb_typeof(p_discounted) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid reward items' USING ERRCODE='22023';
  END IF;
  v_count:=jsonb_array_length(p_original);
  IF v_count NOT BETWEEN 1 AND 40 OR jsonb_array_length(p_discounted)<>v_count+1 OR p_total IS NULL OR p_total<0 THEN
    RAISE EXCEPTION 'Invalid reward items or total' USING ERRCODE='22023';
  END IF;
  FOR v_index IN 0..v_count-1 LOOP
    v_old:=p_original->v_index; v_new:=p_discounted->v_index;
    IF nullif(v_old->>'item_id','') IS NULL OR nullif(v_old->>'line_id','') IS NULL
      OR (v_new-'line_total'-'gross_line_total'-'checkout_reward_discount') IS DISTINCT FROM (v_old-'line_total')
      OR jsonb_typeof(v_old->'line_total') IS DISTINCT FROM 'number'
      OR jsonb_typeof(v_new->'line_total') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Order lines changed' USING ERRCODE='23514';
    END IF;
    v_gross:=(v_old->>'line_total')::numeric; v_net:=(v_new->>'line_total')::numeric;
    v_discount:=coalesce((v_new->>'checkout_reward_discount')::numeric,0);
    IF v_gross<0 OR v_net<0 OR v_discount<0 OR v_net+v_discount<>v_gross
      OR v_gross IS DISTINCT FROM ((v_old->>'unit_price')::numeric*(v_old->>'quantity')::integer)
      OR (v_discount>0 AND (v_new->>'gross_line_total')::numeric IS DISTINCT FROM v_gross)
      OR round(v_net,2)<>v_net OR round(v_discount,2)<>v_discount THEN
      RAISE EXCEPTION 'Invalid reward discount' USING ERRCODE='23514';
    END IF;
    v_total:=v_total+v_net;
  END LOOP;
  v_reward:=p_discounted->v_count;
  IF v_reward ? 'item_id' OR v_reward ? 'line_id' OR v_reward->>'item_name' IS DISTINCT FROM left('🎁 REWARD: '||p_reward_name,120)
      OR (v_reward->>'quantity')::integer IS DISTINCT FROM 1 OR (v_reward->>'line_total')::numeric IS DISTINCT FROM 0
      OR v_total IS DISTINCT FROM p_total THEN
    RAISE EXCEPTION 'Reward total mismatch' USING ERRCODE='23514';
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.menu_reward_validate_items_v6(p_original jsonb, p_discounted jsonb, p_total numeric, p_reward_name text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_reward_validate_items_v6(p_original jsonb, p_discounted jsonb, p_total numeric, p_reward_name text) TO service_role;

CREATE OR REPLACE FUNCTION public.menu_attach_cash_reward_v6(p_business_id bigint, p_branch text, p_order_public_id text, p_expected_items jsonb, p_expected_total numeric, p_items jsonb, p_total numeric, p_customer_id integer, p_program_id integer, p_kind text, p_reward_id text, p_reward_name text, p_points_cost integer, p_card_cycle integer, p_required_stamps integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.menu_counter_orders%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_program integer;
  v_held integer:=0; v_pos_held integer:=0;
BEGIN
  v_order:=public.menu_lock_counter_order(p_business_id,p_branch,p_order_public_id);
  IF v_order.status<>'new' OR v_order.payment_method<>'cash' OR v_order.payment_status<>'unpaid'
    OR NOT v_order.batch_a_stock_tracked OR coalesce(v_order.checkout_reward_kind,'')<>''
    OR coalesce(v_order.checkout_reward_id,'')<>'' OR v_order.parent_order_public_id IS NOT NULL
    OR nullif(to_jsonb(v_order)->>'session_public_id','') IS NOT NULL
    OR EXISTS(SELECT 1 FROM public.menu_counter_orders WHERE business_id=p_business_id AND parent_order_public_id=p_order_public_id) THEN
    RAISE EXCEPTION 'Order is no longer eligible for reward selection' USING ERRCODE='23514';
  END IF;
  IF v_order.items IS DISTINCT FROM p_expected_items OR v_order.total IS DISTINCT FROM p_expected_total THEN
    RAISE EXCEPTION 'Order amount changed. Refresh checkout.' USING ERRCODE='23514';
  END IF;
  IF p_kind NOT IN ('points_prize','stamp_reward') OR length(coalesce(p_reward_id,'')) NOT BETWEEN 1 AND 100
    OR length(coalesce(p_reward_name,'')) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Invalid reward selection' USING ERRCODE='22023';
  END IF;
  PERFORM public.menu_reward_validate_items_v6(v_order.items,p_items,p_total,p_reward_name);
  SELECT * INTO v_customer FROM public.customers WHERE id=p_customer_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND OR v_customer.public_id IS DISTINCT FROM v_order.member_customer_public_id THEN
    RAISE EXCEPTION 'Linked loyalty card no longer matches' USING ERRCODE='23514';
  END IF;
  SELECT id INTO v_program FROM public.loyalty_programs WHERE business_id=p_business_id
      AND (v_customer.program_id IS NULL OR id=v_customer.program_id)
      ORDER BY is_default DESC,sort_order,created_at,id LIMIT 1;
  IF v_program IS DISTINCT FROM p_program_id THEN
    RAISE EXCEPTION 'Linked loyalty program changed' USING ERRCODE='23514';
  END IF;
  UPDATE public.menu_order_redemptions SET status='released',updated_at=now()
    WHERE business_id=p_business_id AND customer_id=p_customer_id AND status='pending' AND expires_at<=now();
  IF p_kind='points_prize' THEN
    IF coalesce(p_points_cost,0)<=0 OR p_required_stamps IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'Invalid points cost' USING ERRCODE='22023';
    END IF;
    SELECT coalesce(sum(points_cost),0)::integer INTO v_held FROM public.menu_order_redemptions
      WHERE business_id=p_business_id AND customer_id=p_customer_id AND kind='points_prize' AND status='pending' AND expires_at>now();
    IF to_regclass('public.pos_redemption_reservations') IS NOT NULL THEN
      EXECUTE 'SELECT coalesce(sum(points_reserved),0)::integer FROM public.pos_redemption_reservations WHERE business_id=$1 AND customer_id=$2 AND status IN (''reserved'',''discount_applied'') AND expires_at>now()'
        INTO v_pos_held USING p_business_id,p_customer_id;
    END IF;
    IF coalesce(v_customer.points_balance,0)<p_points_cost+v_held+v_pos_held THEN
      RAISE EXCEPTION 'Not enough unreserved points' USING ERRCODE='23514';
    END IF;
  ELSE
    IF p_points_cost IS DISTINCT FROM 0 OR coalesce(p_required_stamps,0)<=0 OR coalesce(p_card_cycle,0)<1
      OR coalesce(v_customer.stamp_count,0)<p_required_stamps OR coalesce(v_customer.card_cycle,1)<>p_card_cycle
      OR EXISTS(SELECT 1 FROM public.stamp_reward_claims WHERE customer_id=p_customer_id AND card_cycle=p_card_cycle AND milestone_id=p_reward_id)
      OR EXISTS(SELECT 1 FROM public.menu_order_redemptions WHERE business_id=p_business_id AND customer_id=p_customer_id AND kind='stamp_reward'
          AND card_cycle=p_card_cycle AND reward_id=p_reward_id AND status='pending' AND expires_at>now()) THEN
      RAISE EXCEPTION 'Stamp reward no longer available' USING ERRCODE='23514';
    END IF;
  END IF;
  INSERT INTO public.menu_order_redemptions(order_public_id,business_id,customer_id,customer_public_id,kind,reward_id,reward_name,points_cost,card_cycle,required_stamps)
    VALUES(p_order_public_id,p_business_id,p_customer_id,v_customer.public_id,p_kind,p_reward_id,p_reward_name,p_points_cost,p_card_cycle,p_required_stamps);
  UPDATE public.menu_counter_orders SET items=p_items,total=p_total,checkout_reward_kind=p_kind,checkout_reward_id=p_reward_id,checkout_reward_name=p_reward_name
    WHERE business_id=p_business_id AND public_id=p_order_public_id RETURNING * INTO v_order;
  RETURN to_jsonb(v_order);
END $function$;
REVOKE ALL ON FUNCTION public.menu_attach_cash_reward_v6(p_business_id bigint, p_branch text, p_order_public_id text, p_expected_items jsonb, p_expected_total numeric, p_items jsonb, p_total numeric, p_customer_id integer, p_program_id integer, p_kind text, p_reward_id text, p_reward_name text, p_points_cost integer, p_card_cycle integer, p_required_stamps integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_attach_cash_reward_v6(p_business_id bigint, p_branch text, p_order_public_id text, p_expected_items jsonb, p_expected_total numeric, p_items jsonb, p_total numeric, p_customer_id integer, p_program_id integer, p_kind text, p_reward_id text, p_reward_name text, p_points_cost integer, p_card_cycle integer, p_required_stamps integer) TO service_role;

CREATE OR REPLACE FUNCTION public.menu_counter_stock_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_day date;
BEGIN
  IF TG_OP='INSERT' THEN
    v_day := (coalesce(NEW.created_at,now()) AT TIME ZONE 'Asia/Manila')::date;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(NEW.items::jsonb) AS ln(value)
       WHERE NOT (coalesce(NEW.checkout_reward_kind,'')<>'' AND nullif(ln.value->>'item_id','') IS NULL AND ln.value->>'item_name' LIKE '🎁 REWARD:%')
         AND NOT EXISTS (
         SELECT 1 FROM public.order_ahead_items
          WHERE business_id=NEW.business_id AND public_id::text=(ln.value->>'item_id')
            AND name=ln.value->>'item_name' AND is_active
       )
    ) THEN
      RAISE EXCEPTION 'Menu item has changed. Refresh your menu before ordering.' USING ERRCODE='23514';
    END IF;
    PERFORM public.menu_ensure_daily_servings(NEW.business_id,v_day);
    INSERT INTO public.menu_counter_stock_reservations
      (business_id,order_public_id,line_id,branch_public_id,item_public_id,variant_key,service_day,quantity)
    SELECT NEW.business_id,NEW.public_id,ln.value->>'line_id',stock.branch_public_id,
           stock.item_public_id,stock.variant_key,stock.service_day,(ln.value->>'quantity')::integer
      FROM jsonb_array_elements(NEW.items::jsonb) AS ln(value)
      JOIN public.menu_daily_servings AS stock
        ON stock.business_id=NEW.business_id AND stock.branch_public_id=NEW.branch_public_id
       AND stock.item_public_id=ln.value->>'item_id' AND stock.service_day=v_day
       AND (stock.variant_key='*' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(ln.value->'options') opt(value)
          WHERE opt.value->>'public_id'=stock.variant_key
       ));
    PERFORM public.menu_counter_apply_stock(NEW.business_id,NEW.public_id,NULL,NULL,'reserve');
  ELSIF NEW.status IN ('completed','cancelled') AND OLD.status NOT IN ('completed','cancelled') THEN
    PERFORM public.menu_counter_apply_stock(NEW.business_id,NEW.public_id,NULL,NULL,
      CASE WHEN NEW.status='completed' THEN 'consume' ELSE 'release' END);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.menu_counter_stock_trigger() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_counter_stock_trigger() TO service_role;

CREATE OR REPLACE FUNCTION public.menu_counter_track_canonical_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_gross jsonb; v_lines jsonb; v_reward boolean;
BEGIN
  NEW.batch_a_stock_tracked := false;
  v_reward:=coalesce(NEW.checkout_reward_kind,'')<>'' AND coalesce(NEW.checkout_reward_id,'')<>'';
  IF (NEW.service='dine-in' OR (v_reward AND NEW.service='pickup')) AND NEW.status='new'
     AND NEW.payment_method='cash' AND NEW.payment_status='unpaid'
     AND coalesce(NEW.branch_public_id,'')<>'' AND jsonb_typeof(NEW.items::jsonb)='array' THEN
    IF v_reward THEN
      SELECT coalesce(jsonb_agg(ln.value ORDER BY ln.ord),'[]'::jsonb) INTO v_lines
        FROM jsonb_array_elements(NEW.items::jsonb) WITH ORDINALITY ln(value,ord)
        WHERE nullif(ln.value->>'item_id','') IS NOT NULL;
      IF jsonb_array_length(v_lines)>0 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_lines) v WHERE nullif(v->>'line_id','') IS NULL) THEN
        SELECT jsonb_agg((ln.value-'checkout_reward_discount'-'gross_line_total') || jsonb_build_object('line_total',coalesce(ln.value->'gross_line_total',ln.value->'line_total')) ORDER BY ln.ord)
          INTO v_gross FROM jsonb_array_elements(v_lines) WITH ORDINALITY ln(value,ord);
        PERFORM public.menu_counter_canonical_total(v_gross);
        PERFORM public.menu_reward_validate_items_v6(v_gross,NEW.items,NEW.total,NEW.checkout_reward_name);
        NEW.batch_a_stock_tracked:=true;
      END IF;
    ELSIF coalesce(NEW.checkout_reward_kind,'')='' AND coalesce(NEW.checkout_reward_id,'')='' AND jsonb_array_length(NEW.items::jsonb)>0 AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(NEW.items::jsonb) WHERE NOT (value ? 'line_id')
    ) THEN
      IF NEW.total IS DISTINCT FROM public.menu_counter_canonical_total(NEW.items::jsonb) THEN
        RAISE EXCEPTION 'Stored order total mismatch' USING ERRCODE='22023';
      END IF;
      NEW.batch_a_stock_tracked := true;
    END IF;
  END IF;
  IF NEW.parent_order_public_id IS NOT NULL THEN
    IF NOT NEW.batch_a_stock_tracked OR v_reward OR NEW.parent_order_public_id=NEW.public_id
       OR coalesce(NEW.member_customer_public_id,'')<>'' THEN
      RAISE EXCEPTION 'Invalid sub-order' USING ERRCODE='22023';
    END IF;
    PERFORM 1 FROM public.menu_counter_orders
      WHERE business_id=NEW.business_id AND branch_public_id=NEW.branch_public_id
        AND public_id=NEW.parent_order_public_id AND parent_order_public_id IS NULL
        AND batch_a_stock_tracked AND status IN ('new','preparing','ready')
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Parent order is unavailable' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.menu_counter_track_canonical_insert() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_counter_track_canonical_insert() TO service_role;

CREATE OR REPLACE FUNCTION public.menu_staff_legacy_transition(p_business_id bigint, p_branch text, p_order_public_id text, p_target text, p_actor text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.menu_counter_orders%ROWTYPE;
  v_previous text;
  v_reward_saved jsonb;
BEGIN
  IF p_target NOT IN ('preparing','ready','completed') OR p_target IS NULL
     OR length(coalesce(btrim(p_actor),'')) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Invalid order transition' USING ERRCODE='22023';
  END IF;
  v_order := public.menu_lock_counter_order(p_business_id,p_branch,p_order_public_id);
  v_previous := v_order.status;
  IF v_previous=p_target THEN RETURN to_jsonb(v_order); END IF;
  IF v_previous NOT IN ('new','preparing','ready') OR (v_previous='ready' AND p_target='preparing') THEN
    RAISE EXCEPTION 'Invalid order transition' USING ERRCODE='23514';
  END IF;
  IF v_order.payment_method='cash' AND v_order.payment_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Confirm payment first' USING ERRCODE='23514';
  END IF;
  IF p_target='completed' AND (coalesce(v_order.checkout_reward_kind,'')<>'' OR coalesce(v_order.checkout_reward_id,'')<>'') THEN
    v_reward_saved:=public.menu_finalize_cash_reward_order(p_business_id::integer,p_order_public_id,p_target);
    SELECT * INTO STRICT v_order FROM public.menu_counter_orders
      WHERE business_id=p_business_id AND public_id=p_order_public_id;
  ELSE
    UPDATE public.menu_counter_orders SET status=p_target
      WHERE business_id=p_business_id AND public_id=p_order_public_id
      RETURNING * INTO v_order;
  END IF;
  INSERT INTO public.menu_counter_order_adjustments
    (business_id,order_public_id,operation,request_id,actor,request_data,result_data)
  VALUES (p_business_id,p_order_public_id,p_target,gen_random_uuid(),btrim(p_actor),
    jsonb_build_object('previous_status',v_previous),jsonb_build_object('status',p_target));
  RETURN coalesce(v_reward_saved,to_jsonb(v_order));
END $function$;
REVOKE ALL ON FUNCTION public.menu_staff_legacy_transition(p_business_id bigint, p_branch text, p_order_public_id text, p_target text, p_actor text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_staff_legacy_transition(p_business_id bigint, p_branch text, p_order_public_id text, p_target text, p_actor text) TO service_role;

CREATE OR REPLACE FUNCTION public.menu_transition_counter_order(p_business_id bigint, p_branch text, p_order_public_id text, p_target text, p_actor text, p_reason text DEFAULT NULL::text, p_expected_amount numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.menu_counter_orders%ROWTYPE;
  v_previous text;
  v_child_total numeric;
  v_reward_saved jsonb;
BEGIN
  IF coalesce(p_target,'') NOT IN ('paid','preparing','ready','completed','cancelled')
     OR length(coalesce(btrim(p_actor),'')) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Invalid order transition' USING ERRCODE='22023';
  END IF;
  v_order := public.menu_lock_counter_order(p_business_id,p_branch,p_order_public_id);
  v_previous := v_order.status;
  IF p_target='paid' THEN
    IF p_expected_amount IS NULL OR p_expected_amount IS DISTINCT FROM v_order.total THEN
      RAISE EXCEPTION 'Payment amount changed or missing. Refresh the order and confirm again.' USING ERRCODE='23514';
    END IF;
    IF v_order.payment_method<>'cash' THEN
      RAISE EXCEPTION 'Only cash orders can be confirmed at the counter' USING ERRCODE='23514';
    END IF;
    IF v_order.payment_status='paid' THEN
      RETURN public.menu_counter_adjustment_result(v_order,v_previous,false);
    END IF;
    IF v_previous<>'new' OR v_order.payment_status<>'unpaid' THEN
      RAISE EXCEPTION 'Only new unpaid cash orders can be confirmed' USING ERRCODE='23514';
    END IF;
    UPDATE public.menu_counter_orders SET payment_status='paid'
      WHERE business_id=p_business_id AND branch_public_id IS NOT DISTINCT FROM p_branch AND public_id=p_order_public_id
      RETURNING * INTO v_order;
    INSERT INTO public.menu_counter_order_adjustments
      (business_id,order_public_id,operation,request_id,actor,request_data,result_data)
    VALUES (p_business_id,p_order_public_id,'paid',gen_random_uuid(),btrim(p_actor),
      '{}'::jsonb,jsonb_build_object('total',v_order.total));
    RETURN public.menu_counter_adjustment_result(v_order,v_previous,true);
  END IF;

  IF v_previous=p_target THEN
    RETURN public.menu_counter_adjustment_result(v_order,v_previous,false);
  END IF;
  IF NOT v_order.batch_a_stock_tracked
     AND NOT (p_target='cancelled' AND v_order.payment_method='cash') THEN
    RAISE EXCEPTION 'This order requires the existing status workflow' USING ERRCODE='23514';
  END IF;
  IF v_previous NOT IN ('new','preparing','ready') OR (v_previous='ready' AND p_target='preparing') THEN
    RAISE EXCEPTION 'Order cannot move to that status' USING ERRCODE='23514';
  END IF;
  IF p_target='cancelled' THEN
    IF length(coalesce(btrim(p_reason),'')) NOT BETWEEN 1 AND 250 THEN
      RAISE EXCEPTION 'A cancellation reason is required (max 250 characters)' USING ERRCODE='22023';
    END IF;
    IF v_previous<>'new' OR v_order.payment_status<>'unpaid' THEN
      RAISE EXCEPTION 'Only new unpaid orders can be cancelled' USING ERRCODE='23514';
    END IF;
    IF v_order.parent_order_public_id IS NULL AND EXISTS (
      SELECT 1 FROM public.menu_counter_orders
       WHERE business_id=p_business_id AND branch_public_id=p_branch
         AND parent_order_public_id=p_order_public_id AND status<>'cancelled'
    ) THEN
      RAISE EXCEPTION 'Cancel the sub-orders before cancelling the parent' USING ERRCODE='23514';
    END IF;
    INSERT INTO public.menu_counter_order_adjustments
      (business_id,order_public_id,operation,request_id,actor,request_data,result_data)
    VALUES (p_business_id,p_order_public_id,'cancelled',gen_random_uuid(),btrim(p_actor),
      jsonb_build_object('reason',btrim(p_reason)),jsonb_build_object('total',v_order.total));
    IF coalesce(v_order.checkout_reward_kind,'')<>'' OR coalesce(v_order.checkout_reward_id,'')<>'' THEN
      -- Keep the established reward release, under the same order lock as the
      -- cash-payment check. A concurrent pay cannot settle a cancelled order.
      PERFORM public.menu_finalize_cash_reward_order(p_business_id::integer,p_order_public_id,'cancelled');
      SELECT * INTO STRICT v_order FROM public.menu_counter_orders
       WHERE business_id=p_business_id AND branch_public_id IS NOT DISTINCT FROM p_branch
         AND public_id=p_order_public_id;
      RETURN public.menu_counter_adjustment_result(v_order,v_previous,true);
    END IF;
  ELSE
    IF v_order.payment_method<>'cash' OR v_order.payment_status<>'paid' THEN
      RAISE EXCEPTION 'Waiting for payment. Confirm cash at the counter first.' USING ERRCODE='23514';
    END IF;
    IF p_target='completed' AND v_order.batch_a_stock_tracked AND v_order.parent_order_public_id IS NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.menu_counter_orders
         WHERE business_id=p_business_id AND branch_public_id=p_branch
           AND parent_order_public_id=p_order_public_id
           AND status<>'cancelled' AND (status<>'completed' OR payment_status<>'paid')
      ) THEN
        RAISE EXCEPTION 'Complete or cancel all sub-orders before completing the parent' USING ERRCODE='23514';
      END IF;
      IF coalesce(v_order.checkout_reward_kind,'')<>'' OR coalesce(v_order.checkout_reward_id,'')<>'' THEN
        v_reward_saved:=public.menu_finalize_cash_reward_order(p_business_id::integer,p_order_public_id,'completed');
        INSERT INTO public.menu_counter_order_adjustments
          (business_id,order_public_id,operation,request_id,actor,request_data,result_data)
        VALUES (p_business_id,p_order_public_id,p_target,gen_random_uuid(),btrim(p_actor),
          jsonb_build_object('previous_status',v_previous),jsonb_build_object('status',p_target));
        RETURN jsonb_build_object('order',v_reward_saved,'loyalty_order',v_reward_saved,'changed',true,'previous_status',v_previous);
      END IF;
      SELECT coalesce(sum(total),0) INTO v_child_total FROM public.menu_counter_orders
        WHERE business_id=p_business_id AND branch_public_id=p_branch
          AND parent_order_public_id=p_order_public_id AND status='completed' AND payment_status='paid';
      INSERT INTO public.menu_counter_order_finalizations (business_id,order_public_id,settled_total)
      VALUES (p_business_id,p_order_public_id,v_order.total+v_child_total);
    END IF;
  END IF;

  UPDATE public.menu_counter_orders SET status=p_target
    WHERE business_id=p_business_id AND branch_public_id IS NOT DISTINCT FROM p_branch
      AND public_id=p_order_public_id
    RETURNING * INTO v_order;
  IF p_target IN ('preparing','ready','completed') THEN
    INSERT INTO public.menu_counter_order_adjustments
      (business_id,order_public_id,operation,request_id,actor,request_data,result_data)
    VALUES (p_business_id,p_order_public_id,p_target,gen_random_uuid(),btrim(p_actor),
      jsonb_build_object('previous_status',v_previous),jsonb_build_object('status',p_target));
  END IF;
  RETURN public.menu_counter_adjustment_result(v_order,v_previous,true);
END $function$;
REVOKE ALL ON FUNCTION public.menu_transition_counter_order(p_business_id bigint, p_branch text, p_order_public_id text, p_target text, p_actor text, p_reason text, p_expected_amount numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_transition_counter_order(p_business_id bigint, p_branch text, p_order_public_id text, p_target text, p_actor text, p_reason text, p_expected_amount numeric) TO service_role;

NOTIFY pgrst, 'reload schema';
