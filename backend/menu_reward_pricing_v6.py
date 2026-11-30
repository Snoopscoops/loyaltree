"""Server-priced checkout rewards. Never infer pesos from a free-text reward title.

All amounts are PHP cents. One configured reward per order; scope is either the
whole cart or a union of explicitly selected product/category public IDs.
Purchased lines retain their identity, quantity and options for stock tracking.
"""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from copy import deepcopy
from fastapi import HTTPException

CENT = Decimal('0.01')
MODES = {'free_item', 'fixed_discount', 'percentage_discount'}
KINDS = {'stamp_reward', 'points_prize'}
RULE_TABLE = 'menu_checkout_reward_rules_v6'


def money(value):
    try:
        v = Decimal(str(value))
        if v.is_finite() and 0 <= v <= Decimal('1000000000') and v == v.quantize(CENT):
            return v.quantize(CENT)
    except (InvalidOperation, TypeError, ValueError):
        pass
    raise HTTPException(422, 'Invalid money amount.')


def _ids(values):
    if not isinstance(values, list) or len(values) > 250 or any(
            not isinstance(v, str) or not v.strip() or len(v) > 100 for v in values):
        raise HTTPException(422, 'Invalid menu selection.')
    return sorted(set(values))


def validate_rule(payload, catalog):
    if not isinstance(payload, dict):
        raise HTTPException(422, 'Invalid reward rule.')
    mode = payload.get('mode')
    if mode == 'manual':
        return {'mode': 'manual', 'value': 0, 'scope': 'all', 'item_ids': [], 'category_ids': []}
    if mode not in MODES:
        raise HTTPException(422, 'Choose a reward type.')
    scope = payload.get('scope')
    items = _ids(payload.get('item_ids', []))
    cats = _ids(payload.get('category_ids', []))
    if scope not in ('all', 'selected') or (scope == 'all' and (items or cats)) or (scope == 'selected' and not (items or cats)):
        raise HTTPException(422, 'Select all items or at least one specific item/category.')
    allowed_items = {str(i['public_id']) for i in catalog.get('items', []) if i.get('public_id') and i.get('is_active') is not False}
    allowed_cats = {str(c['public_id']) for c in catalog.get('categories', []) if c.get('public_id') and c.get('is_active') is not False}
    if not set(items) <= allowed_items or not set(cats) <= allowed_cats:
        raise HTTPException(409, 'Some selected menu items no longer exist. Refresh the menu.')
    val = money(payload.get('value', 0)) if mode != 'free_item' else Decimal(0)
    if mode != 'free_item' and val <= 0:
        raise HTTPException(422, 'Enter a positive reward amount.')
    if mode == 'percentage_discount' and val > 100:
        raise HTTPException(422, 'Percentage must not exceed 100.')
    return {'mode': mode, 'value': float(val), 'scope': scope, 'item_ids': items, 'category_ids': cats}


def rule_for(db, business_id, program_id, kind, reward_id):
    if not program_id or kind not in KINDS:
        return None
    try:
        result = db.table(RULE_TABLE).select('mode,value,scope,item_ids,category_ids').eq('business_id', business_id).eq('program_id', program_id).eq('kind', kind).eq('reward_id', reward_id).limit(1).execute()
    except Exception as exc:
        raise HTTPException(503, 'Checkout reward configuration unavailable. Refresh before taking payment.') from exc
    rows = result.data or []
    return rows[0] if rows else None


def price_reward(lines, total, rule, catalog):
    """Return immutable net line snapshots plus exact gross, discount and net totals.

    Free item = one cheapest qualifying purchased unit (including selected
    modifiers). Fixed/percent benefits apply only to eligible spend. Discounts
    are allocated by stable cart line order, so retries yield identical amounts.
    """
    gross = money(total)
    if not isinstance(lines, list) or not lines or len(lines) > 40:
        raise HTTPException(422, 'Invalid order items.')
    output = deepcopy(lines)
    amounts = []
    eligible = []
    categories = {str(i.get('public_id')): str(i.get('category_public_id') or '') for i in catalog.get('items', []) if i.get('public_id')}
    item_ids = set((rule or {}).get('item_ids') or [])
    category_ids = set((rule or {}).get('category_ids') or [])
    mode = (rule or {}).get('mode', 'manual')
    scope = (rule or {}).get('scope', 'all')
    if mode not in MODES | {'manual'} or scope not in ('all', 'selected'):
        raise HTTPException(409, 'Reward configuration is invalid. Ask the owner to review it.')
    for index, line in enumerate(output):
        if not isinstance(line, dict) or not line.get('item_id') or 'checkout_reward_discount' in line or 'gross_line_total' in line:
            raise HTTPException(409, 'This order cannot be repriced. Refresh the order.')
        qty = line.get('quantity')
        if type(qty) is not int or not 1 <= qty <= 20:
            raise HTTPException(422, 'Invalid item quantity.')
        amount = money(line.get('line_total'))
        unit = money(line.get('unit_price'))
        if unit * qty != amount:
            raise HTTPException(409, 'Order line pricing changed. Refresh the order.')
        amounts.append(amount)
        item = str(line['item_id'])
        # Existing orders retain the original category snapshot when present.
        cat = str(line.get('category_public_id') or categories.get(item) or '')
        if mode != 'manual' and amount > 0 and (scope == 'all' or item in item_ids or cat in category_ids):
            eligible.append((index, amount, unit))
    if sum(amounts, Decimal(0)) != gross or gross <= 0:
        raise HTTPException(409, 'Order total changed. Refresh before applying a reward.')
    if mode == 'manual':
        return {'items': output, 'gross': gross, 'discount': Decimal('0.00'), 'total': gross}
    if not eligible:
        raise HTTPException(409, 'Add an eligible product to use this reward.')
    allocation = {}
    eligible_total = sum((amount for _, amount, _ in eligible), Decimal(0))
    if mode == 'free_item':
        idx, _, unit = min(eligible, key=lambda entry: (entry[2], entry[0]))
        allocation[idx] = unit
    else:
        value = money(rule.get('value'))
        if value <= 0 or (mode == 'percentage_discount' and value > 100):
            raise HTTPException(409, 'Invalid reward configuration.')
        discount = min(eligible_total, value if mode == 'fixed_discount' else (eligible_total * value / 100).quantize(CENT, rounding=ROUND_HALF_UP))
        left = discount
        # For percentage discounts, proportional cumulative rounding keeps the
        # total exact. For fixed discounts, allocation is deterministic too.
        cumulative = Decimal(0)
        allocated = Decimal(0)
        for idx, amount, _ in eligible:
            cumulative += amount
            target = (discount * cumulative / eligible_total).quantize(CENT, rounding=ROUND_HALF_UP)
            part = min(amount, left, target - allocated)
            allocation[idx] = part
            allocated += part
            left -= part
        if left != 0:
            raise HTTPException(409, 'Reward discount could not be allocated.')
    discount = sum(allocation.values(), Decimal(0)).quantize(CENT)
    if discount <= 0 or discount > gross:
        raise HTTPException(409, 'No eligible discount for this order.')
    for idx, part in allocation.items():
        if part:
            line = output[idx]
            line['gross_line_total'] = float(amounts[idx])
            line['checkout_reward_discount'] = float(part)
            line['line_total'] = float(amounts[idx] - part)
    return {'items': output, 'gross': gross, 'discount': discount, 'total': gross - discount}


def public_quote(priced):
    return {key: float(priced[key]) for key in ('gross', 'discount', 'total')}
