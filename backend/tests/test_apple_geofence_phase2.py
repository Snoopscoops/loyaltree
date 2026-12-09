"""Offline geofence payload, branch and refresh tests; no real providers."""
import ast
import os
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import Optional
from datetime import datetime
SOURCE=ast.parse((Path(__file__).resolve().parents[1]/'main.py').read_text())
def node(name):
    return next(n for n in SOURCE.body if isinstance(n,ast.FunctionDef) and n.name==name)
def load(names,env):
    env.update(__name__='backend.main',__package__='backend',os=os)
    nodes=[node(n) for n in names]
    for n in nodes:n.decorator_list=[]
    exec(compile(ast.Module(body=nodes,type_ignores=[]),'<geofence>','exec'),env)
    return env
class HTTPError(Exception):
    def __init__(self,status_code,detail):self.status_code=status_code;super().__init__(detail)
def base():
    return dict(GEOFENCE_MIN_RADIUS_METERS=100,GEOFENCE_MAX_RADIUS_METERS=150,GEOFENCE_APPLE_LOCATION_CAP=10,
                GEOFENCE_DEFAULT_MESSAGE='Nearby',HTTPException=HTTPError,Header=lambda **kw:None,datetime=datetime,Optional=Optional)
class GeofenceTests(unittest.TestCase):
    def test_location_schema_and_invalid_coordinates(self):
        env=load(['_geofence_public','_apple_nearby_text','_apple_location'],base())
        cfg=env['_geofence_public']({'radius_meters':125,'pins':[{'latitude':14.5,'longitude':121.0},{'latitude':91,'longitude':121},{'latitude':float('nan'),'longitude':0}]})
        self.assertEqual(len(cfg['pins']),1)
        location=env['_apple_location'](cfg['pins'][0],cfg,'Shop')
        self.assertEqual(set(location),{'latitude','longitude','relevantText'})
        builder=node('build_apple_pass_json')
        self.assertTrue(any(isinstance(n,ast.Subscript) and isinstance(n.slice,ast.Constant) and n.slice.value=='maxDistance' and isinstance(n.ctx,ast.Store) for n in ast.walk(builder)))
    def test_refresh_on_radius_pin_and_message_edits(self):
        for change in ({'radius_meters':100},{'message':'New text'},{'pins':[SimpleNamespace(branch_public_id='one',label='Shop',message=None,latitude=14.7,longitude=121)]},{'enabled':False}):
            self._save(change,True)
        self._save({},False)
    def _save(self,change,expected):
        pin=SimpleNamespace(branch_public_id='one',label='Shop',message=None,latitude=14.5,longitude=121)
        old={'enabled':True,'message':'Nearby','radius_meters':150,'max_per_day':1,'max_per_week':3,'pins':[dict(branch_public_id='one',label='Shop',message='Nearby',latitude=14.5,longitude=121)]}
        business={'id':1,'public_id':'shop','geofence_config':old}
        refreshed=[]
        class Q:
            def update(self,x):self.values=x;return self
            def eq(self,*a):return self
            def execute(self):return SimpleNamespace(data=[])
        env=load(['_geofence_public','save_geofence_config'],{**base(),'GeofenceConfigUpdate':object,'require_owner_session':lambda *a:None,'safe_get_business':lambda _:business,'business_has_plan_feature':lambda *a:True,'_geofence_branch_rows':lambda _:[{'public_id':'one'}],'_geofence_load':lambda b:b['geofence_config'],'supabase':SimpleNamespace(table=lambda _:Q()),'sync_google_geofence_locations':lambda _:None,'_refresh_saved_geofence_passes':lambda b:refreshed.append(b)})
        payload=SimpleNamespace(**{**old,'pins':[pin],**change})
        env['save_geofence_config']('shop',payload,'test')
        self.assertEqual(bool(refreshed),expected)
    def test_foreign_branch_is_rejected(self):
        with self.assertRaises(HTTPError) as ctx:
            self._save({'pins':[SimpleNamespace(branch_public_id='other',label='Shop',message=None,latitude=14.5,longitude=121)]},False)
        self.assertEqual(ctx.exception.status_code,400)
    def test_dry_run_never_calls_push_providers(self):
        business={'id':1}
        cfg={'enabled':True,'pins':[{'latitude':14.5,'longitude':121}]}
        env=load(['_geofence_public','test_geofence_notification'],{**base(),'require_owner_session':lambda *a:None,'safe_get_business':lambda _:business,'business_has_plan_feature':lambda *a:True,'_geofence_load':lambda _:cfg,'apple_geofence_locations':lambda _:[{'latitude':14.5,'longitude':121}],'verify_google_geofence_locations':lambda _:[],'google_merchant_locations':lambda _:[]})
        result=env['test_geofence_notification']('shop','test')
        self.assertEqual(result['test_mode'],'dry_run')
        self.assertEqual(result['apple_pushes_sent'],0)
        self.assertFalse(result['google_class_notified'])
    def test_invalid_legacy_frequency_values_do_not_break_pass(self):
        env=load(['_geofence_public'],base())
        cfg=env['_geofence_public']({'max_per_day':'invalid','max_per_week':float('inf')})
        self.assertEqual((cfg['max_per_day'],cfg['max_per_week']),(1,3))

    def test_targeted_dry_run_is_merchant_scoped_and_never_pushes(self):
        business={'id':7}
        customer={'public_id':'fixture','business_id':7}
        cfg={'enabled':True,'pins':[{'latitude':14.5,'longitude':121}]}
        calls=[]
        class Q:
            def select(self,*args): return self
            def eq(self,key,value): calls.append((key,value)); return self
            def limit(self,*args): return self
            def execute(self):
                return SimpleNamespace(data=[customer] if calls[-1]==('public_id','fixture') else [])
        env=load(['_geofence_public','test_geofence_notification'],{
            **base(),'Optional':Optional,'require_owner_session':lambda *a:None,
            'safe_get_business':lambda _:business,'business_has_plan_feature':lambda *a:True,
            '_geofence_load':lambda _:cfg,'supabase':SimpleNamespace(table=lambda _:Q()),
            'apple_geofence_locations':lambda b,c:[{'latitude':14.5,'longitude':121,'relevantText':'Nearby'}] if c is customer else self.fail('wrong customer'),
            'verify_google_geofence_locations':lambda _:[],'google_merchant_locations':lambda _:[],
        })
        f=env['test_geofence_notification']
        result=f('shop','test','fixture')
        self.assertEqual(calls,[('business_id',7),('public_id','fixture')])
        self.assertEqual(result['members_checked'],1)
        self.assertEqual(result['apple_pushes_sent'],0)
        self.assertFalse(result['google_class_notified'])
        self.assertNotIn('customer_public_id',result)
        with self.assertRaises(HTTPError) as ctx: f('shop','test','foreign')
        self.assertEqual(ctx.exception.status_code,404)

    def test_actual_pass_builder_relevance_block_removes_locations_when_disabled(self):
        builder=node('build_apple_pass_json')
        assignment=next(n for n in builder.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='geofence_locations' for t in n.targets))
        index=builder.body.index(assignment)
        block=builder.body[index+1]
        code=compile(ast.Module(body=[assignment,block],type_ignores=[]),'<relevance>','exec')
        locations=[{'latitude':14.5,'longitude':121.0,'relevantText':'Nearby'}]
        for enabled in (True,False):
            env={'business':{},'customer':{},'pass_dict':{},'apple_geofence_locations':lambda *a:locations if enabled else [],
                 '_geofence_public':lambda _: {'radius_meters':125},'_geofence_load':lambda _: {}}
            exec(code,env)
            self.assertEqual(env['pass_dict'],{'locations':locations,'maxDistance':125} if enabled else {})

    def test_refresh_paginates_and_scopes_customers(self):
        calls, pushes, logs = [], [], []
        class Q:
            def select(self, *a): return self
            def eq(self, key, value):
                self.scope = (key, value)
                return self
            def order(self, *a): return self
            def range(self, start, end):
                self.bounds = (start, end)
                return self
            def execute(self):
                calls.append((self.scope, self.bounds))
                start, end = self.bounds
                return SimpleNamespace(data=[{'public_id': str(i)} for i in range(start, min(end + 1, 401))])
        def push(ids, business):
            pushes.append((ids, business['id']))
            return len(ids)
        env=load(['_refresh_saved_geofence_passes'], {
            'supabase': SimpleNamespace(table=lambda _:Q()),
            '_push_apple_wallet_to_customer_public_ids': push,
            '_geofence_load': lambda _: {'enabled': True},
            'log_event': lambda *args, **kwargs: logs.append((args,kwargs)),
        })
        self.assertEqual(env['_refresh_saved_geofence_passes']({'id':7,'public_id':'shop'}),401)
        self.assertEqual(calls,[(('business_id',7),(0,199)),(('business_id',7),(200,399)),(('business_id',7),(400,599))])
        self.assertEqual([len(ids) for ids,_ in pushes],[200,200,1])
        self.assertEqual(len(set(i for ids,_ in pushes for i in ids)),401)
        self.assertTrue(all(scope==7 for _,scope in pushes))
        self.assertEqual(logs[-1][1]['delivery_status'],'unconfirmed')

    def test_plan_region_branch_and_duplicate_filters(self):
        business={'id':1,'public_id':'one','geo_region':'Manila','name':'Shop'}
        pins=[dict(branch_public_id='valid',latitude=14.5,longitude=121),
              dict(branch_public_id='valid',latitude=14.50000001,longitude=121),
              dict(branch_public_id='stale',latitude=14.6,longitude=121),
              dict(branch_public_id='remote',latitude=15,longitude=120)]
        cfg={'enabled':True,'pins':pins}
        env=load(['_geofence_public','_apple_nearby_text','_apple_location','_clean_region','_region_key','_pin_region','apple_geofence_locations'],
            {**base(),'business_has_plan_feature':lambda *args:True,'_geofence_load':lambda _:cfg,
            '_branch_region_rows':lambda _:[{'public_id':'valid','geo_region':'Manila'},{'public_id':'remote','geo_region':'Other'}],
            '_customer_geo_region':lambda *args:'Manila','_highlighted_businesses':lambda _:[]})
        result=env['apple_geofence_locations'](business)
        self.assertEqual(len(result),1)
        self.assertEqual(result[0]['latitude'],14.5)
        env['business_has_plan_feature']=lambda *args:False
        self.assertEqual(env['apple_geofence_locations'](business),[])
if __name__=='__main__':unittest.main()
