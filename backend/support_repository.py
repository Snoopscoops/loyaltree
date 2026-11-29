"""Support repository; use a dedicated trusted server connection with reviewed grants."""
from uuid import UUID, uuid5, NAMESPACE_URL
from fastapi import HTTPException
from .platform_team_repository import TeamRepository
from .support_intake import merchant_can_read
from .platform_notifications import emit_event
from .support_team_policy import queue_access, can_read, can_reply, can_assign, eligible_assignment

class SupportRepository(TeamRepository):
    def _ticket(self,cur,tid):
        cur.execute("SELECT id,business_id,branch_public_id,requester_subject,category,status,assigned_agent FROM public.lt_support_tickets WHERE id=%s FOR UPDATE",(tid,))
        row=cur.fetchone()
        if not row: raise HTTPException(404,"Conversation not found")
        return dict(zip(("id","business_id","branch_public_id","requester_subject","category","status","assigned_agent"),row))

    def _merchant(self,cur,s,tid):
        t=self._ticket(cur,tid)
        if not merchant_can_read(s,t): raise HTTPException(404,"Conversation not found")
        return t

    def _agent(self,cur,subject):
        self._lock(cur)
        member,p=self._principal(cur,subject)
        if not member or not p or not p.active: raise HTTPException(403,"Support access denied")
        return member,p

    def _team(self,cur,subject,tid):
        member,p=self._agent(cur,subject)
        t=self._ticket(cur,tid)
        if not can_read(p,str(member),t): raise HTTPException(404,"Conversation not found")
        return t,member,p

    @staticmethod
    def _message(cur,t,kind,subject,name,body,rid,agent=None,note=False):
        cur.execute("""INSERT INTO public.lt_support_messages(ticket_id,business_id,sender_kind,sender_subject,agent_id,sender_name,body,internal_note,client_request_id)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(ticket_id,sender_kind,sender_subject,client_request_id) DO NOTHING RETURNING id""",
            (t["id"],t["business_id"],kind,subject,agent,name,body,note,rid))
        row=cur.fetchone()
        if row:
            cur.execute("UPDATE public.lt_support_tickets SET updated_at=now() WHERE id=%s",(t["id"],))
            if kind != "bot" and not note:
                emit_event(cur,business_id=t["business_id"],kind="support_message",target_id=t["id"],dedupe_key="support-message:"+str(row[0]))
        else:
            cur.execute("SELECT id,body,internal_note FROM public.lt_support_messages WHERE ticket_id=%s AND sender_kind=%s AND sender_subject=%s AND client_request_id=%s",(t["id"],kind,subject,rid))
            old=cur.fetchone()
            if not old or old[1]!=body or old[2]!=note: raise HTTPException(409,"Message request already used")
            row=old
        return {"id":row[0]}

    def create_ticket(self,s,category,subject,body,rid,prompt):
        tid=str(uuid5(NAMESPACE_URL,f"loyaltree-support:{s.business_id}:{s.subject}:{rid}"))
        with self.transaction() as cur:
            cur.execute("""INSERT INTO public.lt_support_tickets(id,business_id,branch_public_id,requester_subject,category,subject)
                VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(id) DO NOTHING""",(tid,s.business_id,s.branch,s.subject,category,subject))
            t=self._merchant(cur,s,tid)
            cur.execute("SELECT subject FROM public.lt_support_tickets WHERE id=%s",(tid,))
            if t["category"]!=category or cur.fetchone()[0]!=subject or t["branch_public_id"]!=s.branch:
                raise HTTPException(409,"Ticket request already used")
            self._message(cur,t,"merchant",s.subject,"Business",body,rid)
            self._message(cur,t,"bot","support-intake","LoyaltyTree Assistant",prompt,str(uuid5(NAMESPACE_URL,tid+":bot")))
            return {"id":tid,"status":t["status"]}

    @staticmethod
    def _history(cur,t,after,internal):
        cur.execute("""SELECT id,sender_kind,sender_name,body,created_at,internal_note FROM public.lt_support_messages
            WHERE ticket_id=%s AND business_id=%s AND id>%s AND (%s OR NOT internal_note) ORDER BY id LIMIT 100""",
            (t["id"],t["business_id"],after,internal))
        return [dict(id=r[0],sender_kind=r[1],sender_name=r[2],body=r[3],created_at=r[4].isoformat(),internal_note=r[5]) for r in cur.fetchall()]

    @staticmethod
    def _list(cur,where,args,kind,subject,internal):
        cur.execute("""SELECT t.id,t.business_id,t.branch_public_id,t.subject,t.category,t.status,t.assigned_agent,t.updated_at,
             (SELECT count(*) FROM public.lt_support_messages m WHERE m.ticket_id=t.id AND (%s OR NOT m.internal_note)
              AND NOT (m.sender_kind=%s AND m.sender_subject=%s)
              AND m.id>COALESCE((SELECT r.last_message_id FROM public.lt_support_reads r WHERE r.ticket_id=t.id AND r.reader_kind=%s AND r.reader_subject=%s),0))
             FROM public.lt_support_tickets t WHERE """+where+" ORDER BY t.updated_at DESC,t.id LIMIT 200",
             (internal,kind,subject,kind,subject,*args))
        return [dict(id=str(r[0]),business_id=r[1],branch_public_id=r[2],subject=r[3],category=r[4],status=r[5],assigned_agent=str(r[6]) if r[6] else None,updated_at=r[7].isoformat(),unread=r[8]) for r in cur.fetchall()]

    def merchant_list(self,s):
        with self.transaction() as cur:
            return self._list(cur,"t.business_id=%s AND t.requester_subject=%s AND (%s::text IS NULL OR t.branch_public_id=%s)",(s.business_id,s.subject,s.branch,s.branch),"merchant",s.subject,False)

    def merchant_history(self,s,tid,after):
        with self.transaction() as cur: return self._history(cur,self._merchant(cur,s,tid),after,False)

    def merchant_message(self,s,tid,body,rid):
        with self.transaction() as cur:
            t=self._merchant(cur,s,tid)
            if t["status"]=="resolved": raise HTTPException(409,"Conversation resolved")
            return self._message(cur,t,"merchant",s.subject,"Business",body,rid)

    def team_list(self,subject):
        with self.transaction() as cur:
            member,p=self._agent(cur,subject)
            if queue_access(p): return self._list(cur,"true",(),"agent",subject,True)
            categories=[c for c in ("technical","loyalty","orders","billing","feature","other") if eligible_assignment(p,c)]
            return self._list(cur,"t.assigned_agent=%s AND t.category=ANY(%s)",(member,categories),"agent",subject,True)

    def team_history(self,subject,tid,after):
        with self.transaction() as cur:
            t,_,_=self._team(cur,subject,tid)
            return self._history(cur,t,after,True)

    def team_message(self,subject,tid,body,rid,note):
        with self.transaction() as cur:
            t,member,p=self._team(cur,subject,tid)
            if not can_reply(p,str(member),t): raise HTTPException(403,"Reply not permitted")
            cur.execute("SELECT display_name FROM public.lt_platform_members WHERE id=%s",(member,))
            return self._message(cur,t,"agent",subject,cur.fetchone()[0],body,rid,member,note)

    def assign(self,subject,tid,target):
        with self.transaction() as cur:
            t,member,p=self._team(cur,subject,tid)
            if not can_assign(p): raise HTTPException(403,"Assignment not permitted")
            cur.execute("SELECT auth_subject FROM public.lt_platform_members WHERE id=%s",(target,))
            row=cur.fetchone()
            _,candidate=self._principal(cur,row[0]) if row else (None,None)
            if not candidate or not eligible_assignment(candidate,t["category"]) or t["status"]=="resolved":
                raise HTTPException(409,"Agent unavailable")
            if str(t["assigned_agent"])!=target:
                cur.execute("UPDATE public.lt_support_tickets SET assigned_agent=%s,status='in_progress',updated_at=now() WHERE id=%s",(target,tid))
                cur.execute("INSERT INTO public.lt_support_assignment_events(ticket_id,business_id,performed_by,previous_agent,next_agent) VALUES(%s,%s,%s,%s,%s) RETURNING id",(tid,t["business_id"],member,t["assigned_agent"],target))
                assignment_id=cur.fetchone()[0]
                emit_event(cur,business_id=t["business_id"],kind="support_assignment",target_id=tid,dedupe_key="support-assignment:"+str(assignment_id))
            return {"status":"assigned"}

    @staticmethod
    def _read(cur,t,kind,subject,mid,internal):
        cur.execute("SELECT 1 FROM public.lt_support_messages WHERE ticket_id=%s AND business_id=%s AND id=%s AND (%s OR NOT internal_note)",(t["id"],t["business_id"],mid,internal))
        if not cur.fetchone(): raise HTTPException(404,"Message not found")
        cur.execute("""INSERT INTO public.lt_support_reads(ticket_id,business_id,reader_kind,reader_subject,last_message_id) VALUES(%s,%s,%s,%s,%s)
          ON CONFLICT(ticket_id,reader_kind,reader_subject) DO UPDATE SET last_message_id=GREATEST(lt_support_reads.last_message_id,EXCLUDED.last_message_id),updated_at=now()""",(t["id"],t["business_id"],kind,subject,mid))
        return {"status":"read"}

    def mark_merchant_read(self,s,tid,mid):
        with self.transaction() as cur: return self._read(cur,self._merchant(cur,s,tid),"merchant",s.subject,mid,False)

    def mark_team_read(self,subject,tid,mid):
        with self.transaction() as cur:
            t,_,_=self._team(cur,subject,tid)
            return self._read(cur,t,"agent",subject,mid,True)

    def set_resolved(self,subject,tid,resolved):
        with self.transaction() as cur:
            t,member,p=self._team(cur,subject,tid)
            if not can_reply(p,str(member),dict(t,status="open")): raise HTTPException(403,"Status change not permitted")
            status="resolved" if resolved else ("in_progress" if t["assigned_agent"] else "open")
            cur.execute("UPDATE public.lt_support_tickets SET status=%s,updated_at=now() WHERE id=%s",(status,tid))
            return {"status":status}
