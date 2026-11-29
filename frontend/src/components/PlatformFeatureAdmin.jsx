import React,{useEffect,useState} from 'react'
const features=['support_chat','weekly_recaps','notification_center','team_management','help_center']
export default function PlatformFeatureAdmin({request,reauthenticate,enabled=false}){
 const [rules,setRules]=useState([]),[feature,setFeature]=useState('support_chat'),[audience,setAudience]=useState('merchant'),[business,setBusiness]=useState(''),[on,setOn]=useState(false),[reason,setReason]=useState(''),[confirm,setConfirm]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const ready=enabled&&typeof request==='function'&&typeof reauthenticate==='function'
 useEffect(()=>{let live=true;if(ready)request('').then(r=>{if(live&&Array.isArray(r))setRules(r)}).catch(()=>{if(live)setError('Feature controls unavailable. Sign in again.')});return()=>{live=false}},[ready,request])
 async function save(e){
  e.preventDefault();if(!ready||busy||!confirm||!reason.trim())return
  const id=business.trim()?Number(business):null
  if(id!==null&&(!Number.isSafeInteger(id)||id<=0||audience!=='merchant')){setError('Enter a valid business ID.');return}
  setBusy(true);setError('')
  try{
   if(await reauthenticate()!==true)throw Error()
   await request('',{method:'POST',body:{feature,audience,business_id:id,enabled:on,reason:reason.trim()}})
   setRules(await request(''));setConfirm(false);setReason('')
  }catch{setError('Change not confirmed. Verify permissions and refresh.')}
  finally{setBusy(false)}
 }
 if(!ready)return null
 return <section style={{maxWidth:850,margin:'auto',padding:20}}>
 <h1>Feature Controls</h1><p>Global off overrides business settings. A flag does not grant access or make an unready module available.</p>
 {error&&<p role="alert">{error}</p>}
 <form onSubmit={save} style={{display:'grid',gap:12,background:'white',padding:16,borderRadius:12}}>
 <label>Feature <select value={feature} onChange={e=>{setFeature(e.target.value);setConfirm(false);if(e.target.value==='team_management'){setAudience('team');setBusiness('')}}}>{features.map(f=><option key={f}>{f}</option>)}</select></label>
 <label>Audience <select value={audience} onChange={e=>{setAudience(e.target.value);setBusiness('');setConfirm(false)}}><option value="merchant" disabled={feature==='team_management'}>Merchant</option><option value="team">Team</option></select></label>
 {audience==='merchant'&&<label>Business ID (blank for global) <input inputMode="numeric" value={business} onChange={e=>{setBusiness(e.target.value);setConfirm(false)}}/></label>}
 <label><input type="checkbox" checked={on} onChange={e=>{setOn(e.target.checked);setConfirm(false)}}/> Enable rule</label>
 <label>Reason <textarea required maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setConfirm(false)}}/></label>
 <label><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> Confirm this exact configuration change</label>
 <button disabled={busy||!confirm||!reason.trim()}>Save audited change</button></form>
 <h2>Configured rules</h2>{!rules.length&&<p>No configured rules loaded.</p>}
 {rules.map(r=><p key={[r.feature,r.audience,r.business_id].join(':')}>{r.feature} · {r.audience} · {r.business_id??'Global'} · {r.enabled?'Enabled':'Disabled'}</p>)}
 </section>
}
