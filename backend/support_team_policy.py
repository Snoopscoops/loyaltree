"""Support access derived from platform team permissions, never a second agent account."""
from .platform_team_permissions import allowed, Principal

def queue_access(principal: Principal):
    return allowed(principal,"support.queue")

def can_assign(principal: Principal):
    return allowed(principal,"support.assign")

def assigned_access(principal: Principal, member_id: str, ticket: dict):
    if str(ticket.get("assigned_agent") or "") != str(member_id):
        return False
    category=ticket.get("category")
    return (allowed(principal,"support.reply_assigned") or
            (category=="billing" and allowed(principal,"support.reply_finance")) or
            (category=="technical" and allowed(principal,"support.reply_technical")) or
            (category in {"feature","other"} and allowed(principal,"support.reply_accounts")))

def can_read(principal: Principal, member_id: str, ticket: dict):
    return queue_access(principal) or assigned_access(principal,member_id,ticket)

def can_reply(principal: Principal, member_id: str, ticket: dict):
    return ticket.get("status")!="resolved" and (
        allowed(principal,"support.reply_all") or assigned_access(principal,member_id,ticket))

def eligible_assignment(principal: Principal, category: str):
    return can_reply(principal,"candidate",{"assigned_agent":"candidate","category":category,"status":"open"})
