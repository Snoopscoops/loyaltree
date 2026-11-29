import React, { useCallback, useEffect, useState } from 'react'

export const TEAM_ROLES = [
  ['super_admin', 'Super Admin', 'Platform administration and critical approvals'],
  ['operations_admin', 'Operations', 'Clients, onboarding and operations'],
  ['finance_admin', 'Finance', 'Billing and financial reports'],
  ['technical_admin', 'Technical', 'System health and integrations'],
  ['support_lead', 'Support Lead', 'Support queue and assignments'],
  ['support_agent', 'Support Agent', 'Assigned support conversations'],
  ['sales_accounts', 'Sales & Accounts', 'Client relationships and CRM'],
  ['analyst', 'Analyst', 'Authorized aggregate reports'],
]
const label = id => TEAM_ROLES.find(([key]) => key === id)?.[1] || id
const panel = { border: '1px solid #dce7e5', borderRadius: 16, padding: 20, background: '#fff', color: '#163b38' }
const primary = { border: 0, borderRadius: 10, padding: '11px 16px', background: '#087b70', color: '#fff', fontWeight: 600, cursor: 'pointer' }
const secondary = { ...primary, background: '#eaf5f3', color: '#145b53' }
const field = { width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 8, border: '1px solid #bbcfc9', marginTop: 6 }
const initial = { email: '', display_name: '', roles: ['support_agent'] }
function RolePicker({ roles, onChange, disabled }) {
  return <fieldset disabled={disabled} style={{ border: 0, padding: 0, margin: '14px 0' }}>
    <legend style={{ fontWeight: 600 }}>Assigned roles</legend>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,200px),1fr))', gap: 8 }}>
      {TEAM_ROLES.map(([id, name, description]) => <label key={id} style={{ border: '1px solid #dce7e5', borderRadius: 10, padding: 10, display: 'flex', gap: 8, alignItems: 'start' }}>
        <input type="checkbox" checked={roles.includes(id)} onChange={e => onChange(e.target.checked ? [...roles,id] : roles.filter(r => r !== id))}/>
        <span><strong>{name}</strong><br/><small>{description}</small></span>
      </label>)}
    </div>
  </fieldset>
}
// request must use the dedicated verified platform identity, never the legacy
// admin token. reauthenticate must provide actual recent authentication.
export default function PlatformTeamManagement({ request, reauthenticate, selfId, enabled = false }) {
  const [members,setMembers] = useState([])
  const [draft,setDraft] = useState(initial)
  const [edit,setEdit] = useState(null)
  const [query,setQuery] = useState('')
  const [busy,setBusy] = useState(false)
  const [loading,setLoading] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const ready = enabled === true && typeof request === 'function' && typeof reauthenticate === 'function' && Boolean(selfId)
  const load = useCallback(async () => {
    if (!ready) return
    setLoading(true); setError('')
    try {
      const data = await request('/members')
      if (!Array.isArray(data)) throw new Error('Invalid directory response')
      setMembers(data)
    } catch { setMembers([]); setError('Team directory could not be loaded. Check your access or try again.') }
    finally { setLoading(false) }
  }, [ready,request])
  useEffect(() => { void load() }, [load])
  async function mutate(path,method,body,message) {
    if (!ready || busy) return false
    setBusy(true);setError('');setNotice('')
    try {
      if (await reauthenticate() !== true) throw new Error('Reauthentication required')
      await request(path,{method,body})
      setNotice(message); await load(); return true
    } catch { setError('Action could not be completed. Verify your permissions and sign in again.');return false }
    finally { setBusy(false) }
  }
  if (!ready) return <section style={panel}><h2>Team Management</h2><p>Dedicated team authentication is not connected. Account management is unavailable.</p></section>
  const filtered = members.filter(m => [m.display_name,m.email,...(m.roles || [])].join(' ').toLowerCase().includes(query.toLowerCase()))
  return <section style={{ maxWidth: 1120, margin: '0 auto', padding: 16, color: '#163b38' }}>
    <header style={{ marginBottom: 20 }}><small>LOYALTYTREE / ADMIN</small><h1 style={{ margin: '6px 0' }}>Team Management</h1><p>Individual accounts, specialized access and secure invitations.</p></header>
    {error && <p role="alert" style={{ color: '#a32121' }}>{error}</p>}
    {notice && <p role="status" style={{ color: '#087b70' }}>{notice}</p>}
    <div style={{ display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,300px),1fr))',gap:16 }}>
      <div style={panel}>
        <h2>Team directory</h2>
        <p>{members.length} loaded · {members.filter(m=>m.active).length} active</p>
        <label>Search team<input style={field} value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <button style={{...secondary,marginTop:10}} disabled={loading||busy} onClick={load}>Refresh</button>
        {loading ? <p role="status">Loading team…</p> : filtered.length === 0 ? <p>No matching accounts.</p> : filtered.map(m=><article key={m.id} style={{borderTop:'1px solid #dce7e5',padding:'14px 0'}}>
          <strong>{m.display_name}</strong> <small>· {m.active?'Active':'Suspended'}</small>
          <div style={{overflowWrap:'anywhere'}}>{m.email}</div>
          <small>{(m.roles||[]).map(label).join(' · ')}</small>
          <div style={{marginTop:8}}>{m.id===selfId?<small>Your account</small>:<button style={secondary} disabled={busy} onClick={()=>setEdit({...m,roles:[...m.roles]})}>Manage access</button>}</div>
        </article>)}
      </div>
      <form style={panel} onSubmit={async e=>{e.preventDefault();if(draft.roles.length&&await mutate('/invitations','POST',draft,'Invitation submitted.'))setDraft(initial)}}>
        <h2>Invite employee</h2>
        <label>Full name<input style={field} required maxLength={100} value={draft.display_name} onChange={e=>setDraft({...draft,display_name:e.target.value})}/></label>
        <label style={{display:'block',marginTop:12}}>Work email<input type="email" style={field} required maxLength={254} value={draft.email} onChange={e=>setDraft({...draft,email:e.target.value})}/></label>
        <RolePicker roles={draft.roles} disabled={busy} onChange={roles=>setDraft({...draft,roles})}/>
        <p style={{fontSize:13}}>Invitation expires after 48 hours. Sensitive actions require reauthentication.</p>
        <button style={primary} disabled={busy||!draft.roles.length}>Send invitation</button>
      </form>
    </div>
    {edit && <form style={{...panel,marginTop:16}} onSubmit={async e=>{e.preventDefault();if(edit.roles.length&&await mutate('/members/'+encodeURIComponent(edit.id),'PATCH',{roles:edit.roles,active:edit.active},'Account access updated.'))setEdit(null)}}>
      <h2>Manage {edit.display_name}</h2>
      <RolePicker roles={edit.roles} disabled={busy} onChange={roles=>setEdit({...edit,roles})}/>
      <label><input type="checkbox" checked={edit.active} disabled={busy} onChange={e=>setEdit({...edit,active:e.target.checked})}/> Account active</label>
      <p>Suspended accounts lose platform access. Changes are recorded in the audit trail.</p>
      <button style={primary} disabled={busy||!edit.roles.length}>Confirm changes</button>{' '}
      <button type="button" style={secondary} disabled={busy} onClick={()=>setEdit(null)}>Cancel</button>
    </form>}
  </section>
}
