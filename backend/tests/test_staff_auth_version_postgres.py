"""Draft staff-session version migration tested on disposable PostgreSQL only."""
from backend.tests.test_menu_order_adjustments_postgres import pg


def test_staff_auth_version_changes_are_atomic(pg):
    pg.query("""
    CREATE TABLE public.staff (
        id integer primary key, business_id integer, pin text, pin_hash text,
        email text, role text, branch_id integer, is_active boolean,
        permissions jsonb, name text
    );
    INSERT INTO public.staff VALUES
        (1,41,'0042',NULL,'staff@example.invalid','cashier',7,true,'{}','Test'),
        (2,42,'0042',NULL,'other@example.invalid','manager',9,true,'{}','Other');
    GRANT SELECT,UPDATE ON public.staff TO service_role;
    """)
    pg.migrate("staff_auth_version.draft.sql")
    assert pg.query("SELECT id,auth_version FROM staff ORDER BY id") == [(1,0),(2,0)]
    pg.query("UPDATE staff SET name='Changed',auth_version=999 WHERE id=1",role="service_role")
    assert pg.query("SELECT auth_version FROM staff WHERE id=1") == [(0,)]
    for statement, expected in [
        ("UPDATE staff SET pin='0043' WHERE id=1",1),
        ("UPDATE staff SET pin_hash='synthetic' WHERE id=1",2),
        ("UPDATE staff SET branch_id=8 WHERE id=1",3),
        ("UPDATE staff SET role='manager' WHERE id=1",4),
        ("UPDATE staff SET permissions='{\"test\":true}' WHERE id=1",5),
        ("UPDATE staff SET is_active=false WHERE id=1",6),
    ]:
        pg.query(statement,role="service_role")
        assert pg.query("SELECT id,auth_version FROM staff ORDER BY id") == [(1,expected),(2,0)]
    pg.migrate("staff_auth_version.draft.sql")
    assert pg.query("SELECT id,auth_version FROM staff ORDER BY id") == [(1,6),(2,0)]
    assert pg.query("SELECT has_function_privilege('anon','public.lt_staff_auth_version_guard()','EXECUTE'),has_function_privilege('authenticated','public.lt_staff_auth_version_guard()','EXECUTE')") == [(False,False)]
