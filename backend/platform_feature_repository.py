"""Private admin controls; this router must be mounted only with dedicated team auth."""
from uuid import UUID
from fastapi import APIRouter,Depends,HTTPException
from pydantic import BaseModel,ConfigDict,Field,StrictBool,StrictInt
from .platform_team_repository import TeamRepository
from .platform_team_routes import VerifiedSession
from .platform_feature_controls import validate_rule,can_manage_features,FeatureRule,feature_enabled

class FeatureRepository(TeamRepository):
    def rules(self,subject,fresh):
        with self.transaction() as cur:
            self._lock(cur)
            _,p=self._principal(cur,subject)
            if not p or not can_manage_features(p,fresh_auth=fresh):raise HTTPException(403,"Feature administration denied")
            cur.execute("SELECT feature,audience,business_id,enabled,updated_at FROM public.lt_platform_feature_rules ORDER BY feature,audience,business_id NULLS FIRST")
            return [dict(feature=r[0],audience=r[1],business_id=r[2],enabled=r[3],updated_at=r[4].isoformat()) for r in cur.fetchall()]
    def change(self,subject,fresh,rule,reason):
        with self.transaction() as cur:
            self._lock(cur)
            actor,p=self._principal(cur,subject)
            if not actor or not p or not can_manage_features(p,fresh_auth=fresh):raise HTTPException(403,"Feature administration denied")
            cur.execute("""SELECT id,enabled FROM public.lt_platform_feature_rules
             WHERE feature=%s AND audience=%s AND business_id IS NOT DISTINCT FROM %s FOR UPDATE""",(rule.feature,rule.audience,rule.business_id))
            old=cur.fetchone()
            if old:
                rid,previous=old
                if previous==rule.enabled:return {"status":"unchanged"}
                cur.execute("UPDATE public.lt_platform_feature_rules SET enabled=%s,updated_by=%s,updated_at=now() WHERE id=%s",(rule.enabled,actor,rid))
            else:
                previous=None
                cur.execute("""INSERT INTO public.lt_platform_feature_rules(feature,audience,business_id,enabled,updated_by)
                 VALUES(%s,%s,%s,%s,%s) RETURNING id""",(rule.feature,rule.audience,rule.business_id,rule.enabled,actor))
                rid=cur.fetchone()[0]
            cur.execute("""INSERT INTO public.lt_platform_feature_audit(rule_id,actor_id,previous_enabled,new_enabled,reason)
             VALUES(%s,%s,%s,%s,%s)""",(rid,actor,previous,rule.enabled,reason))
            return {"status":"updated"}
    def effective(self,feature,audience,business_id,*,ready):
        with self.transaction() as cur:
            cur.execute("""SELECT feature,audience,enabled,business_id FROM public.lt_platform_feature_rules
             WHERE feature=%s AND audience=%s AND (business_id IS NULL OR business_id=%s)""",(feature,audience,business_id))
            return feature_enabled(feature,audience,business_id,ready=ready,rules=[FeatureRule(*r) for r in cur.fetchall()])

class RuleRequest(BaseModel):
    model_config=ConfigDict(extra="forbid")
    feature:str=Field(max_length=64)
    audience:str=Field(max_length=16)
    business_id:StrictInt|None=None
    enabled:StrictBool
    reason:str=Field(min_length=1,max_length=500)

def build_feature_router(repository,verified_session):
    router=APIRouter(prefix="/api/v1/platform/features",tags=["platform-features"])
    def session(s=Depends(verified_session)):
        if not isinstance(s,VerifiedSession) or not s.email_verified or not s.subject or not s.fresh_auth:
            raise HTTPException(403,"Fresh team authentication required")
        return s
    @router.get("")
    def list_rules(s=Depends(session)):
        return repository.rules(s.subject,s.fresh_auth)
    @router.post("")
    def change(req:RuleRequest,s=Depends(session)):
        try:rule=validate_rule(req.feature,req.audience,req.business_id,req.enabled)
        except ValueError:raise HTTPException(400,"Invalid feature rule") from None
        if not req.reason.strip():raise HTTPException(400,"Reason required")
        return repository.change(s.subject,s.fresh_auth,rule,req.reason.strip())
    return router
