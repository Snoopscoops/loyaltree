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
