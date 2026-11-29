"""Notification foundation. Trusted recipients and devices must be resolved server-side.
Never expose message bodies, customer names or financial figures in push payloads.
"""
from uuid import UUID
from .platform_team_repository import TeamRepository

KINDS={
    "support_message":("New support message","Open LoyaltyTree to view your conversation.","support_chat"),
    "support_assignment":("Support conversation assigned","Open LoyaltyTree to view the assignment.","support_chat"),
    "weekly_recap":("Your weekly recap is ready","Open LoyaltyTree to view your business recap.","weekly_recap"),
}
AUDIENCES={"merchant","team"}

def emit_event(cur,*,business_id,kind,target_id,dedupe_key):
    if kind not in KINDS: raise ValueError("Invalid notification kind")
    cur.execute("""INSERT INTO public.lt_notification_events(business_id,kind,target_id,dedupe_key)
     VALUES(%s,%s,%s,%s) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id""",
     (business_id,kind,str(UUID(str(target_id))),dedupe_key))
    row=cur.fetchone()
    return str(row[0]) if row else None

def push_payload(*,kind,event_id,target_id,audience):
    if kind not in KINDS or audience not in AUDIENCES: raise ValueError("Invalid notification")
    title,body,channel=KINDS[kind]
    return {"type":kind,"event_id":str(UUID(str(event_id))),"target_id":str(UUID(str(target_id))),
            "audience":audience,"title":title,"body":body,"channel":channel}

class NotificationRepository(TeamRepository):
    def pending(self,limit=25):
        if not 1<=limit<=100:raise ValueError("Invalid batch")
        with self.transaction() as cur:
            cur.execute("""SELECT id FROM public.lt_notification_events WHERE materialized_at IS NULL
              ORDER BY created_at,id LIMIT %s""",(limit,))
            return [str(r[0]) for r in cur.fetchall()]

    def materialize(self,event_id,*,resolve_recipients):
        """Resolver must authorize against current ticket/report and active accounts.
        Return iterable of (audience, subject, authorized device keys).
        No supplied client identities or device tokens accepted here.
        """
        with self.transaction() as cur:
            cur.execute("SELECT id,business_id,kind,target_id FROM public.lt_notification_events WHERE id=%s AND materialized_at IS NULL FOR UPDATE",(event_id,))
            r=cur.fetchone()
            if not r:return 0
            event=dict(id=str(r[0]),business_id=r[1],kind=r[2],target_id=str(r[3]))
            count=0
            for audience,subject,devices in resolve_recipients(cur,event):
                if audience not in AUDIENCES or not subject: raise ValueError("Invalid recipient")
                cur.execute("""INSERT INTO public.lt_notification_inbox(event_id,audience,recipient_subject)
                    VALUES(%s,%s,%s) ON CONFLICT(event_id,audience,recipient_subject) DO NOTHING RETURNING id""",(event_id,audience,subject))
                row=cur.fetchone()
                if not row: continue
                count+=1
                for device in set(devices):
                    cur.execute("""INSERT INTO public.lt_notification_push(inbox_id,device_key)
                     VALUES(%s,%s) ON CONFLICT(inbox_id,device_key) DO NOTHING""",(row[0],device))
            cur.execute("UPDATE public.lt_notification_events SET materialized_at=now() WHERE id=%s",(event_id,))
            return count

    def inbox(self,*,audience,subject,authorized,limit=50):
        if audience not in AUDIENCES or not subject or not 1<=limit<=100:raise ValueError("Invalid inbox")
        with self.transaction() as cur:
            cur.execute("""SELECT i.id,i.read_at,e.id,e.business_id,e.kind,e.target_id,e.created_at
             FROM public.lt_notification_inbox i JOIN public.lt_notification_events e ON e.id=i.event_id
             WHERE i.audience=%s AND i.recipient_subject=%s ORDER BY e.created_at DESC,i.id LIMIT %s""",(audience,subject,limit))
            rows=cur.fetchall()
            result=[]
            for row in rows:
                event=dict(id=str(row[2]),business_id=row[3],kind=row[4],target_id=str(row[5]))
                if not authorized(cur,event):continue
                result.append(dict(id=str(row[0]),read=row[1] is not None,created_at=row[6].isoformat(),
                  **push_payload(kind=row[4],event_id=row[2],target_id=row[5],audience=audience)))
            return result

    def mark_read(self,*,audience,subject,inbox_id,authorized):
        with self.transaction() as cur:
            cur.execute("""SELECT e.id,e.business_id,e.kind,e.target_id FROM public.lt_notification_inbox i
              JOIN public.lt_notification_events e ON e.id=i.event_id WHERE i.id=%s AND i.audience=%s AND i.recipient_subject=%s FOR UPDATE OF i""",(inbox_id,audience,subject))
            row=cur.fetchone()
            if not row or not authorized(cur,dict(id=str(row[0]),business_id=row[1],kind=row[2],target_id=str(row[3]))):return False
            cur.execute("UPDATE public.lt_notification_inbox SET read_at=COALESCE(read_at,now()) WHERE id=%s",(inbox_id,))
            return True
