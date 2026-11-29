"""Owner-only report archive. Dependency must verify current owner and tenant.
Do not expose through the legacy shared platform administrator identity.
"""
from dataclasses import dataclass
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query
from .platform_team_repository import TeamRepository

@dataclass(frozen=True)
class RecapOwner:
    business_id: int
    subject: str
    branch_keys: frozenset[str]
    all_branches: bool=False

class RecapArchive(TeamRepository):
    @staticmethod
    def _scope(owner,branch):
        if branch=="":
            if not owner.all_branches: raise HTTPException(403,"Branch access denied")
        elif not owner.all_branches and branch not in owner.branch_keys:
            raise HTTPException(403,"Branch access denied")
    def list_reports(self,owner,branch,limit):
        self._scope(owner,branch)
        with self.transaction() as cur:
            cur.execute("""SELECT DISTINCT ON (week_start) id,week_start,version,published_at
                FROM public.lt_weekly_recaps WHERE business_id=%s AND branch_key=%s
                ORDER BY week_start DESC,version DESC LIMIT %s""",(owner.business_id,branch,limit))
            return [dict(id=str(r[0]),week_start=r[1].isoformat(),version=r[2],published_at=r[3].isoformat()) for r in cur.fetchall()]
    def get_report(self,owner,report_id):
        with self.transaction() as cur:
            cur.execute("""SELECT branch_key,week_start,version,published_at,report
                FROM public.lt_weekly_recaps WHERE business_id=%s AND id=%s""",(owner.business_id,report_id))
            r=cur.fetchone()
            if not r: raise HTTPException(404,"Report not found")
            self._scope(owner,r[0])
            return dict(id=report_id,branch_key=r[0],week_start=r[1].isoformat(),version=r[2],published_at=r[3].isoformat(),report=r[4])

def build_recap_router(*,owner_session,repository):
    router=APIRouter(prefix="/api/v1/weekly-recaps",tags=["weekly-recaps"])
    def owner(s=Depends(owner_session)):
        if not isinstance(s,RecapOwner) or not s.subject or s.business_id<=0:
            raise HTTPException(403,"Owner access required")
        return s
    @router.get("")
    def archive(branch:str=Query(default="",max_length=128),limit:int=Query(default=12,ge=1,le=52),s=Depends(owner)):
        return repository.list_reports(s,branch,limit)
    @router.get("/{report_id}")
    def report(report_id:UUID,s=Depends(owner)):
        return repository.get_report(s,str(report_id))
    return router
