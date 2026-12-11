import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readKnownCard, rememberJoinedCard, rememberConnectedCard, forgetKnownCard } from '../src/components/joinWelcomeModel.js'
const source = readFileSync(new URL('../src/components/CustomerJoin.jsx', import.meta.url), 'utf8')
test('legacy business key remains readable after upgrade', () => {
  const map = new Map()
  const storage = { getItem: k => map.get(k), setItem: (k,v) => map.set(k,v), removeItem: k => map.delete(k) }
  rememberJoinedCard(storage,'business','original-card','Member')
  assert.equal(readKnownCard(storage,['business__p__program','business']).customerId,'original-card')
  rememberJoinedCard(storage,'business__p__program','original-card','Member')
  assert.equal(readKnownCard(storage,['business__p__program','business']).businessId,'business__p__program')
  forgetKnownCard(storage,['business__p__program'])
  assert.equal(readKnownCard(storage,['business']).customerId,'original-card')
})
test('API failures do not automatically erase saved cards', () => {
  const effect = source.slice(source.indexOf('// Welcome back:'),source.indexOf('const switchCard'))
  assert.doesNotMatch(effect,/forgetKnownCard\(/)
  assert.match(effect,/if \(!response.ok\) return false/)
  assert.match(effect,/for \(const candidate of candidates\)/)
  assert.match(effect,/candidate\.token/)
  assert.match(effect,/if \(!response.ok\) continue/)
  assert.match(effect,/payload\?\.program\?\.public_id !== businessInfo.program_public_id/)
  assert.match(effect,/payload\?\.business\?\.public_id !== businessInfo.public_id/)
})
test('unverified cards do not expose card links', () => {
  assert.match(source,/connectionVerified && knownCard\.customerId/)
  assert.match(source,/Retry connection/)
})

test('recover original card and keep its verification requirement on reload', () => {
  const map=new Map()
  const storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
  rememberJoinedCard(storage,'business','existing-default','Default')
  rememberConnectedCard(storage,'business__p__program',{customer_public_id:'original-card',name:'Member',token:'verified-token'})
  assert.deepEqual(readKnownCard(storage,['business__p__program']),{businessId:'business__p__program',customerId:'original-card',name:'Member',token:'verified-token',recovery:true})
  assert.equal(readKnownCard(storage,['business']).customerId,'existing-default')
})
test('connect row is not gated by QR menu and uses original-card recovery endpoints',()=>{
  assert.match(source,/Already have a card\?/)
  assert.match(source,/!connectionVerified && businessInfo\?\.public_id &&/)
  assert.doesNotMatch(source,/!connectionVerified && menuPublished/)
  assert.match(source,/card\/\$\{action\}/)
  assert.match(source,/candidate\.recovery/)
  assert.match(source,/\(card\.program_public_id \|\| null\) !== \(businessInfo\.program_public_id \|\| null\)/)
  assert.match(source,/rememberConnectedCard\(window\.localStorage,businessSlug/)
})
