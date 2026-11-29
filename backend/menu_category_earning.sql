-- Apply after Batch A; no existing rows are rewritten.
BEGIN;
ALTER TABLE public.loyalty_programs
  ADD COLUMN IF NOT EXISTS menu_earning_category_ids text[];
-- NULL means unrestricted; an empty array means no menu categories earn.
CREATE OR REPLACE FUNCTION public.menu_counter_adjustment_result(
  p_order public.menu_counter_orders,p_previous_status text,p_changed boolean
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  v_loyalty jsonb;
  v_total numeric;
  v_items jsonb;
BEGIN
  IF p_order.parent_order_public_id IS NULL AND p_order.status='completed'
     AND coalesce(p_order.member_customer_public_id,'')<>'' THEN
    SELECT settled_total INTO v_total FROM public.menu_counter_order_finalizations
      WHERE business_id=p_order.business_id AND order_public_id=p_order.public_id;
    IF FOUND THEN
      SELECT coalesce(jsonb_agg(line.value ORDER BY o.public_id, line.ordinality),'[]'::jsonb)
        INTO v_items
        FROM public.menu_counter_orders o
        CROSS JOIN LATERAL jsonb_array_elements(o.items::jsonb) WITH ORDINALITY AS line(value, ordinality)
        WHERE o.business_id=p_order.business_id
          AND o.branch_public_id IS NOT DISTINCT FROM p_order.branch_public_id
          AND (o.public_id=p_order.public_id OR o.parent_order_public_id=p_order.public_id)
          AND o.status='completed' AND o.payment_status='paid';
      v_loyalty := to_jsonb(p_order) || jsonb_build_object('total',v_total,'items',v_items);
    END IF;
  END IF;
  RETURN jsonb_build_object('order',to_jsonb(p_order),'loyalty_order',v_loyalty,
    'changed',p_changed,'previous_status',p_previous_status);
END $$;


REVOKE ALL ON FUNCTION public.menu_counter_adjustment_result(public.menu_counter_orders,text,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_counter_adjustment_result(public.menu_counter_orders,text,boolean)
  TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
