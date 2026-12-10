"""Bounded, aggregate-only business adoption and notification monitoring.
Server-side existing web source; never select customer contact details or device tokens.
"""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from threading import Lock
from fastapi import APIRouter, Depends, HTTPException, Response
from .platform_team_routes import VerifiedSession
from .platform_team_permissions import Principal, allowed

MANILA=ZoneInfo("Asia/Manila")
ACTIONS=("stamp_add","points_sale","tier_stamp","stamp_reward_redeem","points_redeem")
REDEMPTIONS={"stamp_reward_redeem","points_redeem"}
PAGE=500
CAP=20000
HEALTH_EVENTS=("notification_worker_tick","notification_worker_preflight","notification_worker_delivery",
    "apple_push_summary","google_push_summary","wallet_refresh_summary","geofence_rearm","geofence_schedule_tick","campaign_expiry_tick","campaign_daily_tick","order_notification_summary","staff_notice")
SAFE_NUMBERS=("events","inbox","sent","retry","failed","cancelled","lease_lost","elapsed_ms","firebase_http_status",
    "attempted","apns_accepted","retryable_failed","permanent_failed","retry_exhausted","deferred","queued",
    "google_ok","google_failed","google_accepted","apple_attempted","apple_queued","businesses","recipient_count","expired","skipped","issued")
SAFE_OUTCOMES={"inbox_only","enabled","disabled","failed","memory_pressure_skip","startup_failed","sent","retry","cancelled","lease_lost","ok","not_configured","queued","pending","saved","denied","memory_pressure"}

def parsed(value):
    if not value:return None
    try:
        d=datetime.fromisoformat(str(value).replace("Z","+00:00"))
        return d.replace(tzinfo=timezone.utc) if d.tzinfo is None else d.astimezone(timezone.utc)
    except (ValueError,TypeError):return None

def collect(db,table,columns,filter_query=lambda q:q):
    result=[]; last=None
    while True:
        q=filter_query(db.table(table).select(columns))
        if last is not None:q=q.gt("id",last)
        rows=q.order("id").limit(PAGE).execute().data
        if not isinstance(rows,list):raise RuntimeError("Source unavailable")
        if not rows:return result
        result.extend(rows)
        if len(result)>CAP:raise RuntimeError("Reporting source exceeds safe batch limit")
        last=rows[-1]["id"]
        if len(rows)<PAGE:return result

def classify(created,day,new30,events30,nc,np,ac,ap):
    if created is None or created>day-timedelta(days=60):return "limited_data"
    if new30==0 and events30==0:return "inactive"
    if nc+np+ac+ap<5:return "limited_data"
    if nc>=np and ac>=ap and ((nc>np and nc*10>=np*11) or (ac>ap and ac*10>=ap*11)):return "progressing"
    if nc<=np and ac<=ap and ((nc<np and nc*10<=np*9) or (ac<ap and ac*10<=ap*9)):return "needs_attention"
    return "stable_or_mixed"

