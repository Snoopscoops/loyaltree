"""Inbox recipient resolution. Never trust an actor or business from push data.
Device enrollment is separate; default to no device delivery.
"""
from .platform_team_repository import TeamRepository
from .support_team_policy import can_read

def authorized(cur,audience,subject,event):
    kind=event["kind"]
    business=event["business_id"]
    if kind=="weekly_recap":
        if audience!="merchant" or subject!="owner:"+str(business):return False
        cur.execute("SELECT 1 FROM public.lt_weekly_recaps WHERE id=%s AND business_id=%s",(event["target_id"],business))
        return cur.fetchone() is not None
    if kind not in {"support_message","support_assignment"}:return False
    cur.execute("""SELECT requester_subject,assigned_agent,category,status FROM public.lt_support_tickets
        WHERE id=%s AND business_id=%s""",(event["target_id"],business))
    row=cur.fetchone()
    if not row:return False
    if audience=="merchant":return kind=="support_message" and row[0]==subject=="owner:"+str(business)
    if audience!="team":return False
    member,p=TeamRepository._principal(cur,subject)
    return p is not None and can_read(p,str(member),dict(assigned_agent=row[1],category=row[2],status=row[3]))

def resolve_recipients(cur,event,devices=lambda *_: ()):
    """One notification per intended recipient, no internal notes or self alerts."""
    cur.execute("SELECT dedupe_key FROM public.lt_notification_events WHERE id=%s",(event["id"],))
    record=cur.fetchone()
    if not record:return []
    key=record[0]
    kind=event["kind"]
    business=event["business_id"]
    candidates=[]
    if kind=="weekly_recap":
        candidates=[("merchant","owner:"+str(business))]
    elif kind=="support_message" and key.startswith("support-message:"):
        cur.execute("""SELECT m.sender_kind,m.sender_subject,t.requester_subject
          FROM public.lt_support_messages m JOIN public.lt_support_tickets t ON t.id=m.ticket_id
          WHERE m.id=%s AND m.ticket_id=%s AND m.business_id=%s AND NOT m.internal_note""",
          (int(key.split(":")[1]),event["target_id"],business))
        row=cur.fetchone()
        if not row:return []
        if row[0]=="agent":candidates=[("merchant",row[2])]
        elif row[0]=="merchant":
            cur.execute("SELECT auth_subject FROM public.lt_platform_members WHERE active")
            candidates=[("team",r[0]) for r in cur.fetchall()]
    elif kind=="support_assignment" and key.startswith("support-assignment:"):
        cur.execute("""SELECT m.auth_subject FROM public.lt_support_assignment_events a
          JOIN public.lt_platform_members m ON m.id=a.next_agent
          JOIN public.lt_support_tickets t ON t.id=a.ticket_id AND t.assigned_agent=a.next_agent
          WHERE a.id=%s AND a.ticket_id=%s AND a.business_id=%s AND m.active AND a.performed_by<>a.next_agent""",
          (int(key.split(":")[1]),event["target_id"],business))
        candidates=[("team",r[0]) for r in cur.fetchall()]
    return [(audience,subject,devices(cur,audience,subject,event)) for audience,subject in candidates
            if authorized(cur,audience,subject,event)]
