-- REVIEW ONLY: requires campaign_time_windows.draft.sql first.
-- Additive cash-counter campaign coupon reservation. Not wired to live routes.
-- Holds deliberately do not auto-release: a paid or ambiguous order must be
-- resolved before the coupon can be used elsewhere. No payment changes here.
begin;
create table if not exists public.menu_campaign_coupon_holds (
    order_public_id text primary key references public.menu_counter_orders(public_id),
    coupon_id integer not null references public.coupons(id),
    issue_id bigint not null references public.campaign_coupon_issues(id),
    business_id integer not null references public.businesses(id),
    customer_id integer not null references public.customers(id),
    branch_id integer not null references public.branches(id),
    gross numeric(14,2) not null check(gross>0),
    discount numeric(14,2) not null check(discount>0 and discount<=gross),
    status text not null default 'held' check(status in ('held','redeemed','released')),
    created_at timestamptz not null default now(),
    closed_at timestamptz
);
create unique index if not exists menu_campaign_coupon_one_hold
    on public.menu_campaign_coupon_holds(coupon_id) where status='held';
create index if not exists menu_campaign_coupon_hold_issue
    on public.menu_campaign_coupon_holds(issue_id) where status='held';
alter table public.menu_campaign_coupon_holds enable row level security;
revoke all on public.menu_campaign_coupon_holds from public,anon,authenticated;
grant select,insert,update on public.menu_campaign_coupon_holds to service_role;

