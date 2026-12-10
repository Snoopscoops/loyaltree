import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const read=name=>readFileSync(new URL('../src/components/'+name,import.meta.url),'utf8')
test('reservation setup displays details inline and skips without saving settings',()=>{
 const source=read('NativeBookings.jsx')
 assert.match(source,/choice===true&&\(!data\|\|!settings/)
 assert.match(source,/choice===false\)\{onNext\?\.\(\);return\}/)
 assert.match(source,/if\(draft\|\|missingKinds.length\)/)
 assert.doesNotMatch(source,/guideStep/)
})
test('digital menu details open inline with explicit preview before publishing',()=>{
 const source=read('QRMenuSection.jsx')
 assert.match(source,/guideChoice===true&&<div className="lt-qb-form lt-inline-menu-details"/)
 assert.match(source,/guideChoice===false\)\{finishGuide\(\);return\}/)
 assert.match(source,/if\(!preview\?\.items\?\.length\)/)
 assert.match(source,/await publish\(true\)/)
 assert.doesNotMatch(source,/guideStep/)
})
