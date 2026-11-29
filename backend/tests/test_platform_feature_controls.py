from backend.platform_feature_controls import FeatureRule,feature_enabled,can_manage_features,validate_rule
from backend.platform_team_permissions import Principal
import pytest

def test_default_deny_and_overrides():
    global_on=FeatureRule("support_chat","merchant",True)
    tenant_off=FeatureRule("support_chat","merchant",False,1)
    def check(rules,ready=True,business=1):
        return feature_enabled("support_chat","merchant",business,ready=ready,rules=rules)
    assert not check([])
    assert check([global_on])
    assert not check([global_on,tenant_off])
    assert check([global_on,tenant_off],business=2)
    assert not check([global_on],ready=False)
    assert not check([FeatureRule("support_chat","merchant",False),FeatureRule("support_chat","merchant",True,1)])
    assert not check([global_on,global_on])
    assert not check([global_on],business=None)

def test_permissions_and_validation():
    admin=Principal("admin",frozenset({"super_admin"}),True)
    ops=Principal("ops",frozenset({"operations_admin"}),True)
    assert can_manage_features(admin,fresh_auth=True)
    assert not can_manage_features(admin,fresh_auth=False)
    assert not can_manage_features(ops,fresh_auth=True)
    for args in [("bad","merchant",1,True),("team_management","merchant",1,True),("support_chat","team",1,True),("support_chat","merchant",True,True)]:
        with pytest.raises(ValueError):validate_rule(*args)
