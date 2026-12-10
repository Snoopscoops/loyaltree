-- REVIEW ONLY: apply after campaign_time_windows and menu_campaign_coupon_holds.
-- Atomic creation of a canonical cash order and its campaign coupon hold.
begin;
create or replace function public.menu_place_campaign_coupon_order(
  p_business_id integer,p_customer_id integer,p_order jsonb,p_coupon_public_id text,
  p_expected_total numeric
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  o public.menu_counter_orders%rowtype; h public.menu_campaign_coupon_holds%rowtype;
  v_order jsonb; v_items jsonb;
begin
  if jsonb_typeof(p_order) is distinct from 'object'
    or (p_order->>'business_id')::integer is distinct from p_business_id
    or p_order->>'payment_method' is distinct from 'cash'
    or p_order->>'payment_status' is distinct from 'unpaid'
    or p_order->>'service' is distinct from 'dine-in'
    or length(coalesce(p_order->>'order_number','')) not between 1 and 40
    or length(coalesce(p_order->>'public_id','')) not between 1 and 80
    or length(coalesce(p_coupon_public_id,'')) not between 1 and 100
    or p_expected_total is null or p_expected_total<0
    then raise exception 'Invalid campaign order' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('loyaltree-menu-reward:'||p_business_id||':'||(p_order->>'order_number'),0));
  select * into o from public.menu_counter_orders where business_id=p_business_id
    and order_number=p_order->>'order_number' order by created_at desc limit 1 for update;
  if found then
    select * into h from public.menu_campaign_coupon_holds where order_public_id=o.public_id;
    select coalesce(jsonb_agg((ln.value-'checkout_reward_discount'-'gross_line_total')||
      jsonb_build_object('line_total',coalesce(ln.value->'gross_line_total',ln.value->'line_total')) order by ln.ord),'[]'::jsonb)
      into v_items from jsonb_array_elements(o.items) with ordinality ln(value,ord)
      where nullif(ln.value->>'item_id','') is not null;
    if h.order_public_id is not null and h.customer_id=p_customer_id and h.status in ('held','redeemed')
      and o.checkout_reward_kind='coupon' and o.checkout_reward_id=p_coupon_public_id
      and o.member_customer_public_id is not distinct from p_order->>'member_customer_public_id'
      and o.branch_public_id is not distinct from p_order->>'branch_public_id'
      and o.payment_reference is not distinct from p_order->>'payment_reference'
      and o.table_no is not distinct from p_order->>'table_no'
      and o.total=p_expected_total and h.gross=(p_order->>'total')::numeric and v_items=p_order->'items'
      then return to_jsonb(o); end if;
    raise exception 'Order number already used' using errcode='23514';
  end if;
  insert into public.menu_counter_orders(public_id,business_id,order_number,payment_reference,buyer_name,service,table_no,
    customer_note,pickup_label,status,payment_status,payment_method,total,items,created_at,branch_public_id,branch_name,member_customer_public_id)
    values(p_order->>'public_id',p_business_id,p_order->>'order_number',p_order->>'payment_reference',p_order->>'buyer_name','dine-in',
      p_order->>'table_no',left(coalesce(p_order->>'customer_note',''),500),p_order->>'pickup_label','new','unpaid','cash',
      (p_order->>'total')::numeric,p_order->'items',now(),p_order->>'branch_public_id',p_order->>'branch_name',p_order->>'member_customer_public_id')
    returning * into o;
  v_order:=public.menu_attach_campaign_coupon(p_business_id,o.branch_public_id,o.public_id,p_customer_id,p_coupon_public_id,o.items,o.total);
  if (v_order->>'total')::numeric is distinct from p_expected_total
    then raise exception 'Coupon quote changed. Refresh checkout' using errcode='23514'; end if;
  return v_order;
end $$;
create or replace function public.menu_attach_campaign_coupon_quoted(
    p_business_id integer,p_branch text,p_order_id text,p_customer_id integer,
    p_coupon_public_id text,p_expected_items jsonb,p_expected_total numeric,p_expected_net numeric
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare v jsonb;
begin
    v:=public.menu_attach_campaign_coupon(p_business_id,p_branch,p_order_id,p_customer_id,p_coupon_public_id,p_expected_items,p_expected_total);
    if (v->>'total')::numeric is distinct from p_expected_net then
        raise exception 'Coupon quote changed. Refresh checkout' using errcode='23514';
    end if;
    return v;
end $$;
revoke all on function public.menu_place_campaign_coupon_order(integer,integer,jsonb,text,numeric),
 public.menu_attach_campaign_coupon_quoted(integer,text,text,integer,text,jsonb,numeric,numeric) from public,anon,authenticated;
grant execute on function public.menu_place_campaign_coupon_order(integer,integer,jsonb,text,numeric),
 public.menu_attach_campaign_coupon_quoted(integer,text,text,integer,text,jsonb,numeric,numeric) to service_role;
commit;
