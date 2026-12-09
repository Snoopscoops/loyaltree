"""Merchant staff notices; no FCM call or external broadcast in this API."""
from uuid import UUID
from fastapi import Header, HTTPException, Query
from pydantic import BaseModel, Field, ConfigDict

class StaffNotice(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_key: UUID
    title: str = Field(min_length=1,max_length=120)
    body: str = Field(min_length=1,max_length=1000)
    branch_public_id: str = Field(default='',max_length=128)

def register_staff_notification_routes(app,*,db,operator,enabled,event_logger):
    def audit(public_id,action,outcome,**fields):
        try:
            event_logger('staff_notice','warning' if outcome in ('denied','failed') else 'info',
                         business_slug=public_id,action=action,outcome=outcome,**fields)
        except Exception:
            pass
    def identity(public_id,authorization,action,allow):
        if not enabled():
            raise HTTPException(404,'Staff notifications unavailable')
        try:
            business,scope=operator(public_id,authorization,allow=allow)
            if scope.get('role') not in allow:
                raise HTTPException(403,'Role not permitted')
        except HTTPException as exc:
            audit(public_id,action,'denied',status=exc.status_code)
            raise
        return business,scope
    def rpc(public_id,action,name,args):
        try:
            return db.rpc(name,args).execute().data
        except Exception as exc:
            code=str(getattr(exc,'code',''))
            status={'42501':403,'23505':409,'23514':400}.get(code,503)
            audit(public_id,action,'failed',status=status,error_type=type(exc).__name__)
            raise HTTPException(status,'Staff notification operation unavailable' if status==503 else 'Staff notification operation rejected') from None

    @app.get('/api/v1/business/{public_id}/staff-notices/access')
    def access(public_id:str,authorization:str=Header(default='')):
        _,scope=identity(public_id,authorization,'access',('owner','manager','cashier'))
        return {'available':True,'role':scope['role']}

    @app.post('/api/v1/business/{public_id}/staff-notices')
    def send_notice(public_id:str,payload:StaffNotice,authorization:str=Header(default='')):
        business,scope=identity(public_id,authorization,'send',('owner','manager'))
        branch=payload.branch_public_id.strip()
        if scope['role']=='manager':
            assigned=scope.get('branch') or ''
            if not assigned or (branch and branch!=assigned):
                audit(public_id,'send','denied',actor_role='manager',reason='branch_scope')
                raise HTTPException(403,'Managers may send only to their assigned branch')
            branch=assigned
        if not payload.title.strip() or not payload.body.strip():
            raise HTTPException(400,'Title and message are required')
        rows=rpc(public_id,'send','lt_staff_notice_create',dict(
            p_business_id=business['id'],p_actor_role=scope['role'],p_actor_staff_id=scope.get('staff_id'),
            p_branch_public_id=branch,p_request_key=str(payload.request_key),p_title=payload.title,p_body=payload.body))
        if not isinstance(rows,list) or len(rows)!=1:
            audit(public_id,'send','failed',reason='unexpected_result')
            raise HTTPException(503,'Staff notification storage unavailable')
        row=rows[0]
        audit(public_id,'send','saved',actor_role=scope['role'],branch_id=branch or None,
              notice_id=row['notice_id'],recipient_count=row['recipient_count'],duplicate=row['duplicate'],
              delivery_status='inbox_only')
        return {**row,'delivery_status':'inbox_only'}

    @app.get('/api/v1/business/{public_id}/staff-notices')
    def inbox(public_id:str,limit:int=Query(50,ge=1,le=100),authorization:str=Header(default='')):
        business,scope=identity(public_id,authorization,'inbox',('manager','cashier'))
        return rpc(public_id,'inbox','lt_staff_notice_inbox',dict(p_business_id=business['id'],
                   p_staff_id=scope['staff_id'],p_limit=limit))

    @app.post('/api/v1/business/{public_id}/staff-notices/{notice_id}/read')
    def read_notice(public_id:str,notice_id:UUID,authorization:str=Header(default='')):
        business,scope=identity(public_id,authorization,'read',('manager','cashier'))
        ok=rpc(public_id,'read','lt_staff_notice_read',dict(p_business_id=business['id'],
               p_staff_id=scope['staff_id'],p_notice_id=str(notice_id)))
        if ok is not True:
            raise HTTPException(404,'Notification not found')
        audit(public_id,'read','saved',notice_id=str(notice_id),actor_role=scope['role'])
        return {'status':'read'}
