"""Offline, approval-gated final staff PIN cleanup. No HTTP endpoint.

Run only after hash-only backend rollout, verified backfill, backup/recovery
review and coordinated maintenance. This operation cannot restore old PINs.
"""
import json
import os
import sys
try:
    from . import staff_pin_security as security
except ImportError:
    import staff_pin_security as security


def cutover(conn, pepper):
    """Verify every remaining readable PIN before clearing any in one transaction."""
    with conn, conn.cursor() as cur:
        cur.execute("LOCK TABLE public.staff IN SHARE ROW EXCLUSIVE MODE")
        cur.execute("SELECT id,business_id,pin,pin_hash,pin_lookup FROM public.staff ORDER BY id")
        rows = cur.fetchall()
        for _, business_id, pin, digest, lookup in rows:
            if (type(business_id) is not int or business_id <= 0 or
                    not isinstance(digest, str) or not digest.startswith(security.PREFIX) or
                    security.password_security._parts(digest[len(security.PREFIX):]) is None or
                    not isinstance(lookup, str) or not security.re.fullmatch(r"[0-9a-f]{64}", lookup)):
                raise ValueError("Incomplete hash migration")
            if pin is not None:
                expected = security.pin_lookup_digest(pin, business_id, pepper)
                if not security.hmac.compare_digest(lookup, expected) or not security.verify_staff_pin(pin, digest, pepper):
                    raise ValueError("Credential verification failed")
        cur.execute("UPDATE public.staff SET pin=NULL WHERE pin IS NOT NULL")
        cleared = cur.rowcount
        cur.execute("ALTER TABLE public.staff DROP CONSTRAINT IF EXISTS lt_staff_hash_only_guard")
        cur.execute("""ALTER TABLE public.staff
          ADD CONSTRAINT lt_staff_hash_only_guard CHECK (
            pin IS NULL AND business_id IS NOT NULL AND
            pin_hash IS NOT NULL AND pin_hash LIKE 'staff-v1:pbkdf2_sha256$%' AND
            pin_lookup IS NOT NULL AND pin_lookup ~ '^[0-9a-f]{64}$'
          )""")
    return {"total":len(rows),"cleared":cleared}


def main():
    if (os.environ.get("LT_APPROVED_STAFF_PIN_CUTOVER") != "YES"
            or os.environ.get("LT_STAFF_HASH_ONLY") != "1"
            or os.environ.get("LT_STAFF_DURABLE_LIMITS") != "1"):
        print("Hash-only cutover not authorized or configured.", file=sys.stderr)
        return 2
    try:
        import psycopg2
        pepper = security.configured_pepper()
        conn = psycopg2.connect(os.environ["LT_STAFF_MIGRATION_DSN"],connect_timeout=5,
                               options="-c statement_timeout=30000 -c lock_timeout=5000")
        try:
            report = cutover(conn, pepper)
        finally:
            conn.close()
        print(json.dumps(report))
        return 0
    except Exception:
        print("Cutover stopped. Review authorized diagnostics without logging credentials.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
