from datetime import datetime
from zoneinfo import ZoneInfo
from decimal import Decimal
import pytest
from backend.campaign_coupon_policy import campaign_window, normalize_window, campaign_discount, menu_campaign_coupons

PHT = ZoneInfo("Asia/Manila")
def at(day,hour,minute=0):
    return datetime(2026,12,day,hour,minute,tzinfo=PHT)
def window(mode="daily",start="14:00",end="17:00",**kw):
    return dict(mode=mode,start_time=start,end_time=end,**kw)
def state(now,w=None,start="2026-12-10",end="2026-12-12"):
    return campaign_window(start,end,w,now=now)

def test_date_only_unchanged():
    assert state(at(9,23,59))=="upcoming"
    assert state(at(10,0))=="available"
    assert state(at(12,23,59))=="available"
    assert state(at(13,0))=="expired"

def test_daily_exact_boundaries():
    w=window()
    assert state(at(10,13,59),w)=="upcoming"
    assert state(at(10,14),w)=="available"
    assert state(at(10,16,59),w)=="available"
    assert state(at(10,17),w)=="outside_hours"
    assert state(at(12,17),w)=="expired"

def test_weekly_and_overnight():
    w=window("weekly","22:00","05:00",weekdays=[3])
    assert state(at(10,22),w)=="available" # Thursday
    assert state(at(11,4,59),w)=="available"
    assert state(at(11,5),w)=="outside_hours"
    assert state(at(11,22),w)=="outside_hours"
    assert state(at(13,4,59),window("daily","22:00","05:00"))=="available"
    assert state(at(13,5),window("daily","22:00","05:00"))=="expired"

def test_one_time_multiday():
    w=window("once")
    assert state(at(10,13,59),w)=="upcoming"
    assert state(at(11,3),w)=="available"
    assert state(at(12,17),w)=="expired"

def test_bad_windows_fail_closed():
    for bad in [window(start="24:00"),window(start="17:00"),window("weekly",weekdays=[]),window("weekly",weekdays=[True]),{"mode":"unknown"}]:
        with pytest.raises(ValueError):
            normalize_window(bad)
        assert state(at(10,15),bad)=="invalid"

def test_discount_policy():
    issue=dict(reward_type="percent_discount",reward_value=30,min_redemption_spend=100)
    assert campaign_discount(issue,"200.00")==dict(gross=Decimal("200.00"),discount=Decimal("60.00"),total=Decimal("140.00"))
    with pytest.raises(ValueError):campaign_discount(issue,"99.99")
    with pytest.raises(ValueError):campaign_discount({**issue,"applicable_product_text":"latte"},"200")
    assert campaign_discount({**issue,"applicable_product_text":"latte"},"200",scoped_amount="100")["discount"]==Decimal("30.00")
    assert campaign_discount({"reward_type":"fixed_discount","reward_value":500},"200")["total"]==0
    with pytest.raises(ValueError):campaign_discount({**issue,"reward_type":"buy_one_take_one"},"200")
    with pytest.raises(ValueError):campaign_discount({**issue,"reward_value":101},"200")

def test_menu_projection_scoped_and_read_only():
    from types import SimpleNamespace
    queries=[]
    class Query:
        def __init__(self,name): self.name=name; self.filters={}
        def select(self,*a): return self
        def eq(self,k,v): self.filters[k]=v;return self
        def gte(self,*a):return self
        def order(self,*a):return self
        def limit(self,*a):return self
        def in_(self,*a):return self
        def execute(self):
            assert self.filters["business_id"]==10 and self.filters["customer_id"]==20
            queries.append(self.name)
            if self.name=="campaign_coupon_issues":
                return SimpleNamespace(data=[dict(coupon_public_id="c1",starts_at="2026-12-10",expires_at="2026-12-12",redemption_window=window())])
            return SimpleNamespace(data=[dict(public_id="c1",reward_text="Happy hour")])
    class DB:
        def table(self,name):return Query(name)
    result=menu_campaign_coupons(DB(),10,20,now=at(10,13))
    assert len(result)==1 and not result[0]["available"] and not result[0]["selectable"]
    assert menu_campaign_coupons(DB(),10,20,now=at(10,14))[0]["available"]
    assert not menu_campaign_coupons(DB(),10,20,now=at(10,14))[0]["selectable"]
    assert queries==["campaign_coupon_issues","coupons"]*3


def test_optional_hours_and_selected_days():
    assert state(at(10,0), {"mode":"once","full_day":True})=="available"
    assert state(at(12,23,59), {"mode":"once","full_day":True})=="available"
    assert state(at(13,0), {"mode":"once","full_day":True})=="expired"
    assert state(at(10,0), {"mode":"daily","full_day":True})=="available"
    w={"mode":"weekly","full_day":True,"weekdays":[3]}
    assert state(at(10,23,59),w)=="available"
    assert state(at(11,0),w)=="outside_hours"
