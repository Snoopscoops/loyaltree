from backend.platform_team_permissions import Principal, ROLES, allowed, can_invite, can_change_membership

def principal(subject="a", roles=("super_admin",), active=True, delegated=()):
    return Principal(subject, frozenset(roles), active, frozenset(delegated))

def test_default_deny():
    assert not allowed(principal(), "database.credentials")
    assert not allowed(principal(active=False), "team.invite")
    assert not allowed(principal(roles=("unknown",)), "support.queue")
    assert not allowed(principal(roles=("support_agent",)), "team.roles")

def test_specialized_and_combined_roles():
    p = principal(roles=("finance_admin","support_agent"))
    assert allowed(p,"billing.manage")
    assert allowed(p,"support.reply_assigned")
    assert not allowed(p,"support.reply_all")
    assert not allowed(p,"system.health")

def test_invitation_scope():
    p = principal(roles=("operations_admin",), delegated=("team.invite_support_agent",))
    assert can_invite(p,frozenset({"support_agent"}),fresh_auth=True)
    assert not can_invite(p,frozenset({"super_admin"}),fresh_auth=True)
    assert not can_invite(p,frozenset({"support_agent","finance_admin"}),fresh_auth=True)
    assert not can_invite(p,frozenset({"support_agent"}),fresh_auth=False)
    assert not can_invite(principal(roles=("operations_admin",)),frozenset({"support_agent"}),fresh_auth=True)
    assert can_invite(principal(),ROLES,fresh_auth=True)

def test_membership_changes():
    a = principal()
    b = principal("b")
    kwargs = dict(new_active=False,other_active_super_admins=0,fresh_auth=True)
    assert not can_change_membership(a,b,b.roles,**kwargs)
    assert can_change_membership(a,b,b.roles,**dict(kwargs,other_active_super_admins=1))
    assert not can_change_membership(a,a,a.roles,**dict(kwargs,other_active_super_admins=2))
    assert not can_change_membership(principal(roles=("support_lead",)),b,b.roles,**kwargs)
    assert not can_change_membership(a,b,b.roles,**dict(kwargs,fresh_auth=False))
