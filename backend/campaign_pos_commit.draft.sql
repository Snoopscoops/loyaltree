-- REVIEW ONLY. Existing POS commit function extended for daily issue accounting.
-- Requires campaign time windows and coupon-hold guards.
-- Preserve legacy behavior for non-daily coupons. Backend must verify the exact sale.
begin;
create or replace function public.pos_commit_coupon(p_reservation_id uuid,p_external_transaction_id text)
returns setof public.pos_coupon_reservations
language plpgsql security definer set search_path='' as $$
declare v_row public.pos_coupon_reservations%rowtype; c public.coupons%rowtype; i public.campaign_coupon_issues%rowtype;
  v_now timestamptz:=clock_timestamp(); v_daily boolean:=false; v_expected numeric;
begin
  select * into v_row from public.pos_coupon_reservations where id=p_reservation_id for update;
  if not found then return; end if;
  if v_row.status='committed' then return next v_row;return;end if;
  if v_row.status<>'reserved' or v_row.expires_at<=v_now then raise exception 'Coupon reservation is not active';end if;
  select * into c from public.coupons where id=v_row.coupon_id for update;
  if not found or c.status<>'active' then raise exception 'Coupon is no longer active';end if;
  if c.source='campaign' then
    select * into i from public.campaign_coupon_issues where coupon_public_id=c.public_id
      and business_id=c.business_id and customer_id=c.customer_id for update;
    v_daily:=found and i.redemption_window->>'mode' in ('daily','once');
    if v_daily then
      if i.status<>'issued' or v_row.business_id<>c.business_id or v_row.customer_id<>c.customer_id
        or nullif(btrim(p_external_transaction_id),'') is null
        or v_row.gross_amount is null or v_row.gross_amount<=0 or v_row.gross_amount<coalesce(i.min_redemption_spend,0)
        then raise exception 'Daily campaign reservation is unavailable';end if;
      if i.reward_type='percent_discount' and i.reward_value>0 and i.reward_value<=100 then
        v_expected:=round(v_row.gross_amount*i.reward_value/100,2);
      elsif i.reward_type='fixed_discount' and i.reward_value>0 then
        v_expected:=least(v_row.gross_amount,round(i.reward_value,2));
      else raise exception 'Unsupported campaign discount';end if;
      if v_row.discount_amount is distinct from v_expected or v_expected<=0
        then raise exception 'Daily campaign reservation discount mismatch';end if;
    end if;
  end if;
  update public.coupons set status='redeemed',redeemed_at=v_now,updated_at=v_now where id=v_row.coupon_id and status='active';
  if not found then raise exception 'Coupon is no longer active';end if;
  update public.pos_coupon_reservations set status='committed',external_transaction_id=p_external_transaction_id,committed_at=v_now,updated_at=v_now
    where id=p_reservation_id returning * into v_row;
  if v_daily then
    update public.campaign_coupon_issues set status='redeemed',redeemed_at=v_now,redemption_branch_id=v_row.branch_id,
      redemption_gross_amount=v_row.gross_amount,discount_amount=v_expected,redemption_net_amount=v_row.gross_amount-v_expected where id=i.id;
    insert into public.campaign_activity(campaign_id,campaign_issue_id,business_id,customer_id,branch_id,activity_type,gross_amount,discount_amount,source_transaction_id,metadata,created_at)
      values(i.campaign_id,i.id,c.business_id,c.customer_id,v_row.branch_id,'coupon_redeemed',v_row.gross_amount,v_expected,p_external_transaction_id,
        jsonb_build_object('source','pos','coupon_public_id',c.public_id,'net_amount',v_row.gross_amount-v_expected),v_now);
  end if;
  return next v_row;
end $$;
revoke all on function public.pos_commit_coupon(uuid,text) from public,anon,authenticated;
grant execute on function public.pos_commit_coupon(uuid,text) to service_role;
commit;
