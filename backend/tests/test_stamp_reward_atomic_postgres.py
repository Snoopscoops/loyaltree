"""Native Postgres tests: never run against production."""
import pytest
from backend.tests.test_menu_order_adjustments_postgres import pg, concurrent_calls, assert_error

REWARDS = [{"id":"middle","stamps":5,"reward_name":"Small reward"},
           {"id":"final","stamps":10,"reward_name":"Final reward"}]

@pytest.fixture
def stamp_db(pg):
    pg.query("ALTER TABLE stamp_reward_claims ADD COLUMN IF NOT EXISTS staff_id integer, ADD COLUMN IF NOT EXISTS branch_id integer")
    pg.query("INSERT INTO loyalty_programs(id,business_id,card_type,stamp_reset_after_final,stamp_goal,card_expiration_enabled) VALUES(123,41,'stamp',true,10,false)")
    pg.query("UPDATE customers SET program_id=123,stamp_count=10,card_cycle=1 WHERE id=9")
    pg.query("GRANT SELECT,UPDATE ON customers,loyalty_programs TO service_role")
    pg.query("GRANT SELECT,INSERT ON stamp_reward_claims TO service_role")
    pg.migrate("stamp_reward_atomic_v1.sql")
    return pg

def redeem(db, reward="final", cycle=1, count=10, role="service_role", business=41):
    return db.call("redeem_standalone_stamp_atomic",business,9,123,cycle,count,db.json(REWARDS),reward,None,None,role=role)

def test_two_parallel_final_claims_only_one_succeeds(stamp_db):
    assert redeem(stamp_db,"middle")["ok"]
    results = concurrent_calls(lambda:redeem(stamp_db),lambda:redeem(stamp_db))
    assert all(isinstance(r,dict) for r in results), results
    assert sorted(r["ok"] for r in results)==[False,True]
    assert stamp_db.query("SELECT stamp_count,card_cycle,points_balance FROM customers WHERE id=9")==[(0,2,180)]
    assert stamp_db.query("SELECT milestone_id,card_cycle FROM stamp_reward_claims WHERE customer_id=9 ORDER BY milestone_stamps")==[("middle",1),("final",1)]
    assert stamp_db.query("SELECT stamp_count FROM customers WHERE id=10")==[(2,)]

def test_intermediate_and_auto_reset_disabled(stamp_db):
    stamp_db.query("UPDATE loyalty_programs SET stamp_reset_after_final=false WHERE id=123")
    first=redeem(stamp_db,"middle")
    assert first["ok"] and first["stamp_count"]==10 and first["reward_unlocked"]
    second=redeem(stamp_db)
    assert second["ok"] and second["stamp_count"]==10 and second["card_cycle"]==1
    assert not second["reward_unlocked"]
    assert not redeem(stamp_db)["ok"]

def test_scope_and_grants(stamp_db):
    assert not redeem(stamp_db,"middle",business=42)["ok"]
    for role in ("anon","authenticated"):
        assert_error(stamp_db,"42501",lambda:redeem(stamp_db,"middle",role=role))
    assert stamp_db.query("SELECT count(*) FROM stamp_reward_claims")==[(0,)]

def test_claim_uniqueness_even_if_other_writer_does_not_lock(stamp_db):
    assert redeem(stamp_db,"middle")["ok"]
    assert_error(stamp_db,"23505",lambda:stamp_db.query("INSERT INTO stamp_reward_claims(business_id,customer_id,card_cycle,milestone_id,milestone_stamps,reward_name) VALUES(41,9,1,'middle',5,'Duplicate')"))
