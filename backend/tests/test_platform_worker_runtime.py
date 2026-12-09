import pytest
from backend import weekly_recap_runtime as recap
from backend import platform_notification_runtime as notifications

def forbidden(*args,**kwargs):
    raise AssertionError("Disabled worker must not connect")

def test_default_off():
    assert recap.run({},connect=forbidden)=={"status":"disabled","results":[]}
    assert notifications.run({},connect=forbidden)=={"status":"disabled"}

def test_missing_configuration():
    with pytest.raises(RuntimeError):
        recap.run({"LT_RECAP_SCHEDULER_ENABLED":"true"},connect=forbidden)
    with pytest.raises(RuntimeError):
        recap.run({"LT_RECAP_SCHEDULER_ENABLED":"true","LT_READY_WEEKLY_RECAPS":"true"},connect=forbidden)
    with pytest.raises(RuntimeError):
        notifications.run({"LT_NOTIFICATION_WORKER_ENABLED":"true"},connect=forbidden)
    with pytest.raises(RuntimeError):
        notifications.run({"LT_NOTIFICATION_WORKER_ENABLED":"true","LT_MODULES_DATABASE_DSN":"test","LT_MERCHANT_ANDROID_PUSH_ENABLED":"true"},connect=forbidden)

def test_web_worker_requires_both_flags():
    assert not notifications.web_worker_enabled({})
    assert not notifications.web_worker_enabled({"LT_NOTIFICATION_WORKER_ENABLED":"true"})
    assert notifications.web_worker_enabled({"LT_NOTIFICATION_WORKER_ENABLED":"true","LT_NOTIFICATION_WEB_LOOP_ENABLED":"true"})

def test_web_worker_bounded_batches_and_recovery():
    import asyncio
    config={"LT_NOTIFICATION_WORKER_ENABLED":"true","LT_NOTIFICATION_WEB_LOOP_ENABLED":"true"}
    calls,logs,delays=[],[],[]
    def run_once(config,*,limit,log):
        calls.append(limit)
        if len(calls)==1:raise RuntimeError("private provider payload")
        return {"status":"inbox_only","events":2,"inbox":2}
    async def sleep(seconds):
        delays.append(seconds)
        if len(delays)==2:raise asyncio.CancelledError()
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(notifications.web_worker_loop(config,log=lambda *a,**k:logs.append((a,k)),run_once=run_once,sleep=sleep))
    assert calls==[3,3] and delays==[60,60]
    assert logs[0][1]["outcome"]=="failed" and logs[0][1]["error_type"]=="RuntimeError"
    assert logs[1][1]["inbox"]==2
    assert "private provider payload" not in str(logs)

def test_web_worker_memory_pressure_skips_batch():
    import asyncio
    config={"LT_NOTIFICATION_WORKER_ENABLED":"true","LT_NOTIFICATION_WEB_LOOP_ENABLED":"true"}
    logs=[]
    async def sleep(seconds):raise asyncio.CancelledError()
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(notifications.web_worker_loop(config,log=lambda *a,**k:logs.append((a,k)),run_once=forbidden,sleep=sleep,paused=lambda:True))
    assert logs[0][1]["outcome"]=="memory_pressure_skip"


def test_no_delivery_preflight():
    from types import SimpleNamespace
    from backend.platform_notification_preflight import run_preflight
    calls=[]
    class Source:
        def table(self,name):
            calls.append(("table",name));return self
        def select(self,*args,**kwargs):
            assert kwargs=={"count":"exact","head":True};return self
        def eq(self,*args):return self
        def execute(self):return SimpleNamespace(count=1)
    class Sender:
        url="https://example.invalid/messages:send"
        def __init__(self,*args,**kwargs):pass
        def access_token(self):return "private-token"
        def post(self,url,**kwargs):
            assert kwargs["json"]["validate_only"] is True
            assert "token" not in kwargs["json"]["message"]
            assert kwargs["json"]["message"]["topic"]=="loyaltytree-phase4-diagnostic-no-delivery"
            return SimpleNamespace(status_code=200)
    config={"SUPABASE_URL":"https://test.supabase.co","SUPABASE_KEY":"private-key",
            "FIREBASE_SERVICE_ACCOUNT_JSON":'{"client_email":"fixture","private_key":"private-value","project_id":"fixture"}'}
    result=run_preflight(config,source_factory=lambda *_:Source(),sender_factory=Sender)
    assert result=={"source":"ok","firebase":"ok","android_owner_devices":1,"businesses":1,"firebase_http_status":200}
    assert "private" not in str(result)
    assert calls==[("table","owner_app_devices"),("table","businesses")]

def test_preflight_failure_redacts_credentials():
    from backend.platform_notification_preflight import run_preflight
    def bad(*a,**k):raise RuntimeError("secret")
    assert run_preflight({})=={"source":"not_configured","firebase":"not_configured"}
    result=run_preflight({"SUPABASE_URL":"fixture","SUPABASE_KEY":"fixture"},source_factory=bad)
    assert result["source"]=="failed" and result["source_error_type"]=="RuntimeError"
    assert "secret" not in str(result)
