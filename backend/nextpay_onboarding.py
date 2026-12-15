"""NextPay onboarding administration. Configuration only: no provider calls or fund movement."""
from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import UUID

from fastapi import Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

FEE_BPS = 400
PROVIDER_MIN_CENTAVOS = 300
POLICY_VERSION = "nextpay-qrph-4pct-v1"
STATES = ("not_started", "documents_pending", "submitted", "verification_pending", "approval_recorded", "restricted")
TABLE = "merchant_nextpay_onboarding"


def quote_fee(gross_centavos: int) -> dict:
    """Proposed agreed split; actual provider deductions must be reconciled before transfers."""
    if type(gross_centavos) is not int or not 0 < gross_centavos <= 9_000_000_000_000:
        raise ValueError("Invalid gross centavos")
    fee = (gross_centavos * FEE_BPS + 5000) // 10000
    nextpay = min(fee, PROVIDER_MIN_CENTAVOS)
    return dict(gross_centavos=gross_centavos, fee_centavos=fee,
                merchant_net_centavos=gross_centavos-fee,
                nextpay_centavos=nextpay, loyaltytree_centavos=fee-nextpay,
                policy_version=POLICY_VERSION)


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
            "fee_policy": POLICY_VERSION, "state": row.get("state", "not_started"),
            "merchant_id": row.get("merchant_id"), "account_id": row.get("account_id"),
            "note": row.get("note", ""), "updated_at": row.get("updated_at"),
            "collection_enabled": False,
        }, headers={"Cache-Control": "no-store"})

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
