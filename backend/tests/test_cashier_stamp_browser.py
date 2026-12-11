"""Real Chromium, actual cashier page source, isolated simulated API.
No real credentials, production URLs, or database/Wallet writes."""
import ast
import asyncio
import html
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from playwright.sync_api import sync_playwright

SOURCE = (Path(__file__).resolve().parents[1] / "main.py").read_text()

def cashier_html(hybrid=False):
    node = next(n for n in ast.parse(SOURCE).body
                if isinstance(n, ast.AsyncFunctionDef) and n.name == "cashier_stamp_page")
    node.decorator_list = []
    customer = dict(id=1, business_id=2, public_id="fake-card", name="Test Member",
                    stamp_count=9, reward_unlocked=False, points_balance=125,
                    membership_status="active", vip_points=20, tier_stamp_count=3)
    program = dict(card_type="hybrid" if hybrid else "stamp", stamp_goal=10,
                   reward_name="Test reward", points_prizes=[])
    env = dict(json=json, html_lib=html, HTMLResponse=lambda value:value,
               safe_get_customer=lambda _: customer,
               safe_get_business_by_id=lambda _:dict(id=2,public_id="test-business",name="Test Cafe"),
               safe_get_customer_program=lambda *_:program,
               safe_get_active_coupons=lambda _:[],
               effective_loyalty_type=lambda _:"stamp",
               program_has_tier=lambda _:False,
               hybrid_points_enabled=lambda _:hybrid,
               hybrid_stamps_enabled=lambda _:hybrid,
               tier_stamp_value=lambda *_:3,
               hybrid_tier_enabled=lambda _:False,
               hybrid_tier_progression_type=lambda _:"stamps",
               membership_effective_status=lambda _:"active",
               program_is_employee_membership=lambda _:False,
               program_is_employee_experience=lambda _:False,
               program_has_membership=lambda _:False)
    exec(compile(ast.Module(body=[node],type_ignores=[]),"<cashier page>","exec"),env)
    return asyncio.run(env["cashier_stamp_page"]("fake-card"))

@pytest.mark.parametrize("hybrid",[False,True])
def test_browser_login_stamp_redeem_and_add(hybrid):
    # Synthetic responses: standalone reset; Hybrid retains its independent
    # reward balance on redemption (legacy behavior). Other balances untouched.
    responses = []
    count = 9
    rendered_page = cashier_html(hybrid)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        def serve(route):
            nonlocal count
            req=route.request
            url=req.url
            if url=="http://cashier.test/stamp/fake-card":
                route.fulfill(status=200,content_type="text/html",body=rendered_page)
                return
            base="http://cashier.test/api/v1/business/test-business/"
            if url==base+"staff/session":
                route.fulfill(status=401,json={"detail":"No session"})
                return
            if url==base+"staff/verify-pin":
                assert req.post_data_json["email"]=="test@example.invalid"
                route.fulfill(status=200,json={"success":True,"name":"Test Staff","session_token":"isolated-token","expires_in_hours":1})
                return
            if url in (base+"stamp",base+"reward/redeem"):
                assert req.method=="POST" and req.headers.get("authorization")=="Bearer isolated-token"
                assert req.post_data_json["customer_public_id"]=="fake-card"
                if url.endswith("/stamp"):
                    if count>=10:
                        route.fulfill(status=409,json={"detail":"Maximum stamp milestone reached"})
                        return
                    count+=1
                    responses.append("stamp")
                    route.fulfill(status=200,json={"stamp_count":count,"reward_unlocked":count==10})
                else:
                    count=10 if hybrid else 0
                    responses.append("redeem")
                    route.fulfill(status=200,json={"stamp_count":count,"reward_unlocked":False})
                return
            route.abort()
        page.route("**/*",serve)
        page.goto("http://cashier.test/stamp/fake-card")
        page.locator("#email").fill("test@example.invalid")
        page.locator("#pin").fill("1234")
        page.locator("#loginBtn").click()
        page.locator("#stampBtn").click()
        page.locator("#redeemBtn").wait_for()
        assert "10 / 10" in page.locator(".stamps").inner_text()
        page.locator("#redeemBtn").click()
        page.locator(".msg-ok").get_by_text("Reward redeemed!").wait_for()
        assert ("10 / 10" if hybrid else "0 / 10") in page.locator(".stamps").inner_text()
        page.locator("#stampBtn").click()
        if hybrid:
            page.locator(".msg-err").wait_for()
            assert "125 reward points" in page.locator(".stamps").inner_text()
            assert "10 / 10" in page.locator(".stamps").inner_text()
            assert responses==["stamp","redeem"]
        else:
            page.locator(".msg-ok").get_by_text("Stamp added! 1 total.").wait_for()
            assert "1 / 10" in page.locator(".stamps").inner_text()
            assert responses==["stamp","redeem","stamp"]
        assert not errors
        browser.close()
