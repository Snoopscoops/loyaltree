"""Notification worker foundation. Requires a server-side authorized device resolver.
Delivery is at-least-once; consumers must deduplicate event IDs.
"""
from uuid import uuid4
from .platform_notifications import push_payload
from .platform_team_repository import TeamRepository

class NotificationWorker(TeamRepository):
    def claim(self,limit=25):
        if not 1<=limit<=100:raise ValueError("Invalid batch")
        lease=str(uuid4())
        with self.transaction() as cur:
            cur.execute("""UPDATE public.lt_notification_push SET state='failed',lease_id=NULL,lease_until=NULL
              WHERE attempts>=5 AND ((state='leased' AND lease_until<=now()) OR state IN ('pending','retry'))""")
            cur.execute("""WITH picked AS (
              SELECT id FROM public.lt_notification_push WHERE attempts<5 AND (
              (state IN ('pending','retry') AND next_attempt_at<=now())
              OR (state='leased' AND lease_until<=now()))
              ORDER BY next_attempt_at,id LIMIT %s FOR UPDATE SKIP LOCKED
            ) UPDATE public.lt_notification_push p SET state='leased',lease_id=%s,lease_until=now()+interval '2 minutes',attempts=attempts+1
              FROM picked WHERE p.id=picked.id RETURNING p.id,p.inbox_id,p.device_key,p.attempts""",(limit,lease))
            return [dict(id=str(r[0]),inbox_id=str(r[1]),device_key=r[2],attempts=r[3],lease_id=lease) for r in cur.fetchall()]

    def deliver(self,job,*,authorize_device,send):
        """Recheck current access and device ownership before sending.
        The send adapter must have bounded timeouts and never log tokens.
        """
        with self.transaction() as cur:
            cur.execute("""SELECT i.audience,i.recipient_subject,e.id,e.business_id,e.kind,e.target_id,p.attempts,p.device_key
               FROM public.lt_notification_push p JOIN public.lt_notification_inbox i ON i.id=p.inbox_id
               JOIN public.lt_notification_events e ON e.id=i.event_id
               WHERE p.id=%s AND p.lease_id=%s AND p.state='leased' AND p.lease_until>now() FOR UPDATE OF p""",
               (job["id"],job["lease_id"]))
            row=cur.fetchone()
            if not row:return "lease_lost"
            audience,subject,event_id,business,kind,target,attempts,device=row
            event=dict(id=str(event_id),business_id=business,kind=kind,target_id=str(target))
            try:
                token=authorize_device(cur,audience,subject,device,event)
                if not token:state="cancelled"
                else:
                    payload=push_payload(kind=kind,event_id=event_id,target_id=target,audience=audience)
                    state="sent" if send(token,payload) is True else ("failed" if attempts>=5 else "retry")
            except Exception:
                state="failed" if attempts>=5 else "retry"
            cur.execute("""UPDATE public.lt_notification_push SET state=%s,lease_id=NULL,lease_until=NULL,
                next_attempt_at=now()+make_interval(secs=>%s),sent_at=CASE WHEN %s='sent' THEN now() ELSE sent_at END
                WHERE id=%s AND lease_id=%s""",(state,min(3600,30*2**min(attempts,7)),state,job["id"],job["lease_id"]))
            return state
