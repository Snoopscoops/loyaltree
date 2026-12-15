"""NextPay onboarding and read-only production connectivity. No fund movement."""
import os
import httpx
from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from svix.webhooks import Webhook, WebhookVerificationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

FEE_BPS = 400
PROVIDER_MIN_CENTAVOS = 300
POLICY_VERSION = "nextpay-qrph-mdr-v2"
API_BASE = "https://api.partners.nextpay.world/v2/"
STATES = ("not_started", "documents_pending", "submitted", "verification_pending", "approval_recorded", "restricted")
TABLE = "merchant_nextpay_onboarding"
EVENTS = "merchant_nextpay_webhook_events"
PAYMENT_EVENTS = frozenset({"v2.payment_intent.succeeded", "v2.payment_intent.canceled", "v2.payment_instrument.payment_received", "v2.payment_instrument.payment_settled"})


def quote_fee(gross_centavos: int) -> dict:
    """Merchant fee estimate only; commission comes from actual provider allocations."""
    if type(gross_centavos) is not int or not 0 < gross_centavos <= 9_000_000_000_000:
        raise ValueError("Invalid gross centavos")
    fee = max(PROVIDER_MIN_CENTAVOS, (gross_centavos * FEE_BPS + 5000) // 10000)
    return dict(gross_centavos=gross_centavos, fee_centavos=fee,
                merchant_net_centavos=gross_centavos-fee if fee <= gross_centavos else None,
                policy_version=POLICY_VERSION)


def check_production_connection():
    # The provider uses the same URL for sandbox and live; only provider-issued
    # credential scope determines the environment. A local setting is not proof.
    if os.getenv("NEXTAPI_ENVIRONMENT") != "production":
        return {"state": "production_not_configured", "scope_verified": False}
    client_id = os.getenv("NEXTAPI_CLIENT_ID", "").strip()
    secret = os.getenv("NEXTAPI_CLIENT_SECRET", "").strip()
    if not client_id or not secret:
        return {"state": "credentials_missing", "scope_verified": False}
    try:
        with httpx.Client(timeout=10, follow_redirects=False, trust_env=False) as client:
            response = client.get(API_BASE + "merchants", auth=(client_id, secret),
                                  headers={"Accept": "application/json"})
        if response.status_code in (401, 403):
            return {"state": "access_denied", "scope_verified": False}
        if response.status_code != 200 or not isinstance(response.json(), (dict, list)):
            return {"state": "provider_unavailable", "scope_verified": False}
        return {"state": "authenticated", "scope_verified": False}
    except (httpx.HTTPError, ValueError):
        return {"state": "provider_unavailable", "scope_verified": False}


def _uuid_or_none(value):
    try:
        return str(UUID(value)) if isinstance(value, str) else None
    except ValueError:
        return None


def normalize_payment_event(event, delivery_id):
    """An event inbox, not an accounting ledger. Never treat delivery count as sales."""
    if not isinstance(event, dict) or not isinstance(delivery_id, str) or not 1 <= len(delivery_id) <= 200:
        raise ValueError("Invalid delivery")
    event_name = event.get("event")
    if not isinstance(event_name, str) or event_name not in PAYMENT_EVENTS:
        return None
    payload = event.get("payload")
    if not isinstance(payload, dict):
        raise ValueError("Invalid payload")
    amount = payload.get("amount")
    resource_id = _uuid_or_none(payload.get("id"))
    account_id = _uuid_or_none(payload.get("account_id"))
    # Funding method events can have a different shape. Retain a review flag
    # instead of guessing amounts, accounts, or financial state.
    return {
        "delivery_id": delivery_id, "event_name": event_name,
        "resource_id": resource_id, "account_id": account_id,
        "amount_centavos": amount if type(amount) is int and 0 <= amount <= 9_000_000_000_000 else None,
        "requires_review": True,
    }


def persist_payment_event(db, row):
    # Atomic conflict handling on the delivery ID; duplicate deliveries never
    # mutate the original record. Separate economic reconciliation is required.
    db.table(EVENTS).upsert(row, on_conflict="delivery_id", ignore_duplicates=True).execute()


class OnboardingUpdate(BaseModel):
    state: Literal["not_started", "documents_pending", "submitted", "verification_pending", "approval_recorded", "restricted"]
    merchant_id: Optional[UUID] = None
    account_id: Optional[UUID] = None
    note: str = Field(default="", max_length=300)


def register_nextpay_admin_routes(app, *, db, get_business, require_admin):
    def resolve(public_id):
        biz = get_business(public_id)
        if not biz:
            raise HTTPException(404, "Business not found")
        return biz["id"]

    def read(business_id):
        try:
            rows = db.table(TABLE).select("state,merchant_id,account_id,note,updated_at").eq("business_id", business_id).limit(1).execute().data or []
        except Exception:
            raise HTTPException(503, "NextPay onboarding storage is not ready") from None
        return rows[0] if rows else {}

    def result(row):
        return JSONResponse({
            "provider": "nextpay", "currency": "PHP", "fee_percent": 4,
            "fee_policy": POLICY_VERSION, "minimum_fee_centavos": PROVIDER_MIN_CENTAVOS,
            "state": row.get("state", "not_started"),
            "merchant_id": row.get("merchant_id"), "account_id": row.get("account_id"),
            "note": row.get("note", ""), "updated_at": row.get("updated_at"),
            "collection_enabled": False,
        }, headers={"Cache-Control": "no-store"})

    @app.post("/webhooks/nextapi")
    async def nextpay_webhook(request: Request):
        secret = os.getenv("NEXTAPI_WEBHOOK_SECRET", "")
        if os.getenv("NEXTAPI_ENVIRONMENT") != "production" or not secret:
            raise HTTPException(503, "Webhook not configured")
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw) > 262144:
                raise HTTPException(413, "Payload too large")
        headers = {k: request.headers.get(k, "") for k in ("svix-id", "svix-timestamp", "svix-signature")}
        if not all(headers.values()):
            raise HTTPException(401, "Invalid signature")
        try:
            verifier = Webhook(secret)
        except Exception:
            raise HTTPException(503, "Webhook not configured") from None
        try:
            event = verifier.verify(bytes(raw), headers)
        except (WebhookVerificationError, ValueError):
            raise HTTPException(401, "Invalid signature") from None
        try:
            row = normalize_payment_event(event, headers["svix-id"])
        except ValueError:
            raise HTTPException(400, "Invalid event") from None
        if row is not None:
            try:
                await run_in_threadpool(persist_payment_event, db, row)
            except Exception:
                raise HTTPException(503, "Event storage unavailable") from None
        return {"status": "recorded" if row is not None else "ignored"}

    @app.get("/api/v1/admin/businesses/{public_id}/nextpay/events")
    def recent_nextpay_events(public_id: str, _=Depends(require_admin)):
        account_id = read(resolve(public_id)).get("account_id")
        if not account_id:
            return JSONResponse({"events": []}, headers={"Cache-Control": "no-store"})
        try:
            rows = db.table(EVENTS).select("delivery_id,event_name,resource_id,account_id,amount_centavos,requires_review,received_at").eq("account_id", account_id).order("received_at", desc=True).limit(25).execute().data or []
        except Exception:
            raise HTTPException(503, "Event storage unavailable") from None
        return JSONResponse({"events": rows}, headers={"Cache-Control": "no-store"})

    @app.get("/api/v1/admin/nextpay/connection")
    def connection(_=Depends(require_admin)):
        return JSONResponse(check_production_connection(), headers={"Cache-Control": "no-store"})

    @app.get("/api/v1/admin/businesses/{public_id}/nextpay")
    def get_nextpay(public_id: str, _=Depends(require_admin)):
        return result(read(resolve(public_id)))

    @app.put("/api/v1/admin/businesses/{public_id}/nextpay")
    def save_nextpay(public_id: str, update: OnboardingUpdate, _=Depends(require_admin)):
        business_id = resolve(public_id)
        if update.state == "approval_recorded" and not (update.merchant_id and update.account_id):
            raise HTTPException(422, "Record both NextPay merchant and collection account IDs")
        row = {
            "business_id": business_id, "state": update.state,
            "merchant_id": str(update.merchant_id) if update.merchant_id else None,
            "account_id": str(update.account_id) if update.account_id else None,
            "note": update.note.strip(), "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        try:
            db.table(TABLE).upsert(row, on_conflict="business_id").execute()
        except Exception:
            raise HTTPException(503, "Could not save onboarding; check account uniqueness and storage readiness") from None
        return result(read(business_id))
