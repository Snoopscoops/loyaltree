-- Draft: append-only staff activity, independent of the existing adjustment ledger.
CREATE TABLE IF NOT EXISTS public.menu_order_staff_activity (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id bigint NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    order_public_id text NOT NULL,
    branch_public_id text,
    action text NOT NULL CHECK (action IN ('accepted','preparing','ready','completed','cancelled','paid','void','add')),
    actor_role text NOT NULL CHECK (actor_role IN ('owner','manager','cashier','system','customer')),
    staff_id integer,
    actor_name text NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    previous_status text,
    resulting_status text,
    CHECK ((actor_role IN ('manager','cashier') AND staff_id IS NOT NULL) OR
           (actor_role NOT IN ('manager','cashier') AND staff_id IS NULL))
);
CREATE INDEX IF NOT EXISTS menu_order_staff_activity_order_idx
    ON public.menu_order_staff_activity (business_id,order_public_id,occurred_at,id);
CREATE INDEX IF NOT EXISTS menu_order_staff_activity_branch_idx
    ON public.menu_order_staff_activity (business_id,branch_public_id,occurred_at,id);
ALTER TABLE public.menu_order_staff_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.menu_order_staff_activity FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.menu_order_staff_activity TO service_role;
-- Integration must insert inside the same transaction as the order mutation.
-- No historical acceptance/completion identity is fabricated.

-- Resolve authenticated actor strings supplied by the existing server-only RPC
-- pathway. The owner account is shared; do not invent a personal owner name.
CREATE OR REPLACE FUNCTION public.menu_record_staff_transition(
 p_business_id bigint,p_order_public_id text,p_branch text,p_actor text,
 p_action text,p_previous text,p_result text)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE
 v_role text;
 v_id integer;
 v_name text;
BEGIN
 IF p_actor='owner' THEN
   v_role := 'owner'; v_name := 'Owner';
 ELSIF p_actor ~ '^(manager|cashier):[0-9]+$' THEN
   v_role := split_part(p_actor,':',1);
   v_id := split_part(p_actor,':',2)::integer;
   SELECT name INTO v_name FROM public.staff
    WHERE business_id=p_business_id AND id=v_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Staff identity not found' USING ERRCODE='42501'; END IF;
   v_name := coalesce(nullif(v_name,''),'Staff');
 ELSE
   RAISE EXCEPTION 'Invalid staff actor' USING ERRCODE='42501';
 END IF;
 INSERT INTO public.menu_order_staff_activity
 (business_id,order_public_id,branch_public_id,action,actor_role,staff_id,actor_name,previous_status,resulting_status)
 VALUES (p_business_id,p_order_public_id,p_branch,p_action,v_role,v_id,v_name,p_previous,p_result);
END $function$;
REVOKE ALL ON FUNCTION public.menu_record_staff_transition(bigint,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.menu_record_staff_transition(bigint,text,text,text,text,text,text) TO service_role;

-- Exact existing production function retained except for logging the three
-- missing status transitions, within the same transaction. Payments and
-- cancellations already have the adjustment ledger; do not duplicate those.
CREATE OR REPLACE FUNCTION public.menu_transition_counter_order(p_business_id bigint, p_branch text, p_order_public_id text, p_target text, p_actor text, p_reason text DEFAULT NULL::text, p_expected_amount numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    PERFORM public.menu_record_staff_transition(p_business_id,p_order_public_id,p_branch,p_actor,
      CASE WHEN p_target='preparing' AND v_previous='new' THEN 'accepted' ELSE p_target END,
      v_previous,p_target);
  END IF;
  RETURN public.menu_counter_adjustment_result(v_order,v_previous,true);
END $function$;
REVOKE EXECUTE ON FUNCTION public.menu_transition_counter_order(bigint,text,text,text,text,text,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.menu_transition_counter_order(bigint,text,text,text,text,text,numeric) TO service_role;

-- Cover the legacy and checkout-reward status paths without rewriting the
-- redemption engine. Lock and validate scope before changing the order.
CREATE OR REPLACE FUNCTION public.menu_staff_legacy_transition(
 p_business_id bigint,p_branch text,p_order_public_id text,p_target text,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE
 v_order public.menu_counter_orders%ROWTYPE;
 v_previous text;
 v_result jsonb;
BEGIN
 IF p_target NOT IN ('preparing','ready','completed') OR p_target IS NULL THEN
   RAISE EXCEPTION 'Invalid order transition' USING ERRCODE='22023';
 END IF;
 v_order := public.menu_lock_counter_order(p_business_id,p_branch,p_order_public_id);
 v_previous := v_order.status;
 IF v_previous=p_target THEN RETURN to_jsonb(v_order); END IF;
 IF v_previous NOT IN ('new','preparing','ready')
    OR (v_previous='ready' AND p_target='preparing') THEN
   RAISE EXCEPTION 'Order cannot move to that status' USING ERRCODE='23514';
 END IF;
 IF v_order.payment_method IS DISTINCT FROM 'cash'
    OR v_order.payment_status IS DISTINCT FROM 'paid' THEN
   RAISE EXCEPTION 'Confirm cash payment first' USING ERRCODE='23514';
 END IF;
 IF v_order.batch_a_stock_tracked AND coalesce(v_order.checkout_reward_kind,'')='' THEN
   RAISE EXCEPTION 'Use grouped order transition' USING ERRCODE='23514';
 END IF;
 IF coalesce(v_order.checkout_reward_kind,'')<>'' AND p_target='completed' THEN
   v_result := public.menu_finalize_cash_reward_order(p_business_id::integer,p_order_public_id,p_target);
 ELSE
   UPDATE public.menu_counter_orders SET status=p_target
    WHERE business_id=p_business_id AND public_id=p_order_public_id
    AND branch_public_id IS NOT DISTINCT FROM p_branch RETURNING * INTO v_order;
   v_result := to_jsonb(v_order);
 END IF;
 PERFORM public.menu_record_staff_transition(p_business_id,p_order_public_id,p_branch,p_actor,
   CASE WHEN p_target='preparing' AND v_previous='new' THEN 'accepted' ELSE p_target END,
   v_previous,p_target);
 RETURN v_result;
END $function$;
REVOKE ALL ON FUNCTION public.menu_staff_legacy_transition(bigint,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.menu_staff_legacy_transition(bigint,text,text,text,text) TO service_role;
