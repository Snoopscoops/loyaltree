"""Dedicated read-only Postgres source for merchant Android devices.
Never use the application's general Supabase service key or queue DSN here.
"""
def build_restricted_source(connect, dsn):
    def lookup(business):
        conn=connect(dsn,connect_timeout=5,sslmode="verify-full",options="-c statement_timeout=5000 -c default_transaction_read_only=on")
        try:
            with conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT current_user, session_user")
                    if cur.fetchone()!=("lt_notification_source_runtime","lt_notification_source_runtime"):
                        raise RuntimeError("Unexpected notification source identity")
                    cur.execute("""SELECT d.id,d.business_id,d.role,d.platform,d.token,b.public_id
                        FROM public.owner_app_devices d JOIN public.businesses b ON b.id=d.business_id
                        WHERE d.business_id=%s AND d.role='owner' AND d.platform='android'
                        AND d.alerts_on IS TRUE AND d.token IS NOT NULL AND d.token<>''
                        ORDER BY d.id LIMIT 200""",(business,))
                    return [dict(zip(("id","business_id","role","platform","token","public_id"),row)) for row in cur.fetchall()]
        finally:
            conn.close()
    return lookup
