"""Run on disposable database after restricted-source draft schema."""
import os
import pytest
import psycopg2
from backend.platform_notification_source import build_restricted_source
from backend.platform_merchant_push import build_merchant_device_resolver

def test_restricted_notification_source():
    dsn=os.environ.get("LT_DISPOSABLE_SUPPORT_DSN")
    if not dsn:pytest.skip("Disposable DB only")
    def source_connect(dsn,**kw):
        return psycopg2.connect(dsn,user="lt_notification_source_runtime",**kw)
    lookup=build_restricted_source(source_connect,dsn)
    assert lookup(995001)==[dict(id=1,business_id=995001,role="owner",platform="android",token="fixture-token",public_id="fixture-owner")]
    assert lookup(995002)==[]
    with pytest.raises(RuntimeError,match="Unexpected notification source identity"):
        build_restricted_source(psycopg2.connect,dsn)(995001)
    conn=source_connect(dsn)
    try:
        with conn,conn.cursor() as cur:
            cur.execute("SELECT id FROM public.owner_app_devices ORDER BY id")
            assert cur.fetchall()==[(1,)]
            cur.execute("SELECT id FROM public.businesses ORDER BY id")
            assert cur.fetchall()==[(995001,)]
        for query in ("SELECT unrelated_private FROM public.owner_app_devices","UPDATE public.owner_app_devices SET token='bad' WHERE id=1","SELECT id FROM public.lt_notification_events"):
            with pytest.raises(psycopg2.errors.InsufficientPrivilege):
                with conn,conn.cursor() as cur:cur.execute(query)
    finally:conn.close()
