-- REVIEW ONLY. Install after campaign_time_windows, menu_campaign_coupon_holds and the existing wallet_sync_jobs schema.
-- Expire only unspent, unreserved DAILY campaign issues; leave legacy date-only campaigns unchanged.
-- The existing coupons.status constraint has no "expired" value; the issue
-- ledger owns expiration. Generic coupon lookup must also check issue state.
begin;
create or replace function public.campaign_coupon_deadline(p_start date,p_end date,p_window jsonb)
returns timestamptz language plpgsql stable security invoker set search_path='' as $$
declare v_mode text:=coalesce(p_window->>'mode','all_day');
    v_begin time;v_end time;v_finish timestamp;
begin
    if p_start is null or p_end is null or p_end<p_start then return null; end if;
    if p_window is not null and jsonb_typeof(p_window)<>'object' then return null;end if;
    if v_mode='all_day' then return (p_end+1)::timestamp at time zone 'Asia/Manila';end if;
    if v_mode not in ('once','daily','weekly') then return null;end if;
    if p_window->'full_day'='true'::jsonb then return (p_end+1)::timestamp at time zone 'Asia/Manila';end if;
    if coalesce(p_window->>'start_time','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(p_window->>'end_time','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' then return null;end if;
    v_begin:=(p_window->>'start_time')::time;v_end:=(p_window->>'end_time')::time;
    if v_begin=v_end then return null;end if;
    if v_mode='weekly' then
        if jsonb_typeof(p_window->'weekdays') is distinct from 'array' then return null;end if;
        if jsonb_array_length(p_window->'weekdays')=0 or exists(
            select 1 from jsonb_array_elements(p_window->'weekdays') d
            where jsonb_typeof(d)<>'number' or d::text !~ '^[0-6]$'
        ) then return null;end if;
    end if;
    v_finish:=p_end+v_end;
    if v_end<v_begin and (v_mode<>'once' or p_start=p_end) then v_finish:=v_finish+interval '1 day';end if;
    return v_finish at time zone 'Asia/Manila';
end $$;

create or replace function public.campaign_expire_coupon_batch(p_limit integer default 100)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare candidate record;c public.coupons%rowtype;i public.campaign_coupon_issues%rowtype;
    v_count integer:=0;v_skipped integer:=0;v_queued integer:=0;v_now timestamptz:=now();
begin
    for candidate in
        select ci.id,cp.id as coupon_id from public.campaign_coupon_issues ci
        join public.coupons cp on cp.public_id=ci.coupon_public_id
          and cp.business_id=ci.business_id and cp.customer_id=ci.customer_id
        join public.campaigns ca on ca.id=ci.campaign_id and ca.business_id=ci.business_id
        where ci.status='issued' and cp.status='active' and cp.source='campaign'
          and ca.automation_kind is distinct from 'winback'
          and ci.redemption_window->>'mode' in ('daily','once')
          and ci.expires_at<=(v_now at time zone 'Asia/Manila')::date
          and public.campaign_coupon_deadline(ci.starts_at,ci.expires_at,ci.redemption_window)<=v_now
          and not exists(select 1 from public.menu_campaign_coupon_holds h where h.coupon_id=cp.id and h.status='held')
          and not exists(select 1 from public.pos_coupon_reservations r where r.coupon_id=cp.id and r.status='reserved' and r.expires_at>v_now)
          and not exists(select 1 from public.pos_coupon_reservations r join public.pos_redemption_codes rc on rc.reservation_id=r.id
             where r.coupon_id=cp.id and rc.kind='coupon' and rc.status in ('reserved','confirmed','needs_review'))
        order by ci.expires_at,ci.id limit greatest(1,least(coalesce(p_limit,100),200))
    loop
        -- Same lock ordering as checkout attach. SKIP LOCKED avoids blocking sales.
        select * into c from public.coupons where id=candidate.coupon_id and status='active' for update skip locked;
        if not found then v_skipped:=v_skipped+1;continue;end if;
        select * into i from public.campaign_coupon_issues where id=candidate.id and status='issued' for update skip locked;
        if not found then v_skipped:=v_skipped+1;continue;end if;
        if c.public_id is distinct from i.coupon_public_id or c.business_id is distinct from i.business_id
          or c.customer_id is distinct from i.customer_id
          or coalesce(i.redemption_window->>'mode','') not in ('daily','once')
          or public.campaign_coupon_deadline(i.starts_at,i.expires_at,i.redemption_window) is null
          or public.campaign_coupon_deadline(i.starts_at,i.expires_at,i.redemption_window)>v_now
          or exists(select 1 from public.menu_campaign_coupon_holds h where h.coupon_id=c.id and h.status='held')
          or exists(select 1 from public.pos_coupon_reservations r where r.coupon_id=c.id and r.status='reserved' and r.expires_at>v_now)
          or exists(select 1 from public.pos_coupon_reservations r join public.pos_redemption_codes rc on rc.reservation_id=r.id
             where r.coupon_id=c.id and rc.kind='coupon' and rc.status in ('reserved','confirmed','needs_review'))
          then v_skipped:=v_skipped+1;continue;end if;
        update public.campaign_coupon_issues set status='expired' where id=i.id and status='issued';
        v_count:=v_count+1;
        -- Persist refresh in the same transaction. Do not call either
        -- provider directly from the expiry worker. A processing job may
        -- already hold an older snapshot; only pending jobs can coalesce.
        insert into public.wallet_sync_jobs(business_id,customer_id,reason,status,attempts,next_attempt_at)
        select i.business_id,i.customer_id,'campaign_coupon_expired','pending',0,v_now
        where not exists(select 1 from public.wallet_sync_jobs w
           where w.business_id=i.business_id and w.customer_id=i.customer_id and w.status='pending'
             and w.reason in ('campaign_daily_silent','campaign_coupon_expired'));
        if found then v_queued:=v_queued+1; end if;
    end loop;
    return jsonb_build_object('expired',v_count,'skipped',v_skipped,'wallet_queued',v_queued);
end $$;
revoke all on function public.campaign_coupon_deadline(date,date,jsonb),public.campaign_expire_coupon_batch(integer) from public,anon,authenticated;
grant execute on function public.campaign_coupon_deadline(date,date,jsonb),public.campaign_expire_coupon_batch(integer) to service_role;
commit;
