// Shared validation for the owner card wizard. No writes or provider calls.
export const CARD_EDITOR_STEPS = [
  'Choose your card type', 'Name your card', 'Choose your card color',
  'Add your logo and cover photo', 'Offer a welcome reward?',
  'Set up your rewards', 'Does your card expire?', 'Review and publish',
]
export const SOLID_WALLET_STYLE = 'minimal'
const integerBetween = (v,min,max) => Number.isInteger(Number(v)) && Number(v)>=min && Number(v)<=max
export function cardStepError(step, f, {hybridAllowed=true, uploading=false}={}) {
  const hybrid=f.card_type==='hybrid'
  if(step===0 && hybrid && !hybridAllowed) return 'Hybrid Card requires Growth or Pro.'
  if(step===1 && !String(f.card_name||'').trim()) return 'Enter your card name.'
  if(step===2 && !/^#[0-9a-f]{6}$/i.test(f.primary_color||'')) return 'Choose a valid card color.'
  if(step===3 && uploading) return 'Please finish uploading your images.'
  if(step===4 || step===5) {
    if(f.welcome_reward_enabled) {
      const t=f.welcome_reward_type||'redeemable'
      if(t==='points' && !(f.card_type==='points'||(hybrid&&f.hybrid_points_enabled!==false))) return 'Choose a welcome reward supported by this card.'
      if(t==='stamps' && !(f.card_type==='stamp'||(hybrid&&f.hybrid_stamps_enabled===true)||(f.card_type==='vip'&&f.vip_progression_type==='stamps'))) return 'Choose a welcome reward supported by this card.'
      if(['points','stamps','fixed_discount','percentage_discount'].includes(t)&&!(Number(f.welcome_reward_value)>0)) return 'Enter the welcome reward amount.'
      if(t==='percentage_discount'&&Number(f.welcome_reward_value)>100) return 'Welcome discount cannot exceed 100%.'
      if(['redeemable','fixed_discount','percentage_discount'].includes(t)&&!String(f.welcome_reward_name||'').trim()) return 'Enter the welcome reward name.'
    }
  }
  if(step===5) {
    if(hybrid && f.hybrid_points_enabled===false && f.hybrid_stamps_enabled!==true) return 'Choose at least one reward program.'
    if(f.card_type==='stamp' || (hybrid && f.hybrid_stamps_enabled===true)) {
      const rows=f.stamp_rewards||[]
      if(!rows.length || rows.some(r=>!integerBetween(r.stamps,1,500)||!String(r.reward_name||'').trim())) return 'Enter a reward name and a valid stamp milestone (1–500).'
      if(new Set(rows.map(r=>Number(r.stamps))).size!==rows.length) return 'Each stamp milestone must have a different number.'
    }
    if(f.card_type==='points' || (hybrid && f.hybrid_points_enabled!==false)) {
      if(!(Number(f.points_per_amount)>0) || !(Number(f.points_amount_pesos)>0)) return 'Enter a positive points earning rate.'
      if((f.points_prizes||[]).some(r=>!String(r.name||'').trim()||!(Number(r.points_cost)>0))) return 'Enter a name and points cost for each reward.'
    }
    if((f.card_type==='membership'&&!f.membership_employee_mode||hybrid)&&!integerBetween(f.membership_duration_days,1,3650)) return 'Enter a valid membership duration.'
    if(f.card_type==='multipass'&&!integerBetween(f.multipass_session_count,2,200)) return 'Enter 2–200 sessions.'
  }
  if(step===6) {
    if(!hybrid && f.card_expiration_enabled && !integerBetween(f.card_validity_days,1,3650)) return 'Enter a card validity of 1–3650 days.'
    if(hybrid) for(const [part,enabled] of [['points',f.hybrid_points_enabled!==false],['stamps',f.hybrid_stamps_enabled===true],['tier',f.hybrid_tier_enabled===true]]) {
      if(enabled&&f['hybrid_'+part+'_expiration_enabled']&&!integerBetween(f['hybrid_'+part+'_validity_days'],1,3650)) return 'Enter a valid '+part+' expiry of 1–3650 days.'
    }
    if(f.card_type==='multipass'&&!integerBetween(f.multipass_validity_days,1,3650)) return 'Enter a valid multi-pass duration.'
  }
  return ''
}
export function cardPublishError(f, options) {
  for(let step=0;step<CARD_EDITOR_STEPS.length-1;step++) {
    const error=cardStepError(step,f,options)
    if(error) return {step,error}
  }
  return null
}
