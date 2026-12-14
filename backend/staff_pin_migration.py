"""Offline staff PIN migration. Never run in production without explicit approval.

Dry-run is default and queries aggregate counts only. Apply reads credentials
only inside the approved server-side process, never through an HTTP API or
console. No raw credential, secret, hash, ID or exception is printed.
"""
import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import staff_pin_security as security


def prepare_fields(row, pepper):
    staff_id, business_id, pin, old_hash, old_lookup = row
    if not isinstance(pin, str) or not security._PIN.fullmatch(pin):
        raise ValueError("Invalid legacy credential")
    lookup = security.pin_lookup_digest(pin, business_id, pepper)
    if isinstance(old_hash, str) and old_hash.startswith(security.PREFIX):
        if not security.verify_staff_pin(pin, old_hash, pepper):
            raise ValueError("Existing hash mismatch")
        digest = old_hash
    else:
        digest = security.hash_staff_pin(pin, pepper)
    if not security.verify_staff_pin(pin, digest, pepper):
        raise ValueError("Hash verification failed")
    return digest, lookup


def migrate(conn, *, apply=False, pepper=None):
    report = {"total":0,"already_prepared":0,"prepared":0,"blocked":0}
    if not apply:
        with conn, conn.cursor() as cur:
            cur.execute("""SELECT count(*),
               count(*) FILTER(WHERE pin_hash LIKE 'staff-v1:%' AND pin_lookup IS NOT NULL),
               count(*) FILTER(WHERE pin IS NULL OR pin !~ '^[0-9]{4,8}$' OR business_id IS NULL)
               FROM public.staff""")
            report["total"],report["already_prepared"],report["blocked"] = cur.fetchone()
        return report
    # Each row is locked and updated in a small transaction. Concurrent PIN
    # resets serialize with migration; a later reset uses the dual-write path.
    last_id = 0
    while True:
        with conn, conn.cursor() as cur:
            cur.execute("""SELECT id,business_id,pin,pin_hash,pin_lookup FROM public.staff
                          WHERE id>%s ORDER BY id LIMIT 1 FOR UPDATE""", (last_id,))
            row = cur.fetchone()
            if row is None:
                break
            last_id = row[0]
            report["total"] += 1
            try:
                digest, lookup = prepare_fields(row, pepper)
            except (ValueError, security.password_security.PasswordWorkBusy):
                report["blocked"] += 1
                continue
            if digest == row[3] and lookup == row[4]:
                report["already_prepared"] += 1
                continue
            cur.execute("UPDATE public.staff SET pin_hash=%s,pin_lookup=%s WHERE id=%s",
                        (digest,lookup,last_id))
            if cur.rowcount != 1:
                raise RuntimeError("Migration update failed")
            report["prepared"] += 1
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.apply and os.environ.get("LT_APPROVED_STAFF_PIN_MIGRATION") != "YES":
        print("Migration not authorized.", file=sys.stderr)
        return 2
    try:
        import psycopg2
        dsn = os.environ["LT_STAFF_MIGRATION_DSN"]
        pepper = security.configured_pepper() if args.apply else None
        conn = psycopg2.connect(dsn, connect_timeout=5,
                               options="-c statement_timeout=15000 -c lock_timeout=5000")
        try:
            if not args.apply:
                conn.set_session(readonly=True)
            report = migrate(conn, apply=args.apply, pepper=pepper)
        finally:
            conn.close()
        print(json.dumps(report))
        return 1 if report["blocked"] else 0
    except Exception:
        print("Migration stopped. Review authorized server diagnostics without logging credentials.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
