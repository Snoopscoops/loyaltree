-- Disposable database only: minimal schema with production helper definitions.
create table public.businesses(id integer primary key);
create table public.customers(id integer primary key,business_id integer,public_id text);
create table public.branches(id integer primary key,business_id integer,public_id text,is_active boolean);
create table public.campaigns(id bigint primary key,business_id integer,status text,scope text,automation_kind text);
create table public.campaign_branches(campaign_id bigint,branch_id integer);
create table public.coupons(id integer primary key,public_id text,business_id integer,customer_id integer,source text,status text,reward_text text,starts_at date,expires_at date,min_purchase_amount numeric,redeemed_at timestamptz,updated_at timestamptz);
create table public.campaign_coupon_issues(id bigint primary key,coupon_public_id text,campaign_id bigint,business_id integer,customer_id integer,status text,starts_at date,expires_at date,reward_type text,reward_value numeric,min_redemption_spend numeric,applicable_product_text text,redeemed_at timestamptz,redemption_branch_id integer,redemption_gross_amount numeric,discount_amount numeric,redemption_net_amount numeric);
create table public.campaign_activity(campaign_id bigint,campaign_issue_id bigint,business_id bigint,customer_id bigint,branch_id bigint,activity_type text,gross_amount numeric,discount_amount numeric,source_transaction_id text,metadata jsonb);
create table public.menu_counter_orders(public_id text primary key,business_id bigint,branch_public_id text,member_customer_public_id text,items jsonb,total numeric,status text,payment_status text,payment_method text,batch_a_stock_tracked boolean,parent_order_public_id text,checkout_reward_kind text default '',checkout_reward_id text default '',checkout_reward_name text default '');
create table public.pos_coupon_reservations(id uuid primary key,coupon_id integer,status text,expires_at timestamptz,branch_id integer);
create table public.pos_redemption_codes(reservation_id uuid,kind text,status text);
CREATE OR REPLACE FUNCTION public.menu_lock_counter_order(p_business_id bigint, p_branch text, p_order_public_id text)
 RETURNS menu_counter_orders
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_parent_id text;
  v_order public.menu_counter_orders%ROWTYPE;
BEGIN
  SELECT parent_order_public_id INTO v_parent_id FROM public.menu_counter_orders
   WHERE business_id=p_business_id AND branch_public_id IS NOT DISTINCT FROM p_branch
     AND public_id=p_order_public_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002';
  END IF;
  -- A child always locks its family root before itself.
  IF v_parent_id IS NOT NULL THEN
    PERFORM 1 FROM public.menu_counter_orders
      WHERE business_id=p_business_id AND branch_public_id IS NOT DISTINCT FROM p_branch AND public_id=v_parent_id
        AND parent_order_public_id IS NULL FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Parent order not found' USING ERRCODE='P0002';
    END IF;
  END IF;
  SELECT * INTO v_order FROM public.menu_counter_orders
   WHERE business_id=p_business_id AND branch_public_id IS NOT DISTINCT FROM p_branch
     AND public_id=p_order_public_id
     AND parent_order_public_id IS NOT DISTINCT FROM v_parent_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002';
  END IF;
  RETURN v_order;
