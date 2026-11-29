"""Platform team authorization policy. Inputs must come from verified server sessions."""
from dataclasses import dataclass

ROLE_PERMISSIONS = {
    "operations_admin": frozenset({"clients.manage","onboarding.manage","support.queue","support.assign","support.reply_all","reports.business","crm.manage","billing.summary","system.summary"}),
    "finance_admin": frozenset({"billing.manage","reports.finance","support.reply_finance"}),
    "technical_admin": frozenset({"system.health","integrations.monitor","support.reply_technical"}),
    "support_lead": frozenset({"support.queue","support.assign","support.reply_all","support.metrics"}),
    "support_agent": frozenset({"support.queue_metadata","support.reply_assigned"}),
    "sales_accounts": frozenset({"crm.manage","clients.relationships","support.reply_accounts"}),
    "analyst": frozenset({"reports.aggregate"}),
}
ADMIN_ONLY = frozenset({"team.invite","team.suspend","team.roles","team.audit","platform.approve"})
DELEGATABLE = frozenset({"team.invite_support_agent"})
KNOWN = frozenset().union(ADMIN_ONLY, DELEGATABLE, *ROLE_PERMISSIONS.values())
ROLES = frozenset(ROLE_PERMISSIONS) | {"super_admin"}

@dataclass(frozen=True)
class Principal:
    subject: str
    roles: frozenset[str]
    active: bool
    delegated: frozenset[str] = frozenset()

def allowed(actor: Principal, permission: str) -> bool:
    if not actor.active or not actor.subject or not actor.roles or not actor.roles <= ROLES:
        return False
    if permission not in KNOWN:
        return False
    if "super_admin" in actor.roles:
        return True
    if permission in ADMIN_ONLY:
        return False
    if permission in DELEGATABLE:
        return "operations_admin" in actor.roles and permission in actor.delegated
    return any(permission in ROLE_PERMISSIONS.get(role, ()) for role in actor.roles)

def can_invite(actor: Principal, requested_roles: frozenset[str], *, fresh_auth: bool) -> bool:
    if not fresh_auth or not requested_roles or not requested_roles <= ROLES:
        return False
    if allowed(actor, "team.invite"):
        return True
    return requested_roles == {"support_agent"} and allowed(actor, "team.invite_support_agent")

def can_change_membership(actor: Principal, target: Principal, new_roles: frozenset[str], *,
                          new_active: bool, other_active_super_admins: int, fresh_auth: bool) -> bool:
    """Caller must lock membership rows and calculate count in same transaction."""
    if not fresh_auth or not new_roles or not new_roles <= ROLES or other_active_super_admins < 0:
        return False
    if actor.subject == target.subject or not allowed(actor, "team.roles"):
        return False
    if target.active and "super_admin" in target.roles and (not new_active or "super_admin" not in new_roles):
        return other_active_super_admins > 0
    return True
