import React,{useCallback,useState} from 'react'
import SupportConversation from './SupportConversation'
import WeeklyBusinessRecap from './WeeklyBusinessRecap'
import PlatformHelpCenter from './PlatformHelpCenter'

export default function MerchantIntelligenceTools({API_BASE,user}){
 const [tab,setTab]=useState('support')
 const enabled=import.meta.env.VITE_LT_MODULES_ENABLED==='true'&&user?.role==='owner'&&Boolean(user?.token)
 const request=useCallback(async(base,path,{method='GET',body}={})=>{
   if(!enabled)throw Error('Module unavailable')
   const response=await fetch(API_BASE+base+path,{method,credentials:'omit',redirect:'error',cache:'no-store',
    headers:{Authorization:'Bearer '+user.token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})
   if(!response.ok)throw Error('Request rejected')
   return response.json()
 },[API_BASE,enabled,user?.token])
 const support=useCallback((path,options)=>request('/api/v1/support',path,options),[request])
 const recap=useCallback((path,options)=>request('/api/v1/weekly-recaps',path,options),[request])
 if(!enabled)return <main style={{padding:24}}><h1>Business tools</h1><p>These tools are not enabled.</p><a href="/dashboard">Return to dashboard</a></main>
 return <main>
   <nav style={{display:'flex',gap:12,padding:16,flexWrap:'wrap'}}>
    <a href="/dashboard">Dashboard</a>
    <button onClick={()=>setTab('support')}>Support chat</button>
    <button onClick={()=>setTab('recap')}>Weekly recaps</button>
    <button onClick={()=>setTab('help')}>Help Center</button>
   </nav>
   {tab==='support'?<SupportConversation request={support} enabled/>:tab==='recap'?<WeeklyBusinessRecap request={recap} enabled/>:<PlatformHelpCenter enabled audience="merchant"/>}
 </main>
}