END $function$;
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
\ir ../campaign_time_windows.draft.sql
\ir ../menu_campaign_coupon_holds.draft.sql
insert into businesses values(1),(2);
insert into customers values(10,1,'member'),(20,2,'other');
insert into branches values(100,1,'branch',true),(200,2,'other',true),(101,1,'not-participating',true);
insert into campaigns(id,business_id,status,scope) values(1,1,'scheduled','selected_branches');
insert into campaign_branches values(1,100);
insert into coupons(id,public_id,business_id,customer_id,source,status,reward_text,starts_at,expires_at,min_purchase_amount)
values(1,'coupon-a',1,10,'campaign','active','30% off',current_date-2,current_date+2,0),
(2,'coupon-b',1,10,'campaign','active','30% off',current_date-2,current_date+2,0);
insert into campaign_coupon_issues(id,coupon_public_id,campaign_id,business_id,customer_id,status,starts_at,expires_at,reward_type,reward_value,min_redemption_spend)
values(1,'coupon-a',1,1,10,'issued',current_date-2,current_date+2,'percent_discount',30,100),
(2,'coupon-b',1,1,10,'issued',current_date-2,current_date+2,'percent_discount',30,100);
insert into menu_counter_orders(public_id,business_id,branch_public_id,member_customer_public_id,items,total,status,payment_status,payment_method,batch_a_stock_tracked)
select x,1,'branch','member','[{"item_id":"coffee","line_id":"line1","quantity":1,"unit_price":200,"line_total":200}]',200,'new','unpaid','cash',true
from unnest(array['order-a','order-b','order-c']) x;
update menu_counter_orders set branch_public_id='not-participating' where public_id='order-c';
do $$
declare v_items jsonb; v jsonb;
begin
    if public.campaign_coupon_window_open('2026-12-10','2026-12-12','{"mode":"daily","start_time":"14:00","end_time":"17:00"}','2026-12-10 05:59+00') then raise exception 'early window accepted'; end if;
    if not public.campaign_coupon_window_open('2026-12-10','2026-12-12','{"mode":"daily","start_time":"14:00","end_time":"17:00"}','2026-12-10 06:00+00') then raise exception 'start rejected'; end if;
    if public.campaign_coupon_window_open('2026-12-10','2026-12-12','{"mode":"daily","start_time":"14:00","end_time":"17:00"}','2026-12-10 09:00+00') then raise exception 'end accepted'; end if;
    if not public.campaign_coupon_window_open('2026-12-10','2026-12-10','{"mode":"weekly","start_time":"22:00","end_time":"05:00","weekdays":[3]}','2026-12-10 20:59+00') then raise exception 'overnight rejected'; end if;
    select items into v_items from menu_counter_orders where public_id='order-a';
    begin perform menu_attach_campaign_coupon(1,'not-participating','order-c',10,'coupon-a',v_items,200); raise exception 'wrong branch accepted'; exception when check_violation then null; end;
    begin perform menu_attach_campaign_coupon(1,'branch','order-a',20,'coupon-a',v_items,200); raise exception 'wrong customer accepted'; exception when check_violation then null; end;
    v:=menu_attach_campaign_coupon(1,'branch','order-a',10,'coupon-a',v_items,200);
    if (v->>'total')::numeric<>140 then raise exception 'incorrect discount'; end if;
    if (menu_attach_campaign_coupon(1,'branch','order-a',10,'coupon-a',v_items,200)->>'total')::numeric<>140 then raise exception 'retry failed'; end if;
    begin perform menu_attach_campaign_coupon(1,'branch','order-b',10,'coupon-a',v_items,200); raise exception 'double hold accepted'; exception when check_violation then null; end;
    begin update coupons set status='redeemed' where id=1; raise exception 'manual bypass accepted'; exception when check_violation then null; end;
    begin insert into pos_coupon_reservations values('00000000-0000-0000-0000-000000000001',1,'reserved',now()+interval '10 min'); raise exception 'POS bypass accepted'; exception when check_violation then null; end;
    begin update menu_counter_orders set total=1 where public_id='order-a'; raise exception 'repricing accepted'; exception when check_violation then null; end;
    begin perform menu_finalize_campaign_coupon(1,'branch','order-a','completed'); raise exception 'unpaid completion accepted'; exception when check_violation then null; end;
    update menu_counter_orders set payment_status='paid' where public_id='order-a';
    begin perform menu_finalize_campaign_coupon(1,'branch','order-a','cancelled'); raise exception 'paid cancellation accepted'; exception when check_violation then null; end;
    perform menu_finalize_campaign_coupon(1,'branch','order-a','completed');
    perform menu_finalize_campaign_coupon(1,'branch','order-a','completed');
    if (select status from coupons where id=1)<>'redeemed' or (select status from campaign_coupon_issues where id=1)<>'redeemed' or (select count(*) from campaign_activity)<>1 then raise exception 'finalize not atomic/idempotent'; end if;
    perform menu_attach_campaign_coupon(1,'branch','order-b',10,'coupon-b',v_items,200);
    perform menu_finalize_campaign_coupon(1,'branch','order-b','cancelled');
    if (select status from coupons where id=2)<>'active' or (select status from menu_campaign_coupon_holds where order_public_id='order-b')<>'released' then raise exception 'cancel did not release'; end if;
    if has_table_privilege('anon','public.menu_campaign_coupon_holds','select') or has_function_privilege('authenticated','public.menu_attach_campaign_coupon(integer,text,text,integer,text,jsonb,numeric)','execute') then raise exception 'unsafe grants'; end if;
