import React,{useMemo,useState} from 'react'
const topics=[
 {id:'poi',title:'Point of Intelligence',category:'Analytics',text:'Open Customer Pulse and Product Intelligence to review customer activity, products and branch trends. Use the date and branch filters to focus on your business.',audiences:['merchant']},
 {id:'staff',title:'Staff Intelligence',category:'Team',text:'Review order activity and attendance where your account has access. Attendance corrections require the appropriate authorization.',audiences:['merchant']},
 {id:'chat',feature:'support_chat',title:'Chat with LoyaltyTree Team',category:'Support',text:'Choose a category, describe your concern and follow your conversation in Support. Never share passwords, card numbers or one-time codes.',audiences:['merchant']},
 {id:'inbox',feature:'support_chat',title:'Manage support conversations',category:'Support',text:'Use the support inbox to review authorized conversations. Assigned roles determine whether you may reply, assign tickets or add internal notes.',audiences:['team']},
 {id:'recaps',feature:'weekly_recaps',title:'Weekly Business Recaps',category:'Analytics',text:'Open a published weekly recap to review your previous Saturday–Friday. Missing metrics are marked unavailable; confirmed cash revenue excludes unverified online payments.',audiences:['merchant']},
 {id:'notifications',feature:'notification_center',title:'Notification Center',category:'Account',text:'Review notifications and open the associated screen. Access to the underlying conversation or report is checked again when opening it.',audiences:['merchant','team']},
 {id:'management',feature:'team_management',title:'Team Management',category:'Account',text:'Authorized administrators can invite staff and assign specialized roles. Sensitive changes require fresh authentication.',audiences:['team']},
 {id:'security',title:'Keep your account secure',category:'Account',text:'Use your own account. Sign out on shared devices and report unexpected access to an authorized administrator.',audiences:['merchant','team']}
]
export default function PlatformHelpCenter({audience='merchant',enabled=false,features={},releaseNotes=[],onSupport}){
 const [query,setQuery]=useState('')
 const [tab,setTab]=useState('help')
 const matches=useMemo(()=>topics.filter(t=>t.audiences.includes(audience)&&(!t.feature||features[t.feature]===true)&&[t.title,t.category,t.text].join(' ').toLowerCase().includes(query.trim().toLowerCase())),[audience,features,query])
 if(!enabled)return null
 const notes=releaseNotes.filter(n=>n&&n.published===true&&Array.isArray(n.audiences)&&n.audiences.includes(audience)&&(!n.feature||features[n.feature]===true))
 return <section style={{maxWidth:900,margin:'auto',padding:20,color:'#163b38'}}>
 <h1>Help Center</h1><p>Find answers and learn what's available in your account.</p>
 <nav aria-label="Help sections"><button aria-pressed={tab==='help'} onClick={()=>setTab('help')}>Help articles</button>{' '}<button aria-pressed={tab==='news'} onClick={()=>setTab('news')}>What's New</button></nav>
 {tab==='help'?<><input aria-label="Search help" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search help articles" style={{width:'100%',boxSizing:'border-box',padding:12,margin:'16px 0'}}/>
 {!matches.length&&<p>No matching articles.</p>}
 {matches.map(t=><details key={t.id} style={{background:'white',border:'1px solid #dce8e5',borderRadius:12,padding:16,marginBottom:10}}><summary>{t.title} · {t.category}</summary><p>{t.text}</p></details>)}</>:
 <div>{!notes.length&&<p>No published updates available.</p>}{notes.map(n=><article key={n.id} style={{background:'white',padding:16,marginTop:12,borderRadius:12}}><h2>{n.title}</h2><small>{n.date}</small><p>{n.body}</p></article>)}</div>}
 {audience==='merchant'&&features.support_chat===true&&typeof onSupport==='function'&&<button onClick={onSupport}>Chat with LoyaltyTree Team</button>}
 </section>
}
