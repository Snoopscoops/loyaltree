export const emptyStaffDraft=()=>({name:'',email:'',phone:'',pin:'',role:'cashier',branch_public_id:''})
export const availableStaffBranches=branches=>(branches||[]).filter(b=>b?.public_id&&b.is_active!==false)
export const staffDraftDirty=d=>Boolean(d.name.trim()||d.email.trim()||d.phone.trim()||d.pin)
export function staffInvitePayload(d,branches,existing=[]){
 const name=d.name.trim(),email=d.email.trim().toLowerCase(),phone=d.phone.trim()
 if(!name||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('Enter a name and valid email address.')
 if(!/^[0-9]{4}$/.test(d.pin)||d.pin==='0000') throw Error('Choose a four-digit password (PIN) other than 0000.')
 if(!['cashier','manager'].includes(d.role)) throw Error('Choose Cashier or Manager.')
 const active=availableStaffBranches(branches)
 if(active.length&&!active.some(b=>b.public_id===d.branch_public_id)) throw Error('Choose a branch.')
 if(!active.length&&d.branch_public_id) throw Error('This branch is no longer available.')
 if(existing.some(s=>String(s.email||'').trim().toLowerCase()===email)) throw Error('This email is already on your team.')
 return {name,email,phone:phone||null,pin:d.pin,role:d.role,branch_public_id:d.branch_public_id||null,permissions:{}}
}