end $$;


-- Atomic public order + coupon attachment: simulate canonical insert marker
-- in this disposable fixture only. The production stock trigger is separate.
alter table public.menu_counter_orders add column order_number text,
 add column payment_reference text,add column buyer_name text,add column service text,
 add column table_no text,add column customer_note text,add column pickup_label text,
 add column created_at timestamptz,add column branch_name text;
alter table public.menu_counter_orders alter column batch_a_stock_tracked set default true;
\ir ../menu_campaign_coupon_order.draft.sql
do $$
declare payload jsonb; result jsonb;
begin
 payload:='{"public_id":"new-order","business_id":1,"order_number":"LT-NEW","payment_reference":"reference","buyer_name":"Member","service":"dine-in","table_no":"2","status":"new","payment_status":"unpaid","payment_method":"cash","total":200,"items":[{"item_id":"coffee","line_id":"line2","quantity":1,"unit_price":200,"line_total":200}],"branch_public_id":"branch","branch_name":"Branch","member_customer_public_id":"member"}';
 begin
   perform public.menu_place_campaign_coupon_order(1,10,payload,'coupon-b',139);
   raise exception 'Stale quote accepted';
 exception when check_violation then null; end;
 if exists(select 1 from public.menu_counter_orders where public_id='new-order') or exists(select 1 from public.menu_campaign_coupon_holds where order_public_id='new-order') then
   raise exception 'Failed quote left an order or hold'; end if;
 result:=public.menu_place_campaign_coupon_order(1,10,payload,'coupon-b',140);
 if (result->>'total')::numeric<>140 then raise exception 'incorrect public order net';end if;
 result:=public.menu_place_campaign_coupon_order(1,10,payload||'{"public_id":"retry-id"}'::jsonb,'coupon-b',140);
 if result->>'public_id'<>'new-order' or (select count(*) from public.menu_campaign_coupon_holds where order_public_id='new-order')<>1 then raise exception 'retry created duplicate order'; end if;
 perform public.menu_finalize_campaign_coupon(1,'branch','new-order','cancelled');
 if (select status from public.menu_campaign_coupon_holds where order_public_id='new-order')<>'released' then raise exception 'release failed';end if;
 if has_function_privilege('anon','public.menu_place_campaign_coupon_order(integer,integer,jsonb,text,numeric)','execute') then raise exception 'unsafe grants';end if;
end $$;


