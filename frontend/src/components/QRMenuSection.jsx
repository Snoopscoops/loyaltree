import React, { useEffect, useRef, useState } from 'react'
import { QRMenuBrowser } from './QRMenuPage'
import MenuPaymentsSetup from './MenuPaymentsSetup'
import MenuDailyServings from './MenuDailyServings'
import './menu-daily-servings.css'
import { validMenuPayload } from './qrMenuModel'
import { requestJsonResponse } from './requestTimeout'
import './qr-menu.css'
import { currencySymbol } from './currency'

export default function QRMenuSection({ API_BASE, user, business, authFetch, renderBuilder, onUpgrade, guided = false, onNext }) {
  const [tab, setTab] = useState('builder')
  const [setup, setSetup] = useState(null)
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  const [locked, setLocked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [guideMode,setGuideMode]=useState(null)
  const [guideStep,setGuideStep]=useState(0)
  const [catalog,setCatalog]=useState(null)
  const [categoryName,setCategoryName]=useState('')
  const blankItem=()=>({name:'',description:'',category_public_id:'',base_price:'',image_url:'',unavailable_branch_public_ids:[]})
  const [item,setItem]=useState(blankItem)
  const [catalogBusy,setCatalogBusy]=useState(false)
  const [guideError,setGuideError]=useState('')
  const scope = useRef(new AbortController())
  const slug = user.business_slug
  const base = `${API_BASE}/api/v1/business/${encodeURIComponent(slug)}/qr-menu`
  const load = async () => {
    const signal = scope.current.signal
    setError('')
    try {
      const { response, payload } = await requestJsonResponse(authFetch, base, { signal })
      const data = payload || {}
      if (!response.ok) { setLocked(response.status === 403); throw new Error(data.detail || 'Could not load QR Menu') }
      if (!Array.isArray(data.branches)) throw new Error('Could not load QR Menu. Please try again.')
      setSetup(data)
      setLocked(false)
    } catch (value) { if (!signal.aborted) setError(value.message) }
  }
  useEffect(() => {
    const controller = new AbortController()
    scope.current = controller
    setSetup(null); setPreview(null); setSaving(false); setLocked(false); setGuideMode(null); setGuideStep(0); setCatalog(null); setCategoryName(''); setItem(blankItem()); setCatalogBusy(false); setGuideError(''); load()
    return () => controller.abort()
  }, [base, user.token])
  const loadPreview = async () => {
    const signal = scope.current.signal
    setError(''); setPreview(null)
    try {
      const { response, payload } = await requestJsonResponse(authFetch, `${base}/preview`, { cache: 'no-store', signal })
      const data = payload || {}
      if (!response.ok || !validMenuPayload(data)) throw new Error(data.detail || 'Could not load preview')
      setPreview(data)
    } catch (value) { if (!signal.aborted) setError(value.message) }
  }
  const chooseTab = value => { setTab(value); if (value === 'preview') loadPreview() }
  const publish = async (desired = !setup.is_published) => {
    const signal = scope.current.signal
    setSaving(true); setError(''); setNotice('')
    try {
      const { response, payload } = await requestJsonResponse(authFetch, base, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_published: desired }), signal })
      const data = payload || {}
      if (!response.ok || !Array.isArray(data.branches)) throw new Error(data.detail || 'Could not save publication. Refresh the menu before trying again.')
      setSetup(data)
      setNotice(data.is_published ? 'Your QR Menu is published. You can share the same QR whenever your menu changes.' : 'Your QR Menu is unpublished. You can publish it again using the same QR.')
      return data.is_published === desired
    } catch (value) { if (!signal.aborted) setError(value.message); return false }
    finally { if (!signal.aborted) setSaving(false) }
  }
  const catalogBase=API_BASE+'/api/v1/business/'+encodeURIComponent(slug)+'/order-ahead'
  const wizard=!!setup&&(guideMode===null?(guided||!setup.is_published):guideMode)
  const loadCatalog=async()=>{
    const signal=scope.current.signal
    setCatalogBusy(true);setGuideError('')
    try{
      const {response,payload}=await requestJsonResponse(authFetch,catalogBase+'/menu',{cache:'no-store',signal})
      if(!response.ok||!Array.isArray(payload?.categories)||!Array.isArray(payload?.items))throw Error(typeof payload?.detail==='string'?payload.detail:'Could not load your menu.')
      if(!signal.aborted)setCatalog(payload)
      return payload
    }catch(e){if(!signal.aborted)setGuideError(e.message);return null}
    finally{if(!signal.aborted)setCatalogBusy(false)}
  }
  const writeCatalog=async(path,body,after)=>{
    const signal=scope.current.signal
    setCatalogBusy(true);setGuideError('')
    try{
      const {response,payload}=await requestJsonResponse(authFetch,catalogBase+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal})
      if(!response.ok)throw Error(typeof payload?.detail==='string'?payload.detail:'Could not save. Check your menu before retrying.')
      if(signal.aborted)return
      after();setPreview(null);setCatalog(null);await loadCatalog()
    }catch(e){if(!signal.aborted){setGuideError(e.message);setCatalog(null);setPreview(null)}}
    finally{if(!signal.aborted)setCatalogBusy(false)}
  }
  const addCategory=()=>{
    const name=categoryName.trim()
    if(!name||name.length>100){setGuideError('Enter a category name up to 100 characters.');return}
    if(catalog.categories.some(c=>c.name.trim().toLowerCase()===name.toLowerCase())){setGuideError('This category already exists.');return}
    return writeCatalog('/categories',{name,description:'',is_active:true,sort_order:catalog.categories.length},()=>setCategoryName(''))
  }
  const addItem=()=>{
    const name=item.name.trim(),price=Number(item.base_price)
    if(!name||name.length>100||!item.category_public_id||item.base_price===''||!Number.isFinite(price)||price<0||!catalog.categories.some(c=>c.public_id===item.category_public_id&&c.is_active!==false)){setGuideError('Enter a name, choose a visible category, and enter a valid non-negative price.');return}
    if(catalog.items.some(i=>i.category_public_id===item.category_public_id&&i.name.trim().toLowerCase()===name.toLowerCase())){setGuideError('An item with this name already exists in this category. Use the menu editor to edit it.');return}
    if(setup.branches.length&&setup.branches.every(b=>item.unavailable_branch_public_ids.includes(b.public_id))){setGuideError('Choose at least one branch.');return}
    return writeCatalog('/items',{...item,name,base_price:price,sort_order:catalog.items.length,is_active:true,is_available:true,modifier_group_public_ids:[],excluded_inherited_modifier_group_public_ids:[]},()=>setItem(current=>({...blankItem(),category_public_id:current.category_public_id})))
  }
  const uploadGuidePhoto=async file=>{
    if(!file)return
    const signal=scope.current.signal
    setCatalogBusy(true);setGuideError('')
    try{
      const {response,payload:sig}=await requestJsonResponse(authFetch,API_BASE+'/api/v1/business/'+encodeURIComponent(slug)+'/cloudinary-signature?purpose=order_ahead_menu',{method:'POST',signal})
      if(!response.ok||!sig?.cloud_name)throw Error('Could not prepare photo upload.')
      const body=new FormData()
      body.append('file',file)
      for(const key of ['api_key','timestamp','signature','upload_preset','folder'])body.append(key,sig[key])
      const result=await fetch('https://api.cloudinary.com/v1_1/'+sig.cloud_name+'/image/upload',{method:'POST',body,signal})
      const uploaded=await result.json()
      if(!result.ok||!uploaded.secure_url)throw Error('Could not upload photo.')
      if(!signal.aborted)setItem(current=>({...current,image_url:uploaded.secure_url}))
    }catch(e){if(!signal.aborted)setGuideError(e.message)}
    finally{if(!signal.aborted)setCatalogBusy(false)}
  }
  const finishGuide=()=>{setGuideMode(false);setGuideStep(0);setTab('builder');onNext?.()}
  const itemDirty=!!(item.name.trim()||item.description.trim()||item.base_price!==''||item.image_url||item.unavailable_branch_public_ids.length)
  const nextGuide=async()=>{
    setGuideError('')
    if(guideStep===0){if(await loadCatalog())setGuideStep(1);return}
    if(guideStep===1){
      if(categoryName.trim()){setGuideError('Save your new category or clear the name first.');return}
      if(!catalog?.categories.some(c=>c.is_active!==false)){setGuideError('Add at least one visible category.');return}
      setGuideStep(2);return
    }
    if(guideStep===2){
      if(itemDirty){setGuideError('Save your item or clear the form before continuing.');return}
      if(!catalog?.items.some(i=>i.is_active!==false)){setGuideError('Add at least one visible product or service.');return}
      setGuideStep(3);await loadPreview();return
    }
    if(guideStep===3){
      if(!preview?.items?.length){setGuideError('Your customer preview must contain at least one item.');return}
      setGuideStep(4);return
    }
    if(guideStep===4){if(!preview?.items?.length){setGuideError('Review your menu before publishing.');return}if(setup.is_published||await publish(true))finishGuide()}
  }
  if(wizard)return <section className="lt-qr-owner" aria-label="Digital menu setup">
    <header className="lt-qr-owner-header"><div><p className="lt-qr-eyebrow">Digital Menu / Services · {guideStep+1} of 5</p><h2>{['Set up your digital menu or services','Create categories','Add your products or services','Preview your menu','Publish your menu'][guideStep]}</h2></div></header>
    <div aria-label="Setup progress" style={{display:'flex',gap:5,margin:'12px 0'}}>{Array.from({length:5},(_,i)=><span key={i} style={{height:6,flex:1,borderRadius:99,background:i<=guideStep?'#0f766e':'#dce9e3'}}/>)}</div>
    {guideError&&<p role="alert" className="lt-qr-error">{guideError}</p>}{error&&<p role="alert" className="lt-qr-error">{error} <button type="button" onClick={guideStep>=3?loadPreview:load}>Try again</button></p>}
    <div className="lt-qb-form" style={{margin:'0 0 14px'}}>
      {guideStep===0&&<><p>Show customers what you offer after they scan your QR or tap your NFC tag. Add categories such as Coffee, Meals, Haircuts or Treatments.</p><p>Saved catalog changes also appear in Order Ahead when enabled. Changes to an already published catalog are live; the setup does not enable payments.</p><button className="lt-qr-primary" type="button" disabled={catalogBusy} onClick={nextGuide}>Yes, set up my menu</button><button className="lt-qb-cancel" type="button" onClick={finishGuide}>Not right now</button><button className="lt-qb-cancel" type="button" onClick={()=>setGuideMode(false)}>Open full menu editor</button></>}
      {(guideStep===1||guideStep===2)&&!catalog&&<button type="button" className="lt-qr-primary" disabled={catalogBusy} onClick={loadCatalog}>{catalogBusy?'Loading…':'Reload catalog'}</button>}
      {guideStep===1&&catalog&&<><p>Group products or services so customers can find them easily.</p><label>Category name<input maxLength={100} value={categoryName} disabled={catalogBusy} onChange={e=>setCategoryName(e.target.value)} placeholder="Coffee, Food, Haircuts…"/></label><button type="button" className="lt-qr-primary" disabled={catalogBusy||!categoryName.trim()} onClick={addCategory}>+ Add category</button><div>{catalog.categories.map(c=><div className="lt-qr-sync" key={c.public_id}>{c.name}{c.is_active===false?' · Hidden':''}</div>)}</div></>}
      {guideStep===2&&catalog&&<><label>Name<input maxLength={100} value={item.name} disabled={catalogBusy} onChange={e=>setItem(s=>({...s,name:e.target.value}))} placeholder="Iced latte or Haircut"/></label><div className="lt-qb-split"><label>Category<select value={item.category_public_id} disabled={catalogBusy} onChange={e=>setItem(s=>({...s,category_public_id:e.target.value}))}><option value="">Choose category</option>{catalog.categories.filter(c=>c.is_active!==false).map(c=><option key={c.public_id} value={c.public_id}>{c.name}</option>)}</select></label><label>Price ({currencySymbol(business?.display_currency||'PHP')})<input type="number" min="0" step="0.01" value={item.base_price} disabled={catalogBusy} onChange={e=>setItem(s=>({...s,base_price:e.target.value}))}/></label></div><label>Description (optional)<textarea maxLength={500} value={item.description} disabled={catalogBusy} onChange={e=>setItem(s=>({...s,description:e.target.value}))}/></label><label>Photo (optional)<input type="file" accept="image/*" disabled={catalogBusy} onChange={e=>{uploadGuidePhoto(e.target.files?.[0]);e.target.value=''}}/></label>{item.image_url&&<><img src={item.image_url} alt="Item photo" style={{width:100,height:100,objectFit:'cover',borderRadius:12}}/><button className="lt-qb-cancel" type="button" disabled={catalogBusy} onClick={()=>setItem(s=>({...s,image_url:''}))}>Remove photo</button></>}{setup.branches.length>1&&<details><summary>Branch availability</summary>{setup.branches.map(b=><label className="lt-qb-mini" key={b.public_id}><input type="checkbox" disabled={catalogBusy} checked={!item.unavailable_branch_public_ids.includes(b.public_id)} onChange={e=>setItem(s=>({...s,unavailable_branch_public_ids:e.target.checked?s.unavailable_branch_public_ids.filter(id=>id!==b.public_id):[...s.unavailable_branch_public_ids,b.public_id]}))}/>{b.name}</label>)}</details>}<button type="button" className="lt-qr-primary" disabled={catalogBusy} onClick={addItem}>+ Add item</button>{itemDirty&&<button type="button" className="lt-qb-cancel" disabled={catalogBusy} onClick={()=>setItem(blankItem())}>Clear form</button>}<p>{catalog.items.length} saved items. Use the full editor later for sizes, variants, add-ons and stock.</p>{catalog.items.map(i=><div className="lt-qr-sync" key={i.public_id}>{i.name} · {currencySymbol(business?.display_currency||'PHP')}{Number(i.base_price).toFixed(2)}{i.is_active===false?' · Hidden':''}</div>)}</>}
      {guideStep===3&&<><p>See what your customers will see before publishing.</p>{preview?<QRMenuBrowser data={preview} preview/>:<p role="status">Customer preview not loaded.</p>}<button type="button" className="lt-qb-cancel" onClick={loadPreview}>Refresh preview</button></>}
      {guideStep===4&&<><p><b>{preview?.categories?.length||0} categories · {preview?.items?.length||0} visible items</b></p><p>{setup.is_published?'Your menu is already live.':'Publish to make your menu available from the customer QR page.'} You can edit it anytime. Payment setup stays separate.</p></>}
    </div>
    {guideStep>0&&<div className="lt-qr-publish-controls"><button type="button" className="lt-qb-cancel" disabled={saving||catalogBusy||itemDirty&&guideStep===2} onClick={()=>{setGuideError('');setGuideStep(s=>s-1)}}>Back</button><button type="button" className="lt-qr-primary" disabled={saving||catalogBusy||((guideStep===1||guideStep===2)&&!catalog)||(guideStep>=3&&!preview?.items?.length)} onClick={nextGuide}>{saving?'Saving…':guideStep===4?(setup.is_published?'Finish setup':'Publish and continue'):'Next'}</button></div>}
    {guideStep>0&&<button type="button" className="lt-qb-cancel" disabled={saving||catalogBusy} onClick={()=>{if((itemDirty||categoryName.trim())&&!window.confirm('Discard your unsaved entry? Saved items will remain.'))return;finishGuide()}}>Continue later</button>}
  </section>

  if (locked) return <section className="lt-qr-owner"><p className="lt-qr-eyebrow"><span>Growth & Pro</span></p><h2>Your menu, one scan away.</h2><p>{error}</p><button type="button" className="lt-qr-primary" onClick={onUpgrade}>View plans</button>{guided&&<button type="button" className="lt-qb-cancel" onClick={onNext}>Continue</button>}</section>
  return <section className="lt-qr-owner">
    <header className="lt-qr-owner-header">
      <div>
        <p className="lt-qr-eyebrow"><span>Growth & Pro</span><i className="lt-qr-dot" /><span>Digital Pass & Order Suite</span></p>
        <h2>Digital Menu / Services</h2>
        <p>A welcoming, instant-load digital menu for anyone who scans your QR stand. No account or download needed.</p>
      </div>
      {setup && <div className="lt-qr-publish-controls">
        <button type="button" className="lt-qr-quiet" onClick={()=>{setGuideStep(0);setGuideMode(true);setCategoryName('');setItem(blankItem());setGuideError('')}}>Guided setup</button>
        <span className={`lt-qr-status${setup.is_published ? ' is-live' : ''}`}>{setup.is_published ? 'Published · Live' : 'Not published'}</span>
        {setup.public_url && <a className="lt-qr-quiet" href={setup.public_url} target="_blank" rel="noreferrer">View menu</a>}
        <button type="button" className="lt-qr-primary" disabled={saving} onClick={()=>publish()}>{saving ? 'Saving…' : setup.is_published ? 'Unpublish menu' : 'Publish menu'}</button>
      </div>}
    </header>
    {error && <div className="lt-qr-error" role="alert">{error} <button type="button" onClick={tab === 'preview' ? loadPreview : load}>Try again</button></div>}
    {notice && <p role="status" className="lt-qr-owner-notice">{notice}</p>}
    {!setup ? !error && <p role="status">Loading QR Menu…</p> : <>
      <div className="lt-qr-owner-tabs" aria-label="QR Menu sections">
        <button type="button" aria-pressed={tab === 'builder'} onClick={() => chooseTab('builder')}>Menu builder</button>
        <button type="button" aria-pressed={tab === 'inventory'} onClick={() => chooseTab('inventory')}>Daily servings</button>
        <button type="button" aria-pressed={tab === 'preview'} onClick={() => chooseTab('preview')}>Customer preview</button>
        <button type="button" aria-pressed={tab === 'share'} onClick={() => chooseTab('share')}>Payments <span className="lt-qr-chip">Order Ahead</span></button>
      </div>
      {tab === 'builder' && <>
        <div className="lt-qr-sync"><p>This is your shared live catalog. Saved changes also appear in <b>Order Ahead</b> wherever it is enabled.</p></div>
        <div className="lt-qr-catalog-editor">{renderBuilder(() => { setPreview(null) })}</div>
      </>}
      {tab === 'inventory' && <MenuDailyServings API_BASE={API_BASE} slug={slug} request={authFetch} />}
      {tab === 'preview' && <div className="lt-qr-preview-frame"><p className="lt-qr-preview-caption">What customers see</p>{preview ? <QRMenuBrowser data={preview} preview /> : !error && <p className="lt-qr-preview-caption" role="status">Loading customer preview…</p>}</div>}
      {tab === 'share' && <MenuPaymentsSetup API_BASE={API_BASE} slug={slug} authFetch={authFetch} />}
    </>}
  </section>
}
