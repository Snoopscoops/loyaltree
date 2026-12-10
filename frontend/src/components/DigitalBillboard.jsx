import React, { useEffect, useState, useRef } from 'react'
import { NearbyPinMap } from './OwnerAutomations'
import './digital-billboard.css'

function readMapPoint(raw) {
  const text = String(raw || '').trim()
  const at = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/)
  if (at) return { latitude: Number(at[1]), longitude: Number(at[2]) }
  const query = text.match(/[?&]q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/)
  if (query) return { latitude: Number(query[1]), longitude: Number(query[2]) }
  const pair = text.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/)
  if (pair) return { latitude: Number(pair[1]), longitude: Number(pair[2]) }
  return null
}

function detailOf(data, fallback) {
  return typeof data?.detail === 'string' ? data.detail : fallback
}

function appleLockScreenLine(message) {
  const text = String(message || '').replace(/\s+/g, ' ').trim()
  const generic = [
    '',
    "you're near us. open your loyaltytree card.",
    "you are near us. open your loyalty tree card.",
    "you're near us. open your loyalty tree card.",
  ].includes(text.toLowerCase())
  return generic ? 'You’re near {branch name}' : text
}

function hasPin(pin) {
  return pin && pin.latitude !== '' && pin.latitude != null && pin.longitude !== '' && pin.longitude != null
}