create table public.wallet_sync_jobs(id bigint generated always as identity primary key,business_id integer,customer_id integer,reason text,status text,attempts integer,next_attempt_at timestamptz);
\ir ../campaign_coupon_expiry.draft.sql
do $$
declare v jsonb;
begin
 if public.campaign_coupon_deadline('2026-12-10','2026-12-10','{"mode":"daily","start_time":"22:00","end_time":"05:00"}') is distinct from '2026-12-10 21:00+00'::timestamptz then raise exception 'overnight expiry mismatch';end if;
 if public.campaign_coupon_deadline('2026-12-10','2026-12-10',null) is distinct from '2026-12-10 16:00+00'::timestamptz then raise exception 'date-only expiry mismatch';end if;
 if public.campaign_coupon_deadline('2026-12-10','2026-12-10','{"mode":"weekly","start_time":"10:00","end_time":"11:00","weekdays":[]}') is not null then raise exception 'invalid window expiry';end if;
 -- An existing reservation may finish after the Daily Campaign closes.
 insert into public.pos_coupon_reservations values('00000000-0000-0000-0000-000000000002',2,'reserved',now()+interval '10 minutes');
 update public.campaign_coupon_issues set expires_at=current_date-1, redemption_window='{"mode":"daily","start_time":"10:00","end_time":"11:00"}' where id=2;
 update public.coupons set expires_at=current_date-1 where id=2;
 -- Legacy date-only coupon is not part of the Daily Campaign release.
 insert into public.coupons(id,public_id,business_id,customer_id,source,status,reward_text,starts_at,expires_at,min_purchase_amount)
 values(4,'legacy-expired',1,10,'campaign','active','10% off',current_date-2,current_date-1,0);
 insert into public.campaign_coupon_issues(id,coupon_public_id,campaign_id,business_id,customer_id,status,starts_at,expires_at,reward_type,reward_value,min_redemption_spend)
 values(4,'legacy-expired',1,1,10,'issued',current_date-2,current_date-1,'percent_discount',10,0);
 v:=public.campaign_expire_coupon_batch(100);
 if (v->>'expired')::integer<>0 then raise exception 'reserved coupon expired';end if;
 update public.pos_coupon_reservations set status='released' where coupon_id=2;
 v:=public.campaign_expire_coupon_batch(100);
 if (v->>'expired')::integer<>1 or (select status from public.campaign_coupon_issues where id=2)<>'expired' then raise exception 'expiry did not update ledger';end if;
 if (v->>'wallet_queued')::integer<>1 or (select count(*) from public.wallet_sync_jobs where business_id=1 and customer_id=10 and reason='campaign_coupon_expired' and status='pending')<>1 then raise exception 'expiry wallet refresh not queued';end if;
 v:=public.campaign_expire_coupon_batch(100);
 if (v->>'expired')::integer<>0 or (v->>'wallet_queued')::integer<>0 or (select count(*) from public.wallet_sync_jobs)<>1 then raise exception 'expiry not idempotent';end if;
 if (select status from public.campaign_coupon_issues where id=4) is distinct from 'issued' or (select status from public.coupons where id=4) is distinct from 'active' then raise exception 'legacy coupon changed by daily expiry';end if;
 if has_function_privilege('anon','public.campaign_expire_coupon_batch(integer)','execute') then raise exception 'unsafe expiry grant';end if;
end $$;

