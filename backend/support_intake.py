"""Pure support policy helpers; no implicit access to live data."""
from dataclasses import dataclass

CATEGORIES = {
    "technical": "Please describe what happened, the affected screen, and any error message. Do not include passwords or access tokens.",
    "loyalty": "Please describe the loyalty program and the missing or incorrect reward. Do not share customer payment details.",
    "orders": "Please provide the order or reservation reference and describe the issue.",
    "billing": "Please provide the invoice reference and explain your concern. Never send card numbers, PINs, or OTPs.",
    "feature": "Please describe the feature and how it would help your business.",
    "other": "Please describe your concern so our team can assist.",
}
ROLES = frozenset(("super_admin", "support_lead", "support_agent"))

@dataclass(frozen=True)
class Merchant:
    business_id: int
    subject: str
    branch: str | None = None

@dataclass(frozen=True)
class Agent:
    id: str
    subject: str
    display_name: str
    role: str
    active: bool

def intake(category):
    if category not in CATEGORIES:
        raise ValueError("Unknown support category")
    return {"category": category, "prompt": CATEGORIES[category], "human_handoff": True}

def merchant_can_read(merchant, ticket):
    return (merchant.business_id == ticket.get("business_id")
            and merchant.subject == ticket.get("requester_subject")
            and (merchant.branch is None or merchant.branch == ticket.get("branch_public_id")))

def agent_can_read(agent, ticket):
    if not agent.active or agent.role not in ROLES:
        return False
    if agent.role in ("super_admin", "support_lead"):
        return True
    return ticket.get("assigned_agent") == agent.id or (
        ticket.get("assigned_agent") is None and ticket.get("status") == "open")

def agent_can_reply(agent, ticket):
    return (agent.active and agent.role in ROLES
            and ticket.get("status") != "resolved"
            and (agent.role in ("super_admin", "support_lead")
                 or ticket.get("assigned_agent") == agent.id))

def agent_can_assign(agent):
    return agent.active and agent.role in ("super_admin", "support_lead")

def merchant_messages(merchant, ticket, messages):
    if not merchant_can_read(merchant, ticket):
        raise PermissionError("Conversation not found")
    return [{"id": m["id"], "sender_kind": m["sender_kind"],
             "sender_name": m["sender_name"], "body": m["body"],
             "created_at": m["created_at"]}
            for m in messages if m.get("ticket_id") == ticket.get("id")
            and m.get("business_id") == merchant.business_id
            and m.get("internal_note") is False]

def validate_body(body):
    if not isinstance(body, str) or not 1 <= len(body.strip()) <= 6000:
        raise ValueError("Message must contain 1–6000 characters")
    return body.strip()
