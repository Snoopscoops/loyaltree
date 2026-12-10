-- REVIEW ONLY. Requires campaign_time_windows, campaign coupon holds and Wallet queue.
-- Daily fixed/percent campaigns: branch selections restrict redemption, not membership ownership.
-- Every member of the merchant can receive one coupon, usable at participating branches only.
-- The campaign row lock serializes issuance for the same campaign.
begin;
create or replace function public.campaign_issue_daily_batch(p_campaign_id bigint,p_limit integer default 100)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  ca public.campaigns%rowtype; member record;
  v_now timestamptz:=clock_timestamp(); v_local timestamp; v_day date;
  v_start time; v_end time; v_window jsonb;
  v_issue_start date; v_issue_end date; v_once boolean;
  v_source text; v_coupon text; v_issue bigint; v_reward text;
  v_issued integer:=0; v_queued integer:=0;
begin
  select * into ca from public.campaigns where id=p_campaign_id for update;
  if not found or ca.status not in ('scheduled','active')
    or coalesce(ca.scope,'') not in ('nationwide','single_branch','selected_branches')
    or (ca.scope<>'nationwide' and not exists(select 1 from public.campaign_branches cb
      join public.branches b on b.id=cb.branch_id and b.business_id=ca.business_id and b.is_active
      where cb.campaign_id=ca.id))
    or ca.automation_kind='winback'
    or coalesce(ca.redemption_window->>'mode','') not in ('once','daily','weekly')
    or ca.reward_type not in ('fixed_discount','percent_discount')
    or ca.reward_value is null or ca.reward_value<=0
    or (ca.reward_type='percent_discount' and ca.reward_value>100)
    or nullif(btrim(coalesce(ca.applicable_product_text,'')),'') is not null
  then return jsonb_build_object('issued',0,'wallet_queued',0); end if;
  v_now:=clock_timestamp();
  if not public.campaign_coupon_window_open(ca.coupon_start_date,ca.coupon_end_date,ca.redemption_window,v_now)
  then return jsonb_build_object('issued',0,'wallet_queued',0);end if;
  v_local:=v_now at time zone 'Asia/Manila';
  v_once:=ca.redemption_window->>'mode'='once';
  if v_once then
    v_day:=ca.coupon_start_date;
    v_window:=ca.redemption_window;
  elsif ca.redemption_window->'full_day'='true'::jsonb then
    v_day:=v_local::date;
    v_window:=jsonb_build_object('mode','daily','full_day',true);
  else
    v_start:=(ca.redemption_window->>'start_time')::time;
    v_end:=(ca.redemption_window->>'end_time')::time;
    v_day:=v_local::date-case when v_end<v_start and v_local::time<v_end then 1 else 0 end;
    v_window:=jsonb_build_object('mode','daily','start_time',ca.redemption_window->>'start_time','end_time',ca.redemption_window->>'end_time');
  end if;
  v_issue_start:=v_day;
  v_issue_end:=case when v_once then ca.coupon_end_date else v_day end;
  v_source:=case when v_once then 'once-grant' else 'daily-grant:'||v_day::text end;
  v_reward:=left(coalesce(nullif(btrim(ca.reward_label),''),ca.name||' — '||
    case when ca.reward_type='percent_discount' then ca.reward_value::text||'% OFF'
         else 'PHP '||ca.reward_value::text||' OFF' end),200);
  for member in
    select cu.id from public.customers cu
    where cu.business_id=ca.business_id and not exists(
      select 1 from public.campaign_coupon_issues i
      where i.campaign_id=ca.id and i.business_id=ca.business_id
        and i.customer_id=cu.id and i.source_transaction_id=v_source)
    order by cu.id limit greatest(1,least(coalesce(p_limit,100),200))
  loop
    exit when not public.campaign_coupon_window_open(v_issue_start,v_issue_end,v_window,clock_timestamp());
    v_coupon:=replace(gen_random_uuid()::text,'-','');
    insert into public.coupons(public_id,business_id,customer_id,reward_text,reward_type,reward_value,min_purchase_amount,status,starts_at,expires_at,source,source_ref,created_at)
      values(v_coupon,ca.business_id,member.id,v_reward,ca.reward_type,ca.reward_value,coalesce(ca.min_redemption_spend,0),'active',v_issue_start,v_issue_end,'campaign',
        left('campaign:'||ca.public_id||':'||v_source||':'||member.id,300),clock_timestamp());
    insert into public.campaign_coupon_issues(public_id,campaign_id,business_id,customer_id,coupon_public_id,
      source_transaction_id,reward_type,reward_value,min_redemption_spend,applicable_product_text,status,starts_at,expires_at,redemption_window,issued_at)
      values(replace(gen_random_uuid()::text,'-',''),ca.id,ca.business_id,member.id,v_coupon,
        v_source,ca.reward_type,ca.reward_value,coalesce(ca.min_redemption_spend,0),ca.applicable_product_text,
        'issued',v_issue_start,v_issue_end,v_window,clock_timestamp()) returning id into v_issue;
    insert into public.campaign_activity(campaign_id,campaign_issue_id,business_id,customer_id,activity_type,source_transaction_id,metadata,created_at)
      values(ca.id,v_issue,ca.business_id,member.id,'coupon_issued',v_source,jsonb_build_object('occurrence_date',v_day,'silent',not v_once),clock_timestamp());
    v_issued:=v_issued+1;
    insert into public.wallet_sync_jobs(business_id,customer_id,reason,status,attempts,next_attempt_at)
      select ca.business_id,member.id,case when v_once then 'campaign_once_notice:'||v_coupon else 'campaign_daily_silent' end,'pending',0,clock_timestamp()
      where v_once or not exists(select 1 from public.wallet_sync_jobs w where w.business_id=ca.business_id and w.customer_id=member.id
        and w.status='pending' and w.reason='campaign_daily_silent');
    if found then v_queued:=v_queued+1;end if;
  end loop;
  return jsonb_build_object('issued',v_issued,'wallet_queued',v_queued);
end $$;
revoke all on function public.campaign_issue_daily_batch(bigint,integer) from public,anon,authenticated;
grant execute on function public.campaign_issue_daily_batch(bigint,integer) to service_role;
commit;
