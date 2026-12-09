"""Isolated field-change eligibility checks; not an iOS emulator."""
import ast
from pathlib import Path
import unittest
from typing import Optional
from types import SimpleNamespace

SOURCE=ast.parse((Path(__file__).resolve().parents[1]/'main.py').read_text())
def node_for(name):
    return next(n for n in SOURCE.body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n.name==name)
def eligible(old,new):
    prior={f['key']:f['value'] for f in old}
    return [f['key'] for f in new if f['key'] in prior and prior[f['key']]!=f['value'] and '%@' in f.get('changeMessage','')]
def execute(nodes,env):
    exec(compile(ast.Module(body=nodes,type_ignores=[]),'<isolated source>','exec'),env)
    return env
class DisplayModelTests(unittest.TestCase):
    def test_identical_announcement_does_not_force_alert(self):
        field={'key':'announcement','value':'Hello','changeMessage':'%@'}
        self.assertEqual(eligible([field],[field]),[])
    def test_changed_field_is_eligible(self):
        field={'key':'announcement','value':'Hello','changeMessage':'%@'}
        self.assertEqual(eligible([field],[dict(field,value='New information')]),['announcement'])
    def test_order_ahead_actual_field(self):
        node=node_for('_oa_apple_order_status_field')
        node.decorator_list=[]
        order={'status':'preparing','order_number':'1'}
        env=execute([node],{'Optional':Optional,'_oa_latest_wallet_order':lambda *args:order})
        f=env[node.name]
        old=f({}, {'name':'Test merchant'})
        order['status']='ready'
        new=f({}, {'name':'Test merchant'})
        self.assertEqual(new['value'],'1 · READY')
        self.assertEqual(eligible([old],[new]),['order_ahead_status'])
        self.assertEqual(eligible([new],[new]),[])
    def test_points_reward_field_is_not_overwritten(self):
        node=node_for('build_apple_pass_json')
        for d in ast.walk(node):
            if isinstance(d,ast.Dict):
                keys=[k.value for k in d.keys if isinstance(k,ast.Constant) and isinstance(k.value,str)]
                self.assertEqual(len(keys),len(set(keys)),f'duplicate pass key at line {d.lineno}')
    def test_membership_reminder_state_transition(self):
        node=node_for('build_apple_pass_json')
        block=next(n for n in node.body if isinstance(n,ast.If) and isinstance(n.test,ast.Name) and n.test.id=='membership_reminder')
        def fields(reminder):
            env=execute([block],dict(membership_reminder=reminder,customer={},program={},business={},card_type='membership',
                order_ahead_action=None,back_fields=[],program_has_membership=lambda p:True,
                build_membership_expiry_reminder_text=lambda *a:('Reminder','Expires '+a[-2])))
            return env['back_fields']
        quiet=fields(None)
        due=fields(dict(stage='tomorrow',expiry_date='2027-01-01'))
        self.assertEqual(eligible(quiet,due),['membership_expiry_reminder'])
        self.assertEqual(eligible(due,due),[])
        self.assertEqual(eligible(due,quiet),[])
    def test_redeemables_display_updates_without_forced_marketing_alert(self):
        node=node_for('build_apple_pass_json')
        block=next(n for n in node.body if isinstance(n,ast.If) and isinstance(n.test,ast.Name) and n.test.id=='current_redeemables')
        def details(items):
            return execute([block],dict(current_redeemables=items,apple_details=[]))['apple_details']
        self.assertEqual(details([])[0][0],'available_now')
        self.assertIn('Birthday reward',details([{'title':'Birthday reward'}])[0][2])
        self.assertIn('Coupon',details([{'title':'Coupon'}])[0][2])
    def test_explicit_opt_out_preserves_values_and_locations(self):
        from copy import deepcopy
        node=node_for('_apply_apple_alert_preferences')
        env=execute([node],{'Optional':Optional})
        f=env[node.name]
        original={'locations':[{'latitude':1,'longitude':2}], 'storeCard':{'backFields':[{'key':'balance','value':'5','changeMessage':'%@'}]}}
        for flag in ({}, {'push_enabled':None}, {'push_enabled':True}):
            self.assertEqual(f(deepcopy(original),flag),original)
        muted=f(deepcopy(original),{'push_enabled':False})
        self.assertEqual(muted['locations'],original['locations'])
        self.assertEqual(muted['storeCard']['backFields'],[{'key':'balance','value':'5'}])

if __name__=='__main__': unittest.main()
