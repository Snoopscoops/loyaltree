import unittest
from types import SimpleNamespace
from fastapi import FastAPI,HTTPException
from fastapi.testclient import TestClient
from backend.staff_notifications import register_staff_notification_routes

KEY='00000000-0000-4000-8000-000000000001'
class StaffNoticeTests(unittest.TestCase):
    def setUp(self):
        self.enabled=True
        self.calls=[]
        self.logs=[]
        self.result=[{'notice_id':KEY,'recipient_count':2,'duplicate':False}]
        def operator(business,auth,allow):
            role=auth
            if business!='shop' or role not in allow:raise HTTPException(403,'Denied')
            return {'id':1},{'role':role,'staff_id':None if role=='owner' else 2,'branch':'' if role=='owner' else 'north'}
        def rpc(name,args):
            self.calls.append((name,args))
            return SimpleNamespace(execute=lambda:SimpleNamespace(data=self.result))
        app=FastAPI()
        register_staff_notification_routes(app,db=SimpleNamespace(rpc=rpc),operator=operator,
              enabled=lambda:self.enabled,event_logger=lambda *a,**k:self.logs.append((a,k)))
        self.client=TestClient(app)
        self.path='/api/v1/business/shop/staff-notices'
        self.payload={'title':'Private test title','body':'Private test body','request_key':KEY}
    def send(self,role,**fields):
        return self.client.post(self.path,headers={'Authorization':role},json={**self.payload,**fields})
    def test_owner_all_branches_and_manager_assigned_branch(self):
        self.assertEqual(self.send('owner').status_code,200)
        self.assertEqual(self.calls[-1][1]['p_branch_public_id'],'')
        self.assertEqual(self.send('manager').json()['delivery_status'],'inbox_only')
        self.assertEqual(self.calls[-1][1]['p_branch_public_id'],'north')
        self.assertEqual(self.calls[-1][1]['p_request_key'],KEY)
        self.assertNotIn('Private test',str(self.logs))
    def test_cashier_and_foreign_branch_cannot_send(self):
        self.assertEqual(self.send('cashier').status_code,403)
        self.assertEqual(self.send('manager',branch_public_id='south').status_code,403)
        self.assertEqual(self.calls,[])
    def test_actor_override_rejected_and_feature_off(self):
        self.assertEqual(self.send('cashier',actor_role='owner').status_code,422)
        self.enabled=False
        self.assertEqual(self.send('owner').status_code,404)
        self.assertEqual(self.calls,[])
    def test_duplicate_status_is_not_a_new_push(self):
        self.result=[{'notice_id':KEY,'recipient_count':2,'duplicate':True}]
        self.assertTrue(self.send('owner').json()['duplicate'])
        self.assertEqual(self.logs[-1][1]['delivery_status'],'inbox_only')
    def test_cashier_reads_own_inbox_not_other_actor(self):
        self.result=[]
        self.assertEqual(self.client.get(self.path,headers={'Authorization':'cashier'}).json(),[])
        self.assertEqual(self.calls[-1][1],{'p_business_id':1,'p_staff_id':2,'p_limit':50})
        self.result=False
        self.assertEqual(self.client.post(self.path+'/'+KEY+'/read',headers={'Authorization':'cashier'}).status_code,404)
        self.result=True
        self.assertEqual(self.client.post(self.path+'/'+KEY+'/read',headers={'Authorization':'cashier'}).json(),{'status':'read'})


def test_announcement_audit_does_not_persist_message_content():
    import ast
    from pathlib import Path
    source=ast.parse((Path(__file__).resolve().parents[1]/'monitoring.py').read_text())
    node=next(n for n in source.body if isinstance(n,ast.FunctionDef) and n.name=='log_push')
    calls=[]
    env={'_apple_delivery':SimpleNamespace(get=lambda:{}),'log_event':lambda *a,**k:calls.append(k)}
    exec(compile(ast.Module(body=[node],type_ignores=[]),'<audit>','exec'),env)
    env['log_push']('create',{'public_id':'fixture'},{'title':'private title','message':'private body','id':1},'owner',{'header':'private header','sent':True})
    assert 'private' not in str(calls)
    assert calls[0]['outcome']=='accepted' and calls[0]['actor_role']=='owner'
