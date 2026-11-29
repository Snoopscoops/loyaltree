"""Read-only adapter for existing menu_counter_orders. No production execution here.
Report period is based on creation date and current completed/payment status.
Missing refund ledger prevents reporting a verified net revenue figure.
"""
from decimal import Decimal, InvalidOperation
from datetime import timezone
from .menu_order_insights import parse_when

def centavos(value):
    try:
        amount=Decimal(str(value))*100
        if not amount.is_finite() or amount<0 or amount!=amount.to_integral_value():raise ValueError()
        return int(amount)
    except (InvalidOperation,ValueError,TypeError):raise ValueError("Invalid amount") from None

def map_order(row,business_id,refund_lookup,*,allow_unknown_revenue=False):
    if row.get("business_id")!=business_id:raise ValueError("Order outside scope")
    when=parse_when(row.get("created_at"))
    if when is None or not row.get("public_id"):raise ValueError("Order identity missing")
    lines=[]
    raw_items=row.get("items")
    if not isinstance(raw_items,list):raise ValueError("Order items unavailable")
    for item in raw_items:
        name=str(item.get("item_name") or item.get("name") or "").strip()
        product=str(item.get("item_public_id") or item.get("product_public_id") or item.get("item_id") or name)
        qty=item.get("quantity")
        if not name or not product or type(qty) is not int or qty<=0:raise ValueError("Invalid order line")
        lines.append(dict(product_id=product,name=name,quantity=qty))
    confirmed=row.get("payment_status")=="paid" and row.get("payment_method")=="cash"
    refund=refund_lookup(row) if confirmed else 0
    if confirmed and refund is None and not allow_unknown_revenue:raise ValueError("Confirmed refund data unavailable")
    return dict(id=row["public_id"],business_id=business_id,branch_id=str(row.get("branch_public_id") or ""),
        at=when,status=row.get("status"),linked_customer_id=row.get("member_customer_public_id"),
        payment_method=row.get("payment_method"),payment_confirmed=confirmed,
        total_centavos=centavos(row.get("total")) if confirmed else 0,
        refunded_centavos=refund,lines=lines)

def build_order_source(db,*,refund_lookup,recipient_lookup,max_rows=20000,page_size=500,allow_unknown_revenue=False):
    if not 1<=page_size<=1000 or not page_size<=max_rows<=100000:raise ValueError("Invalid bounds")
    def source(business_id,branch_key,start,end):
        rows=[];offset=0
        while True:
            q=(db.table("menu_counter_orders").select("*").eq("business_id",business_id)
               .eq("status","completed").gte("created_at",start.astimezone(timezone.utc).isoformat())
               .lt("created_at",end.astimezone(timezone.utc).isoformat()))
            if branch_key:q=q.eq("branch_public_id",branch_key)
            page=q.order("created_at").order("public_id").range(offset,offset+page_size-1).execute().data
            if not isinstance(page,list):raise ValueError("Order source unavailable")
            rows.extend(page)
            if len(rows)>max_rows:raise ValueError("Source limit exceeded")
            if len(page)<page_size:break
            offset+=page_size
        mapped=[map_order(row,business_id,refund_lookup,allow_unknown_revenue=allow_unknown_revenue) for row in rows]
        if branch_key and any(r["branch_id"]!=branch_key for r in mapped):raise ValueError("Branch scope mismatch")
        if len({r["id"] for r in mapped})!=len(mapped):raise ValueError("Duplicate source rows")
        return dict(snapshot_complete=True,orders=mapped,enrollments=None,redemptions=None,
            authorized_recipients=recipient_lookup(business_id,branch_key))
    return source
