"""Synthetic-only atomic cutover tests on disposable PostgreSQL."""
from contextlib import closing
import pytest
from backend.tests.test_menu_order_adjustments_postgres import pg, assert_error
from backend import staff_pin_migration as migration
from backend import staff_pin_cutover as cleanup
from backend import staff_pin_security as security

PEPPER = b"z"*32

def test_cutover_is_atomic_and_prevents_plaintext_reintroduction(pg):
    pg.query("""CREATE TABLE public.staff(id integer primary key,business_id integer,pin text,pin_hash text);
      INSERT INTO staff VALUES(1,10,'0042',NULL),(2,20,'0123',NULL);""")
    pg.migrate("staff_pin_lookup.draft.sql")
    with closing(pg.connect()) as conn:
        migration.migrate(conn,apply=True,pepper=PEPPER)
        pg.query("UPDATE staff SET pin_lookup=repeat('0',64) WHERE id=2")
        with pytest.raises(ValueError):
            cleanup.cutover(conn,PEPPER)
        assert pg.query("SELECT count(*) FROM staff WHERE pin IS NOT NULL")==[(2,)]
        pg.query("UPDATE staff SET pin_lookup=%s WHERE id=2",(security.pin_lookup_digest("0123",20,PEPPER),))
        assert cleanup.cutover(conn,PEPPER)==dict(total=2,cleared=2)
        assert cleanup.cutover(conn,PEPPER)==dict(total=2,cleared=0)
    assert pg.query("SELECT count(*) FROM staff WHERE pin IS NULL")==[(2,)]
    assert_error(pg,"23514",lambda:pg.query("UPDATE staff SET pin='1234' WHERE id=1"))
    assert_error(pg,"23514",lambda:pg.query("UPDATE staff SET pin_hash=NULL WHERE id=1"))
    rows=pg.query("SELECT id,pin_hash FROM staff ORDER BY id")
    assert security.verify_staff_pin("0042",rows[0][1],PEPPER)
    assert security.verify_staff_pin("0123",rows[1][1],PEPPER)
