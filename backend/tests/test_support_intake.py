import pytest
from backend.support_intake import (
    Agent, Merchant, CATEGORIES, intake, merchant_can_read,
    agent_can_read, agent_can_reply, agent_can_assign, merchant_messages,
    validate_body,
)

TICKET = {"id": "t1", "business_id": 10, "requester_subject": "owner10",
          "branch_public_id": "b1", "assigned_agent": "a1", "status": "open"}

def agent(id="a1", role="support_agent", active=True):
    return Agent(id, "subject-" + id, "Agent", role, active)

@pytest.mark.parametrize("category", list(CATEGORIES))
def test_intake(category):
    assert intake(category)["human_handoff"] is True
    assert intake(category)["prompt"]

def test_invalid_category():
    with pytest.raises(ValueError):
        intake("unknown")

def test_merchant_scope():
    assert merchant_can_read(Merchant(10, "owner10", "b1"), TICKET)
    assert not merchant_can_read(Merchant(11, "owner10", "b1"), TICKET)
    assert not merchant_can_read(Merchant(10, "owner11", "b1"), TICKET)
    assert not merchant_can_read(Merchant(10, "owner10", "b2"), TICKET)

def test_agent_scope():
    assert agent_can_read(agent(), TICKET)
    assert agent_can_reply(agent(), TICKET)
    assert not agent_can_read(agent("a2"), TICKET)
    assert not agent_can_reply(agent("a2"), TICKET)
    assert not agent_can_read(agent(active=False), TICKET)
    assert not agent_can_reply(agent(active=False), TICKET)

def test_queue_and_resolved():
    unassigned = dict(TICKET, assigned_agent=None)
    assert agent_can_read(agent(), unassigned)
    assert not agent_can_reply(agent(), unassigned)
    assert not agent_can_reply(agent(), dict(TICKET, status="resolved"))

def test_assignment_permissions():
    assert agent_can_assign(agent(role="super_admin"))
    assert agent_can_assign(agent(role="support_lead"))
    assert not agent_can_assign(agent())
    assert not agent_can_assign(agent(role="super_admin", active=False))

def test_internal_notes_and_foreign_messages():
    m = {"id": 1, "ticket_id": "t1", "business_id": 10,
         "sender_kind": "agent", "sender_name": "Agent", "body": "Hi",
         "created_at": "now", "internal_note": False, "sender_subject": "secret"}
    out = merchant_messages(Merchant(10, "owner10"), TICKET, [
        m, dict(m, id=2, internal_note=True), dict(m, id=3, business_id=11),
        dict(m, id=4, ticket_id="t2")])
    assert len(out) == 1
    assert "sender_subject" not in out[0]
    with pytest.raises(PermissionError):
        merchant_messages(Merchant(11, "owner10"), TICKET, [m])

@pytest.mark.parametrize("body", ["", " ", None, "x" * 6001])
def test_invalid_body(body):
    with pytest.raises(ValueError):
        validate_body(body)

def test_valid_body():
    assert validate_body(" hello ") == "hello"
