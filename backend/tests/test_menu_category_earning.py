from decimal import Decimal
import importlib.util
from pathlib import Path
import pytest

spec = importlib.util.spec_from_file_location("category_earning", Path(__file__).resolve().parents[1] / "menu_category_earning.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
eligible_spending = module.eligible_spending
normalize_rule = module.normalize_rule

def test_default_preserves_existing_total():
    assert eligible_spending([], None, "270.00") == Decimal("270.00")

def test_mixed_categories_addons_and_voids():
    lines = [
        {"category_public_id":"coffee","net_line_total":"150.00"},
        {"category_public_id":"pastry","net_line_total":"120.00"},
        {"category_public_id":"coffee","net_line_total":"85.50"},
        {"category_public_id":"coffee","net_line_total":"90","voided":True},
        {"category_public_id":"coffee","net_line_total":"0","is_reward":True},
    ]
    rule = normalize_rule({"mode":"selected","category_ids":["coffee"]}, ["coffee","pastry"])
    assert eligible_spending(lines, rule, "355.50") == Decimal("235.50")

def test_unknown_category_cannot_be_saved():
    with pytest.raises(ValueError):
        normalize_rule({"mode":"selected","category_ids":["another-business"]}, ["coffee"])

def test_selected_empty_and_unclassified():
    lines = [{"net_line_total":"30"}, {"category_public_id":"coffee","net_line_total":"25"}]
    assert eligible_spending(lines, {"mode":"selected","category_ids":[]}, 55) == 0
    assert eligible_spending(lines, {"mode":"selected","category_ids":["coffee"]}, 55) == 25

@pytest.mark.parametrize("line", [
    {"category_public_id":"coffee"},
    {"category_public_id":"coffee","net_line_total":"NaN"},
    {"category_public_id":"coffee","net_line_total":"-1"},
    {"category_public_id":"coffee","net_line_total":"101"},
])
def test_missing_or_invalid_net_amount_fails_closed(line):
    with pytest.raises(ValueError):
        eligible_spending([line], {"mode":"selected","category_ids":["coffee"]}, 100)