def aggregate(businesses,identities,cards,events,branches,now,*,orders=(),campaigns=(),issues=()):
    now=now.astimezone(timezone.utc)
    day=now.astimezone(MANILA).replace(hour=0,minute=0,second=0,microsecond=0).astimezone(timezone.utc)
    dates=[(day-timedelta(days=n)).astimezone(MANILA).date().isoformat() for n in range(29,-1,-1)]
    records={b["id"]:b for b in businesses if b.get("status")=="ACTIVE" and not b.get("is_demo")}
    groups=defaultdict(list); action_groups=defaultdict(list); branch_counts=Counter()
    identity_lookup={}
    for row in identities:
        if row.get("business_id") in records:
            dt=parsed(row.get("created_at"))
            if dt is not None and dt<now:
                groups[row["business_id"]].append((row["id"],dt))
                identity_lookup[(row["business_id"],row["id"])]=dt
    card_map={(c["business_id"],c["id"]):c.get("identity_id") for c in cards if c.get("business_id") in records}
    for row in events:
        dt=parsed(row.get("created_at"))
        if row.get("business_id") in records and row.get("status")=="success" and row.get("action") in ACTIONS and dt and day-timedelta(days=60)<=dt<now:
            action_groups[row["business_id"]].append((dt,row.get("action"),card_map.get((row["business_id"],row.get("customer_id")))))
    for row in branches:
        if row.get("is_active") and row.get("business_id") in records:branch_counts[row["business_id"]]+=1
    # Read-only feature usage. These collections are bounded by collect().
    # Report one row per active non-demo merchant, never per customer.
    order_counts=Counter()
    campaign_counts=Counter()
    issue_counts=defaultdict(Counter)
    cohort_start=day-timedelta(days=29)
    for row in orders:
        dt=parsed(row.get("created_at"))
        if row.get("business_id") in records and dt and cohort_start<=dt<now and row.get("status")=="completed" and row.get("payment_status")=="paid":
            order_counts[row["business_id"]]+=1
    campaign_owner={}
    for row in campaigns:
        bid=row.get("business_id")
        if bid not in records:continue
        campaign_owner[row["id"]]=bid
        if row.get("status") in ("active","scheduled"):
            campaign_counts[bid]+=1
    for row in issues:
        bid=row.get("business_id")
        dt=parsed(row.get("issued_at"))
        if bid not in records or campaign_owner.get(row.get("campaign_id"))!=bid or not dt or not cohort_start<=dt<now:continue
        counters=issue_counts[bid]
        counters["issued"]+=1
        if row.get("status")=="redeemed":counters["redeemed"]+=1
        elif row.get("status")=="expired":counters["expired"]+=1
        elif row.get("status")=="cancelled":counters["cancelled"]+=1
        elif row.get("status")=="issued":counters["open"]+=1
        else:counters["other"]+=1
    output=[]
    for bid,b in records.items():
        signups=groups[bid]; activity=action_groups[bid]
        recent_start=day-timedelta(days=29)
        day_count=Counter(dt.astimezone(MANILA).date().isoformat() for _,dt in signups if dt>=recent_start)
        event_count=Counter(dt.astimezone(MANILA).date().isoformat() for dt,_,_ in activity if dt>=recent_start)
        recent=[(dt,a,i) for dt,a,i in activity if dt>=recent_start]
        linked={i for _,_,i in recent if (bid,i) in identity_lookup}
        returning={i for i in linked if identity_lookup[(bid,i)]<recent_start}
        active_days=defaultdict(set)
        for dt,_,i in recent:
            if i in linked:active_days[i].add(dt.astimezone(MANILA).date())
        repeat=sum(len(v)>=2 for v in active_days.values())
        nc=sum(day-timedelta(days=30)<=dt<day for _,dt in signups)
        np=sum(day-timedelta(days=60)<=dt<day-timedelta(days=30) for _,dt in signups)
        ac=sum(day-timedelta(days=30)<=dt<day for dt,_,_ in activity)
        ap=sum(day-timedelta(days=60)<=dt<day-timedelta(days=30) for dt,_,_ in activity)
        row=dict(business_id=bid,name=b.get("name") or "Business",business_type=b.get("business_type"),plan=b.get("plan"),branches=branch_counts[bid],
            customers=len(signups),new_today=day_count[dates[-1]],new_7d=sum(day_count[d] for d in dates[-7:]),new_30d=sum(day_count.values()),
            events_today=event_count[dates[-1]],events_7d=sum(event_count[d] for d in dates[-7:]),events_30d=len(recent),
            active_members_30d=len(linked),returning_enrolled_members_30d=len(returning),repeat_active_days_30d=repeat,
            redemptions_30d=sum(a in REDEMPTIONS for _,a,_ in recent),unlinked_events_30d=sum((bid,i) not in identity_lookup for _,_,i in recent),
            previous_new_30d=np,completed_new_30d=nc,previous_events_30d=ap,completed_events_30d=ac,
            last_observed_activity=max((dt.isoformat() for dt,_,_ in activity),default=None),
            daily=[dict(date=d,new=day_count[d],events=event_count[d]) for d in dates])
        previous_members={i for dt,_,i in activity if day-timedelta(days=60)<=dt<day-timedelta(days=30) and (bid,i) in identity_lookup}
        completed_members={i for dt,_,i in activity if day-timedelta(days=30)<=dt<day and (bid,i) in identity_lookup}
        retained=len(previous_members & completed_members)
        actions=Counter(a for _,a,_ in recent)
        ci=issue_counts[bid]
        row.update(previous_active_members=len(previous_members),retained_members=retained,
            activity_retention_pct=round(100*retained/len(previous_members),1) if previous_members else None,
            stamp_events_30d=actions["stamp_add"]+actions["tier_stamp"],points_events_30d=actions["points_sale"],
            menu_paid_completed_30d=order_counts[bid],published_campaigns=campaign_counts[bid],
            campaign_issued_30d=ci["issued"],campaign_redeemed_30d=ci["redeemed"],
            campaign_expired_recorded_30d=ci["expired"],campaign_cancelled_30d=ci["cancelled"],campaign_open_recorded_30d=ci["open"],
            campaign_redemption_pct=round(100*ci["redeemed"]/ci["issued"],1) if ci["issued"] else None)
        row["trend"]=classify(parsed(b.get("created_at")),day,row["new_30d"],row["events_30d"],nc,np,ac,ap)
        output.append(row)
    output.sort(key=lambda b:b["name"].casefold())
    fields=("customers","new_today","new_7d","new_30d","events_today","events_7d","events_30d","active_members_30d","redemptions_30d","unlinked_events_30d","previous_active_members","retained_members","stamp_events_30d","points_events_30d","menu_paid_completed_30d","published_campaigns","campaign_issued_30d","campaign_redeemed_30d","campaign_expired_recorded_30d","campaign_cancelled_30d","campaign_open_recorded_30d")
    totals={f:sum(b[f] for b in output) for f in fields}
    totals.update(activity_retention_pct=round(100*totals["retained_members"]/totals["previous_active_members"],1) if totals["previous_active_members"] else None,
        campaign_redemption_pct=round(100*totals["campaign_redeemed_30d"]/totals["campaign_issued_30d"],1) if totals["campaign_issued_30d"] else None,
        merchants_using_menu_30d=sum(b["menu_paid_completed_30d"]>0 for b in output),
        merchants_issuing_campaigns_30d=sum(b["campaign_issued_30d"]>0 for b in output))
    return dict(generated_at=now.isoformat(),timezone="Asia/Manila",businesses=output,
        summary={**totals,"business_count":len(output),"trends":dict(Counter(b["trend"] for b in output))},
        feature_basis="Menu usage counts paid completed orders created in the current 30 calendar days. Coupon conversion is the share of issues created in that same window now recorded redeemed; older issues redeemed during this window are excluded. Expired/open are ledger states, not a live validity check. Published campaigns are stored scheduled/active states. Retention is activity overlap between two completed 30-day windows, not customer churn or location tracking.",
        basis="Unique registered customer identities; selected successful loyalty audit events, not visits, sales, or revenue. Today plus preceding calendar days for 7/30-day totals. Trend compares two completed 30-day windows; businesses younger than 60 days or sparse data are limited. Repeat uses distinct activity days; returning means enrolled before current window. Last observed activity covers 60 days.")

