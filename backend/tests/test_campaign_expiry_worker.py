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


def test_daily_worker_disabled_and_bounded(monkeypatch):
    from backend.campaign_expiry_worker import daily_tick
    monkeypatch.delenv("LT_CAMPAIGN_DAILY_ENABLED",raising=False)
    assert daily_tick(None,None)=={"outcome":"disabled","cursor":0}
    monkeypatch.setenv("LT_CAMPAIGN_DAILY_ENABLED","true")
    events=[]
    class Query:
        def select(self,*a): return self
        def in_(self,*a): return self
        def eq(self,*a): return self
        def gt(self,*a):
            assert a==("id",5)
            return self
        def order(self,*a): return self
        def limit(self,n):
            assert n==20
            return self
        def execute(self): return SimpleNamespace(data=[{"id":6}])
    class DB:
        def table(self,name):
            assert name=="campaigns"
            return Query()
        def rpc(self,name,payload):
            assert name=="campaign_issue_daily_batch"
            assert payload=={"p_campaign_id":6,"p_limit":200}
            return SimpleNamespace(execute=lambda:SimpleNamespace(data={"issued":2,"wallet_queued":2}))
    assert daily_tick(DB(),lambda *a,**k:events.append((a,k)),batch_size=500,max_campaigns=50,after_id=5)=={"outcome":"ok","issued":2,"queued":2,"failed":0,"cursor":6}
    assert events[-1][0]==("campaign_daily_tick","info")
