"""Pure calculation for category-scoped menu earning.

Only use persisted, server-priced line snapshots. An absent selection preserves
legacy earning; an explicit empty selection earns nothing. Missing category
snapshots never qualify under restricted policies.
"""
from decimal import Decimal, InvalidOperation

CENT = Decimal("0.01")


def eligible_spend(lines, total, category_ids=None):
    """Return eligible spend in pesos, capped by the settled order total."""
    def money(value):
        try:
            number = Decimal(str(value))
            if number.is_finite() and 0 <= number <= Decimal("1000000000") and number == number.quantize(CENT):
                return number
        except (InvalidOperation, TypeError, ValueError):
            pass
        raise ValueError("Invalid settled money amount")

    cap = money(total)
    if category_ids is None:
        return cap
    if not isinstance(category_ids, (list, tuple)) or any(
        not isinstance(value, str) or not value.strip() for value in category_ids
    ):
        raise ValueError("Invalid eligible category selection")
    allowed = set(category_ids)
    if not allowed:
        return Decimal("0.00")
    if not isinstance(lines, list):
        raise ValueError("Missing canonical order lines")
    result = Decimal("0.00")
    for line in lines:
        if not isinstance(line, dict):
            raise ValueError("Invalid canonical order line")
        category = line.get("category_public_id")
        if isinstance(category, str) and category in allowed:
            result += money(line.get("line_total"))
    return min(cap, result)
