import React, { useEffect, useState } from 'react'

const states = [
  ['not_started','Not started'], ['documents_pending','Documents pending'],
  ['submitted','Submitted'], ['verification_pending','Verification pending'],
  ['approval_recorded','Provider approval recorded'], ['restricted','Restricted'],
]

export default function NextPayBusinessSetup({ publicId, authedFetch }) {
  const [record, setRecord] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [connection, setConnection] = useState('Not checked')
  const [events, setEvents] = useState(null)
  const [checking, setChecking] = useState(false)
  const endpoint = '/api/v1/admin/businesses/' + encodeURIComponent(publicId) + '/nextpay'
  useEffect(() => {
    let current = true
    setRecord(null); setError(''); setNotice('')
    authedFetch(endpoint).then(async res => {
      const data = await res.json()
      if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Could not load NextPay setup')
      if (current) setRecord(data)
    }).catch(err => { if (current) setError(err.message) })
    return () => { current = false }
  }, [endpoint])
  const patch = (key, value) => setRecord(prev => ({...prev, [key]: value}))
  const save = async () => {
    setSaving(true); setError(''); setNotice('')
    try {
      const res = await authedFetch(endpoint, {
        method: 'PUT', body: JSON.stringify({
          state: record.state, merchant_id: record.merchant_id?.trim() || null,
          account_id: record.account_id?.trim() || null, note: record.note || '',
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Check the NextPay IDs and setup fields')
      setRecord(data); setNotice('Saved. Payment collection remains disabled.')
    } catch (err) { setError(err.message) }
    finally { setSaving(false) }
  }
  const checkConnection = async () => {
    setChecking(true)
    try {
      const res = await authedFetch('/api/v1/admin/nextpay/connection')
      const data = await res.json()
      setConnection(res.ok ? (data.state === 'authenticated' ? 'Authenticated; live credential scope still needs confirmation' : String(data.state).replaceAll('_',' ')) : 'Connection check failed')
    } catch { setConnection('Connection check failed') }
    finally { setChecking(false) }
  }
  const loadEvents = async () => {
    try {
      const res = await authedFetch(endpoint + '/events')
      const data = await res.json()
      if (!res.ok) throw new Error('Event inbox unavailable')
      setEvents(data.events)
    } catch { setError('Event inbox unavailable') }
  }
  const field = {display:'block', width:'100%', padding:8, border:'1px solid #cbd5e1', borderRadius:6, margin:'4px 0 10px', boxSizing:'border-box'}
  return <section style={{padding:12, border:'1px solid #e2e8f0', borderRadius:10, textAlign:'left'}}>
    <strong>NextPay QRPH</strong>
    <p style={{fontSize:12, color:'#475569'}}>4% merchant-paid QRPH fee (₱3 minimum) · PHP · Collection disabled</p>
    <button type="button" disabled={checking} onClick={checkConnection}>{checking ? 'Checking…' : 'Check API connection'}</button>
    <p role="status" style={{fontSize:12}}>{connection}</p>
    <button type="button" onClick={loadEvents}>View recent signed payment events</button>
    {events && <div style={{fontSize:12}}>
      <p>Events for the saved account mapping; not reconciled sales or commission.</p>
      {!events.length ? <p>No recorded events for this account.</p> : events.map(event => <div key={event.delivery_id} style={{padding:'6px 0',borderBottom:'1px solid #e2e8f0'}}>
        {event.event_name} · {event.amount_centavos == null ? 'Amount unavailable' : '₱'+(event.amount_centavos/100).toFixed(2)} · Needs reconciliation
      </div>)}
    </div>}
    {error && <p role="alert" style={{color:'#b91c1c'}}>{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {record ? <>
      <label>Onboarding status<select style={field} value={record.state} disabled={saving} onChange={e=>patch('state',e.target.value)}>
        {states.map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>NextPay merchant ID<input style={field} value={record.merchant_id || ''} disabled={saving} onChange={e=>patch('merchant_id',e.target.value)} /></label>
      <label>NextPay collection account ID<input style={field} value={record.account_id || ''} disabled={saving} onChange={e=>patch('account_id',e.target.value)} /></label>
      <label>Onboarding note (no KYC documents or secrets)<textarea style={field} maxLength={300} value={record.note || ''} disabled={saving} onChange={e=>patch('note',e.target.value)} /></label>
      <button type="button" disabled={saving} onClick={save}>{saving?'Saving…':'Save NextPay setup'}</button>
      <p style={{fontSize:11,color:'#64748b'}}>Recording approval does not activate payments. Provider verification and checkout release are separate.</p>
    </> : !error && <p>Loading setup…</p>}
  </section>
}
