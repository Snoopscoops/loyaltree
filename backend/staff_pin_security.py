"""Staff credential primitives for staged rollout; not wired to live routes."""
import hashlib
import hmac
import re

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
