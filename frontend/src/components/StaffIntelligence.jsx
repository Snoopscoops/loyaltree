import React, { useEffect, useState } from 'react'

const LABELS = { paid: 'Payment confirmed', preparing: 'Accepted / preparing', ready: 'Order ready', completed: 'Order completed', cancelled: 'Order cancelled', void: 'Item voided', add: 'Items added' }
const formatTime = value => new Date(value).toLocaleString('en-PH', {timeZone:'Asia/Manila', dateStyle:'medium', timeStyle:'short'})

export default function StaffIntelligence({ API_BASE, user, authFetch, branches = [] }) {
  const [days, setDays] = useState(7)
  const [branch, setBranch] = useState('')
  const [reload, setReload] = useState(0)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const url = `${API_BASE}/api/v1/business/${encodeURIComponent(user.business_slug)}/menu-orders/staff-intelligence?days=${days}&branch=${encodeURIComponent(branch)}`
  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError('')
    authFetch(url, {signal:controller.signal}).then(async response => {
      const body = await response.json()
      if (!response.ok) throw new Error(body.detail || 'Could not load staff activity.')
      if (!controller.signal.aborted) setData(body)
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [url, reload])
  const events = data?.events || []
  const counts = data?.recent_action_counts || {}
  const actors = new Set(events.map(event => event.actor)).size
  const metrics = data?.metrics || {}
  const duration = metric => metric?.average_seconds == null ? '—' : `${(metric.average_seconds / 60).toFixed(1)} min`
  const role = actor => actor === 'owner' ? 'Owner' : (actor || '').split(':')[0]
  return <section className="lt-owner-card" style={{padding:20,marginBottom:18,border:'1px solid #e2e8f0',borderRadius:16}}>
    <h3 style={{margin:'0 0 6px'}}>Staff Intelligence</h3>
    <p style={{fontSize:13,color:'#64748b'}}>Recorded counter-order activity. Times shown in Philippine time.</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:10,marginBottom:16}}>
      <label>Period <select value={days} onChange={event => setDays(Number(event.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select></label>
      <label>Branch <select value={branch} onChange={event => setBranch(event.target.value)}><option value="">All authorized branches</option>{branches.filter(b=>b.public_id).map(b=><option key={b.public_id} value={b.public_id}>{b.name}</option>)}</select></label>
      <button type="button" onClick={()=>setReload(value=>value+1)}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading activity…</p>}
    {data && <>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:12}}>
        {[[events.length,'Recorded actions'],[actors,'Active accounts'],[counts.completed||0,'Completions']].map(([value,label])=><div key={label} style={{background:'#f0fdfa',borderRadius:12,padding:12}}><strong style={{fontSize:24,color:'#0f766e'}}>{value}</strong><div>{label}</div></div>)}
      </div>
      {data.truncated && <p role="status">Showing the latest 200 actions. Counts describe these records only.</p>}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:12,marginTop:12}}>
        {[[metrics.preparation,'Average preparation'],[metrics.completion,'Average completion']].map(([metric,label])=><div key={label} style={{background:'#f8fafc',borderRadius:12,padding:12}}><strong style={{fontSize:22,color:'#0f766e'}}>{duration(metric)}</strong><div>{label}</div><small>{metric?.sample_size||0} orders with both recorded timestamps</small></div>)}
      </div>
      <p style={{fontSize:12,color:'#64748b'}}>Durations describe order workflows, not individual staff speed. All metrics use the retrieved activity records.</p>
      <h4>Activity by account</h4>
      {(metrics.accounts||[]).map(account=><div key={account.actor} style={{display:'flex',flexWrap:'wrap',justifyContent:'space-between',gap:8,padding:'8px 0',borderBottom:'1px solid #e2e8f0'}}><strong>{account.name} · {role(account.actor)}</strong><span>{account.actions} actions · {account.completed} completions</span></div>)}
      <h4>Activity timeline</h4>
      {!events.length && <p>No recorded actions for this period.</p>}
      <div style={{display:'grid',gap:8}}>{events.map((event,index)=><article key={event.order_public_id+'-'+event.created_at+'-'+index} style={{borderBottom:'1px solid #e2e8f0',padding:'8px 0',display:'flex',flexWrap:'wrap',justifyContent:'space-between',gap:8}}>
        <div><strong>{event.staff_name}</strong> · {role(event.actor)}<div>{LABELS[event.operation]||event.operation} · Order #{event.order_number||event.order_public_id}</div><small>{branches.find(b=>b.public_id===event.branch_public_id)?.name||event.branch_public_id||'Unassigned branch'}</small></div>
        <small>{formatTime(event.created_at)}</small>
      </article>)}</div>
    </>}
  </section>
}
