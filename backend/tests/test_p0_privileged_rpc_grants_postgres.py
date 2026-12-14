"""ACL draft tests using synthetic functions in disposable PostgreSQL only."""
import pytest
from backend.tests.test_menu_order_adjustments_postgres import pg, assert_error

SIGNATURES = [
  "activate_gift_card_atomic(integer,bigint)",
  "bind_gift_card_wallet_atomic(bigint,text,text,text)",
  "claim_gift_card_atomic(bigint,text,text,text,text,text,integer)",
  "claim_wallet_sync_jobs(integer)",
  "confirm_order_ahead_payment_with_capacity(bigint,text,text)",
  "create_order_ahead_order_with_capacity(text,integer,integer,integer,text,text,timestamp with time zone,text,numeric,numeric,integer)",
  "menu_servings_order_trigger()",
  "next_special_business_invoice_number()",
  "next_special_business_receipt_number()",
  "pos_commit_points_redemption(uuid,text)",
  "pos_mark_redemption_discount_applied(uuid,text,jsonb)",
  "pos_release_benefit(uuid,text)",
  "pos_release_coupon(uuid,text)",
  "pos_release_points_redemption(uuid,text)",
  "pos_reserve_coupon(integer,uuid,integer,uuid,integer,integer,integer,text,text,numeric,integer)",
  "pos_reserve_points_redemption(integer,uuid,integer,integer,integer,text,text,integer,numeric,numeric,numeric,integer)",
  "pos_reverse_points_redemption(uuid,text)",
  "redeem_gift_card_atomic(integer,bigint,numeric,integer,integer,integer,text,text)",
  "reserve_announcement_quota(integer,timestamp with time zone,integer,uuid)"
]
DRAFT = "p0_privileged_rpc_grants.draft.sql"


def seed(pg, omit=None):
    for signature in SIGNATURES:
        if signature == omit:
            continue
        if signature == "menu_servings_order_trigger()":
            # Disposable fixture may already have this trigger function.
            pg.query("CREATE OR REPLACE FUNCTION public."+signature+" RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN NEW; END $$")
        else:
            pg.query("CREATE FUNCTION public."+signature+" RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$")
        pg.query("GRANT EXECUTE ON FUNCTION public."+signature+" TO anon,authenticated,service_role")


def test_restrict_exact_functions_without_breaking_trigger_or_service(pg):
    seed(pg)
    pg.query("CREATE TABLE public.p0_trigger_test(id integer); CREATE TRIGGER p0_trigger BEFORE INSERT ON public.p0_trigger_test FOR EACH ROW EXECUTE FUNCTION public.menu_servings_order_trigger(); GRANT INSERT ON public.p0_trigger_test TO service_role")
    pg.migrate(DRAFT)
    pg.migrate(DRAFT)
    for signature in SIGNATURES:
        assert pg.query("SELECT has_function_privilege('anon',%s,'EXECUTE'),has_function_privilege('authenticated',%s,'EXECUTE'),has_function_privilege('service_role',%s,'EXECUTE')",("public."+signature,)*3)==[(False,False,True)]
    assert pg.call("next_special_business_invoice_number")==1
    assert_error(pg,"42501",lambda:pg.call("next_special_business_invoice_number",role="anon"))
    pg.query("INSERT INTO public.p0_trigger_test VALUES(1)",role="service_role")
    assert pg.query("SELECT count(*) FROM public.p0_trigger_test")==[(1,)]


def test_missing_signature_aborts_all_revocations(pg):
    seed(pg,omit=SIGNATURES[-1])
    with pytest.raises(pg.driver.Error):
        pg.migrate(DRAFT)
    assert pg.query("SELECT has_function_privilege('anon','public.activate_gift_card_atomic(integer,bigint)','EXECUTE')")==[(True,)]
