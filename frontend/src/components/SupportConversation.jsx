import React,{useCallback,useEffect,useRef,useState} from 'react'
const categories=['technical','loyalty','orders','billing','feature','other']
const box={background:'#fff',border:'1px solid #dce8e5',borderRadius:14,padding:16}
const button={background:'#087b70',color:'#fff',border:0,borderRadius:8,padding:'10px 14px',cursor:'pointer'}
const field={boxSizing:'border-box',width:'100%',padding:10,border:'1px solid #b9ceca',borderRadius:8}
export default function SupportConversation({request,mode='merchant',enabled=false,canAssign=false,agents=[]}){
  const [tickets,setTickets]=useState([]),[selected,setSelected]=useState(null),[messages,setMessages]=useState([])
  const [body,setBody]=useState(''),[subject,setSubject]=useState(''),[category,setCategory]=useState('technical')
  const [note,setNote]=useState(false),[target,setTarget]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const pending=useRef(null),active=useRef(null),generation=useRef(0),loading=useRef(false)
  const ready=enabled&&typeof request==='function'&&['merchant','team'].includes(mode)
  const prefix='/'+mode+'/tickets'
  const refresh=useCallback(async()=>{
    if(!ready||loading.current)return
    loading.current=true
    const version=generation.current
    try{
      const rows=await request(prefix)
      if(version!==generation.current)return
      if(!Array.isArray(rows))throw Error()
      setTickets(rows)
      const id=active.current
      if(id){
        const history=[]
        let after=0
        for(let page=0;page<20;page++){
          const part=await request(prefix+'/'+encodeURIComponent(id)+'/messages?after='+after)
          if(!Array.isArray(part))throw Error()
          history.push(...part)
          if(part.length<100)break
          const last=part[part.length-1].id
          if(last<=after)throw Error()
          after=last
        }
        if(version!==generation.current||active.current!==id)return
        setMessages(history)
        if(history.length) await request(prefix+'/'+encodeURIComponent(id)+'/read',{method:'POST',body:{message_id:history[history.length-1].id}})
      }
    }catch{if(version===generation.current)setError('Could not refresh conversations. Check your connection.')}
    finally{loading.current=false}
  },[ready,request,prefix])
  useEffect(()=>{generation.current++;active.current=null;setSelected(null);setMessages([]);setTickets([]);pending.current=null;setBody('');void refresh();const timer=setInterval(refresh,10000);return()=>{generation.current++;clearInterval(timer)}},[refresh])
  function open(id){generation.current++;active.current=id;setSelected(id);setMessages([]);setBody('');setNote(false);pending.current=null;void refresh()}
  async function send(e){
    e.preventDefault();if(!ready||busy||!body.trim())return
    if(!selected&&(mode!=='merchant'||!subject.trim()))return
    const payload=selected?{body:body.trim(),...(mode==='team'?{internal_note:note}:{})}:{body:body.trim(),subject:subject.trim(),category}
    const key=JSON.stringify([selected,payload])
    if(pending.current?.key!==key)pending.current={key,id:crypto.randomUUID()}
    setBusy(true);setError('')
    try{
      const result=await request(selected?prefix+'/'+encodeURIComponent(selected)+'/messages':prefix,{method:'POST',body:{...payload,request_id:pending.current.id}})
      pending.current=null;setBody('');setSubject('');setNote(false)
      if(!selected&&result.id)open(result.id)
      else await refresh()
    }catch{setError('Message not confirmed. Retry without changing it to avoid duplicates.')}
    finally{setBusy(false)}
  }
  async function action(kind,data){
    if(!selected||busy)return
    setBusy(true);setError('')
    try{await request(prefix+'/'+encodeURIComponent(selected)+'/'+kind,{method:'POST',...(data?{body:data}:{})});await refresh()}
    catch{setError('Action could not be completed.')}
    finally{setBusy(false)}
  }
  if(!ready)return <section style={box}><h2>Chat with LoyaltyTree Team</h2><p>Support access is not enabled.</p></section>
  const current=tickets.find(t=>t.id===selected)
  return <section style={{padding:16,color:'#163b38',maxWidth:1200,margin:'auto'}}>
    <h1>{mode==='merchant'?'Chat with LoyaltyTree Team':'Support Inbox'}</h1>
    {error&&<p role="alert">{error}</p>}
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,300px),1fr))',gap:16}}>
      <aside style={box}><h2>Conversations</h2><button style={button} onClick={refresh}>Refresh</button>
      {mode==='merchant'&&<button disabled={busy} style={{...button,marginLeft:8}} onClick={()=>open(null)}>New chat</button>}
      {tickets.map(t=><button key={t.id} disabled={busy} onClick={()=>open(t.id)} style={{display:'block',textAlign:'left',width:'100%',border:'1px solid #dce8e5',background:t.id===selected?'#e8f5f2':'white',padding:12,borderRadius:8,marginTop:8}}>
        <strong>{t.subject}</strong><div>{t.status} · {t.category}{t.unread>0?' · '+t.unread+' unread':''}</div></button>)}</aside>
      <div style={box}>
      <h2>{current?.subject|| (mode==='merchant'?'New conversation':'Select a conversation')}</h2>
      {selected&&<div style={{maxHeight:480,overflowY:'auto'}}>{messages.map(m=><article key={m.id} style={{padding:10,marginBottom:8,borderRadius:8,background:m.internal_note?'#fff4d8':'#edf5f3'}}>
        <strong>{m.sender_name}{m.internal_note?' · Internal note':''}</strong><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{m.body}</p><small>{new Date(m.created_at).toLocaleString()}</small></article>)}</div>}
      {mode==='team'&&selected&&<div style={{margin:'12px 0'}}>
      <button disabled={busy} style={button} onClick={()=>action(current?.status==='resolved'?'reopen':'resolve')}>{current?.status==='resolved'?'Reopen':'Resolve'}</button>
      {canAssign&&<><select aria-label="Assign employee" value={target} onChange={e=>setTarget(e.target.value)}><option value="">Select employee</option>{agents.map(a=><option key={a.id} value={a.id}>{a.display_name}</option>)}</select><button disabled={!target||busy} onClick={()=>action('assign',{member_id:target})}>Assign</button></>}</div>}
      {(selected||mode==='merchant')&&current?.status!=='resolved'&&<form onSubmit={send}>
        {!selected&&<><label>Category<select style={field} value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
        <label>Subject<input style={field} required maxLength={200} value={subject} onChange={e=>setSubject(e.target.value)}/></label></>}
        {mode==='team'&&<label><input type="checkbox" checked={note} onChange={e=>setNote(e.target.checked)}/> Internal note (not visible to merchant)</label>}
        <label>Message<textarea style={field} rows={4} required maxLength={6000} disabled={busy} value={body} onChange={e=>setBody(e.target.value)}/></label>
        <button style={button} disabled={busy||!body.trim()}>{busy?'Sending…':'Send message'}</button>
      </form>}
      </div>
    </div>
  </section>
}
