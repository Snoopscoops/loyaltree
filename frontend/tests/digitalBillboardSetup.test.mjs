import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const source=readFileSync(new URL('../src/components/DigitalBillboard.jsx',import.meta.url),'utf8')
test('guided billboard reveals details immediately on Yes',()=>{
 const guided=source.slice(source.indexOf('if(wizard) return'),source.indexOf('const minRadius'))
 assert.match(guided,/choice===true && <div className="lt-billboard-card lt-setup-billboard-details"/)
 assert.match(guided,/maxLength=\{120\}/)
 assert.match(guided,/NearbyPinMap/)
 assert.match(guided,/Start time/)
 assert.match(guided,/End time/)
 assert.doesNotMatch(guided,/guideStep/)
})
test('No skips without writes and Yes validates before saving',()=>{
 const next=source.slice(source.indexOf('const guideNext'),source.indexOf('if(wizard) return'))
 assert.ok(next.indexOf('guideProblem()')<next.indexOf('await save('))
 assert.ok(next.indexOf('if(!management&&choice===false){onNext?.();return}')<next.indexOf('await save('))
})

test('guided branch setup offers explicit device location and keeps manual map fallback',()=>{
 const guided=source.slice(source.indexOf('if(wizard) return'),source.indexOf('const minRadius'))
 assert.match(guided,/onClick=\{\(\)=>useMyLocation\(index\)\}/)
 assert.match(guided,/Use my location/)
 assert.match(guided,/NearbyPinMap/)
 assert.match(source,/navigator\.geolocation\.getCurrentPosition/)
 assert.match(source,/enableHighAccuracy:true,timeout:15000,maximumAge:0/)
 assert.match(source,/Location permission denied/)
 assert.match(source,/pin===target/)
 assert.match(guided,/disabled=\{saving\|\|locating!==null\|\|choice===null\}/)
})

test('dashboard uses the same simple editor in management mode',()=>{
 const owner=readFileSync(new URL('../src/components/OwnerDashboard.jsx',import.meta.url),'utf8')
 assert.match(owner,/activeTab === 'billboard' && <div className="lt-setup-body lt-billboard-workspace"/)
 assert.match(owner,/active guided management onNext/)
 assert.match(source,/setChoice\(management\?loaded.enabled:null\)/)
 assert.match(source,/await save\(\{\.\.\.savedForm.current,enabled:false\},true\)/)
 assert.match(source,/management\?'Save settings'/)
})
