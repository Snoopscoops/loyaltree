import React,{useCallback,useEffect,useState} from 'react'
const kinds={support_message:'Chat',support_assignment:'Assignment',weekly_recap:'Business recap'}
export default function PlatformNotificationCenter({request,onOpen,enabled=false}){
 const [rows,setRows]=useState([]),[error,setError]=useState(''),[filter,setFilter]=useState('all'),[busy,setBusy]=useState(false)
 const ready=enabled&&typeof request==='function'&&typeof onOpen==='function'
 const reload=useCallback(async()=>{
  if(!ready)return
  try{const data=await request('');if(!Array.isArray(data))throw Error();setRows(data);setError('')}
  catch{setRows([]);setError('Notifications unavailable. Check your session.')}
 },[ready,request])
 useEffect(()=>{setRows([]);void reload();const timer=setInterval(reload,30000);return()=>clearInterval(timer)},[reload])
 async function open(row){
  if(busy||!kinds[row.type])return
  setBusy(true)
  try{
   // Destination must re-authorize through the corresponding API.
   if(await onOpen({type:row.type,targetId:row.target_id})===false)throw Error()
   await request('/'+encodeURIComponent(row.id)+'/read',{method:'POST'})
   await reload()
  }catch{setError('Could not open notification.')}
  finally{setBusy(false)}
 }
 if(!ready)return <section><h2>Notifications</h2><p>Notification access is not enabled.</p></section>
 const shown=rows.filter(r=>filter==='all'||(filter==='unread'?!r.read:r.type===filter))
 return <section style={{maxWidth:850,margin:'auto',padding:20,color:'#163b38'}}>
 <h1>Notification Center</h1><p>{rows.filter(r=>!r.read).length} unread in loaded notifications</p>
 <label>Filter <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All</option><option value="unread">Unread</option>{Object.entries(kinds).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
 <button onClick={reload} style={{marginLeft:12}}>Refresh</button>
 {error&&<p role="alert">{error}</p>}
 {!shown.length&&<p>No notifications to display.</p>}
 {shown.map(row=><button key={row.id} disabled={busy} onClick={()=>open(row)} style={{display:'block',width:'100%',textAlign:'left',padding:16,marginTop:10,border:'1px solid #dce8e5',borderRadius:12,background:row.read?'white':'#e8f5f2',color:'#163b38'}}>
 <small>{kinds[row.type]||'Notification'} · {row.read?'Read':'Unread'}</small><h3 style={{margin:'6px 0'}}>{row.title}</h3><p>{row.body}</p><small>{new Date(row.created_at).toLocaleString()}</small></button>)}
 </section>
}
