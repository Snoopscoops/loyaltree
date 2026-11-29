import React,{useEffect,useState} from 'react'
const card={background:'#fff',border:'1px solid #dce8e5',borderRadius:16,padding:18}
const money=v=>v==null?'Unavailable':new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(v/100)
const count=v=>v==null?'Unavailable':Number(v).toLocaleString('en-PH')
const metrics=[['revenue_centavos','Confirmed cash sales',money],['completed_orders','Completed orders',count],['enrollments','New loyalty members',count],['repeat_buyers','Repeat buyers',count],['redemptions','Redemptions',count],['average_order_centavos','Average confirmed cash order',money]]
export default function WeeklyBusinessRecap({request,branch='',enabled=false}){
 const [archive,setArchive]=useState([]),[selected,setSelected]=useState(''),[data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(false)
 const ready=enabled&&typeof request==='function'
 useEffect(()=>{
  let active=true;setArchive([]);setSelected('');setData(null);setError('')
  if(!ready)return
  setLoading(true)
  request('?branch='+encodeURIComponent(branch)).then(rows=>{
    if(!active)return;if(!Array.isArray(rows))throw Error()
    setArchive(rows);setSelected(rows[0]?.id||'')
  }).catch(()=>{if(active)setError('Could not load your weekly reports.')}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[ready,request,branch])
 useEffect(()=>{
  let active=true;setData(null)
  if(!ready||!selected)return
  setLoading(true);setError('')
  request('/'+encodeURIComponent(selected)).then(row=>{if(active&&row?.id===selected)setData(row.report)})
   .catch(()=>{if(active)setError('Report unavailable.')}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[ready,request,selected])
 if(!ready)return <section style={card}><h2>Weekly Business Recaps</h2><p>Reports are not enabled.</p></section>
 const days=data?.daily_revenue?Object.entries(data.daily_revenue).sort(([a],[b])=>a.localeCompare(b)):[]
 const max=Math.max(1,...days.map(([,v])=>v))
 return <section style={{maxWidth:1100,margin:'auto',padding:16,color:'#163b38'}}>
  <header style={{...card,background:'#e8f5f2'}}><small>LOYALTYTREE INTELLIGENCE</small><h1>Your Week in Business</h1><p>Weekly Business Recap · Philippine time</p></header>
  <div style={{margin:'16px 0'}}><label>Report week <select value={selected} onChange={e=>setSelected(e.target.value)} disabled={!archive.length}>{!archive.length&&<option value="">No reports published</option>}{archive.map(r=><option key={r.id} value={r.id}>Week of {r.week_start}</option>)}</select></label></div>
  {loading&&<p role="status">Loading report…</p>}{error&&<p role="alert">{error}</p>}
  {data&&<>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,210px),1fr))',gap:12}}>
   {metrics.map(([key,label,format])=><div key={key} style={card}><small>{label}</small><h2>{format(data[key])}</h2>{data.comparisons?.[key]?.percent!=null?<small>{data.comparisons[key].percent>0?'+':''}{data.comparisons[key].percent}% vs previous week</small>:data.comparisons?.[key]?.status==='no_baseline'?<small>No percentage baseline</small>:null}</div>)}
  </div>
  <div style={{...card,marginTop:16}}><h2>Daily confirmed cash sales</h2>{days.length?days.map(([date,value])=><div key={date} style={{display:'grid',gridTemplateColumns:'100px minmax(20px,1fr) 110px',gap:8,alignItems:'center',margin:'10px 0'}}><small>{date}</small><div style={{background:'#e8f5f2',height:10,borderRadius:8}}><div style={{width:(100*value/max)+'%',background:'#087b70',height:10,borderRadius:8}}/></div><small>{money(value)}</small></div>):<p>Sales data unavailable.</p>}</div>
  <div style={{...card,marginTop:16}}><h2>Top products by quantity</h2>{data.top_products==null?<p>Product data unavailable.</p>:!data.top_products.length?<p>No recorded products.</p>:data.top_products.map((p,i)=><div key={p.product_id+'-'+i} style={{display:'flex',justifyContent:'space-between',gap:12,padding:'10px 0',borderBottom:'1px solid #e8f5f2'}}><span>{p.name}</span><strong>{count(p.quantity)} sold</strong></div>)}</div>
  <p style={{fontSize:13}}>Revenue basis: {data.revenue_basis}. Unavailable figures are not treated as zero.</p>
  </>}
 </section>
}
