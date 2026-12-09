"""V6 reward policy, verified member quote and counter selection endpoints.

The signed card / staff authorization is always checked server-side. Quotes are
recomputed from canonical prices and live entitlements on every mutation.
"""
try:
    from . import campaign_menu_checkout as campaign_checkout
except ImportError:
    import campaign_menu_checkout as campaign_checkout
import hashlib
import json
from fastapi import Header, HTTPException, Body
try:
    from .menu_reward_pricing_v6 import RULE_TABLE, KINDS, price_reward, rule_for, validate_rule, public_quote
    from .menu_checkout_redemption import selected_reward, reward_order_item
    from .menu_order_access import check_order_branch
except ImportError:
    from menu_reward_pricing_v6 import RULE_TABLE, KINDS, price_reward, rule_for, validate_rule, public_quote
    from menu_checkout_redemption import selected_reward, reward_order_item
    from menu_order_access import check_order_branch


def rows(result):
    value = getattr(result, 'data', None)
    return value if isinstance(value, list) else []


def reward_options(program, stamps, uses_points, uses_stamps):
    result = []
    if uses_stamps(program):
        for reward in stamps(program):
            if reward.get('id') and reward.get('reward_name'):
                result.append({'kind': 'stamp_reward', 'id': str(reward['id']), 'name': reward['reward_name'], 'detail': f"{reward['stamps']} stamps"})
    if uses_points(program):
        for reward in program.get('points_prizes') or []:
            if isinstance(reward, dict) and reward.get('id') and reward.get('name'):
                result.append({'kind': 'points_prize', 'id': str(reward['id']), 'name': reward['name'], 'detail': f"{reward.get('points_cost')} points"})
    return result


def quote_token(reward, priced, business_id, member, branch, order=''):
    # A token is a stale-quote detector, not a credential. Always recalculate
    # everything and check member/staff authorization before accepting one.
    items = [{k: v for k, v in line.items() if k != 'line_id'} for line in priced['items']]
    body = dict(business_id=str(business_id), member=str(member), branch=str(branch or ''), order=str(order),
                reward=reward, amounts=public_quote(priced), items=items)
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()


def make_quote(db, business, customer, program, reward, items, total, catalog, branch, order=''):
    rule = rule_for(db, business['id'], program.get('id'), reward['kind'], reward['id'])
    priced = price_reward(items, total, rule, catalog)
    priced['quote_token'] = quote_token(reward, priced, business['id'], customer['public_id'], branch, order)
    priced['mode'] = (rule or {}).get('mode', 'manual')
    return priced


def checkout_reward_line(reward, priced):
    line = reward_order_item(reward)
    if priced['discount'] > 0:
        line['options'] = [f"Discount PHP {priced['discount']:.2f}; redeems after confirmed payment and completion"]
    return line


def price_public_reward(db, business, customer, program, reward, items, total, catalog, branch, provided_quote):
    """Shared by the existing public cash checkout and quote endpoint."""
    priced = make_quote(db, business, customer, program, reward, items, total, catalog, branch)
    if priced['mode'] != 'manual' and provided_quote != priced['quote_token']:
        raise HTTPException(409, 'Reward amount changed. Refresh checkout and confirm the new total.')
    return [*priced['items'], checkout_reward_line(reward, priced)], float(priced['total'])


