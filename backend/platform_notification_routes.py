"""Mount only with verified audience-specific identity and current-access resolver."""
from dataclasses import dataclass
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query

@dataclass(frozen=True)
class NotificationViewer:
    audience: str
    subject: str

def build_notification_router(*,repository,viewer_session,authorize,prefix="/api/v1/notifications"):
    router=APIRouter(prefix=prefix,tags=["notifications"])
    def viewer(s=Depends(viewer_session)):
        if not isinstance(s,NotificationViewer) or s.audience not in {"merchant","team"} or not s.subject:
            raise HTTPException(401,"Notification authentication required")
        return s
    @router.get("")
    def inbox(limit:int=Query(50,ge=1,le=100),s=Depends(viewer)):
        return repository.inbox(audience=s.audience,subject=s.subject,limit=limit,
            authorized=lambda cur,event:authorize(cur,s,event))
    @router.post("/{inbox_id}/read")
    def read(inbox_id:UUID,s=Depends(viewer)):
        if not repository.mark_read(audience=s.audience,subject=s.subject,inbox_id=str(inbox_id),
            authorized=lambda cur,event:authorize(cur,s,event)):
            raise HTTPException(404,"Notification not found")
        return {"status":"read"}
    return router
