import pytest
from backend.weekly_recap_source import map_order,centavos

def test_map_verified_cash():
    row=dict(business_id=1,public_id="order-1",created_at="2026-11-25T02:00:00Z",status="completed",
        payment_method="cash",payment_status="paid",total="123.45",branch_public_id="a",
        items=[dict(item_name="Latte",quantity=2)],member_customer_public_id="customer")
    result=map_order(row,1,lambda r:345)
    assert result["total_centavos"]==12345 and result["refunded_centavos"]==345
    assert result["branch_id"]=="a" and result["lines"][0]["quantity"]==2
    with pytest.raises(ValueError):map_order(row,1,lambda r:None)
    with pytest.raises(ValueError):map_order(row,2,lambda r:0)
    test=map_order(dict(row,payment_method="qrph",payment_status="paid_test"),1,lambda r:None)
    assert not test["payment_confirmed"] and test["total_centavos"]==0

@pytest.mark.parametrize("value",["1.234","NaN","Infinity",-1,None])
def test_invalid_amount(value):
    with pytest.raises(ValueError):centavos(value)
