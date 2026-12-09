import React, { useCallback, useEffect, useState } from 'react'
import PlatformTeamManagement from './PlatformTeamManagement'
import SupportConversation from './SupportConversation'
import PlatformFeatureAdmin from './PlatformFeatureAdmin'
import PlatformHelpCenter from './PlatformHelpCenter'
import PlatformAdminMonitoring from './PlatformAdminMonitoring'

const authOrigin = (import.meta.env.VITE_LT_TEAM_AUTH_URL || '').replace(/\/$/, '')
const publicKey = import.meta.env.VITE_LT_TEAM_AUTH_PUBLISHABLE_KEY || ''
const enabled = import.meta.env.VITE_LT_PLATFORM_TEAM_ENABLED === 'true' && /^https:\/\/[^/]+$/.test(authOrigin) && Boolean(publicKey)
const baseStyle = {maxWidth: 460, margin: '32px auto', padding: 24, background: '#fff', borderRadius: 16, color: '#163b38'}
const inputStyle = {width:'100%',boxSizing:'border-box',padding:12,margin:'8px 0 16px',border:'1px solid #b7ccc8',borderRadius:8}
const buttonStyle = {padding:'12px 18px',border:0,borderRadius:8,background:'#087b70',color:'white'}

export default function PlatformTeamPortal({API_BASE}) {
  const [inviteToken,setInviteToken] = useState(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get('token')
    if(window.location.hash) window.history.replaceState(null,'',window.location.pathname)
    return /^[A-Za-z0-9_-]{43}$/.test(value || '') ? value : ''
  })
  const [tab,setTab]=useState('account')
  const modules=import.meta.env.VITE_LT_MODULES_ENABLED==='true'
  const [email,setEmail] = useState('')
  const [password,setPassword] = useState('')
  const [access,setAccess] = useState('')
  const [member,setMember] = useState(null)
  const [freshUntil,setFreshUntil] = useState(0)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const requestWith = useCallback(async (token,path,{method='GET',body}={})=>{
    if(!enabled || !token) throw new Error('Team sign-in required')
    const response = await fetch(API_BASE+'/api/v1/platform/team'+path,{
      method,credentials:'omit',redirect:'error',cache:'no-store',
      headers:{Authorization:'Bearer '+token, ...(body ? {'Content-Type':'application/json'} : {})},
      ...(body ? {body:JSON.stringify(body)} : {})
    })
    if(!response.ok) throw new Error('Team API request rejected')
    return response.json()
  },[API_BASE])
  const request = useCallback((path,options)=>requestWith(access,path,options),[access,requestWith])
  const moduleRequest=useCallback(async(base,path,{method='GET',body}={})=>{
    if(!modules||!access)throw Error('Module disabled')
    const response=await fetch(API_BASE+base+path,{method,credentials:'omit',redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+access,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})
    if(!response.ok)throw Error('Request rejected')
    return response.json()
  },[modules,access,API_BASE])
  const supportRequest=useCallback((path,opts)=>moduleRequest('/api/v1/support',path,opts),[moduleRequest])
  const featureRequest=useCallback((path,opts)=>moduleRequest('/api/v1/platform/features',path,opts),[moduleRequest])
  const monitoringRequest=useCallback((path,opts)=>moduleRequest('/api/v1/platform/monitoring',path,opts),[moduleRequest])
  const reauthenticate = useCallback(async()=>Date.now()<freshUntil,[freshUntil])
  const signOut = async()=>{
    const token=access
    setAccess('');setMember(null);setFreshUntil(0);setPassword('');setError('');setTab('account')
    if(token) {
      try { await fetch(authOrigin+'/auth/v1/logout?scope=local',{method:'POST',credentials:'omit',redirect:'error',headers:{apikey:publicKey,Authorization:'Bearer '+token}}) } catch {}
    }
  }
  useEffect(()=>{
    if(!access) return
    const id=setInterval(()=>{request('/me').then(setMember).catch(()=>{setAccess('');setMember(null);setFreshUntil(0);setError('Session unavailable. Sign in again.')})},60000)
    return ()=>clearInterval(id)
  },[access,request])
  async function login(e) {
    e.preventDefault(); if(!enabled || busy) return
    setBusy(true);setError('')
    try {
      const res=await fetch(authOrigin+'/auth/v1/token?grant_type=password',{method:'POST',credentials:'omit',redirect:'error',headers:{apikey:publicKey,'Content-Type':'application/json'},body:JSON.stringify({email:email.trim(),password})})
      if(!res.ok) throw new Error('Sign-in failed')
      const data=await res.json()
      if(typeof data.access_token!=='string' || !data.access_token) throw new Error('Invalid session')
      if(inviteToken) {
        await requestWith(data.access_token,'/invitations/accept',{method:'POST',body:{token:inviteToken}})
        setInviteToken('')
      }
      const profile=await requestWith(data.access_token,'/me')
      if(!profile?.active || !profile.id || !Array.isArray(profile.roles)) throw new Error('Team membership unavailable')
      setAccess(data.access_token);setMember(profile);setFreshUntil(Date.now()+240000)
    } catch {setAccess('');setMember(null);setFreshUntil(0);setError('Team sign-in failed. Check your verified identity, invitation and account access.')}
    finally{setPassword('');setBusy(false)}
  }
  if(!enabled) return <main style={baseStyle}><h1>LoyaltyTree Team</h1><p>Team access is not enabled.</p></main>
  if(!member) return <main style={baseStyle}><h1>LoyaltyTree Team</h1><p>{inviteToken?'Sign in to activate your invitation.':'Sign in using your individual team account.'}</p>
    {error&&<p role="alert">{error}</p>}
    <form onSubmit={login}><label>Verified team email<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} style={inputStyle}/></label>
    <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} style={inputStyle}/></label>
    <button disabled={busy} style={buttonStyle}>{busy?'Signing in…':'Sign in'}</button></form></main>
  return <main><header style={{padding:16,display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><strong>LoyaltyTree Team</strong><button onClick={signOut} style={buttonStyle}>Sign out / Reauthenticate</button></header>
    {modules&&<nav style={{display:'flex',gap:8,padding:16,flexWrap:'wrap'}}>
      <button onClick={()=>setTab('account')}>Team account</button>
      {member.roles.some(r=>['super_admin','operations_admin','finance_admin','technical_admin','support_lead','support_agent','sales_accounts'].includes(r))&&<button onClick={()=>setTab('support')}>Chats</button>}
      {member.roles.includes('super_admin')&&<><button onClick={()=>setTab('features')}>Feature Controls</button><button onClick={()=>setTab('monitoring')}>Business & Notification Health</button></>}
      <button onClick={()=>setTab('help')}>Help Center</button>
    </nav>}
    {modules&&tab==='support'&&member.roles.some(r=>['super_admin','operations_admin','finance_admin','technical_admin','support_lead','support_agent','sales_accounts'].includes(r))?<SupportConversation mode="team" request={supportRequest} enabled/>:
    modules&&tab==='monitoring'&&member.roles.includes('super_admin')?<PlatformAdminMonitoring request={monitoringRequest} sessionKey={access}/>: 
    modules&&tab==='features'&&member.roles.includes('super_admin')?<PlatformFeatureAdmin request={featureRequest} reauthenticate={reauthenticate} enabled/>:
    modules&&tab==='help'?<PlatformHelpCenter audience="team" enabled/>:
    member.roles.includes('super_admin')?<PlatformTeamManagement request={request} reauthenticate={reauthenticate} selfId={member.id} enabled/>:
    <section style={baseStyle}><h2>Team account</h2><p>Assigned roles: {member.roles.join(', ')}</p><p>Role-specific tools will appear once enabled.</p></section>}
  </main>
}
