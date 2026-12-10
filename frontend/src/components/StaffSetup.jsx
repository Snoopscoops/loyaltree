import React,{useState,useRef} from 'react'
import {emptyStaffDraft,availableStaffBranches,staffDraftDirty,staffInvitePayload} from './staffSetupModel'
import './staff-setup.css'

export default function StaffSetup({staff,branches,invite,onNext,onAdded}){
 const [draft,setDraft]=useState(emptyStaffDraft)
 const [added,setAdded]=useState([])
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [adding,setAdding]=useState(true)
 const lock=useRef(false)
 const choices=availableStaffBranches(branches)
 const team=[...(staff||[]).filter(s=>['cashier','manager'].includes(s.role)),...added.filter(a=>!(staff||[]).some(s=>String(s.email||'').toLowerCase()===a.email))]
 const change=(key,value)=>{setDraft(d=>({...d,[key]:value}));setError('')}
 async function submit(e){
   e.preventDefault()
   if(lock.current)return
   let payload
   try{payload=staffInvitePayload(draft,branches,team)}catch(err){setError(err.message);return}
   lock.current=true;setBusy(true);setError('')
   try{
     await invite(payload)
     const {pin: _credential,...member}=payload
     setAdded(a=>[...a,member])
     setDraft(emptyStaffDraft())
     setAdding(false)
     // Stay in this step until the owner chooses Next.
     Promise.resolve(onAdded?.()).catch(()=>{})
   }catch(err){setError(err.message||'Could not add staff. Try again.')}
   finally{lock.current=false;setBusy(false)}
 }
 const next=()=>{
   if(lock.current)return
   if(adding&&staffDraftDirty(draft)){setError('Add this staff member or clear the form before continuing.');return}
   onNext()
 }
 return <section className="lt-staff-setup" aria-label="Set up your team">
   <p>Choose who will help run your business. You can add as many staff members as you need, or continue without adding anyone.</p>
   {team.length>0&&<ul className="lt-staff-setup-list" aria-label="Your team">{team.map((s,i)=><li key={s.public_id||s.email||i}><strong>{s.name}</strong><span>{s.role==='manager'?'Manager':'Cashier'}{s.is_active===false?' · Inactive':''}{choices.find(b=>b.public_id===s.branch_public_id)?.name?' · '+choices.find(b=>b.public_id===s.branch_public_id).name:''}</span></li>)}</ul>}
   {added.length>0&&<p role="status">{added.length} staff member(s) added. Share the chosen PIN privately with each staff member.</p>}
   {error&&<p role="alert" className="lt-staff-setup-error">{error}</p>}
   {adding?<form onSubmit={submit}>
     <label>Staff name<input required value={draft.name} onChange={e=>change('name',e.target.value)} placeholder="Full name" disabled={busy}/></label>
     <label>Email address<input required type="email" value={draft.email} onChange={e=>change('email',e.target.value)} placeholder="name@example.com" disabled={busy}/></label>
     <label>Phone (optional)<input type="tel" value={draft.phone} onChange={e=>change('phone',e.target.value)} placeholder="09XXXXXXXXX" disabled={busy}/></label>
     <label>Password (4-digit PIN)<input required type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{4}" maxLength={4} value={draft.pin} onChange={e=>change('pin',e.target.value.replace(/[^0-9]/g,'').slice(0,4))} placeholder="Choose a PIN" disabled={busy}/><small>Used for staff login and cashier verification. Do not use 0000.</small></label>
     <fieldset disabled={busy}><legend>What is their role?</legend><div className="lt-staff-roles">{[['cashier','Cashier','Process orders and rewards'],['manager','Manager','Manage branch operations']].map(([value,title,description])=><label key={value} className={draft.role===value?'selected':''}><input type="radio" name="setup-staff-role" value={value} checked={draft.role===value} onChange={()=>change('role',value)}/><strong>{title}</strong><small>{description}</small></label>)}</div></fieldset>
     {choices.length>0?<label>Which branch?<select required disabled={busy} value={draft.branch_public_id} onChange={e=>change('branch_public_id',e.target.value)}><option value="">Choose a branch</option>{choices.map(b=><option key={b.public_id} value={b.public_id}>{b.name}</option>)}</select></label>:<p>No active branches yet. You can assign a branch later in Team settings.</p>}
     <button type="submit" disabled={busy}>{busy?'Adding…':'Add staff member'}</button>
     {staffDraftDirty(draft)&&<button className="secondary" type="button" disabled={busy} onClick={()=>{setDraft(emptyStaffDraft());setError('');setAdding(false)}}>Clear form</button>}
   </form>:<button type="button" className="secondary" onClick={()=>setAdding(true)}>+ Add more staff</button>}
   <button type="button" disabled={busy} onClick={next}>Next →</button>
 </section>
}
