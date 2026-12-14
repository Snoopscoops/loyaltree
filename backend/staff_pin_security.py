"""Staff credential primitives and compatibility adapters for staged rollout."""
import hashlib
import hmac
import re
import os
from types import SimpleNamespace
from fastapi import HTTPException

try:
    from . import password_security
except ImportError:
    import password_security

PREFIX = "staff-v1:"
_PIN = re.compile(r"[0-9]{4,8}\Z")


def _material(pin, pepper):
    if not isinstance(pepper, bytes) or len(pepper) < 32:
        raise ValueError("Staff PIN pepper must contain at least 32 secret bytes")
    if not isinstance(pin, str) or not _PIN.fullmatch(pin):
        raise ValueError("Invalid staff PIN format")
    return hmac.new(pepper, b"loyaltree:staff-pin:v1:" + pin.encode("ascii"),
                    hashlib.sha256).hexdigest()


def hash_staff_pin(pin, pepper):
    """Preserve leading zeroes; reuse bounded, salted owner password KDF."""
    return PREFIX + password_security.hash_owner_password_sync(_material(pin, pepper))


def verify_staff_pin(pin, stored, pepper):
    """Only accept our versioned format; never fall back to readable PINs."""
    if not isinstance(stored, str) or not stored.startswith(PREFIX):
        return False
    envelope = stored[len(PREFIX):]
    if not envelope.startswith(password_security.ALGORITHM + "$"):
        return False
    if not isinstance(pin, str) or not _PIN.fullmatch(pin):
        return False
    return password_security.verify_owner_password(_material(pin, pepper), envelope)


def select_verified_staff(rows, pin, pepper, *, business_id, staff_id=None):
    """Select exactly one active, authorized identity; ambiguity fails closed.

    Callers must obtain business_id and any staff_id from validated session
    scope, not from unchecked client input. A route-level attempt limit is
    required before any lookup or KDF. Use bounded candidate sets only.
    """
    matches = []
    for row in rows:
        if row.get("business_id") != business_id or row.get("is_active") is not True:
            continue
        if staff_id is not None and row.get("id") != staff_id:
            continue
        if row.get("role") not in {"cashier", "manager"}:
            continue
        if verify_staff_pin(pin, row.get("pin_hash"), pepper):
            matches.append(row)
            if len(matches) > 1:
                return None
    return matches[0] if matches else None


class StaffPinConfigurationError(password_security.PasswordWorkBusy):
    """Missing or invalid server secret; never count as a bad PIN."""


def configured_pepper():
    raw = os.environ.get("LT_STAFF_PIN_PEPPER", "")
    try:
        pepper = bytes.fromhex(raw)
        if len(pepper) != 32:
            raise ValueError
    except ValueError as exc:
        raise StaffPinConfigurationError("Staff authentication temporarily unavailable") from exc
    return pepper


def _active_staff(row):
    return isinstance(row, dict) and row.get("is_active") is True and row.get("role") in {"cashier", "manager"}


def verify_staged_credential(row, pin, *, allow_legacy=False):
    """A versioned hash is authoritative. Never downgrade on bad hash/secret.

    Legacy compatibility is deliberately opt-in and must be removed after the
    remaining migration and client rollout are approved. No credential is logged.
    """
    if not _active_staff(row) or not isinstance(pin, str) or not _PIN.fullmatch(pin):
        return False
    stored = row.get("pin_hash")
    if isinstance(stored, str) and stored.startswith(PREFIX):
        return verify_staff_pin(pin, stored, configured_pepper())
    if not allow_legacy:
        return False
    legacy = row.get("pin")
    return isinstance(legacy, str) and bool(_PIN.fullmatch(legacy)) and hmac.compare_digest(legacy, pin)


def _rows(query):
    rows = getattr(query.limit(21).execute(), "data", None)
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise HTTPException(503, "Staff authentication temporarily unavailable")
    if len(rows) >= 21:
        raise HTTPException(409, "Multiple staff accounts need owner review")
    return rows


def lookup_email_staff(query, email, pin, *, business_id=None, allow_legacy=False):
    """Bound the lookup; exact email and optional business scope are mandatory."""
    normalized = str(email or "").strip().lower()
    if not normalized:
        return None
    escaped = normalized.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_").replace("*", "\\*")
    if business_id is not None:
        query = query.eq("business_id", business_id)
    candidates = _rows(query.ilike("email", escaped))
    matches = [r for r in candidates
               if str(r.get("email") or "").strip().lower() == normalized
               and (business_id is None or r.get("business_id") == business_id)
               and verify_staged_credential(r, pin, allow_legacy=allow_legacy)]
    if len(matches) > 1:
        raise HTTPException(409, "Multiple accounts match. Please ask the owner to review staff access.")
    return matches[0] if matches else None


