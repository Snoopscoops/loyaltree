"""Exercise persistent limiter on disposable native PostgreSQL, not production."""
from backend.tests.test_menu_order_adjustments_postgres import pg, concurrent_calls, assert_error

FN = "lt_reserve_staff_auth_attempt_v1"
KEY = "a"*64

def test_limit_is_atomic_and_expired_windows_reset(pg):
    pg.migrate("staff_auth_attempt_limits.draft.sql")
    for _ in range(11):
        assert pg.call(FN,"staff_email",KEY)==0
    results=concurrent_calls(lambda:pg.call(FN,"staff_email",KEY),
                             lambda:pg.call(FN,"staff_email",KEY))
    assert sum(r==0 for r in results)==1
    assert all(type(r) is int and 0<=r<=300 for r in results)
    assert pg.query("SELECT attempts FROM lt_staff_auth_attempt_windows")==[(12,)]
    pg.query("UPDATE lt_staff_auth_attempt_windows SET expires_at=now()-interval '1 second'")
    assert pg.call(FN,"staff_email",KEY)==0
    assert pg.query("SELECT attempts FROM lt_staff_auth_attempt_windows")==[(1,)]
    assert pg.call(FN,"staff_email","b"*64)==0
    assert pg.call(FN,"manager_void",KEY)==0
    pg.migrate("staff_auth_attempt_limits.draft.sql")
    assert pg.query("SELECT count(*) FROM lt_staff_auth_attempt_windows")==[(3,)]

def test_public_permissions_invalid_keys_and_cleanup(pg):
    pg.migrate("staff_auth_attempt_limits.draft.sql")
    for role in ("anon","authenticated"):
        assert_error(pg,"42501",lambda:pg.call(FN,"staff_email",KEY,role=role))
        assert_error(pg,"42501",lambda:pg.call("lt_cleanup_staff_auth_attempts_v1",role=role))
        assert_error(pg,"42501",lambda:pg.query("SELECT * FROM lt_staff_auth_attempt_windows",role=role))
    assert_error(pg,"22023",lambda:pg.call(FN,"invalid",KEY))
    assert_error(pg,"22023",lambda:pg.call(FN,"staff_email","not-a-digest"))
    assert pg.call(FN,"staff_email",KEY)==0
    pg.query("UPDATE lt_staff_auth_attempt_windows SET expires_at=now()-interval '2 days'")
    assert pg.call("lt_cleanup_staff_auth_attempts_v1")==1
    assert pg.query("SELECT count(*) FROM lt_staff_auth_attempt_windows")==[(0,)]
