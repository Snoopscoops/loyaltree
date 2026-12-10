import React, { useEffect, useMemo, useState } from 'react'
import { requestJsonResponse } from './requestTimeout'
import { groupStockItems, stockLimitError } from './stockListModel'

/** Shared owner/cashier serving controls. The SQL RPC is the only writer.
 * A day begins at midnight Asia/Manila; the counter never trusts these numbers.
 */
export default function MenuDailyServings(props) {
  return props.ownerSimple ? <OwnerStockList key={props.slug} {...props}/> : <LegacyDailyServings {...props}/>
}

function LegacyDailyServings({ API_BASE, slug, request, active = true, ownerSimple = false }) {
  const [data, setData] = useState(null)
  const [branch, setBranch] = useState('')
  const [item, setItem] = useState('')
  const [variant, setVariant] = useState('*')
  const [limit, setLimit] = useState('')
  const [repeat, setRepeat] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const base = `${API_BASE}/api/v1/business/${encodeURIComponent(slug || '')}/menu-inventory`
  const load = async signal => {
    if (!slug || !active) return
    setError('')
    try {
      const {response, payload} = await requestJsonResponse(request,base,{cache:'no-store',signal})
      if (!response.ok || !Array.isArray(payload?.rows)) throw new Error(payload?.detail || 'Inventory could not load.')
      setData(payload)
      setBranch(old=>payload.branches.some(b=>b.public_id===old)?old:(payload.branches[0]?.public_id||''))
      setItem(old=>payload.items.some(i=>i.public_id===old)?old:(payload.items[0]?.public_id||''))
    } catch (exc) {if (!signal?.aborted) setError(exc.message || 'Inventory could not load.')}
  }
  useEffect(()=>{if (!active) return undefined; const c=new AbortController();void load(c.signal);return ()=>c.abort()},[base,active,request])
  const selectedItem = data?.items?.find(value=>value.public_id===item)
  const rows = useMemo(()=>data?.rows?.filter(row=>row.branch_public_id===branch) || [],[data,branch])
  const current = rows.find(row=>row.item_public_id===item && row.variant_key===variant)
  useEffect(()=>{if(ownerSimple){setLimit(current?String(current.initial_servings):'');setRepeat(current?.repeat_daily!==false)}},[ownerSimple,branch,item,variant,current?.initial_servings,current?.repeat_daily])
  const apply = async event => {
    event.preventDefault()
    const amount = Number(limit)
    if (limit.trim()==='' || !Number.isInteger(amount) || amount < 0 || amount > 100000) {setError('Enter a whole number of servings from 0 to 100000.');return}
    if (!branch || !item) {setError('Choose a branch and an item.');return}
    setSaving(true);setError('');setNotice('')
    try {
      const {response,payload} = await requestJsonResponse(request,base,{
        method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({branch_public_id:branch,item_public_id:item,variant_key:variant,initial_servings:amount,repeat_daily:repeat})
      })
      if (!response.ok) throw new Error(payload?.detail || 'Could not update servings.')
      setNotice('Servings saved. The menu will block sold-out orders. Customers may need to refresh to see the latest count.')
      await load()
    } catch (exc) {setError(exc.message || 'Could not update servings.')} finally {setSaving(false)}
  }
  return <section className={'lt-v18-stock'+(ownerSimple?' lt-stock-simple':'')} aria-label="Daily serving inventory">
    <header><div><strong>{ownerSimple?'Daily serving limit':'Daily servings'}</strong><p>{ownerSimple?'Choose how many servings you can sell each day. Sold-out items stop accepting orders.':'Set opening servings per branch and optional variant. Remaining quantities are calculated from confirmed and reserved orders.'}</p></div><button type="button" disabled={saving} onClick={()=>void load()}>Refresh</button></header>
    {data && <p className="lt-v18-stock-day">Operating day: {data.service_day} (Philippine time)</p>}
    {error && <p role="alert" className="lt-v18-stock-error">{error}</p>}
    {notice && <p role="status" className="lt-v18-stock-success">{notice}</p>}
    {!data && !error && <p role="status">Loading daily inventory…</p>}
    {data && <>
      <form onSubmit={apply}>
        <label>Branch<select value={branch} onChange={e=>{setBranch(e.target.value);setLimit('')}}>{data.branches.map(b=><option key={b.public_id} value={b.public_id}>{b.name}</option>)}</select></label>
        <label>Item<select value={item} onChange={e=>{setItem(e.target.value);setVariant('*');setLimit('')}}>{data.items.map(i=><option key={i.public_id} value={i.public_id}>{i.name}</option>)}</select></label>
        <label>{ownerSimple?'Size or variant':'Stock pool'}<select value={variant} onChange={e=>{setVariant(e.target.value);setLimit('')}}>
          <option value="*">Shared item servings (all sizes)</option>
          {(selectedItem?.variants||[]).map(o=><option key={o.public_id} value={o.public_id}>{o.name}</option>)}
        </select></label>
        <label>{ownerSimple?'Servings per day':'Initial servings'}<input inputMode="numeric" type="number" min="0" max="100000" step="1" required value={limit} placeholder={current?String(current.initial_servings):'e.g. 30'} onChange={e=>setLimit(e.target.value)}/></label>
        <label className="lt-v18-stock-check"><input type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/> Repeat every day</label>
        <button type="submit" disabled={saving}>{saving?'Saving…':ownerSimple?'Save stock':'Save daily servings'}</button>
      </form>
      {current && <p className="lt-v18-stock-state">Today: <b>{current.initial_servings}</b> opening · <b>{current.reserved}</b> reserved · <b>{current.consumed}</b> consumed · <b>{current.remaining}</b> remaining</p>}
      <p className="lt-v18-stock-hint">{ownerSimple?'Use all sizes for one shared limit, or set a separate quantity for each size. Set 0 to mark sold out.':'Tip: Set shared item stock for a total daily limit. Set specific Size options separately when Small, Medium and Large have independent quantities. Other options such as sweetness do not need separate counts. A zero remaining limit automatically blocks that item/option.'}</p>
      <div className="lt-v18-stock-list">{rows.filter(r=>r.item_public_id===item).map(row=><div key={`${row.item_public_id}:${row.variant_key}`}><span>{row.variant_key==='*'?'All sizes':(selectedItem?.variants.find(v=>v.public_id===row.variant_key)?.name||row.variant_key)}</span><b>{row.remaining} left</b><small>{row.reserved} reserved · {row.consumed} consumed · {row.initial_servings} initial</small></div>)}</div>
    </>}
  </section>
}