def register_menu_reward_v6_routes(app, *, db, operator, get_business, get_customer, get_program,
                                   get_redeemables, get_stamp_rewards, uses_points, uses_stamps,
                                   menu_snapshot, resolve_branch, price_items, read_card_token):
    prefix = '/api/v1/business/{public_id}'
    def owner(public_id, auth):
        business, scope = operator(public_id, auth, allow=('owner',), need_branch=False)
        if scope.get('role') != 'owner':
            raise HTTPException(403, 'Only the owner can configure checkout rewards.')
        return business

    def programs(business):
        return rows(db.table('loyalty_programs').select('*').eq('business_id', business['id']).execute())

    @app.get(prefix + '/checkout-reward-rules-v6')
    def get_rules(public_id: str, authorization: str = Header(default='')):
        business = owner(public_id, authorization)
        try:
            catalog = menu_snapshot(business)
            configured = rows(db.table(RULE_TABLE).select('*').eq('business_id', business['id']).execute())
            by_key = {(str(r['program_id']), r['kind'], r['reward_id']): r for r in configured}
            options = []
            program_rows = programs(business)
            for program in program_rows:
                pid = str(program['id'])
                for opt in reward_options(program, get_stamp_rewards, uses_points, uses_stamps):
                    rule = by_key.get((pid, opt['kind'], opt['id'])) or {}
                    options.append({**opt, 'program_id': pid, 'program_name': program.get('program_name') or program.get('card_name') or 'Loyalty card',
                                    'rule': {k: rule[k] for k in ('mode','value','scope','item_ids','category_ids') if k in rule}})
            def simple(seq):
                return [{'id':str(r['public_id']), 'name':r.get('name') or 'Unnamed'} for r in seq if r.get('public_id') and r.get('is_active') is not False]
            return {'rewards': options, 'programs': [{'public_id': str(p.get('public_id') or p['id']), 'name': p.get('program_name') or p.get('card_name') or 'Loyalty card'} for p in program_rows], 'categories': simple(catalog.get('categories', [])), 'items': simple(catalog.get('items', []))}
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(503, 'Could not load checkout reward settings.') from exc

    @app.put(prefix + '/checkout-reward-rules-v6')
    def put_rule(public_id: str, payload: dict = Body(...), authorization: str = Header(default='')):
        business = owner(public_id, authorization)
        pid = str(payload.get('program_id') or '')
        kind, rid = payload.get('kind'), payload.get('reward_id')
        program = next((p for p in programs(business) if str(p['id']) == pid), None)
        if not program or not any(r['kind']==kind and r['id']==rid for r in reward_options(program, get_stamp_rewards, uses_points, uses_stamps)):
            raise HTTPException(404, 'Reward not found in this business.')
        rule = validate_rule(payload, menu_snapshot(business))
        try:
            db.table(RULE_TABLE).upsert({'business_id':business['id'], 'program_id':program['id'], 'kind':kind, 'reward_id':rid, **rule},
                on_conflict='business_id,program_id,kind,reward_id').execute()
        except Exception as exc:
            raise HTTPException(503, 'Reward setting was not saved.') from exc
        return {'success': True, 'rule': rule}

    def order_context(public_id, order_id, auth):
        business, scope = operator(public_id, auth)
        matches = rows(db.table('menu_counter_orders').select('*').eq('business_id', business['id']).eq('public_id', order_id).limit(1).execute())
        if not matches:
            raise HTTPException(404, 'Order not found.')
        order = matches[0]
        check_order_branch(scope, order)
        if order.get('status') != 'new' or order.get('payment_status') != 'unpaid' or order.get('payment_method') != 'cash':
            raise HTTPException(409, 'Choose rewards before confirming cash payment.')
        if order.get('checkout_reward_kind') or order.get('parent_order_public_id') or order.get('session_public_id') or not order.get('batch_a_stock_tracked'):
            raise HTTPException(409, 'This order already has a reward or uses an incompatible order workflow.')
        if not order.get('member_customer_public_id'):
            raise HTTPException(409, 'No loyalty card is linked to this order. Connect the card before ordering.')
        customer = get_customer(order['member_customer_public_id'])
        if not customer or str(customer.get('business_id')) != str(business['id']) or customer.get('public_id') != order['member_customer_public_id']:
            raise HTTPException(409, 'Linked loyalty card is no longer available.')
        program = get_program(customer, business['id']) or {}
        available = get_redeemables(business, customer, program)
        return business, scope, order, customer, program, available

    @app.get(prefix + '/menu-orders/{order_id}/checkout-rewards-v6')
    def counter_quotes(public_id: str, order_id: str, authorization: str = Header(default='')):
        business, scope, order, customer, program, available = order_context(public_id, order_id, authorization)
        catalog = menu_snapshot(business)
        choices = []
        if campaign_checkout.enabled():
            try:
                from .campaign_coupon_policy import menu_campaign_coupons
            except ImportError:
                from campaign_coupon_policy import menu_campaign_coupons
            for opt in menu_campaign_coupons(db,business['id'],customer['id']):
                if not opt.get('selectable'):
                    continue
                try:
                    priced=campaign_checkout.quote(db,business,customer,opt,order['branch_public_id'],order['items'],order['total'])
                    choices.append({**opt,**priced,'selectable':True})
                except HTTPException as exc:
                    if exc.status_code>=500:
                        raise
                    choices.append({**opt,'selectable':False,'detail':str(exc.detail)})
        for opt in available:
            if opt.get('kind') not in KINDS:
                # These entitlements need their original specialized workflow;
                # do not silently parse money out of their display text.
                if opt.get('kind') == 'coupon':
                    choices.append({'kind':'coupon', 'name':opt.get('title') or 'Coupon', 'selectable':False, 'detail':'Redeem separately using the coupon verification flow.'})
                continue
            try:
                selected = selected_reward({'kind':opt['kind'], 'id':opt['id']}, available, customer, program, payment_method='cash', valid_member=customer['public_id'])
                priced = make_quote(db, business, customer, program, selected, order['items'], order['total'], catalog, order['branch_public_id'], order_id)
                choices.append({'kind': selected['kind'], 'id': selected['id'], 'name':selected['name'], 'detail':opt.get('detail') or '',
                                'selectable': True, 'mode':priced['mode'], 'quote_token':priced['quote_token'], **public_quote(priced)})
            except HTTPException as exc:
                if exc.status_code >= 500:
                    raise
                choices.append({'kind':opt['kind'], 'id':opt.get('id'), 'name':opt.get('title') or 'Reward', 'detail':str(exc.detail), 'selectable':False})
        return {'rewards': choices, 'order_total': float(order['total'])}

    @app.post(prefix + '/menu-orders/{order_id}/checkout-rewards-v6')
    def attach_reward(public_id: str, order_id: str, payload: dict = Body(...), authorization: str = Header(default='')):
        business, scope, order, customer, program, available = order_context(public_id, order_id, authorization)
        selection=payload.get('reward_selection')
        if campaign_checkout.is_coupon(selection):
            priced=campaign_checkout.quote(db,business,customer,selection,order['branch_public_id'],order['items'],order['total'])
            campaign_checkout.require_quote(priced,payload.get('quote_token'))
            try:
                saved=db.rpc('menu_attach_campaign_coupon_quoted',{
                    'p_business_id':business['id'],'p_branch':order['branch_public_id'],'p_order_id':order_id,
                    'p_customer_id':customer['id'],'p_coupon_public_id':selection['id'],
                    'p_expected_items':order['items'],'p_expected_total':order['total'],'p_expected_net':priced['total']
                }).execute().data
            except Exception as exc:
                raise HTTPException(409,'Coupon not confirmed. Refresh before taking payment.') from exc
            if not isinstance(saved,dict) or saved.get('public_id')!=order_id or saved.get('checkout_reward_kind')!='coupon':
                raise HTTPException(503,'Coupon not confirmed. Refresh the order.')
            return {'success':True,'order_total':float(saved['total']),'reward_name':saved['checkout_reward_name']}
        reward = selected_reward(selection, available, customer, program, payment_method='cash', valid_member=customer['public_id'])
        if not reward:
            raise HTTPException(422, 'Select one reward.')
        priced = make_quote(db, business, customer, program, reward, order['items'], order['total'], menu_snapshot(business), order['branch_public_id'], order_id)
        if payload.get('quote_token') != priced['quote_token']:
            raise HTTPException(409, 'The order or reward amount changed. Refresh and confirm again.')
        try:
            saved = db.rpc('menu_attach_cash_reward_v6', {
                'p_business_id':business['id'], 'p_branch':order['branch_public_id'], 'p_order_public_id':order_id,
                'p_expected_items':order['items'], 'p_expected_total':float(priced['gross']),
                'p_items':[*priced['items'],checkout_reward_line(reward,priced)], 'p_total':float(priced['total']),
                'p_customer_id':customer['id'], 'p_program_id':program['id'],
                'p_kind':reward['kind'], 'p_reward_id':reward['id'], 'p_reward_name':reward['name'],
                'p_points_cost':reward['points_cost'], 'p_card_cycle':reward['card_cycle'], 'p_required_stamps':reward['required_stamps'],
            }).execute().data
        except Exception as exc:
            if str(getattr(exc, 'code', '')) in ('P0001','23514','23505','22023'):
                raise HTTPException(409, 'Order or reward changed. Refresh before taking payment.') from exc
            raise HTTPException(503, 'Reward not confirmed. Refresh the order before retrying or taking payment.') from exc
        if not isinstance(saved, dict) or saved.get('public_id') != order_id:
            raise HTTPException(503, 'Reward not confirmed. Refresh the order.')
        return {'success': True, 'order_total': float(saved['total']), 'reward_name': reward['name']}

    @app.post('/api/v1/public/menu/{public_id}/card/checkout-quote-v6')
    def public_reward_quote(public_id: str, payload: dict = Body(...), authorization: str = Header(default='')):
        business = get_business(public_id)
        if not business:
            raise HTTPException(404, 'Menu not found.')
        if not authorization.lower().startswith('bearer '):
            raise HTTPException(401, 'Connect your loyalty card.')
        claim = read_card_token(authorization.split(' ',1)[1], 'session')
        if str(claim.get('business_public_id') or '') != str(public_id):
            raise HTTPException(401, 'Card does not belong to this business.')
        member = str(claim.get('customer_public_id') or '')
        customer = get_customer(member)
        if not customer or str(customer.get('business_id')) != str(business['id']) or customer.get('public_id') != member:
            raise HTTPException(401, 'Reconnect your loyalty card.')
        program = get_program(customer, business['id']) or {}
        selection=payload.get('reward_selection')
        if campaign_checkout.is_coupon(selection):
            branch,_=resolve_branch(db,business['id'],payload.get('branch_public_id'))
            items,total=price_items(business,branch,payload.get('items'))
            return campaign_checkout.quote(db,business,customer,selection,branch,items,total)
        reward = selected_reward(selection, get_redeemables(business, customer, program), customer, program,
                                 payment_method='cash', valid_member=member)
        if not reward:
            raise HTTPException(422, 'Select one reward.')
        branch, _ = resolve_branch(db, business['id'], payload.get('branch_public_id'))
        items, total = price_items(business, branch, payload.get('items'))
        priced = make_quote(db, business, customer, program, reward, items, total, menu_snapshot(business), branch)
        return {'quote_token': priced['quote_token'], 'mode':priced['mode'], **public_quote(priced)}


def order_reward_discount(order):
    # The value is derived from saved, server-priced order snapshots, not the client.
    return round(sum(float(line.get('checkout_reward_discount') or 0) for line in (order.get('items') or []) if isinstance(line, dict)), 2)
