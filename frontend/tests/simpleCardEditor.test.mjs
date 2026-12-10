import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {CARD_EDITOR_STEPS,SOLID_WALLET_STYLE,cardStepError,cardPublishError} from '../src/components/simpleCardEditorModel.js'
const base={card_type:'stamp',card_name:'Coffee Rewards',primary_color:'#6b21a8',stamp_rewards:[{stamps:5,reward_name:'10% discount'},{stamps:10,reward_name:'Free drink'}],welcome_reward_enabled:false,card_expiration_enabled:false}
test('eight ordered steps, no description or design presets',()=>{
 assert.deepEqual(CARD_EDITOR_STEPS,['Choose your card type','What is your card name?','Choose your card color','Upload your logo and cover photo','Do you want to give a welcome reward?','Add your rewards','Does your card expire?','Review and publish'])
 assert.equal(SOLID_WALLET_STYLE,'minimal')
 assert.equal(cardPublishError(base),null)
})
test('invalid or repeated milestone cannot publish; valid multi-milestone config preserved',()=>{
 assert.equal(cardStepError(5,base),'')
 assert.match(cardStepError(5,{...base,stamp_rewards:[{stamps:5,reward_name:'A'},{stamps:5,reward_name:'B'}]}),/different/)
 assert.match(cardStepError(5,{...base,stamp_rewards:[{stamps:5,reward_name:''}]}),/reward name/)
 assert.equal(cardPublishError({...base,card_name:''}).step,1)
})
test('welcome reward optional and compatible with chosen card',()=>{
 assert.equal(cardStepError(5,{...base,welcome_reward_enabled:false,welcome_reward_name:''}),'')
 assert.match(cardStepError(5,{...base,welcome_reward_enabled:true,welcome_reward_type:'redeemable',welcome_reward_name:''}),/name/)
 assert.equal(cardStepError(5,{...base,welcome_reward_enabled:true,welcome_reward_type:'redeemable',welcome_reward_name:'Free coffee'}),'')
 assert.match(cardStepError(5,{...base,welcome_reward_enabled:true,welcome_reward_type:'points',welcome_reward_value:10}),/supported/)
})
test('expiration optional, hybrid cycles independent, multi-pass duration remains required',()=>{
 assert.equal(cardStepError(6,{...base,card_validity_days:''}),'')
 assert.match(cardStepError(6,{...base,card_expiration_enabled:true,card_validity_days:0}),/validity/)
 assert.equal(cardStepError(6,{...base,card_expiration_enabled:true,card_validity_days:365}),'')
 assert.equal(cardStepError(6,{card_type:'hybrid',hybrid_points_enabled:true,hybrid_stamps_enabled:true,hybrid_points_expiration_enabled:true,hybrid_points_validity_days:365,hybrid_stamps_expiration_enabled:false}),'')
 assert.match(cardStepError(6,{card_type:'multipass',multipass_validity_days:0}),/multi-pass/)
})
test('editor uses shared workflow, solid payload and config load guard',()=>{
 const source=readFileSync(new URL('../src/components/LoyaltyCardCustomizer.jsx',import.meta.url),'utf8')
 assert.match(source,/const simpleEditor = guided \|\| !advancedEditing/)
 assert.match(source,/if \(simpleEditor\)/)
 assert.match(source,/wallet_style: SOLID_WALLET_STYLE/)
 assert.match(source,/if \(!configReady\) return/)
 assert.doesNotMatch(source,/Choose a look/)
 assert.doesNotMatch(source,/Description:<\/b>/)
})