function StockLimitRow({ item, pool, row, recurring, disabled, onSave }) {
  const [quantity,setQuantity]=useState(row?String(row.initial_servings):'')
  const [repeat,setRepeat]=useState(recurring?true:!row)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const changed=quantity!==(row?String(row.initial_servings):'')||repeat!==(recurring?true:!row)
  const used=(row?.reserved||0)+(row?.consumed||0)
  const submit=async event=>{
    event.preventDefault()
    const problem=stockLimitError(quantity,used)
    if(problem){setError(problem);return}
    setBusy(true);setError('');setNotice('')
    try{await onSave(item.public_id,pool.public_id,Number(quantity),repeat);setNotice('Saved')}
    catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  return <form className="lt-stock-row" onSubmit={submit}>
    <div className="lt-stock-row-name"><strong>{pool.public_id==='*'?item.name:pool.name}</strong>{pool.public_id==='*'&&item.unavailable&&<small>Unavailable at this branch</small>}{pool.public_id==='*'&&item.variants?.length>0&&<small>Shared limit across sizes</small>}</div>
    <div className="lt-stock-remaining"><strong className={row?.remaining===0?'is-out':''}>{row?row.remaining:'No limit'}</strong><small>{row?'remaining':'configured'}</small></div>
    <label className="lt-stock-qty"><span>Daily limit</span><div className="lt-stock-stepper"><button type="button" aria-label={'Decrease '+item.name+' daily limit'} disabled={disabled||busy||quantity===''||Number(quantity)<=used} onClick={()=>{setQuantity(String(Math.max(used,Number(quantity)-1)));setNotice('')}}>−</button><input type="number" inputMode="numeric" min={used} max="100000" step="1" aria-label={item.name+' '+pool.name+' daily limit'} placeholder="Set limit" value={quantity} disabled={disabled||busy} onChange={e=>{setQuantity(e.target.value);setNotice('')}}/><button type="button" aria-label={'Increase '+item.name+' daily limit'} disabled={disabled||busy||Number(quantity)>=100000} onClick={()=>{setQuantity(String(quantity===''?Math.max(1,used):Number(quantity)+1));setNotice('')}}>+</button></div></label>
    <label className="lt-v18-stock-check"><input type="checkbox" checked={repeat} disabled={disabled||busy} onChange={e=>{setRepeat(e.target.checked);setNotice('')}}/>Repeat daily</label>
    <button type="submit" className="lt-stock-save" disabled={disabled||busy||quantity===''||!changed}>{busy?'Saving…':'Save'}</button>
    {recurring&& !repeat&&<small className="lt-stock-row-message">Today only. Existing recurring limit stays unchanged.</small>}
    {row&&<small className="lt-stock-row-message">{used} reserved or sold · {row.initial_servings} daily limit</small>}
    {error&&<p role="alert" className="lt-stock-row-message lt-v18-stock-error">{error}</p>}
    {notice&&<p role="status" className="lt-stock-row-message lt-v18-stock-success">{notice}</p>}
  </form>
}

function OwnerStockList({API_BASE,slug,request,active=true}){
  const [data,setData]=useState(null),[branch,setBranch]=useState(''),[query,setQuery]=useState('')
  const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('')
  const [reloadKey,setReloadKey]=useState(0)
  const base=API_BASE+'/api/v1/business/'+encodeURIComponent(slug||'')+'/menu-inventory'
  const load=async signal=>{
    if(!slug||!active)return
    setLoading(true);setError('')
    try{
      const {response,payload}=await requestJsonResponse(request,base,{cache:'no-store',signal})
      if(!response.ok||!Array.isArray(payload?.rows)||!Array.isArray(payload?.items)||!Array.isArray(payload?.branches))throw Error(typeof payload?.detail==='string'?payload.detail:'Could not load stocks.')
      if(signal?.aborted)return
      setData(payload)
      setBranch(old=>payload.branches.some(b=>b.public_id===old)?old:(payload.branches[0]?.public_id||''))
      return payload
    }catch(e){if(!signal?.aborted)setError(e.message);return null}
    finally{if(!signal?.aborted)setLoading(false)}
  }
  useEffect(()=>{if(!active)return;const controller=new AbortController();void load(controller.signal);return ()=>controller.abort()},[base,active,request])
  const rows=data?.rows?.filter(r=>r.branch_public_id===branch)||[]
  const defaults=data?.defaults?.filter(r=>r.branch_public_id===branch)||[]
  const groups=groupStockItems(data?.items||[],data?.categories||[],query,branch)
  const save=async(item,variant,quantity,repeat)=>{
    if(saving||!branch)throw Error('Select a branch before saving.')
    setSaving(true);setError('')
    try{
      const {response,payload}=await requestJsonResponse(request,base,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({branch_public_id:branch,item_public_id:item,variant_key:variant,initial_servings:quantity,repeat_daily:repeat})})
      if(!response.ok||payload?.success!==true)throw Error(typeof payload?.detail==='string'?payload.detail:'Could not save stock.')
      const updated=await load()
      if(!updated)throw Error('Saved, but the latest quantity could not be loaded. Refresh before adjusting again.')
    }finally{setSaving(false)}
  }
  const poolRow=(item,pool)=>{const row=rows.find(r=>r.item_public_id===item.public_id&&r.variant_key===pool.public_id);const recurring=defaults.find(r=>r.item_public_id===item.public_id&&r.variant_key===pool.public_id);return <StockLimitRow key={[data.service_day,branch,item.public_id,pool.public_id,row?.initial_servings,recurring?.initial_servings,reloadKey].join(':')} item={item} pool={pool} row={row} recurring={recurring} disabled={loading||saving||!branch||!!error} onSave={save}/>}
  return <section className="lt-v18-stock lt-stock-simple lt-stock-list-editor" aria-label="Stocks">
    <header><div><strong>Daily stocks</strong><p>See remaining servings and adjust daily limits.</p></div><button type="button" disabled={loading||saving} onClick={async()=>{if(await load())setReloadKey(k=>k+1)}}>{loading?'Refreshing…':'Refresh'}</button></header>
    {error&&<p role="alert" className="lt-v18-stock-error">{error}</p>}
    {!data&&!error&&<p role="status">Loading stocks…</p>}
    {data&&<><div className="lt-stock-toolbar"><label>Branch<select value={branch} disabled={saving||loading} onChange={e=>setBranch(e.target.value)}>{data.branches.map(b=><option key={b.public_id} value={b.public_id}>{b.name}</option>)}</select></label><label>Search items<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search products or services"/></label></div>
    <p className="lt-v18-stock-day">{data.service_day} · Philippine time</p>
    {!branch?<p>Select an active branch.</p>:groups.length?groups.map(group=><section key={group.id} className="lt-stock-category"><h3>{group.name} <small>{group.items.length} items</small></h3>{group.items.map(item=><div key={item.public_id} className="lt-stock-item">{poolRow(item,{public_id:'*',name:'All sizes'})}{item.variants?.length>0&&<details><summary>Size and variant limits</summary><p>Variant limits apply together with the shared item limit.</p>{item.variants.map(pool=>poolRow(item,pool))}</details>}</div>)}</section>):<p>No menu items match.</p>}
    <p className="lt-v18-stock-hint">Daily limit includes servings already sold or reserved. Set the limit to that quantity to stop new orders today. Limits reset at midnight when a recurring quantity is set.</p></>}
  </section>
}
