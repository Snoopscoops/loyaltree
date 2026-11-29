from datetime import datetime, timedelta, timezone
from dataclasses import replace
import pytest
from backend.platform_team_permissions import Principal
from backend.platform_team_invites import create_invite, validate_acceptance, token_digest

NOW = datetime(2026, 11, 29, tzinfo=timezone.utc)
ADMIN = Principal("admin", frozenset({"super_admin"}), True)

def test_invite():
    draft, token = create_invite(ADMIN, " Agent@Example.com ", " Agent ", frozenset({"support_agent"}), fresh_auth=True, now=NOW)
    assert draft.email == "agent@example.com"
    assert draft.display_name == "Agent"
    assert draft.token_digest == token_digest(token)
    assert draft.token_digest != token
    assert draft.expires_at == NOW + timedelta(hours=48)
    kwargs = dict(verified_email="agent@example.com", email_verified=True, subject="agent-id", now=NOW, accepted=False, revoked=False)
    assert validate_acceptance(draft, token, **kwargs)
    for change in (dict(email_verified=False), dict(verified_email="other@example.com"), dict(subject=""), dict(accepted=True), dict(revoked=True), dict(now=draft.expires_at)):
        assert not validate_acceptance(draft, token, **dict(kwargs, **change))
    assert not validate_acceptance(draft, "A"*43 if token != "A"*43 else "B"*43, **kwargs)
    assert not validate_acceptance(replace(draft, roles=frozenset({"unknown"})), token, **kwargs)

def test_invite_restrictions():
    for actor, fresh in ((ADMIN, False), (Principal("agent", frozenset({"support_agent"}), True), True), (Principal("admin", ADMIN.roles, False), True)):
        with pytest.raises(PermissionError):
            create_invite(actor, "agent@example.com", "Agent", frozenset({"support_agent"}), fresh_auth=fresh, now=NOW)
    for ttl in (timedelta(0), timedelta(days=8)):
        with pytest.raises(ValueError):
            create_invite(ADMIN, "agent@example.com", "Agent", frozenset({"support_agent"}), fresh_auth=True, now=NOW, ttl=ttl)
