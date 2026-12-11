"""Email-only recovery of an existing program-specific loyalty card.

Uses the existing atomic OTP issue/consume RPCs in a distinct namespace.
Never creates a customer or returns a card identifier before verification.
"""
import hashlib
import hmac
import html
import secrets
import time

from fastapi import Header, HTTPException
from fastapi.responses import JSONResponse

try:
    from .menu_card_link import CardEmail, CardCode, normalize_email, mask_email, sign, read_token, _secret
except ImportError:
    from menu_card_link import CardEmail, CardCode, normalize_email, mask_email, sign, read_token, _secret


def register_join_card_routes(app, *, db, get_business, get_program, split_slug, send_email):
    def response(data):
        return JSONResponse(data, headers={'Cache-Control':'private, no-store','Pragma':'no-cache'})

    def context(slug):
        business_slug, program_slug = split_slug(slug)
        business = get_business(business_slug)
        if not business or str(business.get('status') or '').upper() != 'ACTIVE':
            raise HTTPException(404, 'This loyalty card is not available.')
        program = get_program(business['id'], program_public_id=program_slug)
        if not program or program.get('is_active') is False:
            raise HTTPException(404, 'This loyalty card is not available.')
        return business, program

    def find_card(business, program, email):
        try:
            # An email may exist at several businesses or on several programs.
            # Escape LIKE metacharacters and verify the exact normalized match.
            pattern = email.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
            rows = db.table('customers').select('public_id,name,email,program_id').eq('business_id',business['id']).eq('program_id',program['id']).ilike('email',pattern).limit(3).execute().data or []
        except Exception:
            raise HTTPException(503,'Card lookup is temporarily unavailable.')
        matches = [r for r in rows if r.get('public_id') and str(r.get('email') or '').strip().lower() == email]
        # Ambiguous identities must not silently choose a different card.
        return matches[0] if len(matches)==1 else None

    def keyed(*parts):
        return hmac.new(_secret(), '\x1f'.join(map(str,parts)).encode(), hashlib.sha256).hexdigest()

    def rpc(name, business, program, email, nonce, code_digest):
        try:
            return db.rpc(name, {
                'p_business':'join-card-v1:'+str(business['id']),
                'p_customer':keyed('join-card-key',program['id'],email),
                'p_challenge':nonce,'p_digest':code_digest,
            }).execute().data is True
        except Exception:
            raise HTTPException(503,'Card verification is temporarily unavailable.')

    @app.post('/api/v1/public/business/{slug}/card/request')
    def request_join_card(slug: str, body: CardEmail):
        business,program=context(slug)
        email=normalize_email(body.email)
        customer=find_card(business,program,email)
        nonce=secrets.token_hex(16)
        code=f'{secrets.randbelow(1000000):06d}'
        binding=keyed('join-card-bind',customer['public_id'] if customer else secrets.token_hex(16))
        digest=keyed('join-card-code',business['id'],program['id'],email,nonce,binding,code)
        if not rpc('menu_contact_issue',business,program,email,nonce,digest):
            raise HTTPException(429,'Please wait before requesting another code.')
        challenge=sign(dict(kind='join_card_challenge',business_public_id=str(business['public_id']),
                            program_id=str(program['id']),email=email,nonce=nonce,binding=binding,
                            exp=int(time.time())+600))
        # Identical public response whether a card exists or not; no card
        # identifier/name is exposed until the mailbox owner verifies.
        if customer:
            try:
                send_email(email,'Your LoyaltyTree card code',
                    f'<p>Connect your existing card at <strong>{html.escape(str(business.get("name") or "this business"))}</strong>.</p><p>Your verification code is <strong>{code}</strong>. It expires in 10 minutes. Do not share this code.</p>')
            except Exception:
                pass
        return response(dict(challenge=challenge,email_masked=mask_email(email),expires_in=600))

    @app.post('/api/v1/public/business/{slug}/card/verify')
    def verify_join_card(slug: str, body: CardCode):
        business,program=context(slug)
        payload=read_token(body.challenge,'join_card_challenge')
        invalid='Invalid or expired code. Request a new one if needed.'
        if (payload.get('business_public_id')!=str(business['public_id']) or
            payload.get('program_id')!=str(program['id']) or
            not body.code.isascii() or not body.code.isdigit()):
            raise HTTPException(401,invalid)
        email=normalize_email(payload.get('email'))
        nonce=payload.get('nonce')
        binding=payload.get('binding')
        if not rpc('menu_contact_verify',business,program,email,nonce,
                   keyed('join-card-code',business['id'],program['id'],email,nonce,binding,body.code)):
            raise HTTPException(401,invalid)
        customer=find_card(business,program,email)
        if not customer or not hmac.compare_digest(binding,keyed('join-card-bind',customer['public_id'])):
            raise HTTPException(401,invalid)
        duration=180*24*60*60
        name=str(customer.get('name') or 'Loyalty card')[:80]
        token=sign(dict(kind='session',business_public_id=str(business['public_id']),
                        program_id=str(program['id']),customer_public_id=customer['public_id'],
                        email=email,name=name,exp=int(time.time())+duration))
        return response(dict(token=token,name=name,customer_public_id=customer['public_id'],
                             program_id=program['id'],program_public_id=program.get('public_id'),expires_in=duration))

    @app.get('/api/v1/public/business/{slug}/card')
    def current_join_card(slug: str, authorization: str=Header(default='')):
        business,program=context(slug)
        scheme,_,token=authorization.partition(' ')
        if scheme.lower()!='bearer' or not token:
            raise HTTPException(401,'Reconnect your loyalty card.')
        payload=read_token(token,'session')
        if (payload.get('business_public_id')!=str(business['public_id']) or
            payload.get('program_id')!=str(program['id'])):
            raise HTTPException(401,'Reconnect your loyalty card.')
        customer=find_card(business,program,normalize_email(payload.get('email')))
        if not customer or customer['public_id']!=payload.get('customer_public_id'):
            raise HTTPException(401,'Reconnect your loyalty card.')
        return response(dict(name=str(customer.get('name') or 'Loyalty card')[:80],
            customer_public_id=customer['public_id'],program_id=program['id'],program_public_id=program.get('public_id')))
