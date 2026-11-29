-- Apply after Batch A and category earning migration.
BEGIN;
ALTER TABLE public.menu_counter_order_adjustments
  DROP CONSTRAINT IF EXISTS menu_counter_order_adjustments_operation_check;
ALTER TABLE public.menu_counter_order_adjustments
  ADD CONSTRAINT menu_counter_order_adjustments_operation_check
  CHECK (operation IN ('add','void','paid','cancelled','preparing','ready','completed'));
CREATE OR REPLACE FUNCTION public.menu_transition_counter_order(
  p_business_id bigint,p_branch text,p_order_public_id text,
  p_target text,p_actor text,p_reason text DEFAULT NULL,p_expected_amount numeric DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  v_order public.menu_counter_orders%ROWTYPE;
  v_previous text;
  v_child_total numeric;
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
END $$;


REVOKE ALL ON FUNCTION public.menu_transition_counter_order(bigint,text,text,text,text,text,numeric)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_transition_counter_order(bigint,text,text,text,text,text,numeric)
  TO service_role;
CREATE INDEX IF NOT EXISTS menu_staff_activity_time_idx
  ON public.menu_counter_order_adjustments (business_id,created_at DESC);
CREATE OR REPLACE FUNCTION public.menu_staff_activity_read(
  p_business_id bigint,p_branch text,p_since timestamptz
) RETURNS TABLE(order_public_id text,order_number text,branch_public_id text,
  operation text,actor text,staff_name text,created_at timestamptz)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT a.order_public_id,o.order_number::text,o.branch_public_id::text,
    a.operation,a.actor,
    CASE WHEN a.actor='owner' THEN 'Owner' ELSE coalesce(s.name::text,a.actor) END,
    a.created_at
  FROM public.menu_counter_order_adjustments a
  JOIN public.menu_counter_orders o ON o.business_id=a.business_id AND o.public_id=a.order_public_id
  LEFT JOIN public.staff s ON s.business_id=a.business_id
    AND s.id::text=split_part(a.actor,':',2)
  WHERE a.business_id=p_business_id AND (p_branch IS NULL OR o.branch_public_id=p_branch)
    AND a.created_at>=p_since
  ORDER BY a.created_at DESC,a.request_id DESC LIMIT 200
$$;
REVOKE ALL ON FUNCTION public.menu_staff_activity_read(bigint,text,timestamptz)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_staff_activity_read(bigint,text,timestamptz)
  TO service_role;
-- Legacy and checkout-reward orders: lock, transition and audit atomically.
CREATE OR REPLACE FUNCTION public.menu_staff_legacy_transition(
  p_business_id bigint,p_branch text,p_order_public_id text,p_target text,p_actor text
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  v_order public.menu_counter_orders%ROWTYPE;
  v_previous text;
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
    PERFORM public.menu_finalize_cash_reward_order(p_business_id::integer,p_order_public_id,p_target);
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
  RETURN to_jsonb(v_order);
END $$;
REVOKE ALL ON FUNCTION public.menu_staff_legacy_transition(bigint,text,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_staff_legacy_transition(bigint,text,text,text,text)
  TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
