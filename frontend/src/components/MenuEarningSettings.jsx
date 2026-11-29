import React, { useEffect, useState } from 'react'

export default function MenuEarningSettings({ API_BASE, user, programPublicId, authFetch }) {
  const [data, setData] = useState(null)
  const [selection, setSelection] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const url = programPublicId ? `${API_BASE}/api/v1/business/${encodeURIComponent(user.business_slug)}/programs/${encodeURIComponent(programPublicId)}/menu-earning` : ''
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    setData(null)
    setError('')
    setNotice('')
    authFetch(url, { signal: controller.signal }).then(async response => {
      const body = await response.json()
      if (!response.ok) throw new Error(body.detail || 'Could not load earning settings.')
      if (!controller.signal.aborted) {
        setData(body)
        setSelection(body.category_ids)
      }
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [url])
  const save = async () => {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const response = await authFetch(url, { method: 'PUT', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ category_ids: selection }) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.detail || 'Could not save earning settings.')
      setData(body)
      setSelection(body.category_ids)
      setNotice('Category earning settings saved.')
    } catch (err) { setError(err.message) } finally { setSaving(false) }
  }
  if (!url) return null
  return <section className="lt-owner-card" style={{padding:20,marginTop:18,border:'1px solid #e2e8f0',borderRadius:16}}>
    <h3 style={{margin:'0 0 6px'}}>Menu reward eligibility</h3>
    <p style={{fontSize:13,color:'#64748b'}}>Choose which Digital Menu purchases earn automatic points and stamps for this program.</p>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p>Loading settings…</p>}
    {data && <>
      <fieldset disabled={saving} style={{border:0,padding:0,display:'grid',gap:12}}>
        <legend>Eligible categories</legend>
        <label><input type="radio" checked={selection === null} onChange={() => setSelection(null)} /> All categories</label>
        <label><input type="radio" checked={selection !== null} onChange={() => setSelection([])} /> Selected categories only</label>
        {selection !== null && <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:10}}>
          {data.categories.map(category => <label key={category.public_id}>
            <input type="checkbox" checked={selection.includes(category.public_id)} onChange={event => setSelection(previous =>
              event.target.checked ? [...previous, category.public_id] : previous.filter(id => id !== category.public_id))} /> {category.name}
          </label>)}
        </div>}
        {selection !== null && selection.length === 0 && <p role="status">No menu purchases will earn automatic rewards.</p>}
      </fieldset>
      <button type="button" disabled={saving} onClick={save} style={{background:'#0f766e',color:'#fff',border:0,borderRadius:10,padding:'10px 16px',marginTop:14}}>{saving?'Saving…':'Save earning settings'}</button>
      {notice && <p role="status">{notice}</p>}
    </>}
  </section>
}
