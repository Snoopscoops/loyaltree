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
