"""Isolated geofence schedule and actual backend eligibility tests."""
import ast
import unittest
from pathlib import Path
from datetime import datetime, timezone
from typing import Optional
from backend.geofence_schedule import active, valid_schedule, state_key
SOURCE=ast.parse((Path(__file__).resolve().parents[1]/'main.py').read_text())
def load(name,env):
    node=next(n for n in SOURCE.body if isinstance(n,ast.FunctionDef) and n.name==name)
    node.decorator_list=[]
    scope={'Optional':Optional,**env}
    exec(compile(ast.Module(body=[node],type_ignores=[]),'<isolated>', 'exec'),scope)
    return scope[name]
def ph(h,m=0):
    return datetime(2026,12,10,(h-8)%24,m,tzinfo=timezone.utc)
class GeofenceScheduleTests(unittest.TestCase):
    def test_master_off_overrides_schedule(self):
        for h in range(24):
            self.assertFalse(active(dict(enabled=False,daily_start='08:00',daily_end='22:00'),ph(h)))
    def test_legacy_all_day(self):
        for h in range(24):
            self.assertTrue(active(dict(enabled=True),ph(h)))
    def test_daily_boundaries(self):
        c=dict(enabled=True,daily_start='08:00',daily_end='22:00')
        for h,m,expected in [(7,59,False),(8,0,True),(12,0,True),(21,59,True),(22,0,False)]:
            self.assertEqual(active(c,ph(h,m)),expected)
    def test_overnight(self):
        c=dict(enabled=True,daily_start='22:00',daily_end='06:00')
        for h,m,expected in [(21,59,False),(22,0,True),(0,0,True),(5,59,True),(6,0,False)]:
            self.assertEqual(active(c,ph(h,m)),expected)
    def test_invalid_schedule_fails_closed(self):
        for start,end in [('08:00',None),('24:00','06:00'),('08:00','08:00'),('8:00','22:00')]:
            self.assertFalse(valid_schedule(start,end))
            self.assertFalse(active(dict(enabled=True,daily_start=start,daily_end=end),ph(12)))
    def test_state_changes_on_boundary(self):
        c=dict(enabled=True,daily_start='08:00',daily_end='22:00',updated_at='fixture')
        self.assertNotEqual(state_key(c,ph(7)),state_key(c,ph(8)))
        self.assertEqual(state_key(c,ph(8)),state_key(c,ph(21)))
        self.assertNotEqual(state_key(c,ph(21)),state_key(c,ph(22)))
    def test_apple_location_has_no_nested_distance(self):
        f=load('_apple_location',{'_apple_nearby_text':lambda message,label:message or label})
        loc=f(dict(latitude=14.5,longitude=121,message='Near'),dict(radius_meters=150),'Store')
        self.assertEqual(set(loc),{'latitude','longitude','relevantText'})
    def test_actual_apple_and_google_off_and_outside_hours(self):
        for cfg in [dict(enabled=False),dict(enabled=True,daily_start='08:00',daily_end='22:00')]:
            env={'business_has_plan_feature':lambda *a:True,'_geofence_public':lambda c:c,'_geofence_load':lambda b:cfg,'_geofence_active':lambda c:active(c,ph(23))}
            for name in ['apple_geofence_locations','google_merchant_locations']:
                self.assertEqual(load(name,env)({'id':1}),[])
    def test_apple_filters_highlighted_business_outside_schedule(self):
        base={'id':1,'public_id':'base','name':'Base','config':dict(enabled=True,pins=[dict(latitude=14.5,longitude=121)])}
        other={'id':2,'public_id':'other','name':'Other','config':dict(enabled=True,daily_start='08:00',daily_end='22:00',pins=[dict(latitude=14.6,longitude=121)])}
        env=dict(business_has_plan_feature=lambda *a:True,_geofence_public=lambda c:c,_geofence_load=lambda b:b['config'],_geofence_active=lambda c:active(c,ph(23)),_branch_region_rows=lambda x:[],_customer_geo_region=lambda *a:'Region',_pin_region=lambda *a:'Region',_region_key=lambda s:s,_highlighted_businesses=lambda r:[{'business_public_id':'other'}],safe_get_business=lambda s:other,_apple_location=lambda p,c,l:dict(latitude=p['latitude'],longitude=p['longitude']),GEOFENCE_APPLE_LOCATION_CAP=10)
        self.assertEqual(load('apple_geofence_locations',env)(base),[{'latitude':14.5,'longitude':121.0}])
    def test_test_route_never_broadcasts(self):
        f=load('test_geofence_notification',dict(Header=lambda **kw:None,require_owner_session=lambda *a:None,safe_get_business=lambda p:{'id':1},_geofence_load=lambda b:{},_geofence_public=lambda c:dict(active_now=True,pins=[{}]),business_has_plan_feature=lambda *a:True))
        result=f('test')
        self.assertEqual(result['apple_pushes_sent'],0)
        self.assertFalse(result['google_class_notified'])
        self.assertEqual(result['mode'],'simulation')
if __name__=='__main__': unittest.main()
