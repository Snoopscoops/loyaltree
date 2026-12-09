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

if __name__=='__main__': unittest.main()
