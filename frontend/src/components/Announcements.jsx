import StaffNotices from './StaffNotices'
import React, { useState, useEffect } from 'react'
import OwnerAutomations from './OwnerAutomations'

function Announcements({ API_BASE, businessSlug, businessName, ownerToken, onClose, managerMode = false, lockedBranch = null, availablePrograms = [], user = null }) {
  const [section, setSection] = useState('announcements')
  const [automationsOpened, setAutomationsOpened] = useState(false)
  const [announcements, setAnnouncements] = useState([])
  const [editing, setEditing] = useState(null)
  const [confirmSend,setConfirmSend]=useState(false)
  const deliveryTimeNote='Delivery may take approximately 5–30 minutes depending on the number of your customers. Actual Wallet delivery times may vary.'
  const [advancedCompose,setAdvancedCompose]=useState(false)
  const sendingRef=React.useRef(false)
  const [form, setForm] = useState({
    title: '',
    message: '',
    type: 'info',
    is_active: true,
    target_scope: managerMode ? 'branch' : 'business',
    branch_public_id: managerMode ? (lockedBranch?.public_id || '') : '',
    program_public_id: '',
  })
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [banner, setBanner] = useState(null)
  const [notifyingId, setNotifyingId] = useState(null)
  const [planInfo, setPlanInfo] = useState(null)
  const [branches, setBranches] = useState([])
  const [programs, setPrograms] = useState([])

  const authHeaders = (extra={}) => ({
    ...extra,
    ...(ownerToken ? { Authorization: `Bearer ${ownerToken}` } : {}),
  })

  useEffect(() => {
    fetchAnnouncements()
    fetchPlanInfo()
    fetchBranches()
    fetchPrograms()
  }, [])

  const fetchPlanInfo = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/plan`, {
        headers: authHeaders(),
      })
      if (res.ok) {
        setPlanInfo(await res.json())
      }
    } catch (err) {
      console.error(err)
    }
  }

  const fetchBranches = async () => {
    if (managerMode) {
      setBranches(lockedBranch ? [lockedBranch] : [])
      setForm(current => ({ ...current, target_scope:'branch', branch_public_id:lockedBranch?.public_id || current.branch_public_id || '' }))
      return
    }
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/branches`, {
        headers: authHeaders(),
      })
      if (res.ok) {
        const data = await res.json()
        setBranches((Array.isArray(data) ? data : []).filter(b => b.is_active !== false))
      }
    } catch (err) {
      console.error(err)
    }
  }


  const fetchPrograms = async () => {
    if (managerMode) {
      const rows = (availablePrograms || []).map(p => ({
        ...p,
        program_name: p.program_name || p.name || p.card_name || 'Loyalty Program',
        is_active: p.is_active !== false,
      }))
      setPrograms(rows)
      return
    }
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/programs`, {
        headers: authHeaders(),
      })
      if (res.ok) {
        const data = await res.json()
        const rows = (Array.isArray(data) ? data : (Array.isArray(data?.programs) ? data.programs : [])).filter(p => p.is_active !== false)
        setPrograms(rows)
        try {
          const saved = localStorage.getItem(`loyaltree_selected_program_${businessSlug}`) || 'all'
          if (saved !== 'all' && rows.some(p => p.public_id === saved)) {
            setForm(current => current.program_public_id ? current : { ...current, program_public_id: saved })
          }
        } catch (_) {}
      }
    } catch (err) {
      console.error(err)
    }
  }

  const fetchAnnouncements = async () => {
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/announcements`, {
        headers: authHeaders(),
      })
      if (res.ok) {
        const data = await res.json()
        setAnnouncements(Array.isArray(data) ? data : [])
      }
    } catch (err) {
      console.error(err)
    }
    setLoading(false)
  }

  const deliverySummary = (data, created=false) => {
    const get = (plain, underscored, fallback=0) => {
      const value = created ? data?.[underscored] : data?.[plain]
      return Number(value ?? fallback) || 0
    }
    const mode = (created ? data?._push_google_mode : data?.google_mode) || 'classes'
    const attempted = get('google_attempted', '_push_google_attempted')
    const googleSent = get('google_sent', '_push_google_sent')
    const googleFailed = get('google_failed', '_push_google_failed')
    const googleMissing = get('google_missing', '_push_google_missing')
    const appleSent = get('apple_sent', '_push_apple_sent')
    const partial = Boolean(created ? data?._push_partial : data?.partial)
    const unit = mode === 'objects' ? 'Google card object' : 'Google card-program broadcast'
    const googlePart = attempted > 0
      ? `Google accepted ${googleSent}/${attempted} ${unit}${attempted === 1 ? '' : 's'}`
      : `Google accepted 0 ${unit}s`
    const missingPart = googleMissing > 0 ? ` · ${googleMissing} program/card target${googleMissing === 1 ? '' : 's'} missing Google Wallet setup` : ''
    const failedPart = googleFailed > 0 ? ` · ${googleFailed} Google request${googleFailed === 1 ? '' : 's'} failed` : ''
    const applePart = ` · Apple pushes sent: ${appleSent}`
    return {
      text: `${googlePart}${missingPart}${failedPart}${applePart}`,
      partial: partial || googleFailed > 0 || googleMissing > 0,
      googleSent,
      attempted,
      appleSent,
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if(sendingRef.current) return
    if(!form.title.trim()||!form.message.trim()||form.message.length>600){setBanner({type:'warn',text:'Enter a title and a description up to 600 characters.'});return}
    if(!editing && quotaReached){setBanner({type:'warn',text:'Your announcement allowance has been used.'});return}
    if(!editing&&!confirmSend){setConfirmSend(true);return}
    sendingRef.current=true
    setConfirmSend(false)
    setSaving(true)
    setBanner(null)
    if (form.target_scope === 'branch' && !form.branch_public_id) {
      setBanner({ type: 'warn', text: 'Choose which branch should receive this announcement.' })
      setSaving(false)
      sendingRef.current=false
      return
    }
    try {
      const url = editing
        ? `${API_BASE}/api/v1/business/${businessSlug}/announcements/${editing}`
        : `${API_BASE}/api/v1/business/${businessSlug}/announcements`

      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({...form,title:form.title.trim(),message:form.message.trim()})
      })

      if (res.ok) {
        const data = await res.json().catch(() => ({}))
        if (!editing) {
          const delivery = deliverySummary(data, true)
          const audience = data._push_scope === 'branch'
            ? `${data.branch_name || 'the selected branch'}${data._push_target_count != null ? ` · ${data._push_target_count} matching customer${data._push_target_count === 1 ? '' : 's'}` : ''}`
            : (data.program_public_id
                ? `${data.program_name || 'the selected program'}${data._push_target_count != null ? ` · ${data._push_target_count} member${data._push_target_count === 1 ? '' : 's'}` : ''}`
                : 'all active programs / the whole business audience')

          if (data._push_sent) {
            setBanner({
              type: delivery.partial ? 'warn' : 'success',
              text: `📣 Posted for ${audience}. ${delivery.text}.`
            })
          } else {
            setBanner({
              type: 'warn',
              text: `Announcement was posted, but Wallet notification was not accepted. ${delivery.text}.${data._push_error ? ` ${data._push_error}` : ''}`
            })
          }
        }
        setForm({
          title: '', message: '', type: 'info', is_active: true,
          target_scope: managerMode ? 'branch' : 'business', branch_public_id: managerMode ? (lockedBranch?.public_id || '') : '', program_public_id: '',
        })
        setEditing(null)
        setConfirmSend(false)
        setAdvancedCompose(false)
        fetchAnnouncements()
        if (!editing) fetchPlanInfo()
      } else {
        const errData = await res.json().catch(() => ({}))
        setBanner({ type: 'warn', text: errData.detail || 'Could not save announcement.' })
      }
    } catch (err) {
      console.error(err)
      setBanner({type:'warn',text:'The send result is unknown. Check Published notifications before trying again to avoid sending twice.'})
      fetchAnnouncements()
    } finally { sendingRef.current=false; setSaving(false) }
  }

  const handleEdit = (ann) => {
    setEditing(ann.id)
    setAdvancedCompose(true)
    setConfirmSend(false)
    setForm({
      title: ann.title,
      message: ann.message,
      type: ann.type || 'info',
      is_active: ann.is_active !== false,
      target_scope: managerMode ? 'branch' : (ann.target_scope === 'branch' ? 'branch' : 'business'),
      branch_public_id: managerMode ? (lockedBranch?.public_id || ann.branch_public_id || '') : (ann.branch_public_id || ''),
      program_public_id: ann.program_public_id || '',
    })
  }

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this announcement?')) return
    try {
      await fetch(`${API_BASE}/api/v1/business/${businessSlug}/announcements/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      })
      fetchAnnouncements()
    } catch (err) {
      console.error(err)
    }
  }

  const handleNotify = async (id) => {
    if(notifyingId!==null||saving||!window.confirm('Send this notification again to its saved audience?'))return
    setNotifyingId(id)
    setBanner(null)
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/announcements/${id}/notify`, {
        method: 'POST',
        headers: authHeaders(),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        const delivery = deliverySummary(data, false)
        const audience = data.scope === 'branch'
          ? `${data.target_count || 0} customer${data.target_count === 1 ? '' : 's'} with recorded activity at the selected branch`
          : (data.program_public_id
              ? `${data.program_name || 'the selected program'}${data.target_count != null ? ` · ${data.target_count} member${data.target_count === 1 ? '' : 's'}` : ''}`
              : 'all active programs / the whole business audience')
        setBanner({
          type: delivery.partial ? 'warn' : 'success',
          text: `📣 Resend attempted for ${audience}. ${delivery.text}.`
        })
        fetchAnnouncements()
      } else {
        setBanner({ type: 'warn', text: data.detail || 'Could not send notification.' })
      }
    } catch (err) {
      console.error(err)
      setBanner({ type: 'warn', text: 'Network error sending notification.' })
    }
    setNotifyingId(null)
  }

  const handleNew = () => {
    setEditing(null)
    setConfirmSend(false)
    setAdvancedCompose(false)
    setForm({
      title: '', message: '', type: 'info', is_active: true,
      target_scope: managerMode ? 'branch' : 'business', branch_public_id: managerMode ? (lockedBranch?.public_id || '') : '', program_public_id: '',
    })
  }

  const typeColors = {
    info: { bg: '#dbeafe', text: '#1e40af', icon: 'ℹ️' },
    promo: { bg: '#fce7f3', text: '#be185d', icon: '🏷️' },
    event: { bg: '#d1fae5', text: '#065f46', icon: '📅' },
    alert: { bg: '#fee2e2', text: '#991b1b', icon: '⚠️' },
  }

  const announcementsUsed = planInfo
    ? (planInfo.usage.announcements_used_this_cycle ?? planInfo.usage.announcements_used_this_month ?? 0)
    : 0
  const quotaReached = !!(planInfo && planInfo.usage.announcements_limit !== null &&
    announcementsUsed >= planInfo.usage.announcements_limit)

  const selectedBranch = branches.find(b => b.public_id === form.branch_public_id)
  const selectedProgram = programs.find(p => p.public_id === form.program_public_id)
  const notificationHeaderBase = form.target_scope === 'branch' && selectedBranch
    ? `${businessName || businessSlug} — ${selectedBranch.name}`
    : (businessName || businessSlug)
  const notificationHeader = selectedProgram
    ? `${notificationHeaderBase} · ${selectedProgram.program_name || selectedProgram.card_name || 'Selected Program'}`
    : notificationHeaderBase

  return (
    <div style={styles.overlay}>
      <div className="lt-announcement-shell" style={{...styles.modal,maxWidth:section === 'automations' ? 920 : 720}}>
        <div style={styles.header}>
          <h2 style={styles.title}>Notifications</h2>
          <button onClick={onClose} style={styles.closeBtn}>✕</button>
        </div>

        {!managerMode && (
          <div role="group" aria-label="Announcement sections" style={{display:'flex',gap:6,padding:'12px 24px 0',flexWrap:'wrap'}}>
            {['announcements','automations'].map(tab => <button
              key={tab}
              type="button"
              aria-pressed={section === tab}
              onClick={() => { setSection(tab); if (tab === 'automations') setAutomationsOpened(true) }}
              style={{border:'1px solid #d9e4dd',borderRadius:8,padding:'9px 14px',fontSize:13,fontWeight:700,cursor:'pointer',background:section===tab?'#173f35':'white',color:section===tab?'white':'#415c4d'}}
            >{tab === 'announcements' ? 'Notifications' : 'Automations'}</button>)}
          </div>
        )}
        <div style={styles.body}>
          <StaffNotices API_BASE={API_BASE} businessSlug={businessSlug} token={ownerToken} role={managerMode?'manager':'owner'} branches={branches} lockedBranch={lockedBranch}/>
          <div hidden={section !== 'announcements'}>
          {banner && (
            <div style={{
              ...styles.banner,
              background: banner.type === 'success' ? '#f0fdf4' : '#fffbeb',
              color: banner.type === 'success' ? '#166534' : '#92400e',
              border: `1px solid ${banner.type === 'success' ? '#bbf7d0' : '#fde68a'}`,
            }}>
              {banner.text}
            </div>
          )}
          {planInfo && (
            <div style={styles.quotaNote}>
              <strong>{planInfo.plan_label} plan:</strong>{' '}
              {planInfo.usage.announcements_limit === null
                ? 'unlimited announcements this subscription cycle'
                : (() => {
                    const left = Math.max(planInfo.usage.announcements_limit - announcementsUsed, 0)
                    return `${left} of ${planInfo.usage.announcements_limit} announcements left this subscription cycle`
                  })()}
              {planInfo.usage.announcements_limit !== null &&
                announcementsUsed >= planInfo.usage.announcements_limit && (
                  <span style={styles.quotaUpgrade}> · upgrade your plan for more</span>
                )}
              <div style={{marginTop:4,fontSize:12,opacity:0.78}}>Allowance resets after your next successful subscription payment.</div>
            </div>
          )}
          {/* Editor */}
          <div style={styles.editor}>
            <h3 style={styles.editorTitle}>{editing ? 'Edit announcement' : 'Send announcement'}</h3>
            {!editing&&!advancedCompose ? <form onSubmit={handleSubmit}>
              <div style={styles.inputGroup}><label htmlFor="notification-title" style={styles.label}>Title</label><input id="notification-title" value={form.title} onChange={e=>{setConfirmSend(false);setForm(s=>({...s,title:e.target.value}))}} style={styles.input} placeholder="e.g. A little treat for you" required disabled={saving}/></div>
              <div style={styles.inputGroup}><label htmlFor="notification-message" style={styles.label}>Description</label><textarea id="notification-message" value={form.message} maxLength={600} onChange={e=>{setConfirmSend(false);setForm(s=>({...s,message:e.target.value}))}} style={styles.textarea} placeholder="Write a message for your customers" rows={5} required disabled={saving}/><div style={{textAlign:'right',fontSize:12,color:'#47675e'}}>{form.message.length}/600 characters</div></div>
              <p style={{fontSize:13,color:'#47675e'}}>Audience: <b>{form.target_scope==='branch'?(selectedBranch?.name||lockedBranch?.name||'Assigned branch'):'Whole business'}</b> · {selectedProgram?.program_name||selectedProgram?.card_name||'All programs'}.</p>
              <details style={{margin:'12px 0'}}><summary style={{cursor:'pointer',fontSize:13,color:'#0f766e'}}>Audience settings</summary>
                {managerMode?<p style={{fontSize:13}}>Assigned branch: {lockedBranch?.name||'Unavailable'}</p>:<><label style={styles.label}>Audience<select style={styles.select} value={form.target_scope} onChange={e=>setForm(s=>({...s,target_scope:e.target.value,branch_public_id:''}))}><option value="business">Whole business</option><option value="branch">Specific branch</option></select></label>{form.target_scope==='branch'&&<label style={styles.label}>Branch<select style={styles.select} value={form.branch_public_id} onChange={e=>setForm(s=>({...s,branch_public_id:e.target.value}))}><option value="">Choose branch</option>{branches.map(b=><option key={b.public_id} value={b.public_id}>{b.name}</option>)}</select></label>}</>}
                <label style={styles.label}>Loyalty program<select style={styles.select} value={form.program_public_id} onChange={e=>setForm(s=>({...s,program_public_id:e.target.value}))}><option value="">All programs</option>{programs.map(p=><option key={p.public_id} value={p.public_id}>{p.program_name||p.card_name||'Loyalty program'}</option>)}</select></label>
              </details>
              <div style={styles.formFooter}><button type="submit" className="lt-setup-primary" disabled={saving||quotaReached||!form.title.trim()||!form.message.trim()||form.message.length>600||(form.target_scope==='branch'&&!form.branch_public_id)} style={{...styles.saveBtn,background:'#0f766e'}}>{saving?'Sending…':quotaReached?'Cycle limit reached':'Send announcement'}</button></div>
              <button type="button" style={{...styles.newBtn,marginTop:8}} disabled={saving} onClick={()=>setAdvancedCompose(true)}>Advanced settings</button>
            </form>:<form onSubmit={handleSubmit}>
              <div style={styles.inputGroup}>
                <label style={styles.label}>Audience</label>
                {managerMode ? (
                  <div style={{...styles.audienceBtn,...styles.audienceBtnActive,cursor:'default'}}>
                    <strong>📍 {lockedBranch?.name || 'Assigned Branch'}</strong>
                    <span>Manager announcements are locked to your assigned branch.</span>
                  </div>
                ) : (
                  <div style={styles.audienceGrid}>
                    <button
                      type="button"
                      onClick={()=>setForm({...form,target_scope:'business',branch_public_id:''})}
                      style={{
                        ...styles.audienceBtn,
                        ...(form.target_scope==='business' ? styles.audienceBtnActive : {}),
                      }}
                    >
                      <strong>🏪 Whole business</strong>
                      <span>Notify the business-wide Wallet audience.</span>
                    </button>
                    <button
                      type="button"
                      onClick={()=>setForm({...form,target_scope:'branch'})}
                      style={{
                        ...styles.audienceBtn,
                        ...(form.target_scope==='branch' ? styles.audienceBtnActive : {}),
                      }}
                    >
                      <strong>📍 Specific branch</strong>
                      <span>Notify customers with recorded activity at one branch.</span>
                    </button>
                  </div>
                )}
              </div>

              {form.target_scope === 'branch' && (
                <div style={styles.inputGroup}>
                  <label style={styles.label}>Branch</label>
                  {managerMode ? (
                    <div style={{...styles.select,background:'#f8fafc',fontWeight:800}}>{lockedBranch?.name || 'Assigned Branch'}</div>
                  ) : (
                    <select
                      value={form.branch_public_id}
                      onChange={e=>setForm({...form,branch_public_id:e.target.value})}
                      style={styles.select}
                      required
                    >
                      <option value="">Choose a branch</option>
                      {branches.map(branch=>(
                        <option key={branch.public_id} value={branch.public_id}>{branch.name}</option>
                      ))}
                    </select>
                  )}
                  <div style={styles.audienceHelp}>
                    Customers are not permanently assigned to a branch. A customer qualifies after recorded loyalty activity or a confirmed Order Ahead purchase at that branch.
                  </div>
                </div>
              )}

              <div style={styles.inputGroup}>
                <label style={styles.label}>Program / Card</label>
                <select
                  value={form.program_public_id}
                  onChange={e=>setForm({...form,program_public_id:e.target.value})}
                  style={styles.select}
                >
                  <option value="">All programs</option>
                  {programs.map(program=>(
                    <option key={program.public_id} value={program.public_id}>
                      {program.program_name || program.card_name || 'Loyalty Program'} · {String(program.card_type || 'card').replace('_',' ')}
                    </option>
                  ))}
                </select>
                <div style={styles.audienceHelp}>
                  Choose All Programs to send to every active card, or choose one program to notify only members of that card.
                </div>
              </div>

              <div style={styles.notificationPreview}>
                <div style={styles.previewEyebrow}>NOTIFICATION PREVIEW</div>
                <div style={styles.previewHeader}>{notificationHeader}</div>
                <div style={styles.previewMessage}>{form.message || 'Your announcement message will appear here.'}</div>
              </div>

              <div style={styles.inputGroup}>
                <label style={styles.label}>Title</label>
                <input
                  value={form.title}
                  onChange={e => setForm({...form, title: e.target.value})}
                  style={styles.input}
                  placeholder="e.g. Summer Special, New Service Launch"
                  required
                />
              </div>
              <div style={styles.inputGroup}>
                <label style={styles.label}>Description</label>
                <textarea
                  value={form.message}
                  onChange={e => setForm({...form, message: e.target.value})}
                  style={styles.textarea}
                  placeholder="What do you want to tell your customers?"
                  rows={4}
                  maxLength={600}
                  required
                />
                <div style={{textAlign:'right',fontSize:12,color:'#47675e'}}>{form.message.length}/600 characters</div>
              </div>
              <div style={styles.row}>
                <div style={styles.inputGroup}>
                  <label style={styles.label}>Type</label>
                  <select
                    value={form.type}
                    onChange={e => setForm({...form, type: e.target.value})}
                    style={styles.select}
                  >
                    <option value="info">ℹ️ Info</option>
                    <option value="promo">🏷️ Promotion</option>
                    <option value="event">📅 Event</option>
                    <option value="alert">⚠️ Alert</option>
                  </select>
                </div>

              </div>
              <div style={styles.formFooter}>
                {editing && (
                  <button type="button" onClick={handleNew} style={styles.newBtn}>
                    + New
                  </button>
                )}
                <button type="submit" disabled={saving || (!editing && quotaReached)} style={styles.saveBtn}>
                  {saving ? 'Saving...' : quotaReached && !editing ? 'Cycle limit reached' : (editing ? 'Update' : 'Send announcement')}
                </button>
              </div>
              {!editing&&<button type="button" style={styles.newBtn} disabled={saving} onClick={()=>{setAdvancedCompose(false);setConfirmSend(false)}}>Back to simple sender</button>}
            </form>}
            {confirmSend&&!editing&&<div role="dialog" aria-modal="true" aria-label="Confirm announcement" style={{position:'fixed',inset:0,zIndex:1200,background:'#0f172a99',display:'grid',placeItems:'center',padding:16}}><div style={{background:'white',borderRadius:18,padding:20,maxWidth:420,width:'100%',boxSizing:'border-box',color:'#073f36'}}><h3 style={{margin:'0 0 10px'}}>Send announcement?</h3><p style={{fontSize:14,lineHeight:1.5}}>{deliveryTimeNote}</p><p style={{fontSize:13}}>Send to {form.target_scope==='branch'?(selectedBranch?.name||lockedBranch?.name||'your assigned branch'):'the whole business'} · {selectedProgram?.program_name||selectedProgram?.card_name||'All programs'}.</p><div style={{...styles.formFooter,flexWrap:'wrap'}}><button type="button" className="lt-setup-secondary" style={styles.newBtn} onClick={()=>setConfirmSend(false)}>Cancel</button><button type="button" className="lt-setup-primary" style={styles.saveBtn} disabled={saving||quotaReached} onClick={handleSubmit}>Confirm and send</button></div></div></div>}
          </div>

          {/* List */}
          <div style={styles.listSection}>
            <h3 style={styles.listTitle}>Published ({announcements.length})</h3>
            {loading ? (
              <div style={styles.empty}>Loading...</div>
            ) : announcements.length === 0 ? (
              <div style={styles.empty}>No announcements yet. Create your first one above!</div>
            ) : (
              <div style={styles.list}>
                {announcements.map(ann => {
                  const style = typeColors[ann.type] || typeColors.info
                  return (
                    <div key={ann.id} style={styles.annCard}>
                      <div style={{display:'flex',gap:7,flexWrap:'wrap',alignItems:'center',marginBottom:10}}>
                        <div style={{...styles.annBadge, background: style.bg, color: style.text, marginBottom:0}}>
                          {style.icon} {ann.type}
                        </div>
                        <div style={ann.target_scope==='branch' ? styles.branchAudienceBadge : styles.businessAudienceBadge}>
                          {ann.target_scope==='branch' ? `📍 ${ann.branch_name || 'Specific Branch'}` : '🏪 Whole Business'}
                        </div>
                        <div style={styles.businessAudienceBadge}>
                          {ann.program_public_id ? `🪪 ${ann.program_name || 'Specific Program'}` : '🪪 All Programs'}
                        </div>
                      </div>
                      <h4 style={styles.annTitle}>{ann.title}</h4>
                      <p style={styles.annMessage}>{ann.message}</p>
                      <div style={styles.annMeta}>
                        <span style={styles.annDate}>
                          {new Date(ann.created_at).toLocaleDateString()}
                          {ann.notified_at && (
                            <span style={styles.sentTag}> · 🔔 sent {new Date(ann.notified_at).toLocaleDateString()}</span>
                          )}
                        </span>
                        <div style={styles.annActions}>
                          <button
                            onClick={() => handleNotify(ann.id)}
                            disabled={notifyingId !== null || saving}
                            style={styles.actionBtn}
                          >
                            {notifyingId === ann.id ? 'Sending...' : (ann.notified_at ? '🔔 Resend' : '🔔 Notify')}
                          </button>
                          <button onClick={() => handleEdit(ann)} style={styles.actionBtn}>✏️ Edit</button>
                          <button onClick={() => handleDelete(ann.id)} style={styles.actionBtn}>🗑️</button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
          </div>
          {!managerMode && automationsOpened && <div hidden={section !== 'automations'}>
            <OwnerAutomations API_BASE={API_BASE} user={user || { business_slug:businessSlug, token:ownerToken }} active={section === 'automations'} />
          </div>}
        </div>
      </div>
    </div>
  )
}

const styles = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(15, 23, 42, 0.6)',
    backdropFilter: 'blur(4px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
    padding: 20,
  },
  modal: {
    background: 'white',
    borderRadius: 20,
    width: '100%',
    maxWidth: 720,
    maxHeight: '90vh',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '20px 24px',
    borderBottom: '1px solid #e2e8f0',
  },
  title: {
    fontSize: 20,
    fontWeight: 700,
    color: '#0f172a',
    margin: 0,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    border: 'none',
    background: '#f1f5f9',
    color: '#64748b',
    fontSize: 18,
    cursor: 'pointer',
  },
  body: {
    flex: 1,
    overflowY: 'auto',
    padding: '20px 24px',
    display: 'flex',
    flexDirection: 'column',
    gap: 24,
  },
  banner: {
    padding: '12px 16px',
    borderRadius: 12,
    fontSize: 13,
    fontWeight: 500,
    lineHeight: 1.5,
  },
  quotaNote: {
    padding: '10px 16px',
    borderRadius: 12,
    fontSize: 13,
    color: '#0f766e',
    background: '#f0fdf4',
    border: '1px solid #a7f3d0',
  },
  quotaUpgrade: {
    color: '#0d9488',
    fontWeight: 600,
  },
  sentTag: {
    color: '#0d9488',
    fontWeight: 600,
  },
  editor: {
    background: '#f8fafc',
    borderRadius: 16,
    padding: 20,
  },
  editorTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
    margin: '0 0 16px',
  },
  audienceGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))',
    gap: 10,
  },
  audienceBtn: {
    border: '1.5px solid #e2e8f0',
    background: 'white',
    borderRadius: 12,
    padding: '12px 13px',
    textAlign: 'left',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    color: '#334155',
  },
  audienceBtnActive: {
    borderColor: '#0d9488',
    background: '#f0fdfa',
    color: '#0f766e',
    boxShadow: '0 0 0 2px rgba(13,148,136,.08)',
  },
  audienceHelp: {
    fontSize: 11.5,
    color: '#64748b',
    lineHeight: 1.5,
    marginTop: 7,
  },
  notificationPreview: {
    border: '1px solid #dbe4ea',
    background: 'white',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    boxShadow: '0 6px 18px rgba(15,23,42,.04)',
  },
  previewEyebrow: {
    fontSize: 9.5,
    fontWeight: 850,
    color: '#94a3b8',
    letterSpacing: '.08em',
    marginBottom: 6,
  },
  previewHeader: {
    fontSize: 13.5,
    fontWeight: 850,
    color: '#0f172a',
    marginBottom: 3,
  },
  previewMessage: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 1.45,
  },
  businessAudienceBadge: {
    display: 'inline-block',
    padding: '4px 9px',
    borderRadius: 20,
    fontSize: 10.5,
    fontWeight: 700,
    background: '#f1f5f9',
    color: '#475569',
  },
  branchAudienceBadge: {
    display: 'inline-block',
    padding: '4px 9px',
    borderRadius: 20,
    fontSize: 10.5,
    fontWeight: 700,
    background: '#ecfdf5',
    color: '#047857',
  },
  inputGroup: {
    marginBottom: 14,
    flex: 1,
  },
  label: {
    display: 'block',
    fontSize: 13,
    fontWeight: 500,
    color: '#334155',
    marginBottom: 6,
  },
  input: {
    width: '100%',
    padding: '10px 14px',
    borderRadius: 10,
    border: '1.5px solid #e2e8f0',
    fontSize: 14,
    outline: 'none',
    fontFamily: 'inherit',
    boxSizing: 'border-box',
  },
  textarea: {
    width: '100%',
    padding: '10px 14px',
    borderRadius: 10,
    border: '1.5px solid #e2e8f0',
    fontSize: 14,
    outline: 'none',
    fontFamily: 'inherit',
    resize: 'vertical',
    boxSizing: 'border-box',
  },
  select: {
    width: '100%',
    padding: '10px 14px',
    borderRadius: 10,
    border: '1.5px solid #e2e8f0',
    fontSize: 14,
    outline: 'none',
    background: 'white',
    fontFamily: 'inherit',
  },
  row: {
    display: 'flex',
    gap: 12,
  },
  formFooter: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 8,
  },
  newBtn: {
    padding: '10px 20px',
    borderRadius: 10,
    border: '1.5px solid #e2e8f0',
    background: 'white',
    color: '#475569',
    fontSize: 14,
    fontWeight: 500,
    cursor: 'pointer',
  },
  saveBtn: {
    padding: '10px 24px',
    borderRadius: 10,
    border: 'none',
    background: 'linear-gradient(135deg, #0d9488, #0f766e)',
    color: 'white',
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  },
  listSection: {
    flex: 1,
  },
  listTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
    margin: '0 0 16px',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  annCard: {
    background: 'white',
    border: '1px solid #e2e8f0',
    borderRadius: 14,
    padding: 16,
    transition: 'box-shadow 0.2s',
  },
  annBadge: {
    display: 'inline-block',
    padding: '4px 10px',
    borderRadius: 20,
    fontSize: 11,
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
    marginBottom: 10,
  },
  annTitle: {
    fontSize: 16,
    fontWeight: 700,
    color: '#0f172a',
    margin: '0 0 6px',
  },
  annMessage: {
    fontSize: 14,
    color: '#475569',
    margin: '0 0 12px',
    lineHeight: 1.5,
  },
  annMeta: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  annDate: {
    fontSize: 12,
    color: '#94a3b8',
  },
  annActions: {
    display: 'flex',
    gap: 8,
  },
  actionBtn: {
    padding: '6px 12px',
    borderRadius: 8,
    border: 'none',
    background: '#f1f5f9',
    color: '#475569',
    fontSize: 12,
    cursor: 'pointer',
  },
  empty: {
    textAlign: 'center',
    padding: 40,
    color: '#94a3b8',
    fontSize: 14,
  },
}

export default Announcements
