"""Server-owned feature rollout policy. Flags never substitute for authorization."""
from dataclasses import dataclass
from .platform_team_permissions import Principal, allowed

FEATURES=frozenset({"support_chat","weekly_recaps","notification_center","team_management","help_center"})
AUDIENCES=frozenset({"merchant","team"})

@dataclass(frozen=True)
class FeatureRule:
    feature: str
    audience: str
    enabled: bool
    business_id: int | None = None

def feature_enabled(feature, audience, business_id, *, ready, rules):
    if feature not in FEATURES or audience not in AUDIENCES or ready is not True:
        return False
    if audience=="merchant" and (type(business_id) is not int or business_id<=0):
        return False
    if audience=="team" and business_id is not None:
        return False
    if feature=="team_management" and audience!="team":return False
    matching=[r for r in rules if r.feature==feature and r.audience==audience and r.business_id in (None,business_id)]
    global_rules=[r for r in matching if r.business_id is None]
    # Global off is an emergency kill switch, even over a tenant enable.
    if len(global_rules)!=1 or global_rules[0].enabled is not True:return False
    overrides=[r for r in matching if r.business_id is not None]
    if len(overrides)>1:return False
    return not overrides or overrides[0].enabled is True

def can_manage_features(principal:Principal,*,fresh_auth:bool):
    return fresh_auth is True and allowed(principal,"platform.approve")

def validate_rule(feature,audience,business_id,enabled):
    if feature not in FEATURES or audience not in AUDIENCES or type(enabled) is not bool:
        raise ValueError("Invalid feature rule")
    if business_id is not None and (audience!="merchant" or type(business_id) is not int or business_id<=0):
        raise ValueError("Invalid business scope")
    if feature=="team_management" and audience!="team":
        raise ValueError("Invalid feature audience")
    return FeatureRule(feature,audience,enabled,business_id)
