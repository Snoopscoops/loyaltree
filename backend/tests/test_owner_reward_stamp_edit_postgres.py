"""Owner edit tests on a disposable PostgreSQL database; never production."""
import pytest
from backend.tests.test_menu_order_adjustments_postgres import pg, concurrent_calls, assert_error

REWARDS=[{"id":"final","stamps":10,"reward_name":"Test reward"}]

@pytest.fixture
def owner_db(pg):
    pg.query("""
    CREATE TABLE IF NOT EXISTS stamp_adjustments (
      business_id integer, customer_id integer, delta integer NOT NULL,
      old_count integer NOT NULL,new_count integer NOT NULL,reason text
    );
    CREATE TABLE IF NOT EXISTS transaction_audit (
      transaction_id uuid DEFAULT gen_random_uuid(), business_id bigint,
      customer_id bigint,actor_type text,action text,status text,delta numeric,
      balance_before numeric,balance_after numeric,reason text,metadata jsonb,
      response_json jsonb,completed_at timestamptz
    );
    INSERT INTO loyalty_programs(id,business_id,card_type,stamp_goal) VALUES(123,41,'stamp',10);
    UPDATE customers SET program_id=123,stamp_count=5,card_cycle=1 WHERE id=9;
    GRANT SELECT,UPDATE ON customers,loyalty_programs TO service_role;
    GRANT SELECT ON stamp_reward_claims TO service_role;
    GRANT SELECT,INSERT ON stamp_adjustments,transaction_audit TO service_role;
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
    """)
    pg.migrate("owner_reward_stamp_edit_v1.sql")
    return pg

def edit(db,count,expected=5,cycle=1,role="service_role",business=41):
    return db.call("owner_reward_stamp_edit_v1",business,9,123,expected,cycle,
        db.json({"stamp_count":count}),db.json(REWARDS),"Owner correction",role=role)

def test_owner_can_set_above_goal_and_zero(owner_db):
    result=edit(owner_db,150)
    assert result["ok"] and result["customer"]["stamp_count"]==150
    assert result["customer"]["reward_unlocked"]
    result=edit(owner_db,0,expected=150)
    assert result["ok"] and not result["customer"]["reward_unlocked"]
    assert owner_db.query("SELECT old_count,new_count,delta FROM stamp_adjustments ORDER BY old_count")==[(5,150,145),(150,0,-150)]
    assert owner_db.query("SELECT actor_type,balance_before,balance_after FROM transaction_audit WHERE action='stamp_adjust' ORDER BY balance_before")==[("owner",5,150),("owner",150,0)]
    assert owner_db.query("SELECT points_balance,card_cycle FROM customers WHERE id=9")==[(180,1)]

def test_stale_edit_and_repeat_do_not_overwrite(owner_db):
    assert edit(owner_db,8)["ok"]
    assert not edit(owner_db,8)["ok"]
    assert not edit(owner_db,12,expected=8,cycle=2)["ok"]
    assert owner_db.query("SELECT stamp_count FROM customers WHERE id=9")==[(8,)]
    assert owner_db.query("SELECT count(*) FROM stamp_adjustments")==[(1,)]

def test_existing_claim_is_preserved(owner_db):
    owner_db.query("INSERT INTO stamp_reward_claims(business_id,customer_id,card_cycle,milestone_id,milestone_stamps,reward_name) VALUES(41,9,1,'final',10,'Test reward')")
    result=edit(owner_db,20)
    assert result["ok"] and not result["customer"]["reward_unlocked"]
    assert owner_db.query("SELECT count(*) FROM stamp_reward_claims WHERE customer_id=9")==[(1,)]

def test_scope_and_permissions(owner_db):
    assert not edit(owner_db,12,business=42)["ok"]
    for role in ("anon","authenticated"):
        assert_error(owner_db,"42501",lambda:edit(owner_db,12,role=role))
    assert owner_db.query("SELECT count(*) FROM stamp_adjustments")==[(0,)]

def test_concurrent_edits_one_winner(owner_db):
    results=concurrent_calls(lambda:edit(owner_db,8),lambda:edit(owner_db,9))
    assert sorted(r["ok"] for r in results)==[False,True]
    assert owner_db.query("SELECT count(*) FROM stamp_adjustments")==[(1,)]

def test_audit_failure_rolls_back_edit(owner_db):
    owner_db.query("ALTER TABLE stamp_adjustments ADD CONSTRAINT deny_test_edit CHECK (new_count<7)")
    assert_error(owner_db,"23514",lambda:edit(owner_db,8))
    assert owner_db.query("SELECT stamp_count FROM customers WHERE id=9")==[(5,)]
    assert owner_db.query("SELECT count(*) FROM transaction_audit WHERE action='stamp_adjust'")==[(0,)]
