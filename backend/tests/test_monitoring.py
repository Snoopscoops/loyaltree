import asyncio
import contextlib
import io
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import httpx
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import monitoring as m
from shared_http import SharedHTTP


class MonitoringTests(unittest.TestCase):
    def setUp(self):
        m.monitor.reset()
        m.monitor.loop = None
        self.app = FastAPI()
        @self.app.get('/api/v1/business/{slug}/stats')
        async def fail(slug):
            raise httpx.ReadError('[Errno 11] Resource temporarily unavailable')
        @self.app.get('/handled')
        async def handled():
            try:
                raise httpx.ConnectError('connection failed')
            except Exception as exc:
                raise HTTPException(503, 'unavailable') from exc
        @self.app.get('/response')
        async def response():
            from fastapi.responses import Response
            return Response(status_code=502)
        @self.app.middleware('http')
        async def forward(request, call_next):
            return await call_next(request)
        m.install_monitoring(self.app)
        self.client = TestClient(self.app, raise_server_exceptions=False)

    def test_error_once_template_trace_and_request_id(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            response = self.client.get('/api/v1/business/shop/stats?token=unlogged-query-secret')
        self.assertEqual(response.status_code, 500)
        events = [json.loads(x) for x in out.getvalue().splitlines()]
        errors = [x for x in events if x['event'] == 'error']
        self.assertEqual(len(errors), 1)
        error = errors[0]
        self.assertEqual(error['endpoint'], '/api/v1/business/{slug}/stats')
        self.assertEqual(error['business_slug'], 'shop')
        self.assertEqual(error['error_type'], 'ReadError')
        trace = next(x for x in events if x['event'] == 'error_traceback')
        self.assertEqual(trace['request_id'], error['request_id'])
        self.assertEqual(response.headers['x-request-id'], error['request_id'])
        self.assertNotIn('unlogged-query-secret', out.getvalue())
        self.assertIn('fail', trace['traceback'])

    def test_handled_and_plain_5xx(self):
        for path, code, kind in [('/handled',503,'ConnectError'),('/response',502,'HTTP5xx')]:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                r = self.client.get(path)
            errors = [json.loads(x) for x in out.getvalue().splitlines() if json.loads(x)['event'] == 'error']
            self.assertEqual(r.status_code, code)
            self.assertEqual(len(errors), 1)
            self.assertEqual(errors[0]['error_type'], kind)

    def test_report_disabled_wrong_and_valid_token(self):
        rows = [dict(id=1,ts='2026-10-13T00:00:00Z',event='hourly_summary',payload={
            'requests':8,'status_2xx':6,'status_4xx':1,'status_5xx':1,
            'endpoint_counts':{'/stats':8},'business_counts':{'shop':8}}),
            dict(id=2,ts='2026-10-13T00:01:00Z',event='error',endpoint='/stats',business_slug='shop',status=500,payload={'error':'failed','error_type':'ReadError'}),
            dict(id=3,ts='2026-10-13T00:02:00Z',event='push',payload={'business_name':'Shop','title':'Hello','message':'Offer','targets':3,'google_ok':1,'apple_ok':2}),
            dict(id=4,ts='2026-10-13T00:02:00Z',event='apple_push_summary',payload={'event':'apple_push_summary',
                'business_slug':'shop','targets':3,'attempted':3,'apns_accepted':2,'retryable_failed':1,'queued':1,'delivery_status':'unconfirmed'}),
            dict(id=5,ts='2026-10-13T00:02:01Z',event='apple_push_summary',payload={'event':'apple_push_summary',
                'business_slug':'shop','targets':1,'attempted':1,'apns_accepted':1,'retryable_failed':0,'queued':0,'delivery_status':'unconfirmed'}),
            dict(id=6,ts='2026-10-13T00:02:02Z',event='google_push_summary',payload={'event':'google_push_summary',
                'target_kind':'class','attempted':1,'google_accepted':0,'failed':1,'status':429,
                'error_code':'RESOURCE_EXHAUSTED','count_basis':'provider_requests','delivery_status':'unconfirmed'})]
        def resp(data):
            return httpx.Response(200,json=data,request=httpx.Request('GET','https://example.com'))
        with patch.dict(os.environ, {'MONITOR_TOKEN':''}):
            self.assertEqual(self.client.get('/api/v1/admin/health-report').status_code,401)
        with patch.dict(os.environ, {'MONITOR_TOKEN':'test-secret'}), patch.object(m.shared_http,'request',AsyncMock(side_effect=[resp(rows),resp([])])) as call:
            self.assertEqual(self.client.get('/api/v1/admin/health-report',headers={'Authorization':'Bearer wrong'}).status_code,401)
            r = self.client.get('/api/v1/admin/health-report?hours=24',headers={'Authorization':'Bearer test-secret'})
            self.assertEqual(r.status_code,200,r.text)
            data=r.json()
            self.assertEqual(data['totals']['status_5xx'],1)
            self.assertEqual(data['errors'][0]['error'],'failed')
            self.assertEqual(data['pushes'][0]['title'],'Hello')
            self.assertEqual(data['apple_push_totals']['apns_accepted'],3)
            self.assertEqual(data['apple_push_totals']['attempted'],4)
            self.assertEqual(len(data['provider_attempts']),3)
            self.assertEqual(data['provider_attempts'][0]['queued'],1)
            self.assertEqual(data['provider_attempts'][0]['delivery_status'],'unconfirmed')
            self.assertEqual(data['provider_attempts'][2]['error_code'],'RESOURCE_EXHAUSTED')
            self.assertEqual(data['provider_attempts'][2]['status'],429)
            self.assertEqual(data['top_businesses'][0],['shop',8])
            self.assertEqual(call.await_count,2)
            self.assertEqual(self.client.get('/api/v1/admin/health-report?hours=0',headers={'Authorization':'Bearer test-secret'}).status_code,422)

    def test_privacy_and_summary_reset(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            m.log_event('push', title='Email x@example.com call +63 939 799 2144', token='secret', google_ok=2, apple_ok=1)
            m.monitor.record_request('/stats','shop',500)
            summary=m.monitor.summary()
            empty=m.monitor.summary()
        self.assertNotIn('x@example.com',out.getvalue())
        self.assertNotIn('939',out.getvalue())
        self.assertEqual(summary['pushes'],1)
        self.assertEqual(summary['google_pushes'],2)
        self.assertEqual(empty['requests'],0)

    def test_manual_push_audit_uses_request_id_and_omits_copy(self):
        marker=m.request_context.set({'state':{'request_id':'fixture-request'}})
        try:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                m.begin_apple_delivery()
                m.log_push('create',{'public_id':'shop'},
                           {'id':1,'title':'private title','message':'private content','target_scope':'branch','branch_id':3},
                           'manager',{'sent':True,'google_attempted':2,'google_sent':1,'partial':True})
            event=json.loads(out.getvalue())
            self.assertEqual(event['request_id'],'fixture-request')
            self.assertEqual(event['actor_role'],'manager')
            self.assertEqual(event['branch_id'],3)
            self.assertEqual(event['outcome'],'accepted')
            self.assertTrue(event['partial'])
            self.assertNotIn('private title',out.getvalue())
            self.assertNotIn('private content',out.getvalue())
        finally:
            m.request_context.reset(marker)

    def test_fallback_and_auth_preserved(self):
        @m.resilient_read('stats')
        async def stats(public_id):
            try:
                raise httpx.ReadTimeout('timeout')
            except Exception as exc:
                raise HTTPException(500,'failed') from exc
        with contextlib.redirect_stdout(io.StringIO()):
            result = asyncio.run(stats('shop'))
            self.assertTrue(result['partial'])
            self.assertIsNone(result['total_customers'])
            self.assertFalse(result['customer_count_available'])
            self.assertFalse(result['activity_available'])
            self.assertFalse(result['rewards_available'])
        @m.resilient_read('stats')
        def auth(public_id):
            raise HTTPException(401,'unauthorized')
        with self.assertRaises(HTTPException):
            auth('shop')


class TransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_retry_reads_only(self):
        http=SharedHTTP()
        request=httpx.Request('GET','https://example.com')
        success=httpx.Response(200,json=[],request=request)
        http.client=AsyncMock()
        http.client.send.side_effect=[httpx.ReadError('retry'),success]
        self.assertEqual((await http._send(request)).status_code,200)
        self.assertEqual(http.client.send.await_count,2)
        http.client.send.reset_mock()
        http.client.send.side_effect=httpx.ReadError('write')
        with self.assertRaises(httpx.ReadError):
            await http._send(httpx.Request('POST','https://example.com'))
        self.assertEqual(http.client.send.await_count,1)

    async def test_lifecycle_and_sync_bridge(self):
        http=SharedHTTP()
        await http.start()
        async def handle(request):
            return httpx.Response(200,json={'ok':True})
        async def replace():
            await http.client.aclose()
            http.client=httpx.AsyncClient(transport=httpx.MockTransport(handle))
        await asyncio.wrap_future(asyncio.run_coroutine_threadsafe(replace(),http.loop))
        r=await asyncio.to_thread(http.send,httpx.Request('GET','https://example.com'))
        self.assertTrue(r.json()['ok'])
        await http.stop()
        self.assertIsNone(http.client)

if __name__ == '__main__':
    unittest.main()

class SDKBridgeTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_supabase_uses_shared_pool(self):
        import jwt
        key=jwt.encode({'role':'service_role'},'testing-only-signing-key-32-bytes-long',algorithm='HS256')
        await self.assert_shared_pool(key)

    async def test_secret_key_uses_shared_pool_for_customer_and_login_reads(self):
        # Modern production keys are opaque, not three-part JWTs. Older SDKs
        # reject these locally before any database request is sent.
        await self.assert_shared_pool('sb_secret_fixture_not_a_real_key')

    async def assert_shared_pool(self, key):
        from shared_http import shared_http, create_pooled_supabase
        await shared_http.start()
        seen=[]
        async def handle(request):
            seen.append(request)
            return httpx.Response(200,json=[{'id':7}])
        async def replace():
            await shared_http.client.aclose()
            shared_http.client=httpx.AsyncClient(transport=httpx.MockTransport(handle))
        try:
            await asyncio.wrap_future(asyncio.run_coroutine_threadsafe(replace(),shared_http.loop))
            db=create_pooled_supabase('https://example.supabase.co',key)
            for table in ('customers', 'businesses', 'staff'):
                result=await asyncio.to_thread(lambda: db.table(table).select('id').execute())
                self.assertEqual(result.data,[{'id':7}])
                self.assertEqual(seen[-1].url.path,f'/rest/v1/{table}')
                self.assertEqual(seen[-1].headers['apikey'],key)
            self.assertEqual(len(seen),3)
        finally:
            await shared_http.stop()


class AppleRevisionTests(unittest.TestCase):
    def test_durable_revision_and_push_order(self):
        import ast
        from datetime import datetime, timedelta
        from unittest.mock import MagicMock
        source=Path(__file__).resolve().parents[1]/'main.py'
        tree=ast.parse(source.read_text())
        names={'_mark_apple_pass_dirty','_apple_pass_dirty_at','_send_apple_wallet_pushes'}
        nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in names]
        # Instrumentation is exercised separately; retain this provider-free core test.
        for node in nodes: node.decorator_list=[]
        db=MagicMock()
        q=db.table.return_value
        q.select.return_value.eq.return_value.execute.return_value.data=[{'pass_updated_at':'2026-10-13T01:02:03.456789'}]
        events=[]
        env=dict(datetime=datetime,timedelta=timedelta,supabase=db,_APPLE_PASS_DIRTY_AT={},
                 memory_pressure=__import__('types').SimpleNamespace(paused=lambda:False), _APPLE_DEFERRED_PUSHES={},
                 APPLE_PUSH_BATCH_SIZE=20, APPLE_PUSH_BATCH_DELAY_SECONDS=.25,
                 _maybe_trim_memory=lambda:None,
                 _APPLE_PASS_DIRTY_TTL_SECONDS=21600,_parse_ts=lambda x: datetime.fromisoformat(x),
                 APPLE_PASS_TYPE_IDENTIFIER='pass.example',get_apple_push_cert_files=lambda:('cert','key'),
                 log_event=lambda *a,**k: None,print=lambda *a,**k: None,
                 _record_apple_delivery=lambda n,ok:events.append(('counts',n,ok)))
        exec(compile(ast.Module(body=nodes,type_ignores=[]),str(source),'exec'),env)
        env['_mark_apple_pass_dirty'](['member'])
        self.assertIn('pass_updated_at',q.update.call_args.args[0])
        env['_APPLE_PASS_DIRTY_AT'].clear()
        self.assertEqual(env['_apple_pass_dirty_at']('member').microsecond,456789)
        env['_mark_apple_pass_dirty']=lambda serials:events.append(('revision',serials))
        q.select.return_value.in_.return_value.execute.return_value.data=[{'serial_number':'member'}]
        client=MagicMock()
        client.__enter__.return_value=client
        client.post.side_effect=lambda *a,**k:(events.append(('apns',)),httpx.Response(200))[1]
        env['pooled_client']=lambda **kw:client
        from backend.apple_delivery import AppleDelivery
        delivery=AppleDelivery(db=lambda:None,client=lambda cert:client,cert=env['get_apple_push_cert_files'],
            paused=env['memory_pressure'].paused,log=env['log_event'],fallback=env['_APPLE_DEFERRED_PUSHES'])
        env['_apple_push_service']=lambda:delivery
        self.assertEqual(env['_send_apple_wallet_pushes'](['device','device']),1)
        self.assertEqual(events[0],('apns',))
        self.assertEqual(events[1],('counts',1,1))
        events.clear()
        env['_mark_apple_pass_dirty']=MagicMock(side_effect=RuntimeError('revision storage unavailable'))
        # Revision belongs to the scoped caller. The token sender never
        # re-discovers another business's serials from a shared phone token.
        self.assertEqual(env['_send_apple_wallet_pushes'](['device']),1)
        env['_mark_apple_pass_dirty'].assert_not_called()

class PersistenceTests(unittest.IsolatedAsyncioTestCase):
    async def test_missing_monitor_token_warns_without_failing_startup_or_exposing_secret(self):
        for token in ('','synthetic-configured-monitor-secret'):
            local=m.Monitor()
            async def idle(): await asyncio.Event().wait()
            local.writer=idle;local.hourly=idle
            with patch.dict(os.environ,{'MONITOR_TOKEN':token}),contextlib.redirect_stdout(io.StringIO()) as output:
                await local.start()
                self.assertEqual(len(local.tasks),2)
                for task in local.tasks: task.cancel()
                await asyncio.gather(*local.tasks,return_exceptions=True)
                local.loop=None
            events=[json.loads(line) for line in output.getvalue().splitlines()]
            self.assertEqual([event['reason'] for event in events],['monitor_token_missing'] if not token else [])
            self.assertNotIn('synthetic-configured-monitor-secret',output.getvalue())

    async def test_delivery_summary_persists_counts_without_storing_device_tokens(self):
        from backend.apple_delivery import DeliveryCount
        with contextlib.redirect_stdout(io.StringIO()) as output:
            m.begin_apple_delivery()
            m._record_apple_delivery(3,DeliveryCount(1,targets=3,retryable_failed=1,deferred=1,queued=2))
            m.log_push('create',{'public_id':'one','name':'One'},{'id':1,'title':'Offer'},'owner',
                {'target_count':3,'apple_sent':1,'sent':True})
        event=json.loads(output.getvalue())
        self.assertEqual(event['apple_failed'],1)
        self.assertEqual(event['apple_queued'],2)
        self.assertEqual(event['apple_deferred'],1)
        self.assertEqual(event['delivery_status'],'unconfirmed')
        self.assertIn('apple_push_summary',m.PERSISTED)

    async def test_unavailable_warning_output_does_not_fail_startup(self):
        local=m.Monitor()
        async def idle(): await asyncio.Event().wait()
        local.writer=idle;local.hourly=idle
        with patch.dict(os.environ,{'MONITOR_TOKEN':''}),patch.object(local,'emit',side_effect=OSError('closed stdout')):
            await local.start()
        self.assertEqual(len(local.tasks),2)
        for task in local.tasks:task.cancel()
        await asyncio.gather(*local.tasks,return_exceptions=True)
        local.loop=None

    async def test_failed_persistence_never_escapes_or_recurses(self):
        local=m.Monitor()
        with patch.object(m.shared_http,'request',AsyncMock(side_effect=httpx.ConnectError('offline'))) as call:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                await local.start()
                event=local.emit('error','error',status=500,error='failed',endpoint='/stats')
                self.assertEqual(event['status'],500)
                await asyncio.wait_for(local.queue.join(),1)
                # An emit schedules its bounded queue insertion on the loop.
                await asyncio.sleep(0)
                await asyncio.wait_for(local.queue.join(),1)
                self.assertEqual(local.pending,0)
                await local.stop()
            self.assertIn('event_persist_failed',out.getvalue())
            self.assertGreaterEqual(call.await_count,1)


class PassContentTests(unittest.TestCase):
    def test_revision_changes_signed_pass_bytes_with_stable_serial(self):
        import ast, hashlib, zipfile
        from typing import Optional
        source=Path(__file__).resolve().parents[1]/'main.py'
        node=next(n for n in ast.parse(source.read_text()).body if isinstance(n,ast.FunctionDef) and n.name=='build_gift_card_pkpass_bytes')
        node.decorator_list=[]
        revision=['2026-10-13T00:00:00.001']
        env=dict(Optional=Optional,APPLE_PASS_TYPE_IDENTIFIER='pass.example',APPLE_TEAM_IDENTIFIER='team',
                 get_apple_pass_credentials=lambda:True,
                 build_gift_card_apple_pass_json=lambda *a:{'serialNumber':'gift-test'},
                 _apple_pass_dirty_at=lambda serial:revision[0],
                 _gift_apple_brand_assets=lambda b:{'icon.png':b'test'},
                 sign_pkpass_manifest=lambda manifest:hashlib.sha256(manifest).digest(),
                 BytesIO=io.BytesIO,json=json,hashlib=hashlib,zipfile=zipfile)
        exec(compile(ast.Module(body=[node],type_ignores=[]),str(source),'exec'),env)
        before=env['build_gift_card_pkpass_bytes']({}, {})
        revision[0]='2026-10-13T00:00:00.002'
        after=env['build_gift_card_pkpass_bytes']({}, {})
        self.assertNotEqual(before,after)
        for data in (before,after):
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                self.assertEqual(json.loads(archive.read('pass.json'))['serialNumber'],'gift-test')
