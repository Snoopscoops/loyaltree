import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

// Run the actual inline cashier JavaScript in an isolated, mocked DOM/API.
// No customer records, real credentials or Wallet services are contacted.
const source = readFileSync(new URL('../../backend/main.py', import.meta.url), 'utf8')
function handler(name, nextName) {
  const from = source.indexOf("'async function " + name + "(){'")
  const to = source.indexOf("'async function " + nextName + "(){'", from)
  assert.ok(from >= 0 && to > from)
  return source.slice(from,to).split('\n').map(line=>line.trim())
    .filter(line=>line.startsWith("'") && line.endsWith("'"))
    .map(line=>vm.runInNewContext(line)).join('\n')
}
function page(responses,initial=9) {
  const buttons = { stampBtn:{}, redeemBtn:{} }
  const calls=[], renders=[], login=[]
  const ctx=vm.createContext({
    DATA:{business_public_id:'test-business',customer_public_id:'test-card'},
    stampCount:initial,rewardUnlocked:false,cachedPin:'',document:{getElementById:id=>buttons[id]},
    getSession:()=>({name:'Test cashier'}),authHeaders:()=>({'Authorization':'Bearer fake-session'}),
    clearSession:()=>login.push('cleared'),renderLogin:message=>login.push(message),
    renderCard:(_,message)=>renders.push(message),
    fetch:async(url,options)=>{
      calls.push({url,body:JSON.parse(options.body),method:options.method,headers:options.headers})
      const item=responses.shift()
      assert.ok(item)
      return {status:item.status,ok:item.status===200,json:async()=>item.body}
    }
  })
  vm.runInContext(handler('doStamp','doPoints')+'\n'+handler('doRedeem','doRedeemCoupon'),ctx)
  return {ctx,calls,renders,login,buttons,run:name=>vm.runInContext(name+'()',ctx)}
}
test('cashier adds tenth stamp, redeems, and adds the first stamp in next cycle',async()=>{
  const p=page([{status:200,body:{stamp_count:10,reward_unlocked:true}},
    {status:200,body:{stamp_count:0,reward_unlocked:false,card_cycle:2}},
    {status:200,body:{stamp_count:1,reward_unlocked:false}}])
  await p.run('doStamp')
  assert.equal(p.ctx.stampCount,10)
  assert.equal(p.ctx.rewardUnlocked,true)
  assert.equal(p.buttons.stampBtn.disabled,true)
  await p.run('doRedeem')
  assert.equal(p.ctx.stampCount,0)
  await p.run('doStamp')
  assert.equal(p.ctx.stampCount,1)
  assert.deepEqual(p.calls.map(c=>c.url),['/api/v1/business/test-business/stamp','/api/v1/business/test-business/reward/redeem','/api/v1/business/test-business/stamp'])
  assert.ok(p.calls.every(c=>c.method==='POST'&&c.body.customer_public_id==='test-card'&&c.headers.Authorization==='Bearer fake-session'))
})
test('intermediate redemption uses backend balance rather than faking zero',async()=>{
  const p=page([{status:200,body:{stamp_count:9,reward_unlocked:false}}])
  await p.run('doRedeem')
  assert.equal(p.ctx.stampCount,9)
})
test('409 error preserves balance and shows server reason',async()=>{
  const p=page([{status:409,body:{detail:'Maximum stamp milestone reached'}}],10)
  await p.run('doStamp')
  assert.equal(p.ctx.stampCount,10)
  assert.equal(p.renders.at(-1).ok,false)
  assert.equal(p.renders.at(-1).text,'Maximum stamp milestone reached')
})
test('expired session returns to login',async()=>{
  const p=page([{status:401,body:{detail:'Session expired'}}])
  await p.run('doStamp')
  assert.deepEqual(p.login,['cleared','Session expired'])
})
