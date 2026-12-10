import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {emptyStaffDraft,availableStaffBranches,staffInvitePayload,staffDraftDirty} from '../src/components/staffSetupModel.js'
const branches=[{public_id:'a',name:'Main'},{public_id:'b',name:'Second',is_active:true},{public_id:'c',name:'Closed',is_active:false}]
const draft={...emptyStaffDraft(),name:'Test Person',email:'TEST@example.com',pin:'4826',branch_public_id:'a'}
test('staff role and branch selected independently',()=>{
 assert.equal(staffInvitePayload(draft,branches).role,'cashier')
 assert.deepEqual(staffInvitePayload({...draft,role:'manager',branch_public_id:'b'},branches),{name:'Test Person',email:'test@example.com',phone:null,pin:'4826',role:'manager',branch_public_id:'b',permissions:{}})
 assert.deepEqual(availableStaffBranches(branches).map(b=>b.public_id),['a','b'])
})
test('invalid branch, role, duplicate and incomplete data fail before invitation',()=>{
 for(const branch_public_id of ['','c','other']) assert.throws(()=>staffInvitePayload({...draft,branch_public_id},branches),/branch/)
 assert.throws(()=>staffInvitePayload({...draft,role:'owner'},branches),/Cashier or Manager/)
 for(const pin of ['','0000','abcd','12345']) assert.throws(()=>staffInvitePayload({...draft,pin},branches),/four-digit/)
 assert.throws(()=>staffInvitePayload(draft,branches,[{email:'test@example.com'}]),/already/)
 assert.throws(()=>staffInvitePayload(emptyStaffDraft(),branches),/name and valid email/)
 assert.equal(staffDraftDirty(emptyStaffDraft()),false)
 assert.equal(staffDraftDirty(draft),true)
 assert.equal(staffInvitePayload({...draft,branch_public_id:''},[]).branch_public_id,null)
})
test('adding staff does not advance tutorial and Next is independent',()=>{
 const component=readFileSync(new URL('../src/components/StaffSetup.jsx',import.meta.url),'utf8')
 const owner=readFileSync(new URL('../src/components/OwnerDashboard.jsx',import.meta.url),'utf8')
 assert.match(component,/Add more staff/)
 assert.match(component,/await invite\(payload\)/)
 assert.match(component,/onClick=\{next\}/)
 assert.match(owner,/<StaffSetup staff=\{staff\}/)
 assert.doesNotMatch(owner,/submitCashierInsideTutorial/)
})
