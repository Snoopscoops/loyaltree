"""Synthetic-only tests on disposable PostgreSQL."""
from contextlib import closing
from backend.tests.test_menu_order_adjustments_postgres import pg
from backend import staff_pin_migration as migration
from backend import staff_pin_security as security

PEPPER = b"z"*32

def test_additive_migration_preserves_identity_and_repeated_pins(pg):
    pg.query("""CREATE TABLE public.staff(
      id integer primary key,business_id integer,pin text,pin_hash text,
      name text,role text,branch_id integer,is_active boolean,permissions jsonb);
      INSERT INTO staff VALUES
      (1,10,'0042',NULL,'A','cashier',5,true,'{}'),
      (2,10,'0042',NULL,'B','CASHIER',6,true,'{}'),
      (3,20,'0042',NULL,'C','manager',7,true,'{}');""")
    pg.migrate("staff_pin_lookup.draft.sql")
    snapshot=pg.query("SELECT id,business_id,pin,name,role,branch_id,is_active FROM staff ORDER BY id")
    with closing(pg.connect()) as conn:
        conn.set_session(readonly=True)
        assert migration.migrate(conn)==dict(total=3,already_prepared=0,prepared=0,blocked=0)
    with closing(pg.connect()) as conn:
        assert migration.migrate(conn,apply=True,pepper=PEPPER)==dict(total=3,already_prepared=0,prepared=3,blocked=0)
        assert migration.migrate(conn,apply=True,pepper=PEPPER)==dict(total=3,already_prepared=3,prepared=0,blocked=0)
    assert pg.query("SELECT id,business_id,pin,name,role,branch_id,is_active FROM staff ORDER BY id")==snapshot
    rows=pg.query("SELECT pin_hash,pin_lookup FROM staff ORDER BY id")
    assert all(security.verify_staff_pin("0042",r[0],PEPPER) for r in rows)
    assert len({r[0] for r in rows})==3
    assert rows[0][1]==rows[1][1]!=rows[2][1]

def test_migration_blocks_existing_hash_mismatch(pg):
    pg.query("""CREATE TABLE public.staff(id integer primary key,business_id integer,pin text,pin_hash text);
    INSERT INTO staff VALUES(1,10,'0042',NULL);""")
    pg.migrate("staff_pin_lookup.draft.sql")
    digest=security.hash_staff_pin("9999",PEPPER)
    pg.query("UPDATE staff SET pin_hash=%s WHERE id=1",(digest,))
    with closing(pg.connect()) as conn:
        assert migration.migrate(conn,apply=True,pepper=PEPPER)["blocked"]==1
    assert pg.query("SELECT pin_hash,pin_lookup FROM staff")==[(digest,None)]
