"""Support endpoints. Register only with verified merchant and team dependencies.
Repository must authorize every operation in the same transaction as its writes.
"""
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from .support_intake import Merchant, intake, validate_body
from .platform_team_routes import VerifiedSession

class TicketRequest(BaseModel):
    model_config=ConfigDict(extra="forbid")
    category: str = Field(max_length=30)
    subject: str = Field(min_length=1,max_length=200)
    body: str = Field(min_length=1,max_length=6000)
    request_id: UUID

class MessageRequest(BaseModel):
    model_config=ConfigDict(extra="forbid")
    body: str = Field(min_length=1,max_length=6000)
    request_id: UUID

class AgentMessageRequest(MessageRequest):
    internal_note: bool=False

class AssignRequest(BaseModel):
    model_config=ConfigDict(extra="forbid")
    member_id: UUID

class ReadRequest(BaseModel):
    model_config=ConfigDict(extra="forbid")
    message_id: int=Field(gt=0)

def build_support_router(*, repository, merchant_session, team_session):
    router=APIRouter(prefix="/api/v1/support",tags=["support"])
    def merchant(s=Depends(merchant_session)):
        if not isinstance(s,Merchant) or not s.subject or s.business_id<=0:
            raise HTTPException(401,"Merchant authentication required")
        return s
    def team(s=Depends(team_session)):
        if not isinstance(s,VerifiedSession) or not s.subject or not s.email_verified:
            raise HTTPException(401,"Team authentication required")
        return s
    def body(value):
        try: return validate_body(value)
        except ValueError: raise HTTPException(400,"Invalid message") from None
    @router.get("/merchant/tickets")
    def merchant_list(s=Depends(merchant)):
        return repository.merchant_list(s)
    @router.post("/merchant/tickets",status_code=201)
    def create(req:TicketRequest,s=Depends(merchant)):
        try: prompt=intake(req.category)["prompt"]
        except ValueError: raise HTTPException(400,"Invalid category") from None
        if not req.subject.strip(): raise HTTPException(400,"Subject required")
        return repository.create_ticket(s,req.category,req.subject.strip(),body(req.body),str(req.request_id),prompt)
    @router.get("/merchant/tickets/{ticket_id}/messages")
    def merchant_history(ticket_id:UUID,after:int=0,s=Depends(merchant)):
        return repository.merchant_history(s,str(ticket_id),max(after,0))
    @router.post("/merchant/tickets/{ticket_id}/messages")
    def merchant_message(ticket_id:UUID,req:MessageRequest,s=Depends(merchant)):
        return repository.merchant_message(s,str(ticket_id),body(req.body),str(req.request_id))
    @router.post("/merchant/tickets/{ticket_id}/read")
    def merchant_read(ticket_id:UUID,req:ReadRequest,s=Depends(merchant)):
        return repository.mark_merchant_read(s,str(ticket_id),req.message_id)
    @router.get("/team/tickets")
    def team_list(s=Depends(team)):
        return repository.team_list(s.subject)
    @router.get("/team/tickets/{ticket_id}/messages")
    def team_history(ticket_id:UUID,after:int=0,s=Depends(team)):
        return repository.team_history(s.subject,str(ticket_id),max(after,0))
    @router.post("/team/tickets/{ticket_id}/messages")
    def team_message(ticket_id:UUID,req:AgentMessageRequest,s=Depends(team)):
        return repository.team_message(s.subject,str(ticket_id),body(req.body),str(req.request_id),req.internal_note)
    @router.post("/team/tickets/{ticket_id}/assign")
    def assign(ticket_id:UUID,req:AssignRequest,s=Depends(team)):
        return repository.assign(s.subject,str(ticket_id),str(req.member_id))
    @router.post("/team/tickets/{ticket_id}/read")
    def team_read(ticket_id:UUID,req:ReadRequest,s=Depends(team)):
        return repository.mark_team_read(s.subject,str(ticket_id),req.message_id)
    @router.post("/team/tickets/{ticket_id}/resolve")
    def resolve(ticket_id:UUID,s=Depends(team)):
        return repository.set_resolved(s.subject,str(ticket_id),True)
    @router.post("/team/tickets/{ticket_id}/reopen")
    def reopen(ticket_id:UUID,s=Depends(team)):
        return repository.set_resolved(s.subject,str(ticket_id),False)
    return router
