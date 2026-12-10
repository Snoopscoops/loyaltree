-- REVIEW ONLY. Requires campaign time windows and menu coupon hold guards.
begin;
create or replace function public.campaign_redeem_daily(p_business_id bigint,p_customer_id bigint,p_coupon_public_id text,p_branch_id bigint,p_staff_id integer,p_gross numeric)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.coupons%rowtype; i public.campaign_coupon_issues%rowtype;
  ca public.campaigns%rowtype; v_now timestamptz; v_discount numeric; v_net numeric;
begin
  select * into c from public.coupons where public_id=p_coupon_public_id
    and business_id=p_business_id and customer_id=p_customer_id and source='campaign' for update;
  if not found or c.status<>'active' then return jsonb_build_object('status','unavailable'); end if;
  select * into i from public.campaign_coupon_issues where coupon_public_id=c.public_id
    and business_id=c.business_id and customer_id=c.customer_id for update;
  if not found or i.status<>'issued' or coalesce(i.redemption_window->>'mode','') not in ('daily','once')
    then return jsonb_build_object('status','unavailable');end if;
  select * into ca from public.campaigns where id=i.campaign_id and business_id=c.business_id for share;
  if not found or ca.status not in ('scheduled','active') then return jsonb_build_object('status','unavailable');end if;
  v_now:=clock_timestamp();
  if not public.campaign_coupon_window_open(i.starts_at,i.expires_at,i.redemption_window,v_now)
    or exists(select 1 from public.menu_campaign_coupon_holds h where h.coupon_id=c.id and h.status='held')
    or exists(select 1 from public.pos_coupon_reservations r where r.coupon_id=c.id and r.status='reserved' and r.expires_at>v_now)
    or exists(select 1 from public.pos_coupon_reservations r join public.pos_redemption_codes rc on rc.reservation_id=r.id where r.coupon_id=c.id and rc.kind='coupon' and rc.status in ('reserved','confirmed','needs_review'))
    then return jsonb_build_object('status','unavailable');end if;
  if (p_branch_id is not null and not exists(select 1 from public.branches b where b.id=p_branch_id and b.business_id=c.business_id and b.is_active))
    or (ca.scope<>'nationwide' and not exists(select 1 from public.campaign_branches cb where cb.campaign_id=ca.id and cb.branch_id=p_branch_id))
    then return jsonb_build_object('status','wrong_branch');end if;
  if p_gross is null or p_gross::text in ('NaN','Infinity','-Infinity') or p_gross<=0 or p_gross>1000000000
    or round(p_gross,2)<>p_gross or p_gross<coalesce(i.min_redemption_spend,0)
    then return jsonb_build_object('status','invalid_total');end if;
  if i.reward_value is null or i.reward_value<=0 or nullif(btrim(coalesce(i.applicable_product_text,'')),'') is not null
    then return jsonb_build_object('status','unavailable');end if;
  if i.reward_type='percent_discount' and i.reward_value<=100 then v_discount:=round(p_gross*i.reward_value/100,2);
  elsif i.reward_type='fixed_discount' then v_discount:=round(least(p_gross,i.reward_value),2);
  else return jsonb_build_object('status','unavailable');end if;
  if v_discount<=0 then return jsonb_build_object('status','invalid_total');end if;
  v_net:=p_gross-v_discount;
  update public.coupons set status='redeemed',redeemed_at=v_now,redeemed_by_staff_id=p_staff_id,updated_at=v_now where id=c.id;
  update public.campaign_coupon_issues set status='redeemed',redeemed_at=v_now,redemption_branch_id=p_branch_id,
    redemption_gross_amount=p_gross,discount_amount=v_discount,redemption_net_amount=v_net where id=i.id;
  insert into public.campaign_activity(campaign_id,campaign_issue_id,business_id,customer_id,branch_id,activity_type,gross_amount,discount_amount,metadata,created_at)
    values(i.campaign_id,i.id,c.business_id,c.customer_id,p_branch_id,'coupon_redeemed',p_gross,v_discount,jsonb_build_object('coupon_public_id',c.public_id,'net_amount',v_net),v_now);
  return jsonb_build_object('status','redeemed','discount',v_discount,'net',v_net,'redeemed_at',v_now);
end $$;
revoke all on function public.campaign_redeem_daily(bigint,bigint,text,bigint,integer,numeric) from public,anon,authenticated;
grant execute on function public.campaign_redeem_daily(bigint,bigint,text,bigint,integer,numeric) to service_role;
commit;