def lookup_legacy_pin(db, business_id, pin):
    """Temporary adapter for older clients without signed staff sessions.

    Keep legacy data until a secure indexed lookup or session-only transition
    has been tested with all clients. Reject ambiguous identities rather than
    selecting the first row. Never use this adapter after legacy PIN removal.
    """
    if business_id is None or not isinstance(pin, str) or not _PIN.fullmatch(pin):
        return SimpleNamespace(data=[])
    reserve_attempt(db, "legacy_pin", business_id)
    candidates = _rows(db.table("staff").select("*").eq("business_id", business_id).eq("pin", pin))
    candidates = [r for r in candidates if r.get("business_id") == business_id and _active_staff(r)]
    if len(candidates) > 1:
        raise HTTPException(409, "Please sign in as the staff member before continuing.")
    matches = [r for r in candidates if verify_staged_credential(r, pin, allow_legacy=True)]
    return SimpleNamespace(data=matches)


def credential_fields(pin, *, previous_hash=None):
    """Dual-write only during an explicitly configured compatibility release.

    Legacy field is retained until old clients and all transaction routes are
    migrated. If a hash already exists, missing configuration must fail closed.
    """
    if not isinstance(pin, str) or not _PIN.fullmatch(pin):
        raise HTTPException(400, "Choose a 4 to 8 digit PIN")
    if os.environ.get("LT_STAFF_PIN_PEPPER") or (isinstance(previous_hash, str) and previous_hash.startswith(PREFIX)):
        return {"pin": pin, "pin_hash": hash_staff_pin(pin, configured_pepper())}
    return {"pin": pin}


def resolve_staff_session(db, public_id, claims):
    """Refresh the current staff identity and revoke changed credentials.

    No token PIN or password hash is returned. Old pre-migration tokens have
    version zero and remain usable until the staff account is changed.
    """
    role = claims.get("role")
    staff_id = claims.get("staff_id")
    if role not in {"cashier", "manager"} or type(staff_id) is not int or staff_id <= 0:
        raise HTTPException(401, "Staff session is invalid")
    try:
        response = (db.table("staff")
                    .select("id,business_id,role,is_active,branch_id,name,auth_version,businesses(public_id,status)")
                    .eq("id", staff_id).limit(2).execute())
        rows = getattr(response, "data", None)
    except Exception as exc:
        raise HTTPException(503, "Staff authentication temporarily unavailable") from exc
    if not isinstance(rows, list):
        raise HTTPException(503, "Staff authentication temporarily unavailable")
    if len(rows) != 1 or not isinstance(rows[0], dict):
        raise HTTPException(401, "Staff access has changed. Please sign in again")
    row = rows[0]
    business = row.get("businesses")
    version = claims.get("staff_auth_version", 0)
    if (not _active_staff(row) or row.get("id") != staff_id or row.get("role") != role
            or not isinstance(business, dict) or business.get("public_id") != public_id
            or str(business.get("status") or "").upper() != "ACTIVE"
            or type(version) is not int or version < 0
            or row.get("auth_version", 0) != version):
        raise HTTPException(401, "Staff access has changed. Please sign in again")
    return {**claims, "business_id": row["business_id"], "branch_id": row.get("branch_id"),
            "name": row.get("name") or claims.get("name", "")}


def reserve_attempt(db, scope, identity):
    """Database-backed, atomic reservation before any staff credential check.

    The staged rollout flag is disabled until the migration and server secret
    have been approved. Once enabled, an unavailable limiter fails closed.
    All attempts count; a successful attempt cannot reset a concurrent limit.
    """
    if os.environ.get("LT_STAFF_DURABLE_LIMITS") != "1":
        return
    if scope not in {"staff_email", "legacy_pin", "manager_void"}:
        raise HTTPException(503, "Staff authentication temporarily unavailable")
    identity = str(identity or "").strip().lower()[:320]
    if not identity:
        raise HTTPException(400, "Staff identity required")
    try:
        key = hmac.new(configured_pepper(),
                       ("loyaltree:staff-limit:v1:" + scope + ":" + identity).encode("utf-8"),
                       hashlib.sha256).hexdigest()
        result = db.rpc("lt_reserve_staff_auth_attempt_v1",
                        {"p_scope": scope, "p_key": key}).execute().data
        if type(result) is not int or not 0 <= result <= 900:
            raise ValueError("Invalid attempt reservation")
    except Exception as exc:
        raise HTTPException(503, "Staff authentication temporarily unavailable",
                            headers={"Retry-After": "1"}) from exc
    if result:
        raise HTTPException(429, "Too many attempts. Please wait and try again.",
                            headers={"Retry-After": str(result)})
