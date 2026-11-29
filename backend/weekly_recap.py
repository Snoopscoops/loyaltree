"""Pure weekly report calculations. Caller supplies complete tenant-scoped data.
Amounts are integer centavos; no unverified online payments count as revenue.
None means source unavailable, not zero. No raw customer identifiers in output.
"""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, time
from zoneinfo import ZoneInfo

MANILA=ZoneInfo("Asia/Manila")

def previous_week(now):
    if now.tzinfo is None: raise ValueError("Timezone required")
    local=now.astimezone(MANILA)
    saturday=local.date()-timedelta(days=(local.weekday()-5)%7)
    end=datetime.combine(saturday,time.min,MANILA)
    return end-timedelta(days=7),end

def comparison(current, previous):
    if current is None or previous is None:
        return {"change":None,"percent":None,"status":"unavailable"}
    return {"change":current-previous,"percent":round((current-previous)*100/previous,1) if previous else None,
            "status":"ok" if previous else "no_baseline"}

def summarize(*, business_id, branch_id, start, end, orders, enrollments=None, redemptions=None):
    if start.tzinfo is None or end.tzinfo is None or end<=start:
        raise ValueError("Invalid report interval")
    def scoped(row):
        stamp=row["at"]
        return (row["business_id"]==business_id and
                (branch_id is None or row.get("branch_id")==branch_id) and
                start<=stamp<end)
    def event_count(rows):
        return None if rows is None else len({row["id"] for row in rows if scoped(row)})
    result={"business_id":business_id,"branch_id":branch_id,"start":start.isoformat(),"end_exclusive":end.isoformat(),
            "currency":"PHP","revenue_basis":"confirmed cash, net of recorded refunds",
            "enrollments":event_count(enrollments),"redemptions":event_count(redemptions)}
    if orders is None:
        return dict(result,completed_orders=None,revenue_centavos=None,daily_revenue=None,top_products=None,
                    linked_buyers=None,repeat_buyers=None,average_order_centavos=None)
    seen=set(); buyers=Counter(); products=defaultdict(int); completed=0; revenue=0; paid=0; revenue_unknown=False
    daily={(start.astimezone(MANILA).date()+timedelta(days=i)).isoformat():0
           for i in range((end.astimezone(MANILA).date()-start.astimezone(MANILA).date()).days)}
    for order in orders:
        if not scoped(order) or order.get("status")!="completed": continue
        oid=order["id"]
        if oid in seen: raise ValueError("Duplicate order in report source")
        seen.add(oid);completed+=1
        customer=order.get("linked_customer_id")
        if customer: buyers[customer]+=1
        for line in order.get("lines",[]):
            qty=line["quantity"]
            if type(qty) is not int or qty<0: raise ValueError("Invalid quantity")
            products[(str(line["product_id"]),str(line["name"]))]+=qty
        if order.get("payment_method")!="cash" or order.get("payment_confirmed") is not True: continue
        amount,refund=order["total_centavos"],order.get("refunded_centavos",0)
        if refund is None:
            revenue_unknown=True
            continue
        if type(amount) is not int or type(refund) is not int or not 0<=refund<=amount:
            raise ValueError("Invalid cash amount")
        net=amount-refund
        revenue+=net;paid+=1
        daily[order["at"].astimezone(MANILA).date().isoformat()]+=net
    ranked=sorted(products.items(),key=lambda p:(-p[1],p[0]))[:10]
    return dict(result,completed_orders=completed,revenue_centavos=None if revenue_unknown else revenue,
        daily_revenue=None if revenue_unknown else daily,top_products=[{"product_id":key[0],"name":key[1],"quantity":qty} for key,qty in ranked],
        linked_buyers=len(buyers),repeat_buyers=sum(v>1 for v in buyers.values()),
        average_order_centavos=(revenue+paid//2)//paid if paid and not revenue_unknown else None)
