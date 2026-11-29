"""Owner-only menu earning policy; independent of legacy card editor saves."""
from fastapi import Body, Header, HTTPException


def validate_category_selection(value, allowed):
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > 500 or any(
        not isinstance(item, str) or not item or item not in allowed for item in value
    ):
        raise HTTPException(400, "Select valid categories belonging to this business.")
    return list(dict.fromkeys(value))


def register_menu_category_routes(app, *, db, require_owner, get_business):
    def load(public_id, program_public_id, authorization):
        require_owner(public_id, authorization)
        business = get_business(public_id)
        if not business:
            raise HTTPException(404, "Business not found")
        try:
            rows = db.table("loyalty_programs").select("id,public_id,menu_earning_category_ids").eq(
                "business_id", business["id"]).eq("public_id", program_public_id).limit(1).execute().data or []
            categories = db.table("order_ahead_categories").select("public_id,name").eq(
                "business_id", business["id"]).order("sort_order").execute().data or []
        except Exception as exc:
            raise HTTPException(503, "Menu earning settings are unavailable.") from exc
        if not rows:
            raise HTTPException(404, "Loyalty program not found")
        return business, rows[0], categories

    @app.get("/api/v1/business/{public_id}/programs/{program_public_id}/menu-earning")
    def get_policy(public_id: str, program_public_id: str, authorization: str = Header(default="")):
        _, program, categories = load(public_id, program_public_id, authorization)
        return {"category_ids": program["menu_earning_category_ids"], "categories": categories}

    @app.put("/api/v1/business/{public_id}/programs/{program_public_id}/menu-earning")
    def save_policy(public_id: str, program_public_id: str, payload: dict = Body(...),
                    authorization: str = Header(default="")):
        business, program, categories = load(public_id, program_public_id, authorization)
        if "category_ids" not in payload:
            raise HTTPException(400, "Specify category_ids (null means all categories).")
        value = validate_category_selection(payload["category_ids"], {row["public_id"] for row in categories})
        try:
            rows = db.table("loyalty_programs").update({"menu_earning_category_ids": value}).eq(
                "business_id", business["id"]).eq("id", program["id"]).execute().data or []
        except Exception as exc:
            raise HTTPException(503, "Could not save menu earning settings.") from exc
        if not rows or rows[0].get("menu_earning_category_ids") != value:
            raise HTTPException(503, "Menu earning settings could not be confirmed.")
        return {"category_ids": value, "categories": categories}