-- Time window is evaluated using server time, never the phone clock.
create or replace function public.campaign_coupon_window_open(
    p_start date,p_end date,p_window jsonb,p_at timestamptz
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
    v_local timestamp := p_at at time zone 'Asia/Manila';
    v_mode text := coalesce(p_window->>'mode','all_day');
    v_start time; v_end time; v_anchor date;
    v_first timestamp; v_last timestamp;
begin
    if p_start is null or p_end is null or p_end<p_start or p_at is null then return false; end if;
    if p_window is not null and jsonb_typeof(p_window)<>'object' then return false; end if;
    if v_mode='all_day' then return v_local::date between p_start and p_end; end if;
    if v_mode not in ('once','daily','weekly') then return false; end if;
    if p_window->'full_day'='true'::jsonb then
        if v_local::date not between p_start and p_end then return false; end if;
        if v_mode='weekly' then
            if jsonb_typeof(p_window->'weekdays') is distinct from 'array' then return false; end if;
            if jsonb_array_length(p_window->'weekdays')=0 or exists(select 1 from jsonb_array_elements(p_window->'weekdays') d where jsonb_typeof(d)<>'number' or d::text !~ '^[0-6]
    if coalesce(p_window->>'start_time','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(p_window->>'end_time','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
    v_start := (p_window->>'start_time')::time;
    v_end := (p_window->>'end_time')::time;
    if v_start=v_end then return false; end if;
    v_first := p_start+v_start;
    v_last := p_end+v_end;
    if v_mode='once' then
        if p_start=p_end and v_last<v_first then v_last:=v_last+interval '1 day'; end if;
        return v_local>=v_first and v_local<v_last;
    end if;
    if v_end<v_start then
        v_last:=v_last+interval '1 day';
        v_anchor:=v_local::date-case when v_local::time<v_end then 1 else 0 end;
        if not (v_local::time>=v_start or v_local::time<v_end) then return false; end if;
    else
        v_anchor:=v_local::date;
        if not (v_local::time>=v_start and v_local::time<v_end) then return false; end if;
    end if;
    if v_local<v_first or v_local>=v_last or v_anchor not between p_start and p_end then return false; end if;
    if v_mode='weekly' then
        if jsonb_typeof(p_window->'weekdays') is distinct from 'array' then return false; end if;
        if jsonb_array_length(p_window->'weekdays')=0 or exists(
            select 1 from jsonb_array_elements(p_window->'weekdays') d
            where jsonb_typeof(d)<>'number' or d::text !~ '^[0-6]$'
        ) then return false; end if;
        return (p_window->'weekdays') @> jsonb_build_array(extract(isodow from v_anchor)::integer-1);
    end if;
    return true;
end $$;

-- A locked coupon cannot be redeemed, cancelled, moved or deleted through
-- the existing owner/cashier/POS API. Finalization closes its hold first,
-- under the same coupon row lock and transaction.
create or replace function public.menu_campaign_guard_coupon() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
    if exists(select 1 from public.menu_campaign_coupon_holds h where h.coupon_id=old.id and h.status='held') then
        raise exception 'Coupon reserved on a Digital Menu order' using errcode='23514';
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end $$;
drop trigger if exists menu_campaign_guard_coupon on public.coupons;
create trigger menu_campaign_guard_coupon before update or delete on public.coupons
for each row execute function public.menu_campaign_guard_coupon();

create or replace function public.menu_campaign_guard_issue() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
    if exists(select 1 from public.menu_campaign_coupon_holds h where h.issue_id=old.id and h.status='held') then
        raise exception 'Campaign voucher reserved on a Digital Menu order' using errcode='23514';
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end $$;
drop trigger if exists menu_campaign_guard_issue on public.campaign_coupon_issues;
create trigger menu_campaign_guard_issue before update or delete on public.campaign_coupon_issues
for each row execute function public.menu_campaign_guard_issue();

-- POS takes the same coupon row lock before it creates/reopens a hold.
create or replace function public.menu_campaign_guard_pos() returns trigger
language plpgsql security invoker set search_path='' as $$
declare c public.coupons%rowtype; i public.campaign_coupon_issues%rowtype;
    v_new_hold boolean;
begin
    if new.status='reserved' then
        select * into c from public.coupons where id=new.coupon_id for update;
        if c.status is distinct from 'active' or exists(
            select 1 from public.menu_campaign_coupon_holds h where h.coupon_id=new.coupon_id and h.status='held'
        ) then raise exception 'Coupon is unavailable or reserved on a Digital Menu order' using errcode='23514'; end if;
        -- An existing reservation may finish after closing time. A new or
        -- reopened reservation must obey the issue ledger and schedule.
        v_new_hold := true;
        if tg_op='UPDATE' then
            v_new_hold := old.status is distinct from 'reserved'
                or old.coupon_id is distinct from new.coupon_id
                or old.expires_at is null or old.expires_at<=now();
        end if;
        if v_new_hold and c.source='campaign' then
            select * into i from public.campaign_coupon_issues
             where coupon_public_id=c.public_id and business_id=c.business_id
               and customer_id=c.customer_id for update;
            if found and (i.status is distinct from 'issued' or
                (i.redemption_window is not null and
                 not public.campaign_coupon_window_open(i.starts_at,i.expires_at,i.redemption_window,now())))
            then raise exception 'Campaign coupon is outside its availability' using errcode='23514'; end if;
            if found and i.redemption_window->>'mode' in ('daily','once') and not exists(
                select 1 from public.campaigns ca
                where ca.id=i.campaign_id and ca.business_id=c.business_id
                  and ca.status in ('active','scheduled')
                  and (ca.scope='nationwide' or exists(
                    select 1 from public.campaign_branches cb join public.branches b
                      on b.id=cb.branch_id and b.business_id=c.business_id and b.is_active
                    where cb.campaign_id=ca.id and cb.branch_id=new.branch_id))
            ) then raise exception 'Daily coupon is unavailable at this branch' using errcode='23514'; end if;
        end if;
    end if;
    return new;
end $$;
drop trigger if exists menu_campaign_guard_pos on public.pos_coupon_reservations;
create trigger menu_campaign_guard_pos before insert or update of status,coupon_id on public.pos_coupon_reservations
for each row execute function public.menu_campaign_guard_pos();

-- Guard orders while held: no repricing, reassignment, deletion or terminal
-- transition through another workflow. Payment confirmation remains possible.
create or replace function public.menu_campaign_guard_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
    if exists(select 1 from public.menu_campaign_coupon_holds h where h.order_public_id=old.public_id and h.status='held') then
        if tg_op='DELETE' then raise exception 'Resolve reserved coupon first' using errcode='23514'; end if;
        if new.items is distinct from old.items or new.total is distinct from old.total
          or new.business_id is distinct from old.business_id or new.public_id is distinct from old.public_id
          or new.branch_public_id is distinct from old.branch_public_id
          or new.member_customer_public_id is distinct from old.member_customer_public_id
          or new.checkout_reward_kind is distinct from old.checkout_reward_kind
          or new.checkout_reward_id is distinct from old.checkout_reward_id
          or new.checkout_reward_name is distinct from old.checkout_reward_name
          or new.payment_method is distinct from old.payment_method
          or new.parent_order_public_id is distinct from old.parent_order_public_id
          or new.status in ('completed','cancelled') then
            raise exception 'Resolve reserved coupon through campaign checkout' using errcode='23514';
        end if;
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end $$;
drop trigger if exists menu_campaign_guard_order on public.menu_counter_orders;
create trigger menu_campaign_guard_order before update or delete on public.menu_counter_orders
for each row execute function public.menu_campaign_guard_order();

create or replace function public.menu_attach_campaign_coupon(
    p_business_id integer,p_branch text,p_order_id text,p_customer_id integer,
    p_coupon_public_id text,p_expected_items jsonb,p_expected_total numeric
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
    o public.menu_counter_orders%rowtype; c public.coupons%rowtype;
    i public.campaign_coupon_issues%rowtype; ca public.campaigns%rowtype;
    h public.menu_campaign_coupon_holds%rowtype;
    v_branch integer; v_gross numeric; v_discount numeric; v_name text;
    v_items jsonb; v_line jsonb; v_output jsonb:='[]'::jsonb;
    v_amount numeric; v_cumulative numeric:=0; v_allocated numeric:=0;
    v_target numeric; v_part numeric;
begin
    o:=public.menu_lock_counter_order(p_business_id,p_branch,p_order_id);
    if o.status<>'new' or o.payment_method<>'cash' or o.payment_status<>'unpaid'
      or not o.batch_a_stock_tracked or o.parent_order_public_id is not null
      or nullif(to_jsonb(o)->>'session_public_id','') is not null
      or exists(select 1 from public.menu_counter_orders where business_id=p_business_id and parent_order_public_id=p_order_id)
    then raise exception 'Order is not eligible for coupon selection' using errcode='23514'; end if;
    if not exists(select 1 from public.customers where id=p_customer_id and business_id=p_business_id and public_id=o.member_customer_public_id)
    then raise exception 'Linked card mismatch' using errcode='23514'; end if;
    select * into c from public.coupons where business_id=p_business_id and customer_id=p_customer_id
      and public_id=p_coupon_public_id for update;
    if not found or c.source is distinct from 'campaign' or c.status is distinct from 'active'
      then raise exception 'Coupon unavailable' using errcode='23514'; end if;
    select * into h from public.menu_campaign_coupon_holds where order_public_id=p_order_id;
    if found then
        if h.coupon_id=c.id and h.status='held' and o.checkout_reward_kind='coupon' and o.checkout_reward_id=p_coupon_public_id then return to_jsonb(o); end if;
        raise exception 'Order already has a coupon reservation' using errcode='23514';
    end if;
    if coalesce(o.checkout_reward_kind,'')<>'' or coalesce(o.checkout_reward_id,'')<>''
      or o.items is distinct from p_expected_items or o.total is distinct from p_expected_total
      then raise exception 'Order changed. Refresh checkout' using errcode='23514'; end if;
    if exists(select 1 from public.pos_coupon_reservations r where r.coupon_id=c.id and r.status='reserved' and r.expires_at>now())
      or exists(select 1 from public.pos_coupon_reservations r join public.pos_redemption_codes rc on rc.reservation_id=r.id
         where r.coupon_id=c.id and rc.kind='coupon' and rc.status in ('reserved','confirmed','needs_review'))
      or exists(select 1 from public.menu_campaign_coupon_holds where coupon_id=c.id and status='held')
      then raise exception 'Coupon already reserved' using errcode='23514'; end if;
    select * into i from public.campaign_coupon_issues where coupon_public_id=c.public_id
      and business_id=p_business_id and customer_id=p_customer_id for update;
    if not found or i.status is distinct from 'issued' then raise exception 'Campaign issue unavailable' using errcode='23514'; end if;
    select * into ca from public.campaigns where id=i.campaign_id and business_id=p_business_id;
    if not found or ca.status in ('draft','paused') or ca.automation_kind='winback'
      or (i.redemption_window->>'mode' in ('daily','once') and ca.status not in ('active','scheduled'))
      then raise exception 'Campaign unavailable' using errcode='23514'; end if;
    if not public.campaign_coupon_window_open(i.starts_at,i.expires_at,i.redemption_window,clock_timestamp())
      then raise exception 'Coupon outside validity window' using errcode='23514'; end if;
    if c.starts_at is distinct from i.starts_at or c.expires_at is distinct from i.expires_at
      then raise exception 'Coupon validity mismatch' using errcode='23514'; end if;
    select id into v_branch from public.branches where business_id=p_business_id and public_id=p_branch and is_active is not false;
    if not found or (ca.scope<>'nationwide' and not exists(select 1 from public.campaign_branches where campaign_id=ca.id and branch_id=v_branch))
      then raise exception 'Coupon not valid at branch' using errcode='23514'; end if;
    if nullif(btrim(coalesce(i.applicable_product_text,'')),'') is not null
      or i.reward_type not in ('percent_discount','fixed_discount') or i.reward_value is null or i.reward_value<=0
      then raise exception 'Coupon requires separate fulfillment' using errcode='23514'; end if;
    v_gross:=o.total;
    if v_gross<=0 or v_gross<coalesce(i.min_redemption_spend,0) or v_gross<coalesce(c.min_purchase_amount,0)
      or jsonb_typeof(o.items) is distinct from 'array' or jsonb_array_length(o.items) not between 1 and 39
      then raise exception 'Minimum purchase not met or invalid order' using errcode='23514'; end if;
    if i.reward_type='percent_discount' then
        if i.reward_value>100 then raise exception 'Invalid discount' using errcode='23514'; end if;
        v_discount:=round(v_gross*i.reward_value/100,2);
    else v_discount:=least(v_gross,round(i.reward_value,2)); end if;
    if v_discount<=0 then raise exception 'No discount' using errcode='23514'; end if;
    v_name:=left(coalesce(nullif(btrim(c.reward_text),''),'Campaign coupon'),120);
    -- Exact-cent allocation across canonical, persisted cart lines.
    for v_line in select value from jsonb_array_elements(o.items) loop
        v_amount:=(v_line->>'line_total')::numeric;
        if v_amount is null or v_amount<0 or v_amount<>round(v_amount,2) or v_line ? 'checkout_reward_discount'
          then raise exception 'Invalid original line' using errcode='23514'; end if;
        v_cumulative:=v_cumulative+v_amount;
        v_target:=round(v_discount*v_cumulative/v_gross,2);
        v_part:=v_target-v_allocated;
        if v_part<0 or v_part>v_amount then raise exception 'Invalid allocation' using errcode='23514'; end if;
        v_allocated:=v_target;
        if v_part>0 then v_line:=v_line||jsonb_build_object('gross_line_total',v_amount,'checkout_reward_discount',v_part,'line_total',v_amount-v_part); end if;
        v_output:=v_output||jsonb_build_array(v_line);
    end loop;
    if v_cumulative<>v_gross or v_allocated<>v_discount then raise exception 'Order total mismatch' using errcode='23514'; end if;
    v_items:=v_output||jsonb_build_array(jsonb_build_object('item_name',left('🎁 REWARD: '||v_name,120),'quantity',1,'line_total',0,
        'options',jsonb_build_array('Campaign coupon — redeemed after confirmed payment and completion')));
    perform public.menu_reward_validate_items_v6(o.items,v_items,v_gross-v_discount,v_name);
    -- Update order before creating the hold so the guard does not reject attach.
    update public.menu_counter_orders set items=v_items,total=v_gross-v_discount,
      checkout_reward_kind='coupon',checkout_reward_id=c.public_id,checkout_reward_name=v_name
      where public_id=p_order_id and business_id=p_business_id returning * into o;
    insert into public.menu_campaign_coupon_holds(order_public_id,coupon_id,issue_id,business_id,customer_id,branch_id,gross,discount)
      values(p_order_id,c.id,i.id,p_business_id,p_customer_id,v_branch,v_gross,v_discount);
    return to_jsonb(o);
end $$;

create or replace function public.menu_finalize_campaign_coupon(
    p_business_id integer,p_branch text,p_order_id text,p_target text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.menu_counter_orders%rowtype; h public.menu_campaign_coupon_holds%rowtype;
    c public.coupons%rowtype; i public.campaign_coupon_issues%rowtype;
begin
    if p_target not in ('completed','cancelled') then raise exception 'Invalid final status'; end if;
    o:=public.menu_lock_counter_order(p_business_id,p_branch,p_order_id);
    select * into h from public.menu_campaign_coupon_holds where order_public_id=p_order_id and business_id=p_business_id for update;
    if not found then raise exception 'Reservation not found'; end if;
    if o.status=p_target and ((p_target='completed' and h.status='redeemed') or (p_target='cancelled' and h.status='released'))
      then return to_jsonb(o); end if;
    if h.status<>'held' or o.status in ('completed','cancelled') or o.checkout_reward_kind is distinct from 'coupon'
      or o.payment_method is distinct from 'cash' or o.total is distinct from h.gross-h.discount
      then raise exception 'Reservation changed' using errcode='23514'; end if;
    select * into c from public.coupons where id=h.coupon_id and business_id=p_business_id and customer_id=h.customer_id for update;
    if not found or c.status is distinct from 'active' or o.checkout_reward_id is distinct from c.public_id
      then raise exception 'Coupon no longer available' using errcode='23514'; end if;
    select * into i from public.campaign_coupon_issues where id=h.issue_id and business_id=p_business_id and customer_id=h.customer_id for update;
    if not found or i.status is distinct from 'issued' then raise exception 'Campaign issue no longer available'; end if;
    if p_target='completed' then
        if o.payment_status is distinct from 'paid' then raise exception 'Confirm payment before completion' using errcode='23514'; end if;
        -- Honor the validity window checked when the order was reserved.
        -- Completion may occur after promo hours; never reprice a paid order.
        update public.menu_campaign_coupon_holds set status='redeemed',closed_at=now() where order_public_id=p_order_id;
        update public.coupons set status='redeemed',redeemed_at=now(),updated_at=now() where id=c.id;
        update public.campaign_coupon_issues set status='redeemed',redeemed_at=now(),redemption_branch_id=h.branch_id,
          redemption_gross_amount=h.gross,discount_amount=h.discount,redemption_net_amount=h.gross-h.discount where id=i.id;
        insert into public.campaign_activity(campaign_id,campaign_issue_id,business_id,customer_id,branch_id,activity_type,gross_amount,discount_amount,source_transaction_id,metadata)
          values(i.campaign_id,i.id,p_business_id,h.customer_id,h.branch_id,'coupon_redeemed',h.gross,h.discount,
          p_order_id,jsonb_build_object('source','digital_menu','coupon_public_id',c.public_id,'net_amount',h.gross-h.discount));
    else
        if o.payment_status is distinct from 'unpaid' then raise exception 'Paid coupon order requires verified refund review' using errcode='23514'; end if;
        update public.menu_campaign_coupon_holds set status='released',closed_at=now() where order_public_id=p_order_id;
    end if;
    update public.menu_counter_orders set status=p_target where public_id=p_order_id and business_id=p_business_id returning * into o;
    return to_jsonb(o);
end $$;

revoke all on function public.campaign_coupon_window_open(date,date,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function public.menu_attach_campaign_coupon(integer,text,text,integer,text,jsonb,numeric) from public,anon,authenticated;
revoke all on function public.menu_finalize_campaign_coupon(integer,text,text,text) from public,anon,authenticated;
revoke all on function public.menu_campaign_guard_coupon(),public.menu_campaign_guard_issue(),public.menu_campaign_guard_pos(),public.menu_campaign_guard_order() from public,anon,authenticated;
grant execute on function public.campaign_coupon_window_open(date,date,jsonb,timestamptz),
 public.menu_attach_campaign_coupon(integer,text,text,integer,text,jsonb,numeric),
 public.menu_finalize_campaign_coupon(integer,text,text,text),
 public.menu_campaign_guard_coupon(),public.menu_campaign_guard_issue(),public.menu_campaign_guard_pos(),public.menu_campaign_guard_order() to service_role;
commit;
) then return false;end if;
            return (p_window->'weekdays') @> jsonb_build_array(extract(isodow from v_local)::integer-1);
        end if;
        return true;
    end if;
    if coalesce(p_window->>'start_time','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(p_window->>'end_time','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
    v_start := (p_window->>'start_time')::time;
    v_end := (p_window->>'end_time')::time;
    if v_start=v_end then return false; end if;
    v_first := p_start+v_start;
    v_last := p_end+v_end;
    if v_mode='once' then
        if p_start=p_end and v_last<v_first then v_last:=v_last+interval '1 day'; end if;
        return v_local>=v_first and v_local<v_last;
    end if;
    if v_end<v_start then
        v_last:=v_last+interval '1 day';
        v_anchor:=v_local::date-case when v_local::time<v_end then 1 else 0 end;
        if not (v_local::time>=v_start or v_local::time<v_end) then return false; end if;
    else
        v_anchor:=v_local::date;
        if not (v_local::time>=v_start and v_local::time<v_end) then return false; end if;
    end if;
    if v_local<v_first or v_local>=v_last or v_anchor not between p_start and p_end then return false; end if;
    if v_mode='weekly' then
        if jsonb_typeof(p_window->'weekdays') is distinct from 'array' then return false; end if;
        if jsonb_array_length(p_window->'weekdays')=0 or exists(
            select 1 from jsonb_array_elements(p_window->'weekdays') d
            where jsonb_typeof(d)<>'number' or d::text !~ '^[0-6]$'
        ) then return false; end if;
        return (p_window->'weekdays') @> jsonb_build_array(extract(isodow from v_anchor)::integer-1);
    end if;
    return true;
end $$;

-- A locked coupon cannot be redeemed, cancelled, moved or deleted through
-- the existing owner/cashier/POS API. Finalization closes its hold first,
-- under the same coupon row lock and transaction.
create or replace function public.menu_campaign_guard_coupon() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
    if exists(select 1 from public.menu_campaign_coupon_holds h where h.coupon_id=old.id and h.status='held') then
        raise exception 'Coupon reserved on a Digital Menu order' using errcode='23514';
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end $$;
drop trigger if exists menu_campaign_guard_coupon on public.coupons;
create trigger menu_campaign_guard_coupon before update or delete on public.coupons
for each row execute function public.menu_campaign_guard_coupon();

create or replace function public.menu_campaign_guard_issue() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
    if exists(select 1 from public.menu_campaign_coupon_holds h where h.issue_id=old.id and h.status='held') then
        raise exception 'Campaign voucher reserved on a Digital Menu order' using errcode='23514';
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end $$;
drop trigger if exists menu_campaign_guard_issue on public.campaign_coupon_issues;
create trigger menu_campaign_guard_issue before update or delete on public.campaign_coupon_issues
for each row execute function public.menu_campaign_guard_issue();

-- POS takes the same coupon row lock before it creates/reopens a hold.
create or replace function public.menu_campaign_guard_pos() returns trigger
language plpgsql security invoker set search_path='' as $$
declare c public.coupons%rowtype; i public.campaign_coupon_issues%rowtype;
    v_new_hold boolean;
begin
    if new.status='reserved' then
        select * into c from public.coupons where id=new.coupon_id for update;
        if c.status is distinct from 'active' or exists(
            select 1 from public.menu_campaign_coupon_holds h where h.coupon_id=new.coupon_id and h.status='held'
        ) then raise exception 'Coupon is unavailable or reserved on a Digital Menu order' using errcode='23514'; end if;
        -- An existing reservation may finish after closing time. A new or
        -- reopened reservation must obey the issue ledger and schedule.
        v_new_hold := true;
        if tg_op='UPDATE' then
            v_new_hold := old.status is distinct from 'reserved'
                or old.coupon_id is distinct from new.coupon_id
                or old.expires_at is null or old.expires_at<=now();
        end if;
        if v_new_hold and c.source='campaign' then
            select * into i from public.campaign_coupon_issues
             where coupon_public_id=c.public_id and business_id=c.business_id
               and customer_id=c.customer_id for update;
            if found and (i.status is distinct from 'issued' or
                (i.redemption_window is not null and
                 not public.campaign_coupon_window_open(i.starts_at,i.expires_at,i.redemption_window,now())))
            then raise exception 'Campaign coupon is outside its availability' using errcode='23514'; end if;
            if found and i.redemption_window->>'mode' in ('daily','once') and not exists(
                select 1 from public.campaigns ca
                where ca.id=i.campaign_id and ca.business_id=c.business_id
                  and ca.status in ('active','scheduled')
                  and (ca.scope='nationwide' or exists(
                    select 1 from public.campaign_branches cb join public.branches b
                      on b.id=cb.branch_id and b.business_id=c.business_id and b.is_active
                    where cb.campaign_id=ca.id and cb.branch_id=new.branch_id))
            ) then raise exception 'Daily coupon is unavailable at this branch' using errcode='23514'; end if;
        end if;
    end if;
    return new;
end $$;
drop trigger if exists menu_campaign_guard_pos on public.pos_coupon_reservations;
create trigger menu_campaign_guard_pos before insert or update of status,coupon_id on public.pos_coupon_reservations
for each row execute function public.menu_campaign_guard_pos();

-- Guard orders while held: no repricing, reassignment, deletion or terminal
-- transition through another workflow. Payment confirmation remains possible.
create or replace function public.menu_campaign_guard_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
    if exists(select 1 from public.menu_campaign_coupon_holds h where h.order_public_id=old.public_id and h.status='held') then
        if tg_op='DELETE' then raise exception 'Resolve reserved coupon first' using errcode='23514'; end if;
        if new.items is distinct from old.items or new.total is distinct from old.total
          or new.business_id is distinct from old.business_id or new.public_id is distinct from old.public_id
          or new.branch_public_id is distinct from old.branch_public_id
          or new.member_customer_public_id is distinct from old.member_customer_public_id
          or new.checkout_reward_kind is distinct from old.checkout_reward_kind
          or new.checkout_reward_id is distinct from old.checkout_reward_id
          or new.checkout_reward_name is distinct from old.checkout_reward_name
          or new.payment_method is distinct from old.payment_method
          or new.parent_order_public_id is distinct from old.parent_order_public_id
          or new.status in ('completed','cancelled') then
            raise exception 'Resolve reserved coupon through campaign checkout' using errcode='23514';
        end if;
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end $$;
drop trigger if exists menu_campaign_guard_order on public.menu_counter_orders;
create trigger menu_campaign_guard_order before update or delete on public.menu_counter_orders
for each row execute function public.menu_campaign_guard_order();

create or replace function public.menu_attach_campaign_coupon(
    p_business_id integer,p_branch text,p_order_id text,p_customer_id integer,
    p_coupon_public_id text,p_expected_items jsonb,p_expected_total numeric
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
    o public.menu_counter_orders%rowtype; c public.coupons%rowtype;
    i public.campaign_coupon_issues%rowtype; ca public.campaigns%rowtype;
    h public.menu_campaign_coupon_holds%rowtype;
    v_branch integer; v_gross numeric; v_discount numeric; v_name text;
    v_items jsonb; v_line jsonb; v_output jsonb:='[]'::jsonb;
    v_amount numeric; v_cumulative numeric:=0; v_allocated numeric:=0;
    v_target numeric; v_part numeric;
begin
    o:=public.menu_lock_counter_order(p_business_id,p_branch,p_order_id);
    if o.status<>'new' or o.payment_method<>'cash' or o.payment_status<>'unpaid'
      or not o.batch_a_stock_tracked or o.parent_order_public_id is not null
      or nullif(to_jsonb(o)->>'session_public_id','') is not null
      or exists(select 1 from public.menu_counter_orders where business_id=p_business_id and parent_order_public_id=p_order_id)
    then raise exception 'Order is not eligible for coupon selection' using errcode='23514'; end if;
    if not exists(select 1 from public.customers where id=p_customer_id and business_id=p_business_id and public_id=o.member_customer_public_id)
    then raise exception 'Linked card mismatch' using errcode='23514'; end if;
    select * into c from public.coupons where business_id=p_business_id and customer_id=p_customer_id
      and public_id=p_coupon_public_id for update;
    if not found or c.source is distinct from 'campaign' or c.status is distinct from 'active'
      then raise exception 'Coupon unavailable' using errcode='23514'; end if;
    select * into h from public.menu_campaign_coupon_holds where order_public_id=p_order_id;
    if found then
        if h.coupon_id=c.id and h.status='held' and o.checkout_reward_kind='coupon' and o.checkout_reward_id=p_coupon_public_id then return to_jsonb(o); end if;
        raise exception 'Order already has a coupon reservation' using errcode='23514';
    end if;
    if coalesce(o.checkout_reward_kind,'')<>'' or coalesce(o.checkout_reward_id,'')<>''
      or o.items is distinct from p_expected_items or o.total is distinct from p_expected_total
      then raise exception 'Order changed. Refresh checkout' using errcode='23514'; end if;
    if exists(select 1 from public.pos_coupon_reservations r where r.coupon_id=c.id and r.status='reserved' and r.expires_at>now())
      or exists(select 1 from public.pos_coupon_reservations r join public.pos_redemption_codes rc on rc.reservation_id=r.id
         where r.coupon_id=c.id and rc.kind='coupon' and rc.status in ('reserved','confirmed','needs_review'))
      or exists(select 1 from public.menu_campaign_coupon_holds where coupon_id=c.id and status='held')
      then raise exception 'Coupon already reserved' using errcode='23514'; end if;
    select * into i from public.campaign_coupon_issues where coupon_public_id=c.public_id
      and business_id=p_business_id and customer_id=p_customer_id for update;
    if not found or i.status is distinct from 'issued' then raise exception 'Campaign issue unavailable' using errcode='23514'; end if;
    select * into ca from public.campaigns where id=i.campaign_id and business_id=p_business_id;
    if not found or ca.status in ('draft','paused') or ca.automation_kind='winback'
      or (i.redemption_window->>'mode' in ('daily','once') and ca.status not in ('active','scheduled'))
      then raise exception 'Campaign unavailable' using errcode='23514'; end if;
    if not public.campaign_coupon_window_open(i.starts_at,i.expires_at,i.redemption_window,clock_timestamp())
      then raise exception 'Coupon outside validity window' using errcode='23514'; end if;
    if c.starts_at is distinct from i.starts_at or c.expires_at is distinct from i.expires_at
      then raise exception 'Coupon validity mismatch' using errcode='23514'; end if;
    select id into v_branch from public.branches where business_id=p_business_id and public_id=p_branch and is_active is not false;
    if not found or (ca.scope<>'nationwide' and not exists(select 1 from public.campaign_branches where campaign_id=ca.id and branch_id=v_branch))
      then raise exception 'Coupon not valid at branch' using errcode='23514'; end if;
    if nullif(btrim(coalesce(i.applicable_product_text,'')),'') is not null
      or i.reward_type not in ('percent_discount','fixed_discount') or i.reward_value is null or i.reward_value<=0
      then raise exception 'Coupon requires separate fulfillment' using errcode='23514'; end if;
    v_gross:=o.total;
    if v_gross<=0 or v_gross<coalesce(i.min_redemption_spend,0) or v_gross<coalesce(c.min_purchase_amount,0)
      or jsonb_typeof(o.items) is distinct from 'array' or jsonb_array_length(o.items) not between 1 and 39
      then raise exception 'Minimum purchase not met or invalid order' using errcode='23514'; end if;
    if i.reward_type='percent_discount' then
        if i.reward_value>100 then raise exception 'Invalid discount' using errcode='23514'; end if;
        v_discount:=round(v_gross*i.reward_value/100,2);
    else v_discount:=least(v_gross,round(i.reward_value,2)); end if;
    if v_discount<=0 then raise exception 'No discount' using errcode='23514'; end if;
    v_name:=left(coalesce(nullif(btrim(c.reward_text),''),'Campaign coupon'),120);
    -- Exact-cent allocation across canonical, persisted cart lines.
    for v_line in select value from jsonb_array_elements(o.items) loop
        v_amount:=(v_line->>'line_total')::numeric;
        if v_amount is null or v_amount<0 or v_amount<>round(v_amount,2) or v_line ? 'checkout_reward_discount'
          then raise exception 'Invalid original line' using errcode='23514'; end if;
        v_cumulative:=v_cumulative+v_amount;
        v_target:=round(v_discount*v_cumulative/v_gross,2);
        v_part:=v_target-v_allocated;
        if v_part<0 or v_part>v_amount then raise exception 'Invalid allocation' using errcode='23514'; end if;
        v_allocated:=v_target;
        if v_part>0 then v_line:=v_line||jsonb_build_object('gross_line_total',v_amount,'checkout_reward_discount',v_part,'line_total',v_amount-v_part); end if;
        v_output:=v_output||jsonb_build_array(v_line);
    end loop;
    if v_cumulative<>v_gross or v_allocated<>v_discount then raise exception 'Order total mismatch' using errcode='23514'; end if;
    v_items:=v_output||jsonb_build_array(jsonb_build_object('item_name',left('🎁 REWARD: '||v_name,120),'quantity',1,'line_total',0,
        'options',jsonb_build_array('Campaign coupon — redeemed after confirmed payment and completion')));
    perform public.menu_reward_validate_items_v6(o.items,v_items,v_gross-v_discount,v_name);
    -- Update order before creating the hold so the guard does not reject attach.
    update public.menu_counter_orders set items=v_items,total=v_gross-v_discount,
      checkout_reward_kind='coupon',checkout_reward_id=c.public_id,checkout_reward_name=v_name
      where public_id=p_order_id and business_id=p_business_id returning * into o;
    insert into public.menu_campaign_coupon_holds(order_public_id,coupon_id,issue_id,business_id,customer_id,branch_id,gross,discount)
      values(p_order_id,c.id,i.id,p_business_id,p_customer_id,v_branch,v_gross,v_discount);
    return to_jsonb(o);
end $$;

create or replace function public.menu_finalize_campaign_coupon(
    p_business_id integer,p_branch text,p_order_id text,p_target text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.menu_counter_orders%rowtype; h public.menu_campaign_coupon_holds%rowtype;
    c public.coupons%rowtype; i public.campaign_coupon_issues%rowtype;
begin
    if p_target not in ('completed','cancelled') then raise exception 'Invalid final status'; end if;
    o:=public.menu_lock_counter_order(p_business_id,p_branch,p_order_id);
    select * into h from public.menu_campaign_coupon_holds where order_public_id=p_order_id and business_id=p_business_id for update;
    if not found then raise exception 'Reservation not found'; end if;
    if o.status=p_target and ((p_target='completed' and h.status='redeemed') or (p_target='cancelled' and h.status='released'))
      then return to_jsonb(o); end if;
    if h.status<>'held' or o.status in ('completed','cancelled') or o.checkout_reward_kind is distinct from 'coupon'
      or o.payment_method is distinct from 'cash' or o.total is distinct from h.gross-h.discount
      then raise exception 'Reservation changed' using errcode='23514'; end if;
    select * into c from public.coupons where id=h.coupon_id and business_id=p_business_id and customer_id=h.customer_id for update;
    if not found or c.status is distinct from 'active' or o.checkout_reward_id is distinct from c.public_id
      then raise exception 'Coupon no longer available' using errcode='23514'; end if;
    select * into i from public.campaign_coupon_issues where id=h.issue_id and business_id=p_business_id and customer_id=h.customer_id for update;
    if not found or i.status is distinct from 'issued' then raise exception 'Campaign issue no longer available'; end if;
    if p_target='completed' then
        if o.payment_status is distinct from 'paid' then raise exception 'Confirm payment before completion' using errcode='23514'; end if;
        -- Honor the validity window checked when the order was reserved.
        -- Completion may occur after promo hours; never reprice a paid order.
        update public.menu_campaign_coupon_holds set status='redeemed',closed_at=now() where order_public_id=p_order_id;
        update public.coupons set status='redeemed',redeemed_at=now(),updated_at=now() where id=c.id;
        update public.campaign_coupon_issues set status='redeemed',redeemed_at=now(),redemption_branch_id=h.branch_id,
          redemption_gross_amount=h.gross,discount_amount=h.discount,redemption_net_amount=h.gross-h.discount where id=i.id;
        insert into public.campaign_activity(campaign_id,campaign_issue_id,business_id,customer_id,branch_id,activity_type,gross_amount,discount_amount,source_transaction_id,metadata)
          values(i.campaign_id,i.id,p_business_id,h.customer_id,h.branch_id,'coupon_redeemed',h.gross,h.discount,
          p_order_id,jsonb_build_object('source','digital_menu','coupon_public_id',c.public_id,'net_amount',h.gross-h.discount));
    else
        if o.payment_status is distinct from 'unpaid' then raise exception 'Paid coupon order requires verified refund review' using errcode='23514'; end if;
        update public.menu_campaign_coupon_holds set status='released',closed_at=now() where order_public_id=p_order_id;
    end if;
    update public.menu_counter_orders set status=p_target where public_id=p_order_id and business_id=p_business_id returning * into o;
    return to_jsonb(o);
end $$;

revoke all on function public.campaign_coupon_window_open(date,date,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function public.menu_attach_campaign_coupon(integer,text,text,integer,text,jsonb,numeric) from public,anon,authenticated;
revoke all on function public.menu_finalize_campaign_coupon(integer,text,text,text) from public,anon,authenticated;
revoke all on function public.menu_campaign_guard_coupon(),public.menu_campaign_guard_issue(),public.menu_campaign_guard_pos(),public.menu_campaign_guard_order() from public,anon,authenticated;
grant execute on function public.campaign_coupon_window_open(date,date,jsonb,timestamptz),
 public.menu_attach_campaign_coupon(integer,text,text,integer,text,jsonb,numeric),
 public.menu_finalize_campaign_coupon(integer,text,text,text),
 public.menu_campaign_guard_coupon(),public.menu_campaign_guard_issue(),public.menu_campaign_guard_pos(),public.menu_campaign_guard_order() to service_role;
commit;
