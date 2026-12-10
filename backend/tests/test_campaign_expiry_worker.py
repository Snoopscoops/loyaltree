from types import SimpleNamespace
from backend.campaign_expiry_worker import tick

def test_disabled_no_database_access(monkeypatch):
    monkeypatch.delenv("LT_CAMPAIGN_EXPIRY_ENABLED",raising=False)
    assert tick(None,None)=={"outcome":"disabled"}

def test_bounded_heartbeat_and_failure(monkeypatch):
    monkeypatch.setenv("LT_CAMPAIGN_EXPIRY_ENABLED","true")
    events=[]
    class DB:
        def rpc(self,name,payload):
            assert name=="campaign_expire_coupon_batch"
            assert payload=={"p_limit":200}
            return SimpleNamespace(execute=lambda:SimpleNamespace(data={"expired":2,"skipped":1,"wallet_queued":1}))
    assert tick(DB(),lambda *a,**k:events.append((a,k)),batch_size=500)=={"outcome":"ok","expired":2,"skipped":1,"queued":1}
    assert events[-1][0]==("campaign_expiry_tick","info")
    assert tick(None,lambda *a,**k:events.append((a,k)))["outcome"]=="failed"
    assert events[-1][0]==("campaign_expiry_tick","warning")