def growth(db,now):
    day=now.astimezone(MANILA).replace(hour=0,minute=0,second=0,microsecond=0).astimezone(timezone.utc)
    return aggregate(
        collect(db,"businesses","id,name,status,is_demo,business_type,plan,created_at",lambda q:q.eq("status","ACTIVE")),
        collect(db,"customer_identities","id,business_id,created_at"),
        collect(db,"customers","id,business_id,identity_id"),
        collect(db,"transaction_audit","id,business_id,customer_id,action,status,created_at",
            lambda q:q.eq("status","success").in_("action",list(ACTIONS)).gte("created_at",(day-timedelta(days=60)).isoformat()).lt("created_at",now.isoformat())),
        collect(db,"branches","id,business_id,is_active"),now,
        orders=collect(db,"menu_counter_orders","id,business_id,status,payment_status,created_at",
            lambda q:q.eq("status","completed").eq("payment_status","paid").gte("created_at",(day-timedelta(days=29)).isoformat()).lt("created_at",now.isoformat())),
        campaigns=collect(db,"campaigns","id,business_id,status"),
        issues=collect(db,"campaign_coupon_issues","id,business_id,campaign_id,status,issued_at",
            lambda q:q.gte("issued_at",(day-timedelta(days=29)).isoformat()).lt("issued_at",now.isoformat())))