export default function DigitalBillboard({ API_BASE, user, active = true, guided = false, management = false, onNext }) {
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [openIndex, setOpenIndex] = useState(0)
  const [choice, setChoice] = useState(null)
  const savedForm=useRef(null)
  const [locating,setLocating]=useState(null)
  const locationRequest=useRef(null)
  useEffect(()=>{setLocating(null);return ()=>{locationRequest.current=null}},[user?.business_slug,user?.token])
  const [showAdvanced, setShowAdvanced] = useState(false)

  const authFetch = (url, options = {}) => fetch(url, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${user.token}` },
  })

  const load = async () => {
    setError('')
    try {
      const res = await authFetch(`${API_BASE}/api/v1/business/${user.business_slug}/geofence`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(detailOf(data, 'Could not load Digital Billboard'))
      const loaded={
        feature_enabled: !!data.feature_enabled,
        access_message: data.access_message || 'Nearby alerts are not included on this plan.',
        enabled: !!data.enabled,
        schedule_available: !!data.schedule_available,
        schedule_enabled: !!data.schedule_enabled,
        schedule_managed: !!data.schedule_managed,
        effective_enabled: data.effective_enabled ?? !!data.enabled,
        start_time: data.start_time || '09:00',
        end_time: data.end_time || '22:00',
        message: data.message || 'You are near us. Open your Loyalty Tree card.',
        radius_meters: Math.min(150, Number(data.radius_meters) || 150),
        max_per_day: data.max_per_day || 1,
        max_per_week: data.max_per_week || 3,
        pins: data.pins || [],
        branches: data.branches || [],
        limits: { ...(data.limits || {}), min_radius_meters: data.limits?.min_radius_meters || 100, max_radius_meters: 150, max_pins: data.limits?.max_pins || 10 },
      }
      savedForm.current=loaded
      setForm(loaded)
      setChoice(management?loaded.enabled:null)
      setDirty(false)
    } catch (err) {
      setError(err.message || 'Could not load Digital Billboard')
    }
  }

  useEffect(() => {
    if (user?.business_slug && user?.token) load()
  }, [user?.business_slug, user?.token])

  const patch = (next) => { setForm(current => ({ ...current, ...next })); setDirty(true); setStatus('') }
  const patchPin = (index, pinPatch) => {
    setForm(current => ({
      ...current,
      pins: current.pins.map((pin, pinIndex) => pinIndex === index ? { ...pin, ...pinPatch } : pin),
    }))
    setDirty(true)
    setStatus('')
  }

  const pinLimit = Math.min(form?.limits?.max_pins || 1, (form?.branches || []).length || 1)

  const save = async (next = form, preservePins = false) => {
    if(locationRequest.current){setStatus('Wait for your location to finish loading.');return false}
    if (!next?.feature_enabled) return
    if (next.enabled && !(next.pins || []).some(hasPin)) {
      setStatus('Add a location before turning alerts on.')
      return
    }
    if(next.schedule_available && next.schedule_enabled && next.start_time===next.end_time){setStatus('Start and end times must be different.');return}
    setSaving(true)
    setStatus('')
    try {
      const res = await authFetch(`${API_BASE}/api/v1/business/${user.business_slug}/geofence`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: !!next.enabled,
          ...(next.schedule_available?{schedule_enabled:!!next.schedule_enabled,start_time:next.start_time,end_time:next.end_time}:{}),
          message: next.message,
          radius_meters: Number(next.radius_meters),
          max_per_day: Number(next.max_per_day),
          max_per_week: Number(next.max_per_week),
          pins: (next.pins || []).filter(hasPin).map(pin => ({
            branch_public_id: pin.branch_public_id || '',
            label: pin.label || '',
            message: preservePins?(pin.message||next.message||''):(next.message||''),
            latitude: Number(pin.latitude),
            longitude: Number(pin.longitude),
          })),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(detailOf(data, 'Could not save'))
      const updated={...next,...data,branches:data.branches||next.branches,limits:data.limits||next.limits}
      savedForm.current=updated
      setForm(updated)
      if(management)setChoice(updated.enabled)
      setDirty(false)
      setStatus('Settings saved. Wallet updates may take time; device display is not guaranteed.')
      return true
    } catch (err) {
      setStatus(err.message || 'Could not save')
      return false
    } finally { setSaving(false) }
  }

  const syncWalletCards = async () => {
    if (dirty || saving) return
    setSaving(true)
    setStatus('Applying saved settings to Wallet cards…')
    try {
      const res = await authFetch(`${API_BASE}/api/v1/business/${user.business_slug}/geofence/sync`, {method:'POST'})
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.mode !== 'live') throw Error(detailOf(data, 'Wallet sync unavailable'))
      setStatus('Wallet sync requested. Apple accepted: '+(data.apple_accepted ?? 0)+'. Google locations: '+(data.google_verified ? 'verified' : 'not confirmed')+'. Nearby alerts follow saved hours; device display is controlled by Wallet.')
    } catch (err) {
      setStatus(err.message || 'Wallet sync failed')
    } finally {
      setSaving(false)
    }
  }

  const useMyLocation = (index) => {
    if(saving||locationRequest.current)return
    const target=form?.pins?.[index]
    if(!target)return
    if(!navigator.geolocation){setStatus('Location is unavailable on this device. Select the location on the map.');return}
    const request={}
    locationRequest.current=request
    setLocating(index)
    setStatus('')
    const finish=()=>{
      if(locationRequest.current!==request)return false
      locationRequest.current=null
      setLocating(null)
      return true
    }
    try{
      navigator.geolocation.getCurrentPosition(
        pos=>{
          if(!finish())return
          const latitude=Number(pos.coords.latitude.toFixed(6)),longitude=Number(pos.coords.longitude.toFixed(6))
          if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180){setStatus('Could not find your location. Select it on the map.');return}
          // Apply only to the original pin, not a different branch after a list edit.
          setForm(current=>current?{...current,pins:current.pins.map(pin=>pin===target?{...pin,latitude,longitude}:pin)}:current)
          setDirty(true)
          setStatus('')
        },
        err=>{if(finish())setStatus(err.code===1?'Location permission denied. Allow location access or select the pin on the map.':'Could not find your location. Try again or select the pin on the map.')},
        {enableHighAccuracy:true,timeout:15000,maximumAge:0}
      )
    }catch(_){if(finish())setStatus('Could not find your location. Select it on the map.')}
  }

  const readLink = async (index, raw) => {
    const typed = readMapPoint(raw)
    if (typed) { patchPin(index, typed); return }
    setStatus('Reading the Maps link...')
    try {
      const res = await authFetch(`${API_BASE}/api/v1/business/${user.business_slug}/geofence/resolve-link`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: raw }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(detailOf(data, 'Could not read that link'))
      patchPin(index, { latitude: data.latitude, longitude: data.longitude })
      setStatus('Pin placed. Save when you are done.')
    } catch (err) {
      setStatus(err.message || 'Could not read that link')
    }
  }

  if (error) return <section className="lt-billboard"><p className="lt-status bad">{error}</p><button className="lt-secondary" onClick={load}>Try again</button></section>
  if (!form) return <section className="lt-billboard"><p className="lt-quiet">Loading Digital Billboard...</p></section>
  if (!form.feature_enabled) return <section className="lt-billboard"><div className="lt-locked">{form.access_message}</div>{guided && <button type="button" className="lt-primary" onClick={onNext}>Continue</button>}</section>

  const wizard = guided && !showAdvanced
  const validPin = pin => hasPin(pin) && Number.isFinite(Number(pin.latitude)) && Number.isFinite(Number(pin.longitude)) && Math.abs(Number(pin.latitude))<=90 && Math.abs(Number(pin.longitude))<=180
  const guideProblem = () => {
    if (choice===null) return 'Choose Yes or No.'
    if (choice===false) return ''
    if (!form.message.trim() || form.message.length>120) return 'Enter a message up to 120 characters.'
    if (!form.pins.length || form.pins.some(p=>!validPin(p) || !form.branches.some(b=>b.public_id===p.branch_public_id)) || new Set(form.pins.map(p=>p.branch_public_id)).size!==form.pins.length) return 'Select a different branch for each location and place every pin on the map.'
    if (form.schedule_enabled && (!form.schedule_available || !/^([01]\d|2[0-3]):[0-5]\d$/.test(form.start_time) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(form.end_time) || form.start_time===form.end_time)) return 'Choose daily hours with different start and end times.'
    return ''
  }
  const choose = value => {
    setChoice(value)
    setStatus('')
    if(value && !form.pins.length && form.branches.length) patch({pins:[{branch_public_id:form.branches[0].public_id,label:'',latitude:'',longitude:''}]})
  }
  const guideNext = async () => {
    if(saving)return
    const problem=guideProblem()
    if(problem){setStatus(problem);return}
    setStatus('')
    if(!management&&choice===false){onNext?.();return}
    if(management){
      if(choice===false){
        if(!savedForm.current?.enabled){setForm(savedForm.current||form);setDirty(false);setStatus('Nearby alerts are off.');return}
        if(!window.confirm('Turn off nearby alerts? Your saved branch locations and schedule will be kept.'))return
        await save({...savedForm.current,enabled:false},true)
        return
      }
      await save({...form,enabled:true})
      return
    }
    if(await save({...form,enabled:true}))onNext?.()
  }
  if(wizard) return <section className="lt-billboard lt-setup-billboard" aria-label="Digital Billboard setup">
    <header className="lt-billboard-head"><h1>{management?'Nearby alerts':'Enable nearby alerts?'}</h1><p className="lt-quiet">Remind customers about your business when they are nearby.</p></header>
    <div className="lt-setup-choice">{[[true,'Yes'],[false,'No']].map(([value,label])=><button key={label} type="button" aria-pressed={choice===value} disabled={saving||locating!==null} onClick={()=>choose(value)} className="lt-setup-choice-button">{management?(value?'On':'Off'):label}</button>)}</div>
    {choice===false && <p className="lt-quiet">{management?'Nearby alerts will be off after saving. Your saved locations and schedule stay intact.':'Skip this setup. Existing settings stay unchanged.'}</p>}
    {choice===true && <div className="lt-billboard-card lt-setup-billboard-details">
      <h2>Digital Billboard details</h2>
      <label className="lt-field">Message<textarea rows={3} maxLength={120} disabled={saving} value={form.message} onChange={e=>patch({message:e.target.value})}/></label>
      <p className="lt-quiet lt-setup-counter">{form.message.length}/120 characters</p>
      <details className="lt-setup-wallet-preview"><summary>Wallet preview</summary><div><small>iPhone Wallet preview</small><p><strong>{user.business_name||'Your business'}</strong></p><p>{appleLockScreenLine(form.message)}</p></div><p className="lt-quiet">Android may show a generic nearby reminder.</p></details>
      <h3>Branch locations</h3>
      <p className="lt-quiet">Select a branch, use your location or place the pin on the map.</p>
      {!form.branches.length && <p className="lt-status bad">Add a branch in your dashboard first.</p>}
      {form.pins.map((pin,index)=><article className="lt-pin" key={index}>
        <label className="lt-field">Branch<select disabled={saving||locating!==null} value={pin.branch_public_id||''} onChange={e=>patchPin(index,{branch_public_id:e.target.value,latitude:'',longitude:''})}><option value="">Select a branch</option>{form.branches.map(b=><option key={b.public_id} value={b.public_id} disabled={form.pins.some((p,i)=>i!==index&&p.branch_public_id===b.public_id)}>{b.name}</option>)}</select></label>
        <button type="button" className="lt-secondary lt-setup-secondary" disabled={saving||locating!==null||!pin.branch_public_id} onClick={()=>useMyLocation(index)}>{locating===index?"Finding location…":"Use my location"}</button>
        <div className="lt-map"><NearbyPinMap key={pin.branch_public_id||index} active={active&&!saving} latitude={pin.latitude} longitude={pin.longitude} radius={form.radius_meters} onMove={(latitude,longitude)=>{if(!saving&&locating===null)patchPin(index,{latitude,longitude})}}/></div>
        <p className="lt-quiet">{validPin(pin)?'Location selected. Check the map before saving.':'Tap the map to select a location.'}</p>
        {form.pins.length>1&&<button type="button" className="lt-secondary" disabled={saving||locating!==null} onClick={()=>patch({pins:form.pins.filter((_,i)=>i!==index)})}>Remove branch</button>}
      </article>)}
      {form.branches.length>1&&<button type="button" className="lt-secondary" disabled={saving||locating!==null||form.pins.length>=pinLimit || !form.branches.some(b=>!form.pins.some(p=>p.branch_public_id===b.public_id))} onClick={()=>patch({pins:[...form.pins,{branch_public_id:form.branches.find(b=>!form.pins.some(p=>p.branch_public_id===b.public_id))?.public_id||'',label:'',latitude:'',longitude:''}]})}>Add another branch</button>}
      <h3>Active hours</h3>
      <label className="lt-field">Schedule<select value={form.schedule_enabled?'daily':'always'} disabled={saving} onChange={e=>patch({schedule_enabled:e.target.value==='daily'})}><option value="always">Always active</option><option value="daily" disabled={!form.schedule_available}>Set daily hours</option></select></label>
      {!form.schedule_available && <p className="lt-quiet">Daily scheduling is not available yet.</p>}
      {form.schedule_enabled && <div className="lt-setup-hours"><label className="lt-field">Start time<input type="time" disabled={saving} value={form.start_time} onChange={e=>patch({start_time:e.target.value})}/></label><label className="lt-field">End time<input type="time" disabled={saving} value={form.end_time} onChange={e=>patch({end_time:e.target.value})}/></label></div>}
      <p className="lt-quiet">Times repeat daily in Philippine time. Saving activates nearby alerts. Wallet display depends on device and location permissions.</p>
    </div>}
    {status && <p role="status" className={'lt-status '+(status.startsWith('Settings saved')||status==='Nearby alerts are off.'?'good':'bad')}>{status}</p>}
    <div className="lt-actions lt-setup-nav"><button type="button" className="lt-primary lt-setup-primary" disabled={saving||locating!==null||choice===null} onClick={guideNext}>{saving?'Saving…':management?'Save settings':choice===true?'Save and continue':'Next'}</button></div>
    <button type="button" className="lt-secondary" disabled={saving||locating!==null} onClick={()=>setShowAdvanced(true)}>Advanced settings</button>
  </section>

  const minRadius = form.limits?.min_radius_meters || 100
  const maxRadius = 150
  const placed = (form.pins || []).filter(hasPin).length
  const powerCopy = !form.enabled
    ? 'No nearby alerts. Your pins stay saved.'
    : placed
      ? 'People near a saved pin can get an alert.'
      : 'Add a location before this can alert anyone.'

  return (
    <section className={form.enabled ? 'lt-billboard is-on' : 'lt-billboard is-off'} aria-label="Digital Billboard">
      {guided && <div className="lt-actions"><button type="button" className="lt-secondary" disabled={saving} onClick={()=>{setShowAdvanced(false);if(management)setChoice(form.enabled)}}>{management?'Back to simple settings':'Back to guided setup'}</button>{!management&&<button type="button" className="lt-secondary" disabled={saving||dirty} onClick={onNext}>Continue</button>}</div>}
      <header className="lt-billboard-head">
        <p className="lt-kicker">Digital Billboard</p>
        <h1>Nearby alerts</h1>
        <p>Manage nearby alerts, daily hours, message and saved locations.</p>
      </header>

      <div className="lt-power">
        <div>
          <p className="lt-step">1 · On or off</p>
          <b>{form.enabled ? 'Alerts are on' : 'Alerts are off'}</b>
          <div className="lt-quiet">{powerCopy}</div>
        </div>
        <button type="button" className={form.enabled ? 'lt-secondary' : 'lt-primary'} disabled={saving} onClick={() => save({ ...form, enabled: !form.enabled })}>
          {saving ? 'Saving...' : form.enabled ? 'Turn off' : 'Turn on'}
        </button>
      </div>

      <div className="lt-billboard-card">
        <p className="lt-step">2 · Daily schedule</p>
        {!form.schedule_available?<p className="lt-quiet">Daily scheduling is not activated on the server yet.</p>:<>
          <label className="lt-field"><span><input type="checkbox" checked={form.schedule_enabled} onChange={e=>patch({schedule_enabled:e.target.checked})}/> Use daily hours</span></label>
          {form.schedule_enabled&&<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:12}}>
            <label className="lt-field">Start alerts<input type="time" value={form.start_time} onChange={e=>patch({start_time:e.target.value})}/></label>
            <label className="lt-field">Stop alerts<input type="time" value={form.end_time} onChange={e=>patch({end_time:e.target.value})}/></label>
          </div>}
          <p className="lt-quiet">Repeats daily · Asia/Manila. Overnight hours supported. Saved effective state: {form.effective_enabled?'active':'inactive'}. {dirty?'Save to apply changes.':''}</p>
          <p className="lt-quiet">Server and Wallet refresh delays can affect the exact start and stop time.</p>
        </>}
      </div>
      <div className="lt-billboard-card">
        <p className="lt-step">3 · What people see</p>
        <label className="lt-field">Message on iPhone
          <input maxLength={120} value={form.message} onChange={e => patch({ message: e.target.value })} />
        </label>
        <p className="lt-quiet">Lock screen: “{appleLockScreenLine(form.message)}”. {String(form.message || '').length}/120. Android only says someone is nearby.</p>
        <label className="lt-field">How close, up to 150 m
          <div className="lt-distance">
            <input type="range" min={minRadius} max={maxRadius} step="10" value={form.radius_meters} onChange={e => patch({ radius_meters: Number(e.target.value) })} />
            <span>{form.radius_meters} m</span>
          </div>
        </label>
      </div>

      <div className="lt-pins">
        <p className="lt-step">4 · Where · {placed} of {pinLimit} placed</p>
        {(form.pins || []).map((pin, index) => (
          <article className="lt-pin" key={index}>
            <div className="lt-pin-top">
              <span>Location {index + 1}{hasPin(pin) ? '' : ' · not placed'}</span>
              <button type="button" className="lt-text-btn" onClick={() => { if (window.confirm('Remove this location?')) patch({ pins: form.pins.filter((_, pinIndex) => pinIndex !== index) }) }}>Remove</button>
            </div>
            <label className="lt-field">Branch
              <select value={pin.branch_public_id || ''} onChange={e => patchPin(index, { branch_public_id: e.target.value })}>
                <option value="">Choose a branch</option>
                {form.branches.map(branch => <option key={branch.public_id} value={branch.public_id}>{branch.name}</option>)}
              </select>
            </label>
            <div className="lt-actions">
              <button type="button" className="lt-secondary" onClick={() => setOpenIndex(openIndex === index ? -1 : index)}>{openIndex === index ? 'Hide map' : 'Show map'}</button>
              <button type="button" className="lt-secondary" disabled={saving||locating!==null} onClick={() => useMyLocation(index)}>{locating===index?"Finding location…":"Use my location"}</button>
            </div>
            {openIndex === index && <div className="lt-map"><NearbyPinMap active={active} latitude={pin.latitude} longitude={pin.longitude} radius={form.radius_meters} onMove={(latitude, longitude) => patchPin(index, { latitude, longitude })} /></div>}
            <label className="lt-field">Or paste a Google Maps link
              <input placeholder="https://maps.google.com/..." onBlur={e => { const raw = e.target.value.trim(); if (raw) readLink(index, raw) }} />
            </label>
          </article>
        ))}
      </div>

      <div className="lt-savebar">
        <button type="button" className="lt-secondary" disabled={(form.pins || []).length >= pinLimit} onClick={() => patch({ pins: [...form.pins, { branch_public_id: form.branches[0]?.public_id || '', label: '', message: form.message, latitude: '', longitude: '' }] })}>Add a location</button>
        <button type="button" className="lt-primary" disabled={saving || !dirty} onClick={() => save()}>{saving ? 'Saving...' : 'Save settings'}</button>
        <button type="button" className="lt-secondary" disabled={dirty || saving} onClick={syncWalletCards}>Sync Wallet cards now</button>
        {dirty && <span className="lt-quiet">Changes are not saved yet.</span>}
      </div>
      {status && <p className={status.startsWith('Alerts are') || status.startsWith('Wallet sync requested') || status.startsWith('Settings saved') || status.startsWith('Pin placed') ? 'lt-status good' : 'lt-status bad'}>{status}</p>}
    </section>
  )
}
