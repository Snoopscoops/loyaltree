"""Dedicated platform database repository; use a restricted connection factory only."""
from contextlib import contextmanager
from uuid import UUID
from fastapi import HTTPException
from .platform_team_permissions import Principal, allowed

class TeamRepository:
    def __init__(self, connect):
        self.connect = connect

    @contextmanager
    def transaction(self):
        conn = self.connect()
        try:
            with conn:
                with conn.cursor() as cur:
                    yield cur
        except Exception as exc:
            code = getattr(exc, "pgcode", None)
            if isinstance(exc, HTTPException):
                raise
            if code in ("42501","23514"):
                raise HTTPException(403,"Team operation denied") from None
            if code in ("23505",):
                raise HTTPException(409,"Team record already exists") from None
            if isinstance(exc, ValueError) or code in ("22023","22P02"):
                raise HTTPException(400,"Invalid team request") from None
            if code == "P0002":
                raise HTTPException(404,"Team record not found") from None
            raise HTTPException(503,"Team database unavailable") from None
        finally:
            conn.close()

    @staticmethod
    def _lock(cur):
        cur.execute("SELECT pg_catalog.pg_advisory_xact_lock(719841,1)")

    @staticmethod
    def _principal(cur, subject):
        cur.execute("""SELECT m.id,m.active,ARRAY(SELECT role FROM public.lt_platform_member_roles WHERE member_id=m.id),ARRAY(SELECT permission FROM public.lt_platform_delegations WHERE member_id=m.id)
                       FROM public.lt_platform_members m WHERE m.auth_subject=%s""",(subject,))
        row=cur.fetchone()
        return (row[0],Principal(subject,frozenset(row[2]),row[1],frozenset(row[3]))) if row else (None,None)

    def principal(self,subject):
        with self.transaction() as cur:
            return self._principal(cur,subject)[1]

    def current_member(self,subject):
        with self.transaction() as cur:
            self._lock(cur)
            member,p=self._principal(cur,subject)
            if p is None or not p.active or not p.roles:
                raise HTTPException(403,"Team membership unavailable")
            return {"id":str(member),"roles":sorted(p.roles),"active":True}

    def list_members(self,subject):
        with self.transaction() as cur:
            self._lock(cur)
            _,p=self._principal(cur,subject)
            if p is None or not allowed(p,"team.roles"):
                raise HTTPException(403,"Access denied")
            cur.execute("""SELECT m.id,m.display_name,m.email,m.active,ARRAY(SELECT role FROM public.lt_platform_member_roles WHERE member_id=m.id ORDER BY role)
                           FROM public.lt_platform_members m ORDER BY m.created_at DESC,m.id LIMIT 500""")
            return [{"id":str(r[0]),"display_name":r[1],"email":r[2],"active":r[3],"roles":r[4]} for r in cur.fetchall()]

    def create_invitation(self,subject,draft):
        with self.transaction() as cur:
            self._lock(cur)
            actor,_=self._principal(cur,subject)
            if actor is None:
                raise HTTPException(403,"Access denied")
            cur.execute("SELECT lt_platform_private.lt_platform_create_invite(%s,%s,%s,%s,%s,%s)",(actor,draft.email,draft.display_name,sorted(draft.roles),draft.token_digest,draft.expires_at))
            return cur.fetchone()[0]

    def accept_invitation(self,digest,subject,email):
        with self.transaction() as cur:
            cur.execute("SELECT lt_platform_private.lt_platform_accept_invite(%s,%s,%s)",(digest,subject,email))
            return cur.fetchone()[0]

    def change_member(self,subject,member,roles,active):
        with self.transaction() as cur:
            self._lock(cur)
            actor,_=self._principal(cur,subject)
            if actor is None:
                raise HTTPException(403,"Access denied")
            cur.execute("SELECT lt_platform_private.lt_platform_change_member(%s,%s,%s,%s)",(actor,str(UUID(member)),sorted(roles),active))

    def revoke_invitation(self,subject,invite):
        with self.transaction() as cur:
            self._lock(cur)
            actor,_=self._principal(cur,subject)
            if actor is None:
                raise HTTPException(403,"Access denied")
            cur.execute("SELECT lt_platform_private.lt_platform_revoke_invite(%s,%s)",(actor,str(UUID(invite))))

    def revoke_failed_delivery(self,subject,invite):
        with self.transaction() as cur:
            cur.execute("SELECT lt_platform_private.lt_platform_revoke_failed_delivery(%s,%s)",(subject,str(invite)))
