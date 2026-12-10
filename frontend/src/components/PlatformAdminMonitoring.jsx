import React,{useEffect,useRef,useState} from 'react'
import './platform-admin-monitoring.css'
const labels={progressing:'Progressing',stable_or_mixed:'Stable / mixed',needs_attention:'Needs attention',inactive:'No tracked activity',limited_data:'Limited data / new'}
const signals={notification_worker_tick:'Notification worker',notification_worker_preflight:'Credential diagnostic',notification_worker_delivery:'Push delivery audit',apple_push_summary:'Apple Wallet',google_push_summary:'Google Wallet',wallet_refresh_summary:'Wallet refresh',geofence_rearm:'Geofencing',geofence_schedule_tick:'Digital Billboard schedule worker',order_notification_summary:'Order notification delivery',staff_notice:'Staff inbox audit'}
const fmt=v=>v==null?'—':Number(v).toLocaleString('en-PH')
const when=v=>v?new Date(v).toLocaleString('en-PH',{timeZone:'Asia/Manila'}):'Not observed'
function Metric({label,value}){return <div className="lt-p5-metric"><span>{label}</span><strong>{fmt(value)}</strong></div>}
export default function PlatformAdminMonitoring({request,sessionKey}){
  const [report,setReport]=useState(null),[health,setHealth]=useState(null),[error,setError]=useState({}),[busy,setBusy]=useState(false),[filter,setFilter]=useState(''),[search,setSearch]=useState(''),[selected,setSelected]=useState(null),[view,setView]=useState('business')
  const version=useRef(0),requestRef=useRef(request);requestRef.current=request
  async function load(){
    const id=++version.current;setBusy(true);setError({})
    // The backend serializes reports to protect free-tier compute.
    for(const [key,path,set] of [['business','/businesses',setReport],['health','/health',setHealth]]){
      try{const data=await requestRef.current(path);if(version.current===id)set(data)}
      catch{if(version.current===id)setError(e=>({...e,[key]:'Report unavailable. Check activation or retry; no missing data is treated as zero.'}))}
    }
    if(version.current===id)setBusy(false)
  }
  useEffect(()=>{setReport(null);setHealth(null);setSelected(null);setError({});load();return()=>{version.current++}},[sessionKey])
  const s=report?.summary,rows=(report?.businesses||[]).filter(b=>(!filter||b.trend===filter)&&b.name.toLowerCase().includes(search.toLowerCase()))
  const chosen=report?.businesses?.find(b=>b.business_id===selected)
  const daily=health?.signals?.campaign_daily_tick, expiry=health?.signals?.campaign_expiry_tick
  const workerStatus=(enabled,x)=>enabled===undefined?'Not reported':!enabled?'Disabled':!x||x.status==='not_observed'?'Not observed':x.status==='stale'?'Stale':x.status==='observed'?(x.outcome==='ok'?'Healthy':x.outcome||'Observed'):x.status||'Unknown'
  return <section className="lt-p5"><header className="lt-p5-header"><div><small>LOYALTYTREE • POINT OF INTELLIGENCE</small><h1>Business & notification health</h1><p>Understand merchant adoption, customer activity and platform reliability.</p></div><button disabled={busy} onClick={load}>{busy?'Refreshing…':'Refresh reports'}</button></header>
  <nav className="lt-p5-nav"><button aria-pressed={view==='business'} onClick={()=>setView('business')}>Business growth</button><button aria-pressed={view==='health'} onClick={()=>setView('health')}>Notification health</button></nav>
  {view==='business'?<>
    {error.business&&<p role="alert">{error.business}{report?' Showing previous reading.':''}</p>}
    {s&&<><p className="lt-p5-muted">As of {when(report.generated_at)} · Manila · active, non-demo businesses</p>
    <div className="lt-p5-grid"><Metric label="Businesses" value={s.business_count}/><Metric label="Customer identities" value={s.customers}/><Metric label="New today" value={s.new_today}/><Metric label="New · 7 days" value={s.new_7d}/><Metric label="New · 30 days" value={s.new_30d}/><Metric label="Loyalty events · 30 days" value={s.events_30d}/><Metric label="Active linked members · 30 days" value={s.active_members_30d}/><Metric label="Redemptions · 30 days" value={s.redemptions_30d}/></div>
    <div className="lt-p5-statuses">{Object.entries(labels).map(([key,label])=><button key={key} aria-pressed={filter===key} onClick={()=>setFilter(filter===key?'':key)}><strong>{s.trends[key]||0}</strong><span>{label}</span></button>)}</div>
    <p className="lt-p5-muted">{report.basis} Unlinked activity: {fmt(s.unlinked_events_30d)} events.</p>
    <div className="lt-p5-filters"><label>Search business <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Business name"/></label><label>Progress <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
    <div className="lt-p5-scroll" role="region" aria-label="Business performance" tabIndex={0}><table><thead><tr>{['Business','Progress','Customers','Today','7 days','30 days','Activity 30d','Active members','Last activity'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{rows.map(b=><tr key={b.business_id}><td><button className="lt-p5-link" onClick={()=>setSelected(b.business_id)}>{b.name}</button><small>{b.branches} active branches</small></td><td>{labels[b.trend]}</td>{['customers','new_today','new_7d','new_30d','events_30d','active_members_30d'].map(k=><td key={k}>{fmt(b[k])}</td>)}<td>{when(b.last_observed_activity)}</td></tr>)}</tbody></table>{!rows.length&&<p>No matching businesses.</p>}</div>
    {chosen&&<section className="lt-p5-panel"><header className="lt-p5-header"><h2>{chosen.name} · activity</h2><button onClick={()=>setSelected(null)}>Close</button></header><div className="lt-p5-grid"><Metric label="Events today" value={chosen.events_today}/><Metric label="Events · 7 days" value={chosen.events_7d}/><Metric label="Returning enrolled members" value={chosen.returning_enrolled_members_30d}/><Metric label="Members active on 2+ days" value={chosen.repeat_active_days_30d}/><Metric label="Redemptions" value={chosen.redemptions_30d}/></div><p>Completed 30-day windows: new customers {chosen.previous_new_30d} → {chosen.completed_new_30d}; activity {chosen.previous_events_30d} → {chosen.completed_events_30d}.</p><div className="lt-p5-chart" aria-label="Daily enrollment and loyalty activity">{chosen.daily.map(d=>{const max=Math.max(1,...chosen.daily.flatMap(x=>[x.new,x.events]));return <div key={d.date} title={d.date+': '+d.new+' new, '+d.events+' events'}><i style={{height:100*d.new/max+'%'}}/><b style={{height:100*d.events/max+'%'}}/></div>})}</div><p className="lt-p5-muted">Teal = new customers; blue = loyalty events. {chosen.daily[0]?.date} – {chosen.daily.at(-1)?.date}</p><details><summary>Daily values</summary><table><thead><tr><th>Date</th><th>New customers</th><th>Events</th></tr></thead><tbody>{chosen.daily.map(d=><tr key={d.date}><td>{d.date}</td><td>{d.new}</td><td>{d.events}</td></tr>)}</tbody></table></details></section>}
    </>}
  </>:<>
    {error.health&&<p role="alert">{error.health}{health?' Showing previous reading.':''}</p>}
    {health&&<><p className="lt-p5-muted">As of {when(health.generated_at)}. {health.basis}</p><div className="lt-p5-grid">{Object.entries(health.configuration).map(([key,v])=><div className="lt-p5-metric" key={key}><span>{key.replaceAll('_',' ')}</span><strong>{v?'Yes':'No'}</strong></div>)}</div>
    <section className="lt-p5-panel"><h2>Daily campaign health</h2><p className="lt-p5-muted">Silent promotions · Philippine time · counts from the latest worker tick, not lifetime totals or confirmed device delivery.</p><div className="lt-p5-grid">{[["Issuance worker",health.configuration?.campaign_daily_enabled,daily],["Expiration worker",health.configuration?.campaign_expiry_enabled,expiry]].map(([label,enabled,x])=><div className="lt-p5-panel" key={label}><h3>{label}</h3><strong>{workerStatus(enabled,x)}</strong><p>{when(x?.at)}</p>{Object.entries(x||{}).filter(([k])=>['issued','expired','skipped','queued','failed','outcome'].includes(k)).map(([k,v])=><small key={k} className="lt-p5-observation">{k==='queued'?'Wallet refresh queued':k}: {String(v)}</small>)}</div>)}</div></section>
    <section className="lt-p5-panel"><h2>Queue health</h2><p>{health.queue.status==='observed'?fmt(health.queue.pending)+' pending · oldest '+when(health.queue.oldest_pending_at):'Queue unavailable'}</p>{Object.entries(health.queue.push_states||{}).map(([k,v])=><p key={k}>{k}: {fmt(v)}</p>)}</section>
    <section className="lt-p5-panel"><h2>Apple certificates</h2>{health.certificates.status!=='observed'?<p>Not available</p>:Object.entries(health.certificates).filter(([k])=>k!=='status').map(([k,v])=><p key={k}>{k.replaceAll('_',' ')}: {v.valid_at_observation?'Valid':'Invalid'} · {v.days_remaining} days left · expires {when(v.expires_at)}</p>)}</section>
    <div className="lt-p5-grid">{Object.entries(signals).map(([key,label])=>{const x=health.signals[key]||{};return <div className="lt-p5-panel" key={key}><h3>{label}</h3><strong>{x.status?.replaceAll('_',' ')||'Unknown'}</strong><p>{when(x.at)}</p>{Object.entries(x).filter(([k])=>!['at','status','age_seconds'].includes(k)).map(([k,v])=><small key={k} className="lt-p5-observation">{k.replaceAll('_',' ')}: {String(v)}</small>)}</div>})}</div></>}
  </>}
  {!report&&!health&&busy&&<p role="status">Loading reports…</p>}
  </section>
}
