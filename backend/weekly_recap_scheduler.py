"""One scheduler tick, invoked by an external scheduled worker.
No scheduling, credentials, data mutations, or delivery at import time.
The pilot roster is explicit and trusted; never supplied by a public request.
"""
from datetime import datetime, timedelta, timezone
from .weekly_recap import previous_week, MANILA
from .weekly_recap_publisher import generate_batch

def run_tick(*,now,scopes,source,publisher,is_enabled,is_published,batch_size=25,max_scopes=250):
    if now.tzinfo is None:raise ValueError("Timezone required")
    if not 1<=batch_size<=100 or not batch_size<=max_scopes<=1000:raise ValueError("Invalid bounds")
    roster=list(scopes)
    if len(roster)>max_scopes or len(set(roster))!=len(roster):raise ValueError("Invalid pilot roster")
    for business,branch in roster:
        if type(business) is not int or business<=0 or not isinstance(branch,str) or len(branch)>80:
            raise ValueError("Invalid pilot scope")
    start,end=previous_week(now)
    if now.astimezone(MANILA)<end+timedelta(hours=8):
        return {"week_start":start.date().isoformat(),"status":"not_due","results":[]}
    out=[];pending=[]
    for business,branch in roster:
        try:
            if not is_enabled(business,branch):
                out.append(dict(business_id=business,branch_key=branch,status="disabled"))
            elif is_published(business,branch,start.date()):
                out.append(dict(business_id=business,branch_key=branch,status="already_published"))
            else:pending.append((business,branch))
        except Exception:
            out.append(dict(business_id=business,branch_key=branch,status="retry_required"))
    for i in range(0,len(pending),batch_size):
        out.extend(generate_batch(now=now,scopes=pending[i:i+batch_size],source=source,publisher=publisher,max_batch=batch_size))
    return {"week_start":start.date().isoformat(),"status":"retry_required" if any(r["status"]=="retry_required" for r in out) else "complete","results":out}

def configured_tick(*,config,source,publisher,is_enabled,is_published,now=None):
    """Dry/off unless operator explicitly enables a reviewed pilot roster."""
    if config.get("LT_RECAP_SCHEDULER_ENABLED")!="true":
        return {"status":"disabled","results":[]}
    import json
    raw=json.loads(config.get("LT_RECAP_PILOT_SCOPES","[]"))
    if not isinstance(raw,list) or not raw or any(not isinstance(r,list) or len(r)!=2 for r in raw):
        raise ValueError("Explicit pilot scopes required")
    return run_tick(now=now or datetime.now(timezone.utc),scopes=[tuple(r) for r in raw],
        source=source,publisher=publisher,is_enabled=is_enabled,is_published=is_published)
