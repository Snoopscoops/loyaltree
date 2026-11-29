"""Publish only validated, complete, tenant-scoped source snapshots.
Scheduler and actual merchant data adapter are separate release gates.
"""
import json
from datetime import timedelta
from .weekly_recap import summarize, comparison, previous_week, MANILA
from .platform_team_repository import TeamRepository
from .platform_notifications import emit_event

class RecapPublisher(TeamRepository):
    def publish(self,business_id,branch_key,week_start,report,recipients=()):
        if report.get("business_id")!=business_id or (report.get("branch_id") or "")!=branch_key:
            raise ValueError("Report scope mismatch")
        with self.transaction() as cur:
            cur.execute("""INSERT INTO public.lt_weekly_recaps(business_id,branch_key,week_start,report)
              VALUES(%s,%s,%s,%s::jsonb) ON CONFLICT(business_id,branch_key,week_start,version) DO NOTHING RETURNING id""",
              (business_id,branch_key,week_start,json.dumps(report,allow_nan=False)))
            row=cur.fetchone()
            if row is None: return False
            emit_event(cur,business_id=business_id,kind="weekly_recap",target_id=row[0],dedupe_key="weekly-recap:"+str(row[0]))
            for subject,channel in recipients:
                if channel not in {"push","email"} or not subject: raise ValueError("Invalid authorized recipient")
                cur.execute("""INSERT INTO public.lt_weekly_recap_deliveries(recap_id,business_id,recipient_subject,channel)
                 VALUES(%s,%s,%s,%s) ON CONFLICT(recap_id,recipient_subject,channel) DO NOTHING""",(row[0],business_id,subject,channel))
            return True

def generate_batch(*,now,scopes,source,publisher,max_batch=25):
    """scopes: bounded page of authorized (business_id,branch_key) pairs.
    source must return only completed source snapshots, with None for unavailable metrics.
    Failed scopes are reported for retry, never silently marked as published.
    """
    if not 1<=max_batch<=100 or len(scopes)>max_batch: raise ValueError("Invalid batch size")
    if now.tzinfo is None: raise ValueError("Timezone required")
    start,end=previous_week(now)
    if now.astimezone(MANILA)<end+timedelta(hours=8): return []
    out=[]
    for business_id,branch_key in scopes:
        try:
            current=source(business_id,branch_key,start,end)
            previous=source(business_id,branch_key,start-timedelta(days=7),start)
            if not current.get("snapshot_complete") or not previous.get("snapshot_complete"):
                raise ValueError("Source snapshot incomplete")
            args=dict(business_id=business_id,branch_id=branch_key or None)
            def aggregate(data,from_time,to_time):
                return summarize(**args,start=from_time,end=to_time,orders=data.get("orders"),enrollments=data.get("enrollments"),redemptions=data.get("redemptions"))
            report=aggregate(current,start,end)
            before=aggregate(previous,start-timedelta(days=7),start)
            report["comparisons"]={k:comparison(report[k],before[k]) for k in ("revenue_centavos","completed_orders","enrollments","redemptions","repeat_buyers")}
            inserted=publisher.publish(business_id,branch_key,start.date(),report,current.get("authorized_recipients",()))
            out.append({"business_id":business_id,"branch_key":branch_key,"status":"published" if inserted else "already_published"})
        except Exception:
            out.append({"business_id":business_id,"branch_key":branch_key,"status":"retry_required"})
    return out