-- POS cannot create a new hold for an expired issue even though the generic
-- coupons row remains active, or for a timed issue outside its window.
insert into public.coupons(id,public_id,business_id,customer_id,source,status,reward_text,starts_at,expires_at,min_purchase_amount)
values(3,'coupon-future',1,10,'campaign','active','30% off',current_date+2,current_date+3,0);
insert into public.campaign_coupon_issues(id,coupon_public_id,campaign_id,business_id,customer_id,status,starts_at,expires_at,reward_type,reward_value,min_redemption_spend,redemption_window)
values(3,'coupon-future',1,1,10,'issued',current_date+2,current_date+3,'percent_discount',30,0,'{"mode":"daily","start_time":"10:00","end_time":"11:00"}');
do $$
begin
    if (select status from public.coupons where id=2) is distinct from 'active' then raise exception 'fixture requires active generic coupon';end if;
    begin
        insert into public.pos_coupon_reservations values('00000000-0000-0000-0000-000000000003',2,'reserved',now()+interval '10 minutes');
        raise exception 'expired campaign ledger bypassed';
    exception when check_violation then null;end;
    begin
        insert into public.pos_coupon_reservations values('00000000-0000-0000-0000-000000000004',3,'reserved',now()+interval '10 minutes');
        raise exception 'future timed coupon reserved';
    exception when check_violation then null;end;
    if exists(select 1 from public.pos_coupon_reservations where id in ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000004')) then
        raise exception 'rejected reservation persisted';
    end if;
end $$;

-- Daily issuance: extend the disposable fixture to the existing production
-- column contract; no production schema or provider calls are used here.
alter table public.campaigns add column public_id text, add column name text,
 add column coupon_start_date date, add column coupon_end_date date,
 add column reward_type text, add column reward_value numeric, add column reward_label text,
 add column min_redemption_spend numeric, add column applicable_product_text text;
alter table public.coupons add column reward_type text, add column reward_value numeric, add column source_ref text, add column created_at timestamptz;
alter table public.coupons alter column id add generated by default as identity (start with 100);
alter table public.campaign_coupon_issues add column public_id text, add column source_transaction_id text, add column issued_at timestamptz;
alter table public.campaign_coupon_issues alter column id add generated by default as identity (start with 100);
alter table public.campaign_activity add column created_at timestamptz;
\ir ../campaign_daily_issuance.draft.sql
do $$
declare local_now timestamp:=clock_timestamp() at time zone 'Asia/Manila';
  v_day date; v_begin text; v_end text; v jsonb;
begin
  v_begin:=to_char(local_now-interval '10 minutes','HH24:MI');
  v_end:=to_char(local_now+interval '10 minutes','HH24:MI');
  v_day:=(local_now-interval '10 minutes')::date;
  insert into public.campaigns(id,business_id,status,scope,public_id,name,coupon_start_date,coupon_end_date,reward_type,reward_value,redemption_window)
  values(8,1,'active','nationwide','daily-fixture','Happy hour',v_day,v_day,'percent_discount',20,
    jsonb_build_object('mode','daily','start_time',v_begin,'end_time',v_end));
  v:=public.campaign_issue_daily_batch(8,100);
  if (v->>'issued')::integer<>1 or (v->>'wallet_queued')::integer<>1 then raise exception 'daily issuance missing';end if;
  v:=public.campaign_issue_daily_batch(8,100);
  if (v->>'issued')::integer<>0 then raise exception 'duplicate daily issue';end if;
  if (select count(*) from public.campaign_coupon_issues where campaign_id=8 and customer_id=10 and starts_at=v_day and expires_at=v_day)<>1 then raise exception 'invalid occurrence';end if;
  if exists(select 1 from public.campaign_coupon_issues where campaign_id=8 and customer_id=20) then raise exception 'cross tenant issue';end if;
  if not exists(select 1 from public.coupons c join public.campaign_coupon_issues i on i.coupon_public_id=c.public_id where i.campaign_id=8 and c.reward_type='percent_discount' and c.reward_value=20 and c.min_purchase_amount=0) then raise exception 'daily coupon missing canonical POS terms';end if;
  if (select count(*) from public.wallet_sync_jobs where reason='campaign_daily_silent')<>1 then raise exception 'silent queue missing or duplicated';end if;
  update public.campaigns set status='paused' where id=8;
  insert into public.customers values(11,1,'new-member');
  v:=public.campaign_issue_daily_batch(8,100);
  if (v->>'issued')::integer<>0 then raise exception 'paused campaign issued';end if;
  if has_function_privilege('anon','public.campaign_issue_daily_batch(bigint,integer)','execute') then raise exception 'unsafe daily grants';end if;
end $$;

do $$
declare v jsonb; v_coupon integer;
begin
  insert into public.campaigns(id,business_id,status,scope,public_id,name,coupon_start_date,coupon_end_date,reward_type,reward_value,redemption_window)
  select 9,business_id,'active','selected_branches','daily-branch-fixture',name,coupon_start_date,coupon_end_date,reward_type,reward_value,redemption_window
  from public.campaigns where id=8;
  insert into public.campaign_branches values(9,200);
  v:=public.campaign_issue_daily_batch(9,100);
  if (v->>'issued')::integer<>0 then raise exception 'cross merchant branch accepted';end if;
  insert into public.campaign_branches values(9,100);
  v:=public.campaign_issue_daily_batch(9,100);
  if (v->>'issued')::integer<>2 then raise exception 'branch campaign did not issue to both members';end if;
  select c.id into v_coupon from public.coupons c join public.campaign_coupon_issues i on i.coupon_public_id=c.public_id where i.campaign_id=9 and i.customer_id=10;
  begin
    insert into public.pos_coupon_reservations(id,coupon_id,status,expires_at,branch_id) values('00000000-0000-0000-0000-000000000009',v_coupon,'reserved',now()+interval '10 minutes',101);
    raise exception 'wrong branch daily POS reservation accepted';
  exception when check_violation then null;end;
  insert into public.pos_coupon_reservations(id,coupon_id,status,expires_at,branch_id) values('00000000-0000-0000-0000-000000000010',v_coupon,'reserved',now()+interval '10 minutes',100);
end $$;

alter table public.coupons add column redeemed_by_staff_id integer;
\ir ../campaign_daily_redeem.draft.sql
do $$
declare v jsonb; v_coupon text; v_reserved text;
begin
  select coupon_public_id into strict v_coupon from public.campaign_coupon_issues where campaign_id=9 and customer_id=11;
  select coupon_public_id into strict v_reserved from public.campaign_coupon_issues where campaign_id=9 and customer_id=10;
  v:=public.campaign_redeem_daily(1,10,v_reserved,100,null,100);
  if v->>'status'<>'unavailable' then raise exception 'reserved daily coupon redeemed';end if;
  v:=public.campaign_redeem_daily(1,11,v_coupon,101,null,100);
  if v->>'status'<>'wrong_branch' then raise exception 'wrong branch daily redemption';end if;
  v:=public.campaign_redeem_daily(2,11,v_coupon,200,null,100);
  if v->>'status'<>'unavailable' then raise exception 'wrong tenant daily redemption';end if;
  v:=public.campaign_redeem_daily(1,11,v_coupon,100,null,0);
  if v->>'status'<>'invalid_total' then raise exception 'invalid daily bill accepted';end if;
  v:=public.campaign_redeem_daily(1,11,v_coupon,100,null,100);
  if v->>'status'<>'redeemed' or (v->>'discount')::numeric<>20 or (v->>'net')::numeric<>80 then raise exception 'daily discount wrong';end if;
  v:=public.campaign_redeem_daily(1,11,v_coupon,100,null,100);
  if v->>'status'<>'unavailable' then raise exception 'daily coupon redeemed twice';end if;
  if (select count(*) from public.campaign_activity where campaign_id=9 and customer_id=11 and activity_type='coupon_redeemed')<>1 then raise exception 'daily redemption audit mismatch';end if;
  if has_function_privilege('anon','public.campaign_redeem_daily(bigint,bigint,text,bigint,integer,numeric)','execute') or has_function_privilege('authenticated','public.campaign_redeem_daily(bigint,bigint,text,bigint,integer,numeric)','execute') then raise exception 'daily redeem RPC public';end if;
end $$;

alter table public.pos_coupon_reservations add column business_id integer, add column customer_id integer,
  add column gross_amount numeric, add column discount_amount numeric, add column external_transaction_id text,
  add column committed_at timestamptz, add column updated_at timestamptz;
\ir ../campaign_pos_commit.draft.sql
do $$
declare v_coupon integer; v_status text;
begin
  select c.id into strict v_coupon from public.coupons c join public.campaign_coupon_issues i on i.coupon_public_id=c.public_id where i.campaign_id=9 and i.customer_id=10;
  update public.pos_coupon_reservations set business_id=1,customer_id=10,gross_amount=100,discount_amount=19
    where id='00000000-0000-0000-0000-000000000010';
  begin
    perform public.pos_commit_coupon('00000000-0000-0000-0000-000000000010','fixture-sale');
    raise exception 'invalid POS discount accepted';
  exception when others then
    if sqlerrm<>'Daily campaign reservation discount mismatch' then raise;end if;
  end;
  if (select status from public.coupons where id=v_coupon)<>'active' then raise exception 'failed POS commit modified coupon';end if;
  update public.pos_coupon_reservations set discount_amount=20 where id='00000000-0000-0000-0000-000000000010';
  select status into v_status from public.pos_commit_coupon('00000000-0000-0000-0000-000000000010','fixture-sale');
  if v_status<>'committed' then raise exception 'daily POS commit missing';end if;
  perform public.pos_commit_coupon('00000000-0000-0000-0000-000000000010','fixture-sale');
  if (select status from public.campaign_coupon_issues where campaign_id=9 and customer_id=10)<>'redeemed'
    or (select count(*) from public.campaign_activity where campaign_id=9 and customer_id=10 and activity_type='coupon_redeemed')<>1
    then raise exception 'daily POS ledger or audit inconsistent';end if;
  if has_function_privilege('anon','public.pos_commit_coupon(uuid,text)','execute') or has_function_privilege('authenticated','public.pos_commit_coupon(uuid,text)','execute') then raise exception 'POS commit RPC public';end if;
end $$;

-- Optional hours and selected weekdays: use the same per-occurrence silent ledger.
do $$
declare v_day date:=(now() at time zone 'Asia/Manila')::date; d integer; v jsonb;
begin
 d:=extract(isodow from v_day)::integer-1;
 insert into public.campaigns(id,business_id,status,scope,public_id,name,coupon_start_date,coupon_end_date,reward_type,reward_value,redemption_window)
 values(10,1,'active','nationwide','weekly-fixture','Selected day',v_day,v_day,'percent_discount',20,jsonb_build_object('mode','weekly','full_day',true,'weekdays',jsonb_build_array((d+1)%7)));
 v:=public.campaign_issue_daily_batch(10,100);
 if (v->>'issued')::integer<>0 then raise exception 'unselected day issued';end if;
 update public.campaigns set redemption_window=jsonb_build_object('mode','weekly','full_day',true,'weekdays',jsonb_build_array(d)) where id=10;
 v:=public.campaign_issue_daily_batch(10,100);
 if (v->>'issued')::integer<>2 then raise exception 'selected day not issued';end if;
 if exists(select 1 from public.campaign_coupon_issues where campaign_id=10 and redemption_window is distinct from '{"mode":"daily","full_day":true}'::jsonb) then raise exception 'wrong occurrence window';end if;
 v:=public.campaign_issue_daily_batch(10,100);
 if (v->>'issued')::integer<>0 then raise exception 'selected day duplicate';end if;
 if not public.campaign_coupon_window_open(v_day,v_day,'{"mode":"daily","full_day":true}',v_day::timestamp at time zone 'Asia/Manila') then raise exception 'full-day start rejected';end if;
 if public.campaign_coupon_window_open(v_day,v_day,'{"mode":"daily","full_day":true}',(v_day+1)::timestamp at time zone 'Asia/Manila') then raise exception 'full-day end accepted';end if;
end $$;

-- One-time grants use the entire campaign range, not one coupon per day.
do $$
declare v_day date:=(now() at time zone 'Asia/Manila')::date; v jsonb;
begin
 insert into public.campaigns(id,business_id,status,scope,public_id,name,coupon_start_date,coupon_end_date,reward_type,reward_value,redemption_window)
 values(11,1,'active','nationwide','once-fixture','One time',v_day-1,v_day+2,'percent_discount',15,'{"mode":"once","full_day":true}');
 v:=public.campaign_issue_daily_batch(11,100);
 if (v->>'issued')::integer<>2 or (v->>'wallet_queued')::integer<>2 then raise exception 'one-time issuance missing';end if;
 if exists(select 1 from public.campaign_coupon_issues where campaign_id=11 and (starts_at<>v_day-1 or expires_at<>v_day+2 or source_transaction_id<>'once-grant')) then raise exception 'one-time coupon validity';end if;
 if (select count(*) from public.wallet_sync_jobs w join public.campaign_coupon_issues i on w.reason='campaign_once_notice:'||i.coupon_public_id where i.campaign_id=11)<>2 then raise exception 'one-time notification jobs missing';end if;
 v:=public.campaign_issue_daily_batch(11,100);
 if (v->>'issued')::integer<>0 or (v->>'wallet_queued')::integer<>0 then raise exception 'duplicate one-time coupon or notice';end if;
end $$;
