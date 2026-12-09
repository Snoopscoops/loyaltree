import React,{useEffect,useRef,useState} from 'react'
export default function StaffNotices({API_BASE,businessSlug,token,role,branches=[],lockedBranch=null}){
  const [open,setOpen]=useState(false),[rows,setRows]=useState([]),[title,setTitle]=useState(''),[body,setBody]=useState(''),[branch,setBranch]=useState(''),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[available,setAvailable]=useState(false)
  const key=useRef(null),session=useRef(0)
  const canSend=role==='owner'||role==='manager',canRead=role==='manager'||role==='cashier'
  const root=API_BASE+'/api/v1/business/'+encodeURIComponent(businessSlug)+'/staff-notices'
  async function request(path='',opts={}){
    const response=await fetch(root+path,{...opts,cache:'no-store',headers:{...(opts.headers||{}),Authorization:'Bearer '+token}})
    const data=await response.json().catch(()=>({}))
    if(!response.ok)throw Error(typeof data.detail==='string'?data.detail:'Staff notifications unavailable')
    return data
  }
  useEffect(()=>{
    const v=++session.current
    setRows([]);setOpen(false);setTitle('');setBody('');setBranch('');setStatus('');setAvailable(false);setBusy(false);key.current=null
    if(token&&businessSlug)request('/access').then(d=>{if(session.current===v)setAvailable(d.available===true)}).catch(()=>{})
    return()=>{session.current++}
  },[token,businessSlug,role])
  async function load(){
    const v=session.current
    try{const data=await request();if(session.current===v)setRows(Array.isArray(data)?data:[])}
    catch(e){if(session.current===v)setStatus(e.message)}
  }
  async function send(e){
    e.preventDefault();if(busy)return
    const v=session.current
    setBusy(true);setStatus('')
    try{
      if(!key.current)key.current=crypto.randomUUID()
      const data=await request('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_key:key.current,title,body,branch_public_id:role==='manager'?(lockedBranch?.public_id||''):branch})})
      if(session.current!==v)return
      key.current=null;setTitle('');setBody('')
      setStatus('Saved to '+data.recipient_count+' staff inbox(es). No device push sent.')
      if(canRead)await load()
    }catch(e){if(session.current===v)setStatus(e.message)}
    finally{if(session.current===v)setBusy(false)}
  }
  async function read(id){
    const v=session.current
    try{await request('/'+encodeURIComponent(id)+'/read',{method:'POST'});if(session.current===v)setRows(old=>old.map(r=>r.id===id?{...r,read:true}:r))}
    catch(e){if(session.current===v)setStatus(e.message)}
  }
  if(!available)return null
  const field={display:'block',width:'100%',padding:8,margin:'6px 0 12px',border:'1px solid #c5d9d4',borderRadius:7,boxSizing:'border-box'}
  return <section style={{border:'1px solid #d6e7e2',borderRadius:12,padding:12,margin:'10px 0',background:'#fff',color:'#163b38'}}>
    <button type="button" aria-expanded={open} onClick={()=>{setOpen(!open);if(!open&&canRead)load()}} style={{border:0,background:'transparent',fontWeight:700,color:'#087b70',cursor:'pointer'}}>Staff notifications {open?'−':'+'}</button>
    {open&&<>
      <p style={{fontSize:12}}>Internal staff inbox only. Separate from customer Wallet announcements.</p>
      {canSend&&<form onSubmit={send}>
        {role==='owner'?<label>Recipients<select style={field} disabled={busy} value={branch} onChange={e=>{key.current=null;setBranch(e.target.value)}}><option value="">All active staff</option>{branches.map(b=><option key={b.public_id} value={b.public_id}>{b.name}</option>)}</select></label>:<p>Recipients: your assigned branch only.</p>}
        <label>Title<input required maxLength={120} style={field} value={title} disabled={busy} onChange={e=>{key.current=null;setTitle(e.target.value)}}/></label>
        <label>Message<textarea required maxLength={1000} style={field} value={body} disabled={busy} onChange={e=>{key.current=null;setBody(e.target.value)}}/></label>
        <button type="submit" disabled={busy||!title.trim()||!body.trim()}>{busy?'Saving…':'Send to staff inbox'}</button>
      </form>}
      {canRead&&<div><h3>My staff inbox</h3><button type="button" onClick={load}>Refresh</button>{rows.length===0&&<p>No notices loaded.</p>}{rows.map(r=><article key={r.id} style={{borderTop:'1px solid #e2ece8',padding:'10px 0'}}><strong>{r.title}</strong><p style={{whiteSpace:'pre-wrap'}}>{r.body}</p><small>{r.actor_role} · {new Date(r.created_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</small>{!r.read&&<button type="button" onClick={()=>read(r.id)}>Mark read</button>}</article>)}</div>}
      {status&&<p role="status">{status}</p>}
    </>}
  </section>
}