def health(db,config,queue_read,certificate_read,now):
    signals={}
    for event in HEALTH_EVENTS:
        try:
            rows=db.table("system_events").select("ts,level,payload").eq("event",event).order("ts",desc=True).order("id",desc=True).limit(1).execute().data
            if not rows:signals[event]={"status":"not_observed"};continue
            row=rows[0];p=row.get("payload") or {};ts=parsed(row.get("ts"))
            if not ts:signals[event]={"status":"invalid_timestamp"};continue
            item={"status":"observed","at":ts.isoformat(),"age_seconds":max(0,round((now-ts).total_seconds()))}
            for key in SAFE_NUMBERS:
                if type(p.get(key)) in (int,float):item[key]=p[key]
            for key in ("outcome","source","firebase"):
                if p.get(key) in SAFE_OUTCOMES:item[key]=p[key]
            if event=="notification_worker_tick" and item["age_seconds"]>420:item["status"]="stale"
            if event in ("campaign_expiry_tick","campaign_daily_tick") and item["age_seconds"]>180:item["status"]="stale"
            signals[event]=item
        except Exception:signals[event]={"status":"unavailable"}
    try:queue=queue_read()
    except Exception:queue={"status":"unavailable"}
    try:certificates=certificate_read()
    except Exception:certificates={"status":"unavailable"}
    return dict(generated_at=now.isoformat(),signals=signals,queue=queue,certificates=certificates,
        configuration={"worker_enabled":config.get("LT_NOTIFICATION_WORKER_ENABLED")=="true" and config.get("LT_NOTIFICATION_WEB_LOOP_ENABLED")=="true",
        "merchant_push_enabled":config.get("LT_MERCHANT_ANDROID_PUSH_ENABLED")=="true",
        "dedicated_source_configured":bool(config.get("LT_NOTIFICATION_SOURCE_DSN")),
        "notification_center_ready":config.get("LT_READY_NOTIFICATION_CENTER")=="true",
        "campaign_expiry_enabled":config.get("LT_CAMPAIGN_EXPIRY_ENABLED")=="true",
        "campaign_daily_enabled":config.get("LT_CAMPAIGN_DAILY_ENABLED")=="true" and config.get("LT_CAMPAIGN_EXPIRY_ENABLED")=="true",
        "campaign_one_time_enabled":config.get("LT_CAMPAIGN_ONCE_NOTICES_ENABLED")=="true" and config.get("LT_CAMPAIGN_DAILY_PUBLISH_ENABLED")=="true" and config.get("LT_CAMPAIGN_DAILY_ENABLED")=="true" and config.get("LT_CAMPAIGN_EXPIRY_ENABLED")=="true",
        "campaign_checkout_enabled":config.get("LT_CAMPAIGN_CHECKOUT_ENABLED")=="true"},
        basis="Latest persisted observations, not proof of handset delivery. Missing or stale telemetry is not success. Apple certificate dates describe pass-signing credentials, not APNs reachability.")

def build_monitoring_router(verified_session,repository,source,queue_read,certificate_read,config):
    def authorize(s=Depends(verified_session)):
        if not isinstance(s,VerifiedSession) or not s.subject or not s.email_verified:raise HTTPException(401,"Verified team session required")
        p=repository.principal(s.subject)
        if not isinstance(p,Principal) or p.subject!=s.subject or not allowed(p,"platform.approve"):
            raise HTTPException(403,"Super admin required")
    return build_report_router(authorize,source,queue_read,certificate_read,config,prefix="/api/v1/platform/monitoring")

# Shared across both authorized interfaces; neither can starve the free instance
# with parallel aggregate scans. Auth remains separate and fails closed.
_REPORT_LOCK=Lock()

def build_report_router(require_access,source,queue_read,certificate_read,config,*,prefix):
    router=APIRouter(prefix=prefix,tags=["super-admin-monitoring"])
    lock=_REPORT_LOCK
    def get_db():
        db=source()
        if db is None:raise HTTPException(503,"Reporting source unavailable")
        return db
    @router.get("/businesses")
    def businesses(response:Response,_=Depends(require_access)):
        response.headers["Cache-Control"]="no-store"
        if not lock.acquire(blocking=False):raise HTTPException(429,"Report already running")
        try:return growth(get_db(),datetime.now(timezone.utc))
        except Exception:raise HTTPException(503,"Business report unavailable; no partial counts returned") from None
        finally:lock.release()
    @router.get("/health")
    def system_health(response:Response,_=Depends(require_access)):
        response.headers["Cache-Control"]="no-store"
        if not lock.acquire(blocking=False):raise HTTPException(429,"Report already running")
        try:return health(get_db(),config,queue_read,certificate_read,datetime.now(timezone.utc))
        finally:lock.release()
    return router

def build_legacy_admin_monitoring_router(require_admin,source,queue_read,certificate_read,config):
    """Existing website /admin account only, using its original server guard.
    No team-token fallback and no new access for merchant or staff accounts.
    Exposes the same aggregate-only, read-only reports as the team interface.
    """
    return build_report_router(require_admin,source,queue_read,certificate_read,config,prefix="/api/v1/admin/monitoring")
