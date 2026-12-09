"""Isolated source regression tests; no network or production database."""
import ast
import unittest
from pathlib import Path
from typing import Optional
from datetime import datetime
from types import SimpleNamespace

SOURCE=ast.parse((Path(__file__).resolve().parents[1]/'main.py').read_text())
def load(name, env):
    node=next(n for n in SOURCE.body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n.name==name)
    node.decorator_list=[]
    scope={'Optional':Optional, **env}
    exec(compile(ast.Module(body=[node],type_ignores=[]),'<isolated function>','exec'),scope)
    return scope[name]

class HTTPError(Exception):
    def __init__(self,status_code,detail,headers=None):
        self.status_code=status_code
        self.headers=headers

class FailedDB:
    def table(self,*args): raise RuntimeError('database unavailable')

class PhaseOneTests(unittest.IsolatedAsyncioTestCase):
    def test_announcement_failure_does_not_fall_back(self):
        f=load('get_latest_active_announcement_for_customer',{'supabase':FailedDB(),'HTTPException':HTTPError})
        with self.assertRaises(HTTPError) as ctx:
            f({'id':1},{'id':2})
        self.assertEqual(ctx.exception.status_code,503)

    async def test_registration_lookup_failure_is_retryable(self):
        import hmac
        f=load('apple_list_updated_serials',{'supabase':FailedDB(),'HTTPException':HTTPError,'APPLE_PASS_TYPE_IDENTIFIER':'test-topic','hmac':hmac})
        with self.assertRaises(HTTPError) as ctx:
            await f('device','test-topic')
        self.assertEqual(ctx.exception.status_code,503)

    async def test_car_lending_dirty_timestamp_forces_refresh(self):
        import hmac
        class Header:
            def __init__(self,*a,**kw): pass
        async def run(*args): return b'fake-pass'
        old='2026-12-01T00:00:00'
        dirty='2026-12-02T00:00:00'
        f=load('apple_get_updated_pass',dict(hmac=hmac,APPLE_PASS_TYPE_IDENTIFIER='test-topic',
            apple_auth_ok=lambda *a:True,APPLE_ORDER_AHEAD_EVENT_BETA_PREFIX='oa-beta-',
            safe_get_cl_customer=lambda _:dict(id=1,business_id=2,updated_at=old),
            safe_get_business_by_id=lambda _:dict(id=2),
            get_active_contract_for_cl_customer=lambda _:None,get_latest_cl_announcement=lambda _:None,
            _parse_ts=lambda x:datetime.fromisoformat(x) if x else None,
            _apple_pass_dirty_at=lambda _:datetime.fromisoformat(dirty),
            _http_date=lambda x:x,datetime=datetime,Header=Header,HTTPException=HTTPError,
            apple_builds=SimpleNamespace(run=run),build_cl_pkpass_bytes=lambda:None,
            Response=lambda **kw:kw))
        response=await f('test-topic','cl-test','test-auth',old)
        self.assertEqual(response['content'],b'fake-pass')
        self.assertEqual(response['headers']['Last-Modified'],dirty)
        unchanged=await f('test-topic','cl-test','test-auth',dirty)
        self.assertEqual(unchanged['status_code'],304)

class ManualNotificationAuthorizationTests(unittest.IsolatedAsyncioTestCase):
    def session(self, role, staff=None, branch=None, token_business='shop'):
        claims={'role':role,'business_public_id':token_business,'staff_id':9}
        business={'id':1,'public_id':'shop'}
        class Q:
            def __init__(self, table): self.table=table
            def select(self,*args): return self
            def eq(self,*args): return self
            def maybe_single(self): return self
            def execute(self): return SimpleNamespace(data=staff if self.table=='staff' else branch)
        self.audit_events=[]
        env={'log_event':lambda *a,**k:self.audit_events.append((a,k)),
             'HTTPException':HTTPError,'verify_staff_session_token':lambda _:claims,
             'safe_get_business':lambda _:business,'validate_owner_auth_version':lambda _:None,
             'supabase':SimpleNamespace(table=lambda name:Q(name))}
        env['require_owner_session']=load('require_owner_session',env)
        env['require_branch_manager_session']=load('require_branch_manager_session',env)
        return load('require_announcement_session',env)

    def test_owner_can_send_but_cashier_and_unknown_role_cannot(self):
        self.assertEqual(self.session('owner')('shop','Bearer fixture')[0],'owner')
        for role in ('cashier','staff','unknown',''):
            with self.assertRaises(HTTPError) as ctx:
                self.session(role)('shop','Bearer fixture')
            self.assertEqual(ctx.exception.status_code,403)

    def test_audit_records_denial_without_session_or_customer_contents(self):
        f=self.session('cashier')
        with self.assertRaises(HTTPError): f('shop','Bearer synthetic-secret')
        args, event=self.audit_events[-1]
        self.assertEqual(args,('notification_authorization','warning'))
        self.assertEqual(event['outcome'],'denied')
        self.assertEqual(event['reason'],'role_not_allowed')
        self.assertNotIn('synthetic-secret',str(self.audit_events))

    def test_manager_current_branch_and_role_are_enforced(self):
        staff={'id':9,'business_id':1,'role':'manager','is_active':True,'branch_id':2}
        branch={'id':2,'business_id':1,'is_active':True}
        self.assertEqual(self.session('manager',staff,branch)('shop','Bearer fixture')[3]['id'],2)
        for changed in ({'role':'cashier'},{'is_active':False},{'branch_id':None},{'business_id':5}):
            with self.assertRaises(HTTPError):
                self.session('manager',{**staff,**changed},branch)('shop','Bearer fixture')
        for changed in ({'business_id':5},{'is_active':False}):
            with self.assertRaises(HTTPError):
                self.session('manager',staff,{**branch,**changed})('shop','Bearer fixture')

    def test_foreign_business_and_missing_auth_denied(self):
        for token in ('', 'Bearer fixture'):
            with self.assertRaises(HTTPError) as ctx:
                self.session('owner',token_business='foreign')('shop',token)
            self.assertEqual(ctx.exception.status_code,401 if not token else 403)

    async def test_cashier_cannot_enter_manual_send_routes(self):
        for name in ('create_announcement','notify_announcement','update_announcement','delete_announcement'):
            env={'HTTPException':HTTPError,'Header':lambda **kw:None,'AnnouncementCreate':object,
                 'AnnouncementUpdate':object,'require_announcement_session':self.session('cashier')}
            route=load(name,env)
            args=('shop',object(),'Bearer fixture') if name=='create_announcement' else (
                ('shop','1',object(),'Bearer fixture') if name=='update_announcement' else ('shop','1','Bearer fixture'))
            with self.assertRaises(HTTPError) as ctx:
                await route(*args)
            self.assertEqual(ctx.exception.status_code,403)

    async def test_manager_cannot_resend_business_or_other_branch_announcement(self):
        class Q:
            def select(self,*args):return self
            def eq(self,*args):return self
            def maybe_single(self):return self
            def execute(self):return SimpleNamespace(data=announcement)
        for announcement in ({'target_scope':'business'},{'target_scope':'branch','branch_id':3}):
            env={'HTTPException':HTTPError,'Header':lambda **kw:None,
                 'require_announcement_session':lambda *args:('manager',{'id':1},None,{'id':2}),
                 'supabase':SimpleNamespace(table=lambda _:Q())}
            with self.assertRaises(HTTPError) as ctx:
                await load('notify_announcement',env)('shop','1','Bearer fixture')
            self.assertEqual(ctx.exception.status_code,403)

if __name__=='__main__': unittest.main()
