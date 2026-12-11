import { NativeBookingCustomer } from './NativeBookings.jsx'
import './customer-directory-v2.css'
import React, { useState, useEffect, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { readBenefitsSession } from './benefitsModel'
import { requestJsonResponse } from './requestTimeout'
import { findTikTokLink } from './guestTikTok.js'
import { readKnownCard, rememberJoinedCard, rememberConnectedCard, forgetKnownCard, welcomeTitle, cardProgress, sameBusiness } from './joinWelcomeModel'

const EMPLOYEE_POSITION_OPTIONS = [
  'Manager', 'Supervisor / Team Lead', 'Admin / Office Staff', 'Cashier',
  'Service Crew', 'Barista / Beverage Staff', 'Kitchen Staff', 'Server / Waitstaff',
  'Sales Staff', 'Receptionist / Front Desk', 'Trainer / Coach', 'Therapist / Wellness Staff',
  'Barber / Stylist', 'Security', 'Maintenance / Utility', 'Driver / Rider', 'Other',
]

const BIRTHDAY_MONTHS = [
  ['1', 'January'], ['2', 'February'], ['3', 'March'], ['4', 'April'],
  ['5', 'May'], ['6', 'June'], ['7', 'July'], ['8', 'August'],
  ['9', 'September'], ['10', 'October'], ['11', 'November'], ['12', 'December'],
]

function birthdayDayCount(monthValue) {
  const month = Number(monthValue)
  if (month === 2) return 29
  if ([4, 6, 9, 11].includes(month)) return 30
  return 31
}

function SignaturePad({ value, onChange, color = '#0f766e' }) {
  const canvasRef = useRef(null)
  const drawingRef = useRef(false)

  const pointerPosition = (event) => {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    }
  }

  const startDrawing = (event) => {
    const canvas = canvasRef.current
    if (!canvas) return
    drawingRef.current = true
    try { canvas.setPointerCapture(event.pointerId) } catch (_) {}
    const ctx = canvas.getContext('2d')
    const pos = pointerPosition(event)
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(pos.x, pos.y)
  }

  const draw = (event) => {
    if (!drawingRef.current || !canvasRef.current) return
    const ctx = canvasRef.current.getContext('2d')
    const pos = pointerPosition(event)
    ctx.lineTo(pos.x, pos.y)
    ctx.stroke()
  }

  const finishDrawing = () => {
    if (!drawingRef.current || !canvasRef.current) return
    drawingRef.current = false
    const ctx = canvasRef.current.getContext('2d')
    ctx.closePath()
    onChange(canvasRef.current.toDataURL('image/png'))
  }

  const clear = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
    onChange('')
  }

  return (
    <div>
      <canvas
        ref={canvasRef}
        width={600}
        height={180}
        onPointerDown={startDrawing}
        onPointerMove={draw}
        onPointerUp={finishDrawing}
        onPointerCancel={finishDrawing}
        onPointerLeave={finishDrawing}
        style={{width:'100%',height:150,border:'1px solid #cbd5e1',borderRadius:12,background:'#fff',touchAction:'none',display:'block',cursor:'crosshair'}}
        aria-label="Customer signature pad"
      />
      <div style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'center',marginTop:7}}>
        <span style={{fontSize:10.5,color:value?'#047857':'#94a3b8'}}>{value ? 'Signature captured' : 'Sign inside the box using your finger or pointer.'}</span>
        <button type="button" onClick={clear} style={{border:'1px solid #cbd5e1',background:'#fff',borderRadius:8,padding:'6px 9px',fontSize:10.5,fontWeight:800,color:'#475569',cursor:'pointer'}}>Clear</button>
      </div>
    </div>
  )
}


function ConnectExistingCard({ apiBase, slug, onConnected, onClose }) {
  const [email,setEmail]=useState('')
  const [challenge,setChallenge]=useState('')
  const [masked,setMasked]=useState('')
  const [code,setCode]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const controller=useRef(null)
  useEffect(()=>()=>controller.current?.abort(),[])
  const request=async (action,body,signal)=>{
    const {response,payload}=await requestJsonResponse(fetch,`${apiBase}/api/v1/public/business/${encodeURIComponent(slug)}/card/${action}`,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal,cache:'no-store'
    })
    if(!response.ok)throw new Error(typeof payload?.detail==='string'?payload.detail:'Unable to connect your card. Please try again.')
    return payload
  }
  const run=async (action)=>{
    if(busy)return
    const current=new AbortController()
    controller.current?.abort()
    controller.current=current
    setBusy(true);setError('')
    try {
      if(action==='request'){
        const result=await request('request',{email:email.trim()},current.signal)
        if(current.signal.aborted)return
        if(!result?.challenge)throw new Error('Unable to request a code.')
        setChallenge(result.challenge);setMasked(result.email_masked || email.trim());setCode('')
      }else{
        const result=await request('verify',{challenge,code},current.signal)
        if(current.signal.aborted)return
        await onConnected(result,current.signal)
      }
    }catch(err){if(!current.signal.aborted)setError(err.message || 'Could not connect your card. Try again.')}
    finally{if(!current.signal.aborted)setBusy(false)}
  }
  const close=()=>{controller.current?.abort();onClose()}
  return <section style={styles.connectForm} aria-label="Connect your existing card">
    <div style={styles.connectHeader}>
      <strong style={styles.connectTitle}>{challenge?'Verify your email':'Connect your card'}</strong>
      <button type="button" aria-label="Close card connection" onClick={close} style={styles.connectClose}>×</button>
    </div>
    <p style={styles.connectHint}>{challenge?`If a card is registered, a 6-digit code was sent to ${masked}. Enter it below.`:'Enter the email you used to register your loyalty card.'}</p>
    <form onSubmit={e=>{e.preventDefault();run(challenge?'verify':'request')}} style={styles.connectFields}>
      {challenge?<label style={styles.connectLabel}>Verification code
        <input style={{...styles.connectInput,letterSpacing:5}} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" required value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,'').slice(0,6))} disabled={busy}/>
      </label>:<label style={styles.connectLabel}>Email address
        <input style={styles.connectInput} type="email" autoComplete="email" required maxLength={200} placeholder="Enter your email address" value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/>
      </label>}
      {error&&<p role="alert" style={{...styles.connectHint,color:'#b91c1c'}}>{error}</p>}
      <button type="submit" disabled={busy || (challenge?code.length!==6:!email.trim())} style={styles.connectPrimary}>{busy?'Please wait…':challenge?'Connect my card':'Send verification code'}</button>
    </form>
    {challenge&&<div style={styles.connectActions}>
      <button type="button" onClick={()=>{setChallenge('');setCode('');setError('')}} disabled={busy} style={styles.connectTextButton}>Change email</button>
      <button type="button" onClick={()=>run('request')} disabled={busy} style={styles.connectTextButton}>Resend code</button>
    </div>}
    {challenge&&<p style={styles.connectHint}>Code expires in 10 minutes.</p>}
  </section>
}

function CustomerJoin({ API_BASE }) {
  const { businessSlug } = useParams()
  const [benefitsConfig, setBenefitsConfig] = useState(null)
  const [joining, setJoining] = useState(false)
  const [menuPublished, setMenuPublished] = useState(false)
  const [wifiBranch,setWifiBranch]=useState('')
  useEffect(()=>setWifiBranch(''),[businessSlug])
  const benefitsReady = benefitsConfig?.public_launch === true && benefitsConfig.enabled === true && benefitsConfig.available === true
  const benefitsEmailRequired = benefitsConfig?.public_launch === true
  const [form, setForm] = useState({
    name: '',
    address: '',
    age_bracket: '',
    phone: '',
    email: '',
    birthday_month: '',
    birthday_day: '',
    occupation: '',
    gender: '',
    employee_id_number: '',
    employee_position: '',
    employee_start_date: '',
  })
  const [submitted, setSubmitted] = useState(false)
  const [customerId, setCustomerId] = useState('')
  const [welcomeRewardIssued, setWelcomeRewardIssued] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  // Wallet data (Google save_url + Apple pass URL) for the two "Add to
  // Wallet" buttons on the success screen - fetched right after signup so
  // customers can add the card in one tap instead of clicking through to
  // the separate /wallet/{id} page first.
  const [walletData, setWalletData] = useState(null)
  const [walletLoading, setWalletLoading] = useState(false)
  const [businessInfo,setBusinessInfo]=useState(null)
  const [privacyConsent,setPrivacyConsent]=useState(false)
  const [agreementAccepted,setAgreementAccepted]=useState(false)
  const [agreementSignature,setAgreementSignature]=useState('')
  const [agreementOpen,setAgreementOpen]=useState(false)
  // Legacy Employee Card records remain readable, but new employee programs now use Membership.
  const isEmployeeCard = businessInfo?.card_type === 'employee'
  const isEmployeeMembership = businessInfo?.card_type === 'membership' && businessInfo?.membership_employee_mode === true
  const isEmployeeExperience = isEmployeeCard || isEmployeeMembership
  const customerAgreement = businessInfo?.customer_agreement?.enabled === true ? businessInfo.customer_agreement : null
  const agreementRequiresSignature = customerAgreement?.mode === 'signature'
  const agreementComplete = !customerAgreement || (agreementAccepted && (!agreementRequiresSignature || Boolean(agreementSignature)))

  const rewardSummary = (() => {
    if (!businessInfo) return null
    const rawType = businessInfo.card_type || 'stamp'
    const type = rawType === 'hybrid' ? (businessInfo.hybrid_loyalty_type === 'stamp' ? 'stamp' : 'points') : rawType

    if (type === 'points') {
      const prizes = [...(businessInfo.points_prizes || [])]
        .filter(p => p && p.name && Number(p.points_cost) > 0)
        .sort((a,b) => Number(a.points_cost) - Number(b.points_cost))
      const prize = prizes[0]
      if (!prize) return null
      return {
        title: prize.name,
        requirement: `Collect ${Number(prize.points_cost).toLocaleString()} points to unlock your reward`,
      }
    }

    if (type === 'stamp') {
      const milestones = [...(businessInfo.stamp_rewards || [])]
        .filter(r => r && r.reward_name && Number(r.stamps) > 0)
        .sort((a,b) => Number(a.stamps) - Number(b.stamps))
      const reward = milestones[0]
      const goal = reward ? Number(reward.stamps) : Number(businessInfo.stamp_goal || 0)
      const name = reward?.reward_name || businessInfo.reward_name
      if (!name || !goal) return null
      return { title: name, requirement: `Collect ${goal} stamps to unlock your reward` }
    }

    return null
  })()

  const welcomeRewardPreview = (() => {
    const w = businessInfo?.welcome_reward
    if (!w?.enabled) return null
    const type = w.type || 'redeemable'
    const value = Number(w.value || 0)
    const title = w.name || (type==='points' ? `${value} Welcome Points` : type==='stamps' ? `${value} Welcome Stamps` : 'Welcome Reward')
    const when = w.trigger === 'first_purchase' ? 'Unlocks after your first successful purchase' : 'Added when you join'
    return { title, when, type, value }
  })()

  const earningRule = (() => {
    if (!businessInfo) return null
    const loyaltyType = businessInfo.card_type === 'hybrid' ? (businessInfo.hybrid_loyalty_type === 'stamp' ? 'stamp' : 'points') : businessInfo.card_type
    if (loyaltyType === 'points') {
      const points = Number(businessInfo.points_per_amount || 0)
      const pesos = Number(businessInfo.points_amount_pesos || 0)
      if (points > 0 && pesos > 0) {
        if (points === 1) return `1 point for every ${pesos.toLocaleString()} pesos`
        return `${points.toLocaleString()} points for every ${pesos.toLocaleString()} pesos`
      }
    }
    return null
  })()

  const pointsNotes = (() => {
    if (!businessInfo) return ''
    const usesPoints = businessInfo.card_type === 'points'
      || (businessInfo.card_type === 'hybrid' && businessInfo.hybrid_points_enabled === true)
    return usesPoints ? String(businessInfo.points_notes || '').trim() : ''
  })()

  const hybridMembership = (() => {
    if (!businessInfo || businessInfo.card_type !== 'hybrid') return null
    return {
      name: businessInfo.membership_name || 'Membership',
      price: Number(businessInfo.membership_price || 0),
      duration: Number(businessInfo.membership_duration_days || 30),
      enrollment: businessInfo.subscription_enrollment_mode === 'automatic' ? 'automatic' : 'manual',
      benefits: Array.isArray(businessInfo.membership_benefits) && businessInfo.membership_benefits.length
        ? businessInfo.membership_benefits
        : (Array.isArray(businessInfo.membership_services) ? businessInfo.membership_services.map((name,i)=>({id:`legacy-${i}`,name})) : []),
    }
  })()

  const connectionCheck = useRef(null)
  const [connectionRetry, setConnectionRetry] = useState(0)
  const [connectOpen, setConnectOpen] = useState(false)
  useEffect(()=>setConnectOpen(false),[businessSlug])
  useEffect(()=>{
    const controller = new AbortController()
    setBusinessInfo(null)
    fetch(`${API_BASE}/api/v1/public/business/${businessSlug}/join-config`, {signal:controller.signal,cache:'no-store'})
      .then(r=>r.ok?r.json():null).then(data=>{if(!controller.signal.aborted)setBusinessInfo(data)}).catch(()=>{if(!controller.signal.aborted)setBusinessInfo(null)})
    return ()=>controller.abort()
  },[API_BASE,businessSlug,connectionRetry])

  useEffect(() => {
    const controller = new AbortController()
    requestJsonResponse(fetch, `${API_BASE}/api/v1/benefits/config`, {signal:controller.signal,cache:'no-store'})
      .then(({response,payload}) => { if (response.ok && !controller.signal.aborted) setBenefitsConfig(payload) })
      .catch(() => {}) // A launch-config outage cannot stop the business card form.
    return () => controller.abort()
  },[API_BASE])

  useEffect(() => {
    const slug = businessInfo?.public_id || businessSlug
    if (!slug) return
    const controller = new AbortController()
    fetch(`${API_BASE}/api/v1/public/menu/${encodeURIComponent(slug)}`, { signal: controller.signal, cache: 'no-store' })
      .then(response => { if (!controller.signal.aborted) setMenuPublished(response.ok) })
      .catch(() => { if (!controller.signal.aborted) setMenuPublished(false) })
    return () => controller.abort()
  }, [API_BASE, businessSlug, businessInfo?.public_id])

  // Welcome back: a card for this business is already saved on this phone.
  const welcomeIds = [businessSlug, businessInfo?.public_id]
  const [connectionIssue, setConnectionIssue] = useState(false)
  const [connectionVerified, setConnectionVerified] = useState(false)
  const [knownCard, setKnownCard] = useState(() => {
    try { return readKnownCard(window.localStorage, [businessSlug]) } catch { return null }
  })
  const [knownProgress, setKnownProgress] = useState(null)
  useEffect(() => {
    let storage = null
    try { storage = window.localStorage } catch { storage = null }
    const candidates = [...new Set(welcomeIds.filter(Boolean))].map(id => readKnownCard(storage, [id])).filter(Boolean)
    const found = candidates[0]
    setKnownCard(found || null)
    setKnownProgress(null)
    setConnectionIssue(false)
    setConnectionVerified(false)
    if (!found || !businessInfo?.public_id) return undefined
    const controller = new AbortController()
    connectionCheck.current = controller
    const retryable = () => { if (!controller.signal.aborted) setConnectionIssue(true) }
    const loadCustomer = async (id, name, candidate) => {
      const response = await fetch(`${API_BASE}/api/v1/customer/${encodeURIComponent(id)}`, { signal: controller.signal, cache: 'no-store' })
      if (!response.ok) return false
      const payload = await response.json()
      if (!payload?.customer || payload?.business?.public_id !== businessInfo.public_id || !sameBusiness(payload, welcomeIds)) return false
      if (businessInfo.program_public_id && payload?.program?.public_id !== businessInfo.program_public_id) return false
      if (controller.signal.aborted) return false
      const liveName = String(payload?.customer?.name || name || '')
      setKnownCard({ ...candidate, customerId: id, name: liveName })
      setKnownProgress(cardProgress(payload))
      if (candidate.recovery) rememberConnectedCard(storage, businessSlug, {customer_public_id:id,name:liveName,token:candidate.token})
      else rememberJoinedCard(storage, businessSlug, id, liveName)
      setConnectionVerified(true)
      setConnectionIssue(false)
      return true
    }
    ;(async () => {
      // Try every existing scoped identifier before considering recovery.
      for (const candidate of candidates) {
        if (controller.signal.aborted) return
        try {
          if (candidate.recovery) {
            if (!candidate.token) continue
            const verified = await fetch(`${API_BASE}/api/v1/public/business/${encodeURIComponent(businessSlug)}/card`, {headers:{Authorization:`Bearer ${candidate.token}`},signal:controller.signal,cache:'no-store'})
            if (!verified.ok) continue
            const body = await verified.json()
            if (body.customer_public_id === candidate.customerId && await loadCustomer(body.customer_public_id,body.name,candidate)) return
            continue
          }
          if (candidate.customerId && await loadCustomer(candidate.customerId, candidate.name, candidate)) return
        } catch { /* retain saved identifier */ }
        if (candidate.token) {
          try {
            const response = await fetch(`${API_BASE}/api/v1/public/menu/${encodeURIComponent(businessInfo.public_id)}/card`, { headers: { Authorization: `Bearer ${candidate.token}` }, signal: controller.signal, cache: 'no-store' })
            if (!response.ok) continue
            const body = await response.json()
            if (body.customer_public_id && await loadCustomer(body.customer_public_id, body.name || candidate.name, candidate)) return
          } catch { /* retain saved token */ }
        }
      }
      retryable()
    })()
    return () => controller.abort()
  }, [API_BASE, businessSlug, businessInfo?.public_id, businessInfo?.program_public_id, connectionRetry])

  const connectVerifiedCard = async (card, signal) => {
    if (!card?.customer_public_id || !card?.token || !businessInfo?.public_id || (card.program_public_id || null) !== (businessInfo.program_public_id || null)) throw new Error('This card belongs to a different loyalty program.')
    const response = await fetch(`${API_BASE}/api/v1/customer/${encodeURIComponent(card.customer_public_id)}`,{signal,cache:'no-store'})
    if (!response.ok) throw new Error('Could not load your saved card. Request a new code if needed.')
    const payload=await response.json()
    if (!payload?.customer || payload?.business?.public_id !== businessInfo.public_id || (payload?.program?.public_id || null) !== (businessInfo.program_public_id || null) || String(payload?.program?.id) !== String(card.program_id)) throw new Error('Could not verify your existing card.')
    if (signal.aborted) return
    connectionCheck.current?.abort()
    const liveName=String(payload.customer.name || card.name || '')
    try {
      rememberConnectedCard(window.localStorage,businessSlug,{...card,name:liveName})
    } catch { /* optional storage */ }
    setKnownCard({businessId:businessSlug,customerId:card.customer_public_id,name:liveName,token:card.token,recovery:true})
    setKnownProgress(cardProgress(payload))
    setConnectionIssue(false)
    setConnectionVerified(true)
    setConnectOpen(false)
    window.dispatchEvent(new CustomEvent('lt-menu-card-change',{detail:{business:businessSlug,card:{...card,name:liveName}}}))
  }

  const switchCard = () => {
    try { forgetKnownCard(window.localStorage, welcomeIds) } catch { /* ignore */ }
    setKnownCard(null)
    setKnownProgress(null)
    setConnectionVerified(false)
    setConnectionIssue(false)
    for(const id of welcomeIds.filter(Boolean)) window.dispatchEvent(new CustomEvent('lt-menu-card-change',{detail:{business:id,card:null}}))
  }

  useEffect(() => {
    if (!submitted || !customerId) return
    setWalletLoading(true)
    fetch(`${API_BASE}/api/v1/customer/${customerId}/wallet-pass`)
      .then(r => r.json())
      .then(data => {
        setWalletData(data)
        setWalletLoading(false)
      })
      .catch(() => {
        // Apple Wallet link below doesn't depend on this fetch, so it
        // still works even if this call fails - only the Google Wallet
        // button needs the JWT this returns.
        setWalletLoading(false)
      })
  }, [submitted, customerId, API_BASE])

  const appleWalletUrl = `${API_BASE}/api/v1/customer/${customerId}/apple-wallet-pass`
  const [walletChoiceOpen, setWalletChoiceOpen] = useState(false)

  const openGoogleWallet = () => {
    if (walletData?.save_url && walletData.save_url.includes('pay.google.com')) {
      window.location.href = walletData.save_url
    } else if (walletLoading) {
      alert('Your Google Wallet card is still being prepared. Please try again in a moment.')
    } else {
      alert('Google Wallet is not available for this card right now.')
    }
  }

  const openAppleWallet = () => {
    window.location.href = appleWalletUrl
  }

  const addToWallet = () => {
    const ua = navigator.userAgent || ''
    const platform = navigator.platform || ''
    const touchPoints = navigator.maxTouchPoints || 0
    const isAppleMobile = /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1)
    const isAndroid = /Android/i.test(ua)

    if (isAppleMobile) return openAppleWallet()
    if (isAndroid) return openGoogleWallet()
    setWalletChoiceOpen(true)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (!privacyConsent) {
      setError('Please review and accept the Privacy & Membership Consent before continuing.')
      return
    }
    if (customerAgreement && !agreementAccepted) {
      setError('Please review and accept this card’s Customer Terms & Conditions before continuing.')
      return
    }
    if (customerAgreement && agreementRequiresSignature && !agreementSignature) {
      setError('Please sign the Customer Terms & Conditions before continuing.')
      return
    }
    if (isEmployeeExperience && !form.employee_id_number.trim()) {
      setError('Employee ID number is required.')
      return
    }
    if (isEmployeeMembership && !form.employee_position) {
      setError('Please select a position.')
      return
    }
    if (!form.birthday_month || !form.birthday_day) {
      setError('Birthday month and day are required.')
      return
    }
    const email = form.email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
      setError('A valid email is required.')
      return
    }
    setLoading(true)
    try {
      const benefitsSession = benefitsReady ? readBenefitsSession({ getItem: key => window.localStorage.getItem(key) }) : null
      const res = await fetch(`${API_BASE}/api/v1/join/${businessSlug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(benefitsSession?.token ? { Authorization: `Bearer ${benefitsSession.token}` } : {}) },
        body: JSON.stringify({
          name: form.name,
          address: form.address || null,
          age_bracket: isEmployeeExperience ? null : (form.age_bracket || null),
          phone: form.phone,
          email,
          birthday_month: parseInt(form.birthday_month, 10),
          birthday_day: parseInt(form.birthday_day, 10),
          occupation: isEmployeeExperience ? null : (form.occupation || null),
          gender: isEmployeeExperience ? null : (form.gender || null),
          employee_id_number: isEmployeeExperience ? form.employee_id_number.trim() : null,
          employee_position: isEmployeeExperience ? (form.employee_position || null) : null,
          employee_start_date: isEmployeeExperience ? (form.employee_start_date || null) : null,
          privacy_consent: true,
          privacy_consent_version: '2026-10-11-v3',
          customer_agreement_accepted: customerAgreement ? agreementAccepted : false,
          customer_agreement_version_id: customerAgreement?.version_id || null,
          customer_agreement_signature_data: customerAgreement && agreementRequiresSignature ? (agreementSignature || null) : null,
        })
      })
      const data = await res.json()
      if (res.ok) {
        setCustomerId(data.public_id)
        try { rememberJoinedCard(window.localStorage, businessSlug, data.public_id, form.name) } catch { /* storage is optional */ }
        setWelcomeRewardIssued(data.welcome_reward || null)
        setSubmitted(true)
      } else {
        setError(data.detail || 'Something went wrong')
      }
    } catch (err) {
      setError('Network error')
    }
    setLoading(false)
  }

  const businessCtaUrl = `/start?ref=signup&biz=${encodeURIComponent(businessInfo?.public_id || businessSlug || '')}`
  const businessCta = (
    <div style={styles.businessCta}>
      Integrate your business with LoyaltyTree?{' '}
      <a href={businessCtaUrl} target="_blank" rel="noopener noreferrer" style={styles.businessCtaLink}>Learn how →</a>
    </div>
  )

  if (!submitted && !joining && !isEmployeeExperience) {
    const businessName = businessInfo?.name || 'LoyaltyTree'
    const slug = businessInfo?.public_id || businessSlug || ''
    const cover = businessInfo?.hero_image_url || ''
    const logo = businessInfo?.logo_url || ''
    const wifiBranches=Array.isArray(businessInfo?.guest_wifi_branches)?businessInfo.guest_wifi_branches:[]
    const selectedWifi=wifiBranches.find(b=>b.branch_public_id===wifiBranch)|| (wifiBranches.length===1?wifiBranches[0]:null)
    const wifi=wifiBranches.length?(selectedWifi?.published?selectedWifi:null):(businessInfo?.guest_wifi?.published?businessInfo.guest_wifi:null)
    const socials = businessInfo?.guest_socials?.published ? businessInfo.guest_socials : null
    const menuHref = `/menu/${encodeURIComponent(slug)}`
    const chevron = (
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style={{ display: 'block' }}>
        <path d="M5 2.5 L9.5 7 L5 11.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
    const socialText = link => `${link?.label || ''} ${link?.url || ''}`.toLowerCase()
    const instagram = (socials?.links || []).find(link => socialText(link).includes('instagram'))
    const facebook = (socials?.links || []).find(link => /facebook|fb\.com|fb\.me/.test(socialText(link)))
    const tiktok = findTikTokLink(socials?.links)
    const reviewUrl = socials?.review_url || ''
    return (
      <div className="lt-directory-v2" style={styles.guestPage}>
        <main className="lt-directory-main" style={styles.guestMain}>
          <div className="lt-directory-identity" style={styles.guestIdentity}>
            {logo
              ? <img src={logo} alt="" style={styles.guestLogo} />
              : <div style={styles.guestMark}>{businessName.slice(0, 1)}</div>}
            <div style={styles.guestCopy}>
              <h1 style={styles.guestName}>{businessName}</h1>
            </div>
          </div>
          {cover ? (
            <section className="lt-directory-cover" style={styles.guestBanner}>
              <img src={cover} alt="" style={styles.guestCover} />
            </section>
          ) : null}
          <section style={styles.guestCards}>
            {knownCard ? (
              <div className="lt-directory-loyalty" style={styles.guestWelcome}>
                <span style={styles.guestKicker}>Your loyalty card</span>
                <strong style={styles.guestJoinTitle}>{connectionVerified ? welcomeTitle(knownCard.name) : 'Your saved loyalty card'}</strong>
                {knownProgress ? (
                  <>
                    <span style={styles.guestWelcomeCount}>{knownProgress.label}</span>
                    {knownProgress.percent !== null && (
                      <>{(() => {
                        const match = /^(\d+) \/ (\d+) stamps$/.exec(knownProgress.label)
                        const count = match ? Number(match[1]) : 0
                        const goal = match ? Number(match[2]) : 0
                        return goal > 0 && goal <= 12
                          ? <span className="lt-directory-stamps" aria-hidden="true">{Array.from({length:goal},(_,i)=><span key={i} className={i<count?'filled':''}></span>)}</span>
                          : <span style={styles.guestBarTrack} aria-hidden="true"><span style={{ ...styles.guestBarFill, width: `${knownProgress.percent}%` }} /></span>
                      })()}</>
                    )}
                    {knownProgress.note ? <span style={styles.guestHint}>{knownProgress.note}</span> : null}
                  </>
                ) : (
                  <span style={styles.guestHint}>{connectionVerified ? 'Your card is already connected on this phone.' : (connectionIssue || !businessInfo) ? 'We could not verify your saved card. Your connection has been kept. Please try again.' : 'Checking your existing card…'}</span>
                )}
                {(connectionIssue || !businessInfo) && <button type="button" onClick={() => setConnectionRetry(n => n + 1)} style={styles.guestWelcomeBtn}>Retry connection</button>}
                {connectionVerified && knownCard.customerId ? (
                  <a href={`${API_BASE}/wallet/${encodeURIComponent(knownCard.customerId)}`} style={styles.guestWelcomeBtn}>View my card</a>
                ) : null}
                <button type="button" onClick={switchCard} style={styles.guestNotYou}>Not you? Use another card</button>
              </div>
            ) : (
              <button type="button" onClick={() => setJoining(true)} style={styles.guestJoin}>
                <span style={styles.guestCopy}>
                  <span style={styles.guestKicker}>Member rewards <span style={styles.guestPill}>No app needed</span></span>
                  <strong style={styles.guestJoinTitle}>Join the loyalty card</strong>
                  <span style={styles.guestHint}>Save the stamp card to Apple and Google Wallet</span>
                </span>
                <span style={styles.guestJoinArrow}>{chevron}</span>
              </button>
            )}
            {!connectionVerified && businessInfo?.public_id && (
              connectOpen ? <ConnectExistingCard key={businessSlug} apiBase={API_BASE} slug={businessSlug} onConnected={connectVerifiedCard} onClose={()=>setConnectOpen(false)} /> :
              <div style={styles.connectRow}>
                <span style={styles.guestCopy}>
                  <strong style={styles.connectTitle}>Already have a card?</strong>
                  <span style={styles.connectHint}>Link your existing loyalty card.</span>
                </span>
                <button type="button" style={styles.connectButton} onClick={()=>setConnectOpen(true)}>Connect card</button>
              </div>
            )}
            <section className="lt-directory-actions" aria-label="Customer services">
            {menuPublished && (
              <a href={menuHref} className="lt-directory-tile" style={styles.guestCard}>
                <span style={styles.guestCopy}>
                  <span style={styles.guestKickerMuted}>Food &amp; drinks</span>
                  <strong style={styles.guestCardTitle}>Order now</strong>
                  <span style={styles.guestHint}>Browse the menu and order.</span>
                </span>
                <span style={styles.guestArrow}>{chevron}</span>
              </a>
            )}
            <NativeBookingCustomer key={slug} apiBase={API_BASE} slug={slug} />
            {connectionVerified && knownCard?.customerId && <a className="lt-directory-tile" style={styles.guestCard} href={`${API_BASE}/wallet/${encodeURIComponent(knownCard.customerId)}`}>
              <span style={styles.guestCopy}><span style={styles.guestKickerMuted}>Loyalty</span><strong style={styles.guestCardTitle}>My rewards</strong><span style={styles.guestHint}>View your card and rewards.</span></span><span style={styles.guestArrow}>{chevron}</span>
            </a>}
            {connectionVerified && menuPublished && knownCard?.token && <a className="lt-directory-tile" style={styles.guestCard} href={menuHref+'?view=activity'}>
              <span style={styles.guestCopy}><span style={styles.guestKickerMuted}>Your history</span><strong style={styles.guestCardTitle}>Activity</strong><span style={styles.guestHint}>Orders and loyalty activity.</span></span><span style={styles.guestArrow}>{chevron}</span>
            </a>}
            </section>
            {(wifi || wifiBranches.some(b=>b.published)) && (
              <details className="lt-directory-wifi">
                <summary><strong>Guest Wi-Fi</strong><span aria-hidden="true">⌄</span></summary>
                {wifiBranches.length>1&&<label style={{...styles.guestHint,display:'grid',gap:6}}>Choose your branch<select value={wifiBranch} onChange={e=>setWifiBranch(e.target.value)} style={{width:'100%',padding:10,borderRadius:10,border:'1px solid #dce9e3',background:'white',color:'#073f36'}}><option value="">Choose branch</option>{wifiBranches.map(b=><option key={b.branch_public_id} value={b.branch_public_id}>{b.branch_name}</option>)}</select></label>}
                {wifi?<><p style={styles.guestHint}>Network: {wifi.name}</p>{wifi.password&&<p style={styles.guestHint}>Password: {wifi.password}</p>}</>:<p style={styles.guestHint}>{selectedWifi?'Guest Wi-Fi is not available at this branch.':'Choose your branch to view the guest Wi-Fi details.'}</p>}
              </details>
            )}
            {(instagram || facebook || tiktok || reviewUrl) && (
              <div style={styles.guestCard}>
                <span style={styles.guestCopy}>
                  <span style={styles.guestKickerMuted}>Follow and review</span>
                  <span style={styles.guestSocialRow}>
                    {instagram ? (
                      <a href={instagram.url} target="_blank" rel="noopener noreferrer" aria-label="Instagram" style={{...styles.guestSocial, background: 'radial-gradient(circle at 30% 30%, #feda75, #d62976 55%, #4f5bd5)'}}>
                        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="5" fill="none" stroke="#fff" strokeWidth="1.8"/><circle cx="12" cy="12" r="3.4" fill="none" stroke="#fff" strokeWidth="1.8"/><circle cx="17.2" cy="6.8" r="1" fill="#fff"/></svg>
                      </a>
                    ) : null}
                    {facebook ? (
                      <a href={facebook.url} target="_blank" rel="noopener noreferrer" aria-label="Facebook" style={{...styles.guestSocial, background: '#1877F2'}}>
                        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M14.2 8.5h2.3V5.7h-2.3c-1.9 0-3.4 1.5-3.4 3.4v1.7H8.6v2.8h2.2V20h2.8v-6.4h2.3l.7-2.8h-3v-1.2c0-.6.4-1.1 1-1.1z"/></svg>
                      </a>
                    ) : null}
                    {tiktok ? (
                      <a href={tiktok.url} target="_blank" rel="noopener noreferrer" aria-label="TikTok" style={{...styles.guestSocial, background: '#111111'}}>
                        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M16 2c.3 2.7 1.9 4.4 4.5 4.8v3.3a8.1 8.1 0 0 1-4.5-1.5v7.1a6.3 6.3 0 1 1-6.3-6.3c.4 0 .8 0 1.2.1V13a3 3 0 1 0 1.7 2.7V2z"/></svg>
                      </a>
                    ) : null}
                    {reviewUrl ? (
                      <a href={reviewUrl} target="_blank" rel="noopener noreferrer" aria-label="Google review" style={{...styles.guestSocial, background: '#fff', border: '1px solid #e2e8f0'}}>
                        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4c-.2 1.2-.9 2.3-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z"/><path fill="#34A853" d="M12 22c2.7 0 5-0.9 6.6-2.5l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6C4.7 19.8 8.1 22 12 22z"/><path fill="#FBBC05" d="M6.4 13.9c-.2-.6-.3-1.2-.3-1.9s.1-1.3.3-1.9V7.5H3.1C2.4 8.9 2 10.4 2 12s.4 3.1 1.1 4.5l3.3-2.6z"/><path fill="#EA4335" d="M12 6.1c1.5 0 2.8.5 3.8 1.5l2.8-2.8C16.9 3.1 14.7 2 12 2 8.1 2 4.7 4.2 3.1 7.5l3.3 2.6C7.2 7.8 9.4 6.1 12 6.1z"/></svg>
                      </a>
                    ) : null}
                  </span>
                </span>
              </div>
            )}
            <section className="lt-directory-actions" aria-label="Coming soon">
              {[
                { title: 'LT Benefits', hint: 'More perks from LoyaltyTree.', icon: <><path d="M3 8h18v4H3zM5 12v9h14v-9M12 8v13"/><path d="M12 8C5 8 5 3 8 3c2 0 4 5 4 5s2-5 4-5c3 0 3 5-4 5Z"/></> },
                { title: 'Games', hint: 'Play and discover rewards.', icon: <><rect x="3" y="6" width="18" height="12" rx="5"/><path d="M7 10v4m-2-2h4m6 0h.01m3 0h.01"/></> },
              ].map(item => (
                <div key={item.title} style={{ ...styles.guestSoon, minWidth: 0, alignItems: 'flex-start', flexDirection: 'column', justifyContent: 'flex-start', gap: 8, padding: 13, borderRadius: 15 }}>
                  <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, width: '100%' }}>
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="#0f766e" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{item.icon}</svg>
                    <span style={{ ...styles.guestSoonPill, marginLeft: 0, background: '#e7eee9', color: '#52665b', fontWeight: 750, whiteSpace: 'nowrap' }}>Coming soon</span>
                  </span>
                  <span style={styles.guestCopy}><strong style={styles.guestCardTitle}>{item.title}</strong><span style={styles.guestHint}>{item.hint}</span></span>
                </div>
              ))}
            </section>
          </section>
          <footer style={styles.guestFooter}>Powered by <strong>LoyaltyTree</strong></footer>
        </main>
      </div>
    )
  }

  if (submitted) {
    const brandColor = businessInfo?.primary_color || '#0f766e'

    return (
      <div style={styles.page}>
        <div style={styles.successShell}>
          <section style={{...styles.successHero, background:`linear-gradient(145deg, ${brandColor} 0%, #0f172a 100%)`}}>
            <div style={styles.successBadge}>MEMBERSHIP CREATED</div>
            <div style={styles.successIcon}>✓</div>
            <h1 style={styles.successTitle}>You&apos;re all set.</h1>
            <p style={styles.successSubtitle}>
              {isEmployeeMembership
                ? `Your ${businessInfo?.name || 'business'} Employee Membership is ready.`
                : isEmployeeCard
                  ? `Your ${businessInfo?.name || 'business'} Employee Card is ready.`
                  : `Your ${businessInfo?.name || 'loyalty'} card is ready to use.`}
            </p>

            <div style={styles.walletPreview}>
              <div style={styles.walletPreviewTop}>
                {businessInfo?.logo_url
                  ? <img src={businessInfo.logo_url} alt="" style={styles.walletPreviewLogo}/>
                  : <div style={styles.walletPreviewFallback}>{businessInfo?.category?.icon || '🌳'}</div>}
                <div style={styles.walletPreviewMeta}>
                  <small>{businessInfo?.category?.label || 'LOYALTYTREE'}</small>
                  <strong>{businessInfo?.name || 'Your loyalty card'}</strong>
                  <span>{businessInfo?.card_name || (businessInfo?.card_type==='hybrid' ? 'HYBRID CARD' : `${String(businessInfo?.card_type || 'stamp').toUpperCase()} CARD`)}</span>
                </div>
              </div>
              <div style={styles.walletPreviewBottom}>
                <span>{isEmployeeExperience ? 'Employee ID' : 'Member'}</span>
                <strong>{isEmployeeExperience ? form.employee_id_number : form.name}</strong>
              </div>
            </div>
          </section>

          <section style={styles.successContent}>
            {welcomeRewardIssued?.issued && (
              <div style={styles.successReward}>
                <div style={styles.successRewardIcon}>🎁</div>
                <div>
                  <div style={styles.successRewardTitle}>Welcome reward added</div>
                  <div style={styles.successRewardText}>
                    {welcomeRewardIssued.name || 'Welcome Reward'}
                    {welcomeRewardIssued.points_awarded ? ` · +${welcomeRewardIssued.points_awarded} points` : ''}
                    {welcomeRewardIssued.stamps_awarded ? ` · +${welcomeRewardIssued.stamps_awarded} stamp${welcomeRewardIssued.stamps_awarded===1?'':'s'}` : ''}
                  </div>
                </div>
              </div>
            )}

            <div style={styles.successStepLabel}>NEXT STEP</div>
            <h2 style={styles.successContentTitle}>Save your card to your phone</h2>
            <p style={styles.successContentText}>
              One tap adds your LoyaltyTree card to the wallet built into your phone. No separate app needed.
            </p>

            <button type="button" onClick={addToWallet} style={styles.primaryWalletBtn}>
              <span style={{fontSize:20}}>◫</span>
              Add to Wallet
            </button>
            {!isEmployeeExperience && <p style={{fontSize:13,lineHeight:1.6,color:'#64748b'}}>{benefitsReady ? <>Want your shared LT Points and coupons? <a href={`/benefits?business=${encodeURIComponent(businessSlug || '')}`}>Open Loyalty Tree Benefits</a> and verify your email.</> : <>Loyalty Tree Points · <a href={`/benefits?business=${encodeURIComponent(businessSlug || '')}`}>Coming soon</a>.</>} Your business loyalty card is ready to use.</p>}

            {walletChoiceOpen && (
              <div style={styles.walletChooser}>
                <div style={styles.walletChooserTitle}>Choose your wallet</div>
                <button type="button" onClick={openAppleWallet} style={{...styles.walletChoiceBtn, ...styles.appleBtn}}>
                  Apple Wallet
                </button>
                <button
                  type="button"
                  onClick={openGoogleWallet}
                  disabled={walletLoading}
                  style={{...styles.walletChoiceBtn, ...styles.googleBtn, ...(walletLoading ? styles.walletChoiceDisabled : {})}}
                >
                  {walletLoading ? 'Preparing Google Wallet…' : 'Google Wallet'}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => { window.location.href = `${API_BASE}/wallet/${customerId}` }}
              style={styles.secondaryWalletBtn}
            >
              View My Digital Card
            </button>

            <div style={styles.secureNote}>
              <span>✓</span>
              <span>Your card stays on your phone and can be shown on every visit.</span>
            </div>
            {businessCta}
          </section>
        </div>
      </div>
    )
  }

  const brandColor = businessInfo?.primary_color || '#0f766e'
  const programLabel = businessInfo?.card_type === 'hybrid'
    ? `Membership + ${businessInfo?.hybrid_loyalty_type === 'stamp' ? 'Stamps' : 'Points'}`
    : businessInfo?.card_name || `${String(businessInfo?.card_type || 'loyalty').replace('_',' ')} card`

  return (
    <div style={styles.page}>
      <div style={styles.joinShell}>
        <section style={{...styles.heroPanel, background:`linear-gradient(145deg, ${brandColor} 0%, #0f172a 100%)`}}>
          <div>
            <div style={styles.heroTopline}>
              <div style={styles.heroLogoWrap}>
                {businessInfo?.logo_url
                  ? <img src={businessInfo.logo_url} alt="" style={styles.businessLogo}/>
                  : <span style={styles.logoIcon}>{businessInfo?.category?.icon || '🌳'}</span>}
              </div>
              <div style={styles.heroTag}>POWERED BY LOYALTYTREE</div>
            </div>

            <div style={styles.heroEyebrow}>{programLabel}</div>
            <h1 style={styles.heroTitle}>
              {businessInfo?.name
                ? (isEmployeeExperience ? `${businessInfo.name} Employee Membership` : `Join ${businessInfo.name}`)
                : (isEmployeeExperience ? 'Employee Membership' : 'Join Rewards')}
            </h1>
            <p style={styles.heroSubtitle}>
              {isEmployeeMembership
                ? 'Your employee membership, available directly on your phone.'
                : isEmployeeCard
                  ? 'Your employee card, available directly on your phone.'
                  : 'Join in less than a minute, save your card to Apple Wallet or Google Wallet, and use it every visit.'}
            </p>
          </div>

          <div style={styles.heroHighlights}>
            {welcomeRewardPreview && (
              <div style={styles.heroHighlight}>
                <span style={styles.heroHighlightIcon}>🎁</span>
                <div style={styles.heroHighlightText}>
                  <strong>{welcomeRewardPreview.title}</strong>
                  <span>{welcomeRewardPreview.when}</span>
                </div>
              </div>
            )}
            {rewardSummary && (
              <div style={styles.heroHighlight}>
                <span style={styles.heroHighlightIcon}>✦</span>
                <div style={styles.heroHighlightText}>
                  <strong>{rewardSummary.title}</strong>
                  <span>{rewardSummary.requirement}</span>
                </div>
              </div>
            )}
            {earningRule && (
              <div style={styles.heroHighlight}>
                <span style={styles.heroHighlightIcon}>↗</span>
                <div style={styles.heroHighlightText}>
                  <strong>Earn every visit</strong>
                  <span>{earningRule}</span>
                </div>
              </div>
            )}
            {!welcomeRewardPreview && !rewardSummary && !earningRule && (
              <div style={styles.heroHighlight}>
                <span style={styles.heroHighlightIcon}>◫</span>
                <div style={styles.heroHighlightText}>
                  <strong>No app download</strong>
                  <span>Your membership lives in the wallet already on your phone.</span>
                </div>
              </div>
            )}
          </div>

          {pointsNotes && (
            <div style={styles.pointsNotesCard}>
              <div style={styles.pointsNotesTitle}>Points mechanics</div>
              <div style={styles.pointsNotesText}>{pointsNotes}</div>
            </div>
          )}

          {hybridMembership && (
            <div style={styles.membershipStrip}>
              <div style={styles.membershipStripLabel}>{hybridMembership.name}</div>
              <div style={styles.membershipStripValue}>
                {hybridMembership.price > 0
                  ? `₱${hybridMembership.price.toLocaleString()} / ${hybridMembership.duration} days`
                  : `${hybridMembership.duration}-day membership`}
              </div>
              <div style={styles.membershipStripText}>
                {hybridMembership.enrollment === 'automatic'
                  ? 'Membership activates automatically when you join.'
                  : 'Join now. The business activates membership access after approval or payment.'}
              </div>
            </div>
          )}

          <div style={styles.heroFooter}>
            <span>Apple Wallet</span>
            <span style={styles.heroFooterDot}>•</span>
            <span>Google Wallet</span>
            <span style={styles.heroFooterDot}>•</span>
            <span>No app required</span>
          </div>
        </section>

        <section style={styles.formPanel}>
          <div style={styles.formHeader}>
            <div style={styles.stepPill}>1-MINUTE SIGN UP</div>
            <h2 style={styles.formTitle}>{isEmployeeExperience ? 'Enter your employee details' : 'Create your digital loyalty card'}</h2>
            <p style={styles.formSubtitle}>
              Required fields are kept to a minimum. Optional details help the business personalize your rewards.
            </p>
          </div>

          <form onSubmit={handleSubmit} style={styles.form}>
            <div style={styles.fieldGrid}>
              <div style={styles.inputGroup}>
                <label style={styles.label}>Full name</label>
                <input
                  placeholder="Your full name"
                  value={form.name}
                  onChange={e => setForm({...form, name: e.target.value})}
                  style={styles.input}
                  required
                />
              </div>

              <div style={styles.inputGroup}>
                <label style={styles.label}>{isEmployeeExperience ? 'Mobile number' : 'Phone number'}</label>
                <input
                  placeholder="+63 9XX XXX XXXX"
                  value={form.phone}
                  onChange={e => setForm({...form, phone: e.target.value})}
                  style={styles.input}
                  inputMode="tel"
                  required
                />
              </div>

              {isEmployeeExperience && (
                <div style={styles.inputGroup}>
                  <label style={styles.label}>Employee ID</label>
                  <input
                    placeholder="e.g. ANG-00124"
                    value={form.employee_id_number}
                    onChange={e => setForm({...form, employee_id_number: e.target.value})}
                    style={styles.input}
                    required
                  />
                </div>
              )}

              <div style={styles.inputGroup}>
                <label style={styles.label}>Email</label>
                <input
                  placeholder="you@email.com"
                  value={form.email}
                  onChange={e => setForm({...form, email: e.target.value})}
                  style={styles.input}
                  type="email"
                  autoComplete="email"
                  maxLength={320}
                  required
                />
                {benefitsEmailRequired && <div style={{fontSize:12,color:'#64748b',marginTop:6,lineHeight:1.5}}>For Loyalty Tree Points: use the same email across participating businesses. Verify once by email code to connect your eligible cards and shared balance.</div>}
              </div>

              <div style={styles.inputGroup}>
                <label style={styles.label}>Birthday</label>
                <div style={{display:'grid',gridTemplateColumns:'minmax(0,1.4fr) minmax(0,1fr)',gap:10}}>
                  <select
                    value={form.birthday_month}
                    onChange={e => {
                      const month = e.target.value
                      const maxDay = birthdayDayCount(month)
                      const currentDay = Number(form.birthday_day || 0)
                      setForm({
                        ...form,
                        birthday_month: month,
                        birthday_day: currentDay > maxDay ? '' : form.birthday_day,
                      })
                    }}
                    style={styles.input}
                    required
                  >
                    <option value="">Month</option>
                    {BIRTHDAY_MONTHS.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                  <select
                    value={form.birthday_day}
                    onChange={e => setForm({...form, birthday_day: e.target.value})}
                    style={styles.input}
                    required
                    disabled={!form.birthday_month}
                  >
                    <option value="">Day</option>
                    {Array.from({length: birthdayDayCount(form.birthday_month)}, (_, i) => i + 1).map(day => (
                      <option key={day} value={String(day)}>{day}</option>
                    ))}
                  </select>
                </div>
                <div style={{fontSize:11,color:'#64748b',marginTop:6}}>
                  Month and day only. Birth year is not collected.
                </div>
              </div>

              {!isEmployeeExperience && (
                <div style={styles.inputGroup}>
                  <label style={styles.label}>Age bracket <span style={styles.optional}>optional</span></label>
                  <select
                    value={form.age_bracket}
                    onChange={e => setForm({...form, age_bracket: e.target.value})}
                    style={styles.input}
                  >
                    <option value="">Select age bracket</option>
                    <option value="under_18">Under 18</option>
                    <option value="18_24">18–24</option>
                    <option value="25_34">25–34</option>
                    <option value="35_44">35–44</option>
                    <option value="45_54">45–54</option>
                    <option value="55_64">55–64</option>
                    <option value="65_plus">65+</option>
                  </select>
                  <div style={{fontSize:11,color:'#64748b',marginTop:6}}>
                    Exact age is not collected.
                  </div>
                </div>
              )}

              {!isEmployeeExperience && (
                <div style={styles.inputGroup}>
                  <label style={styles.label}>Occupation <span style={styles.optional}>optional</span></label>
                  <select
                    value={form.occupation}
                    onChange={e => setForm({...form, occupation: e.target.value})}
                    style={styles.input}
                  >
                    <option value="">Select one</option>
                    <option value="working">Working</option>
                    <option value="business_owner">Business Owner</option>
                    <option value="unemployed">Unemployed</option>
                  </select>
                </div>
              )}

              {!isEmployeeExperience && (
                <div style={styles.inputGroup}>
                  <label style={styles.label}>Gender <span style={styles.optional}>optional</span></label>
                  <select
                    value={form.gender}
                    onChange={e => setForm({...form, gender: e.target.value})}
                    style={styles.input}
                  >
                    <option value="">Select one</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="rather_not_say">I’d rather not say</option>
                  </select>
                </div>
              )}

              {isEmployeeExperience && (
                <>
                  <div style={styles.inputGroup}>
                    <label style={styles.label}>
                      Position {!isEmployeeMembership && <span style={styles.optional}>optional</span>}
                    </label>
                    <select
                      value={form.employee_position}
                      onChange={e => setForm({...form, employee_position: e.target.value})}
                      style={styles.input}
                      required={isEmployeeMembership}
                    >
                      <option value="">Select position</option>
                      {EMPLOYEE_POSITION_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
                    </select>
                  </div>
                  <div style={styles.inputGroup}>
                    <label style={styles.label}>Start date <span style={styles.optional}>optional</span></label>
                    <input
                      value={form.employee_start_date}
                      onChange={e => setForm({...form, employee_start_date: e.target.value})}
                      style={styles.input}
                      type="date"
                    />
                  </div>
                </>
              )}

              {!isEmployeeExperience && (
                <div style={{...styles.inputGroup, ...styles.fullWidth}}>
                  <label style={styles.label}>Address <span style={styles.optional}>optional</span></label>
                  <input
                    placeholder="City / municipality"
                    value={form.address}
                    onChange={e => setForm({...form, address: e.target.value})}
                    style={styles.input}
                  />
                </div>
              )}
            </div>

            {customerAgreement && (
              <div style={styles.agreementCard}>
                <div style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'flex-start'}}>
                  <div>
                    <div style={styles.agreementEyebrow}>CUSTOMER AGREEMENT · VERSION {customerAgreement.version_number || 1}</div>
                    <div style={styles.agreementTitle}>{customerAgreement.title || 'Customer Terms & Conditions'}</div>
                  </div>
                  <button type="button" onClick={()=>setAgreementOpen(v=>!v)} style={styles.agreementViewBtn}>
                    {agreementOpen ? 'Hide terms' : 'View terms'}
                  </button>
                </div>

                {agreementOpen && (
                  <div style={styles.agreementBody}>{customerAgreement.body || ''}</div>
                )}

                <label style={{...styles.consentCard,marginTop:12,background:'#fff'}}>
                  <input
                    type="checkbox"
                    checked={agreementAccepted}
                    onChange={e => setAgreementAccepted(e.target.checked)}
                    style={styles.consentCheckbox}
                  />
                  <span>
                    <strong style={styles.consentTitle}>Customer Terms & Conditions</strong>
                    <span style={styles.consentText}>{customerAgreement.acknowledgment_text || 'I have read and agree to these terms.'}</span>
                  </span>
                </label>

                {agreementRequiresSignature && (
                  <div style={{marginTop:13}}>
                    <div style={{fontSize:12,fontWeight:800,color:'#334155',marginBottom:7}}>Customer signature</div>
                    <SignaturePad value={agreementSignature} onChange={setAgreementSignature} color={brandColor} />
                    <div style={{fontSize:10.5,color:'#64748b',lineHeight:1.5,marginTop:6}}>Your signature is stored with the exact published version of these terms as the business&apos;s acceptance record.</div>
                  </div>
                )}
              </div>
            )}

            <label style={styles.consentCard}>
              <input
                type="checkbox"
                checked={privacyConsent}
                onChange={e => setPrivacyConsent(e.target.checked)}
                style={styles.consentCheckbox}
              />
              <span>
                <strong style={styles.consentTitle}>Privacy & membership consent</strong>
                <span style={styles.consentText}>
                  By joining, you agree that the information you provide may be collected and used by this business and LoyaltyTree to create and manage your digital loyalty membership, provide rewards and membership services, send necessary membership updates, and produce privacy-protected aggregate customer analytics. This membership acknowledgement is not consent to optional promotional messages. The business must establish the required separate notice, lawful basis and consent where required before sending promotions.
                </span>
                <span style={{...styles.consentText, marginTop:5}}>
                  Your information will be handled in accordance with applicable privacy requirements. You may request access, correction, or deletion of your personal information, subject to applicable legal and operational requirements.
                </span>
                <span style={{...styles.consentText, marginTop:5, color:'#334155', fontWeight:700}}>
                  I have read and agree to the Privacy & Membership Consent, and I confirm that the information I provided is accurate.
                </span>
              </span>
            </label>

            {error && <div style={styles.error}>{error}</div>}

            <button
              type="submit"
              disabled={loading || !privacyConsent || !agreementComplete}
              style={{
                ...styles.button,
                background: `linear-gradient(135deg, ${brandColor}, #0f172a)`,
                ...(loading || !privacyConsent || !agreementComplete ? styles.buttonDisabled : {}),
              }}
            >
              <span>{loading ? 'Creating your card…' : (isEmployeeMembership ? 'Get My Employee Membership' : isEmployeeCard ? 'Get My Employee Card' : 'Create My Loyalty Card')}</span>
              {!loading && <span style={{fontSize:18}}>→</span>}
            </button>
          </form>

          <div style={styles.formFooter}>
            <span style={styles.formFooterShield}>✓</span>
            <span>
              Secure signup · No app download · Add to Wallet after joining<br/>
              LoyaltyTree helps the business manage your loyalty membership and digital card.
            </span>
          </div>
          {businessCta}
        </section>
      </div>
    </div>
  )
}

const styles = {
  page: {
    minHeight: '100vh',
    background: '#f4f7f8',
    padding: 'clamp(12px, 3vw, 32px)',
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    color: '#0f172a',
    boxSizing: 'border-box',
  },
  guestPage: {
    minHeight: '100vh', boxSizing: 'border-box', background: '#f8fcfa', color: '#475569', overflowX: 'hidden',
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    backgroundImage: 'radial-gradient(at 10% 0%, rgba(221,247,234,.7) 0, transparent 42%)',
  },
  guestMain: { width: '100%', maxWidth: 440, margin: '0 auto', padding: '22px 20px 32px', boxSizing: 'border-box' },
  guestBrand: { display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0 14px' },
  guestWord: { fontWeight: 900, letterSpacing: '-0.04em', color: '#0f172a', fontSize: 20 },
  guestEyebrow: { margin: 0, fontSize: 10, fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', color: '#0f766e' },
  guestIdentity: { display: 'flex', alignItems: 'center', gap: 14, margin: '4px 0 18px', width: '100%', minWidth: 0 },
  guestLogo: { width: 72, height: 72, borderRadius: 22, objectFit: 'cover', border: '1px solid rgba(123,202,167,.7)', background: '#ddf7ea', flexShrink: 0 },
  guestMark: { width: 72, height: 72, borderRadius: 22, display: 'grid', placeItems: 'center', background: '#ddf7ea', border: '1px solid rgba(123,202,167,.7)', color: '#0f766e', fontWeight: 800, fontSize: 28, flexShrink: 0 },
  guestName: { margin: 0, fontSize: 26, fontWeight: 900, letterSpacing: '-0.04em', color: '#0f172a', lineHeight: 1.05, overflowWrap: 'anywhere' },
  guestPlace: { margin: '2px 0 0', fontSize: 11, fontWeight: 600, color: '#64748b' },
  guestRule: { height: 4, margin: '12px 0 16px', borderRadius: 99, background: 'linear-gradient(90deg, #0f766e, #7bcaa7, transparent)', opacity: .5 },
  guestBanner: { position: 'relative', width: '100%', maxWidth: '100%', boxSizing: 'border-box', height: 168, margin: '0 0 16px', borderRadius: 18, overflow: 'hidden', border: '1px solid rgba(123,202,167,.45)' },
  guestBannerEmpty: { background: 'linear-gradient(135deg, #073f36, #0f766e 55%, #0d9488)' },
  guestCover: { width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center', display: 'block' },
  guestShade: { position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(7,63,54,.12), rgba(7,63,54,.72))' },
  guestBannerName: { position: 'absolute', left: 16, right: 16, bottom: 14, margin: 0, color: '#fff', fontSize: 22, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.15 },
  guestCards: { display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 },
  guestCopy: { flex: '1 1 auto', minWidth: 0 },
  guestJoin: {
    width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, textAlign: 'left',
    borderRadius: 18, padding: '15px 16px', cursor: 'pointer', fontFamily: 'inherit',
    background: '#ddf7ea', border: '1px solid rgba(15,118,110,.28)',
  },
  guestWelcome: {
    width: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, textAlign: 'left',
    borderRadius: 18, padding: '15px 16px', background: '#ddf7ea', border: '1px solid rgba(15,118,110,.28)',
  },
  guestWelcomeCount: { display: 'block', marginTop: 8, fontSize: 15, fontWeight: 800, color: '#073f36' },
  guestBarTrack: { display: 'block', width: '100%', height: 8, marginTop: 6, borderRadius: 99, background: 'rgba(15,118,110,.15)', overflow: 'hidden' },
  guestBarFill: { display: 'block', height: '100%', borderRadius: 99, background: '#0f766e' },
  connectRow: { display:'flex', alignItems:'center', justifyContent:'space-between', gap:10, padding:'12px 14px', border:'1px solid rgba(15,118,110,.25)', borderRadius:18, background:'#e7f5ef' },
  connectTitle: {display:'block',fontSize:15,fontWeight:800,color:'#0f172a',letterSpacing:'-.02em'},
  connectHint: {display:'block',margin:'3px 0 0',fontSize:12,lineHeight:1.45,color:'#475569'},
  connectButton: {border:0,borderRadius:99,background:'#075e50',color:'#fff',fontSize:13,fontWeight:800,padding:'10px 14px',whiteSpace:'nowrap',cursor:'pointer',flexShrink:0},
  connectForm: {display:'grid',gap:10,padding:16,border:'1px solid rgba(15,118,110,.25)',borderRadius:18,background:'#f0faf5'},
  connectHeader: {display:'flex',alignItems:'center',justifyContent:'space-between',gap:10},
  connectClose: {background:'none',border:0,color:'#475569',fontSize:24,cursor:'pointer',lineHeight:1},
  connectFields: {display:'grid',gap:10},
  connectLabel: {display:'grid',gap:6,color:'#0f172a',fontSize:13,fontWeight:700},
  connectInput: {width:'100%',boxSizing:'border-box',border:'1px solid #bfd8cf',borderRadius:10,background:'#fff',color:'#0f172a',padding:'12px',fontSize:16},
  connectPrimary: {border:0,borderRadius:10,background:'#075e50',color:'#fff',padding:12,fontSize:14,fontWeight:800,cursor:'pointer'},
  connectActions: {display:'flex',justifyContent:'space-between',gap:8},
  connectTextButton: {background:'none',border:0,color:'#0f766e',fontSize:12,fontWeight:700,cursor:'pointer',padding:0},
  guestWelcomeBtn: { display: 'inline-block', marginTop: 12, padding: '10px 16px', borderRadius: 12, background: '#0f766e', color: '#fff', fontSize: 13, fontWeight: 800, textDecoration: 'none' },
  guestNotYou: { marginTop: 10, padding: 0, border: 0, background: 'none', color: '#475569', fontSize: 12, textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' },
  guestCard: {
    width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, textDecoration: 'none', color: 'inherit',
    borderRadius: 18, padding: '15px 16px', background: '#fff', border: '1px solid rgba(123,202,167,.5)',
  },
  guestSoon: {
    width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14,
    borderRadius: 18, padding: '15px 16px', background: '#fff', border: '1px solid rgba(123,202,167,.35)',
  },
  guestKicker: { display: 'block', fontSize: 10, fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', color: '#0f766e' },
  guestKickerMuted: { display: 'block', fontSize: 10, fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', color: '#64748b' },
  guestPill: { marginLeft: 8, padding: '2px 8px', borderRadius: 99, background: '#0f766e', color: '#fff', letterSpacing: 0, fontSize: 9 },
  guestSoonPill: { marginLeft: 8, padding: '2px 8px', borderRadius: 99, background: '#fdb601', color: '#0f172a', letterSpacing: 0, fontSize: 9 },
  guestJoinTitle: { display: 'block', marginTop: 4, fontSize: 20, fontWeight: 900, letterSpacing: '-0.04em', color: '#0f172a' },
  guestCardTitle: { display: 'block', marginTop: 4, fontSize: 16, fontWeight: 900, letterSpacing: '-0.03em', color: '#0f172a' },
  guestHint: { display: 'block', marginTop: 4, fontSize: 12, fontWeight: 400, color: '#475569' },
  guestLinks: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  guestSocialRow: { display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  guestSocial: { width: 42, height: 42, borderRadius: 14, display: 'grid', placeItems: 'center', textDecoration: 'none', flexShrink: 0 },
  guestJoinArrow: { width: 28, height: 28, borderRadius: 99, border: '1px solid rgba(15,118,110,.35)', color: '#0f766e', background: 'rgba(255,255,255,.7)', display: 'grid', placeItems: 'center', flexShrink: 0 },
  guestArrow: { width: 28, height: 28, borderRadius: 99, border: '1px solid #e2e8f0', color: '#64748b', background: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 },
  guestFooter: { width: '100%', boxSizing: 'border-box', marginTop: 18, background: '#073f36', color: '#fff', textAlign: 'center', borderRadius: 12, padding: '10px 12px', fontSize: 9, letterSpacing: '.08em', fontWeight: 600, textTransform: 'uppercase' },
  qrPage: {
    minHeight: '100vh', background: '#073f36', color: '#fff', boxSizing: 'border-box',
    padding: '28px 22px 36px', fontFamily: 'Inter, Arial, sans-serif',
  },
  qrMain: { maxWidth: 440, margin: '0 auto', paddingTop: '7vh' },
  qrEyebrow: { color: '#d7b578', fontSize: 11, fontWeight: 750, letterSpacing: '2.4px', textTransform: 'uppercase' },
  qrTitle: { margin: '16px 0 8px', color: '#fff', fontSize: 'clamp(40px, 10vw, 52px)', lineHeight: 1.05, letterSpacing: '-2px', fontWeight: 750 },
  qrHint: { margin: '0 0 28px', color: '#d5e2db', fontSize: 16 },
  qrBenefits: {
    display: 'flex', flexDirection: 'column', gap: 22, textAlign: 'left', textDecoration: 'none', color: '#fff',
    border: '1px solid #d7b578', borderRadius: 16, background: '#0c4a40', padding: '18px 18px 16px', marginBottom: 14,
  },
  qrLabel: { color: '#d7b578', fontSize: 11, fontWeight: 750, letterSpacing: '1.6px', textTransform: 'uppercase' },
  qrLabelDark: { color: '#8b7047', fontSize: 11, fontWeight: 750, letterSpacing: '1.6px', textTransform: 'uppercase' },
  qrCardRow: { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  qrCardTitle: { fontSize: 22, fontWeight: 650, letterSpacing: '-.4px', lineHeight: 1.2 },
  qrSoon: { flexShrink: 0, background: '#d7b578', color: '#073f36', borderRadius: 999, fontSize: 12, fontWeight: 700, padding: '7px 12px' },
  qrArrowLight: { color: '#d7b578', fontSize: 22, lineHeight: 1 },
  qrJoin: {
    width: '100%', display: 'flex', flexDirection: 'column', gap: 22, textAlign: 'left', cursor: 'pointer',
    border: 'none', borderRadius: 16, background: '#f8f6ef', color: '#102d28', padding: '18px 18px 20px', fontFamily: 'inherit',
  },
  qrJoinTitle: { fontSize: 22, fontWeight: 700, letterSpacing: '-.4px', lineHeight: 1.2 },
  qrArrow: { color: '#073f36', fontSize: 22, lineHeight: 1 },
  qrFoot: { margin: '34px 0 0', textAlign: 'center', color: '#d7b578', fontSize: 13 },
  joinShell: {
    width: '100%',
    maxWidth: 1080,
    margin: '0 auto',
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))',
    background: '#ffffff',
    border: '1px solid #e6ecef',
    borderRadius: 28,
    overflow: 'hidden',
    boxShadow: '0 24px 70px rgba(15, 23, 42, 0.10)',
  },
  heroPanel: {
    color: '#ffffff',
    padding: 'clamp(28px, 5vw, 54px)',
    minHeight: 560,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    position: 'relative',
    overflow: 'hidden',
  },
  heroTopline: {display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,marginBottom:46},
  heroLogoWrap: {
    width:58,height:58,borderRadius:18,display:'flex',alignItems:'center',justifyContent:'center',
    overflow:'hidden',background:'rgba(255,255,255,.14)',border:'1px solid rgba(255,255,255,.18)',
    boxShadow:'0 10px 30px rgba(0,0,0,.16)',
  },
  businessLogo:{width:'100%',height:'100%',objectFit:'cover'},
  logoIcon:{fontSize:30},
  heroTag:{fontSize:10,fontWeight:850,letterSpacing:'1.5px',opacity:.72,textAlign:'right'},
  heroEyebrow:{
    display:'inline-flex',width:'fit-content',padding:'7px 10px',borderRadius:999,
    background:'rgba(255,255,255,.12)',border:'1px solid rgba(255,255,255,.16)',
    fontSize:11,fontWeight:800,letterSpacing:'.5px',textTransform:'uppercase',marginBottom:16,
  },
  heroTitle:{
    fontSize:'clamp(32px, 5vw, 52px)',lineHeight:1.02,letterSpacing:'-2px',
    margin:'0 0 18px',maxWidth:520,
  },
  heroSubtitle:{fontSize:15,lineHeight:1.75,color:'rgba(255,255,255,.78)',maxWidth:500,margin:0},
  heroHighlights:{display:'grid',gap:10,marginTop:36},
  pointsNotesCard:{
    marginTop:14,padding:'13px 14px',borderRadius:16,
    background:'rgba(255,255,255,.10)',border:'1px solid rgba(255,255,255,.12)',
  },
  pointsNotesTitle:{fontSize:11,fontWeight:850,letterSpacing:'.35px',textTransform:'uppercase',color:'rgba(255,255,255,.86)',marginBottom:6},
  pointsNotesText:{fontSize:12,lineHeight:1.6,color:'rgba(255,255,255,.74)',whiteSpace:'pre-wrap'},
  heroHighlight:{
    display:'flex',alignItems:'flex-start',gap:12,padding:'13px 14px',borderRadius:16,
    background:'rgba(255,255,255,.10)',border:'1px solid rgba(255,255,255,.12)',
    backdropFilter:'blur(8px)',
  },
  heroHighlightIcon:{
    width:30,height:30,borderRadius:10,background:'rgba(255,255,255,.14)',
    display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,
  },
  heroHighlightText:{display:'flex',flexDirection:'column',gap:3,fontSize:12,lineHeight:1.45,color:'rgba(255,255,255,.74)'},
  membershipStrip:{
    marginTop:14,borderRadius:16,padding:'14px 15px',background:'rgba(255,255,255,.10)',
    border:'1px solid rgba(255,255,255,.12)',
  },
  membershipStripLabel:{fontSize:12,fontWeight:800,opacity:.75,textTransform:'uppercase',letterSpacing:'.5px'},
  membershipStripValue:{fontSize:17,fontWeight:850,marginTop:4},
  membershipStripText:{fontSize:12,lineHeight:1.55,opacity:.74,marginTop:5},
  heroFooter:{
    display:'flex',alignItems:'center',flexWrap:'wrap',gap:8,marginTop:34,
    fontSize:11,fontWeight:750,color:'rgba(255,255,255,.62)',
  },
  heroFooterDot:{opacity:.45},

  formPanel:{padding:'clamp(26px, 5vw, 54px)',background:'#ffffff',alignSelf:'stretch'},
  benefitsSoon:{border:'1px solid #e2e8f0',borderRadius:14,padding:'14px 16px',background:'#f8fafc'},
  benefitsSoonTop:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,color:'#0f172a',fontSize:14},
  benefitsSoonBadge:{flexShrink:0,fontSize:10,fontWeight:850,letterSpacing:'.08em',textTransform:'uppercase',color:'#0f766e',background:'#ecfdf5',borderRadius:999,padding:'4px 8px'},
  benefitsSoonText:{margin:'6px 0 0',fontSize:12,lineHeight:1.5,color:'#64748b'},
  formHeader:{marginBottom:26},
  stepPill:{color:'#64748b',fontSize:10,fontWeight:850,letterSpacing:'1.35px',marginBottom:11},
  formTitle:{
    margin:'0 0 9px',fontSize:'clamp(24px, 3.2vw, 32px)',lineHeight:1.12,
    letterSpacing:'-.9px',color:'#0f172a',
  },
  formSubtitle:{margin:0,color:'#64748b',fontSize:13,lineHeight:1.65},
  form:{display:'flex',flexDirection:'column',gap:18},
  fieldGrid:{
    display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 190px), 1fr))',gap:14,
  },
  fullWidth:{gridColumn:'1 / -1'},
  inputGroup:{display:'flex',flexDirection:'column',gap:7},
  label:{fontSize:12,fontWeight:750,color:'#334155'},
  optional:{color:'#94a3b8',fontWeight:550,marginLeft:4},
  input:{
    width:'100%',boxSizing:'border-box',padding:'13px 14px',borderRadius:12,
    border:'1px solid #dfe7eb',background:'#fbfcfd',fontSize:14,color:'#0f172a',
    outline:'none',fontFamily:'inherit',minHeight:47,
  },
  agreementCard:{
    padding:'15px',border:'1px solid #ddd6fe',background:'#faf8ff',borderRadius:16,
  },
  agreementEyebrow:{fontSize:9.5,fontWeight:900,letterSpacing:'1px',color:'#7c3aed',marginBottom:5},
  agreementTitle:{fontSize:14,fontWeight:850,color:'#0f172a'},
  agreementViewBtn:{border:'1px solid #c4b5fd',background:'#fff',color:'#6d28d9',borderRadius:9,padding:'7px 9px',fontSize:10.5,fontWeight:800,cursor:'pointer',flexShrink:0},
  agreementBody:{marginTop:12,maxHeight:220,overflow:'auto',whiteSpace:'pre-wrap',padding:'12px 13px',border:'1px solid #e2e8f0',borderRadius:11,background:'#fff',fontSize:11.5,lineHeight:1.65,color:'#475569'},
  consentCard:{
    display:'flex',alignItems:'flex-start',gap:11,padding:'14px 15px',
    border:'1px solid #e2e8f0',background:'#f8fafc',borderRadius:14,cursor:'pointer',
  },
  consentCheckbox:{marginTop:2,width:17,height:17,accentColor:'#0f766e',flexShrink:0},
  consentTitle:{display:'block',fontSize:12,color:'#0f172a',marginBottom:4},
  consentText:{display:'block',color:'#64748b',fontSize:11,lineHeight:1.55,fontWeight:500},
  button:{
    width:'100%',minHeight:52,border:'none',borderRadius:14,color:'#fff',
    fontSize:14,fontWeight:850,cursor:'pointer',display:'flex',alignItems:'center',
    justifyContent:'space-between',gap:12,padding:'0 18px',
    boxShadow:'0 12px 24px rgba(15,23,42,.14)',
  },
  buttonDisabled:{opacity:.48,cursor:'not-allowed',boxShadow:'none'},
  error:{
    padding:'12px 14px',background:'#fff1f2',border:'1px solid #fecdd3',
    color:'#be123c',borderRadius:12,fontSize:12,lineHeight:1.5,
  },
  formFooter:{
    marginTop:18,display:'flex',alignItems:'center',justifyContent:'center',gap:7,
    color:'#94a3b8',fontSize:10,textAlign:'center',lineHeight:1.45,
  },
  formFooterShield:{color:'#0f766e',fontWeight:900},

  successShell:{
    width:'100%',maxWidth:900,margin:'0 auto',display:'grid',
    gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 330px), 1fr))',
    background:'#fff',borderRadius:28,overflow:'hidden',border:'1px solid #e6ecef',
    boxShadow:'0 24px 70px rgba(15, 23, 42, 0.10)',
  },
  successHero:{padding:'clamp(28px, 5vw, 50px)',color:'#fff',display:'flex',flexDirection:'column',justifyContent:'center'},
  successBadge:{fontSize:10,fontWeight:850,letterSpacing:'1.4px',opacity:.7,marginBottom:22},
  successIcon:{
    width:52,height:52,borderRadius:17,display:'flex',alignItems:'center',justifyContent:'center',
    background:'rgba(255,255,255,.15)',border:'1px solid rgba(255,255,255,.18)',
    fontSize:25,fontWeight:900,marginBottom:20,
  },
  successTitle:{margin:'0 0 8px',fontSize:'clamp(31px, 5vw, 46px)',lineHeight:1,letterSpacing:'-1.5px'},
  successSubtitle:{margin:'0 0 28px',color:'rgba(255,255,255,.74)',fontSize:14,lineHeight:1.65},
  walletPreview:{
    borderRadius:19,padding:18,minHeight:165,background:'rgba(255,255,255,.12)',
    border:'1px solid rgba(255,255,255,.16)',display:'flex',flexDirection:'column',
    justifyContent:'space-between',boxShadow:'0 18px 40px rgba(0,0,0,.16)',
  },
  walletPreviewTop:{display:'flex',alignItems:'flex-start',gap:12},
  walletPreviewLogo:{width:44,height:44,borderRadius:13,objectFit:'cover',background:'#fff'},
  walletPreviewFallback:{
    width:44,height:44,borderRadius:13,background:'rgba(255,255,255,.15)',
    display:'flex',alignItems:'center',justifyContent:'center',fontSize:22,
  },
  walletPreviewMeta:{display:'flex',flexDirection:'column',gap:2},
  walletPreviewBottom:{display:'flex',flexDirection:'column',gap:2,marginTop:28},
  successContent:{padding:'clamp(28px, 5vw, 50px)',display:'flex',flexDirection:'column',justifyContent:'center'},
  successReward:{
    display:'flex',gap:11,alignItems:'center',padding:'12px 13px',borderRadius:14,
    border:'1px solid #bbf7d0',background:'#f0fdf4',marginBottom:22,
  },
  successRewardIcon:{fontSize:22},
  successRewardTitle:{fontSize:12,fontWeight:850,color:'#166534'},
  successRewardText:{fontSize:11,color:'#15803d',marginTop:2},
  successStepLabel:{fontSize:10,fontWeight:850,letterSpacing:'1.4px',color:'#94a3b8',marginBottom:9},
  successContentTitle:{margin:'0 0 9px',fontSize:27,letterSpacing:'-.7px',color:'#0f172a'},
  successContentText:{margin:'0 0 24px',color:'#64748b',fontSize:13,lineHeight:1.65},
  primaryWalletBtn:{
    width:'100%',minHeight:52,border:'none',borderRadius:14,background:'#111827',
    color:'#fff',fontSize:14,fontWeight:850,cursor:'pointer',display:'flex',
    alignItems:'center',justifyContent:'center',gap:9,
  },
  secondaryWalletBtn:{
    width:'100%',minHeight:48,border:'1px solid #dfe7eb',borderRadius:13,
    background:'#fff',color:'#334155',fontSize:13,fontWeight:800,cursor:'pointer',marginTop:10,
  },
  walletChooser:{marginTop:10,padding:12,border:'1px solid #e2e8f0',borderRadius:13,background:'#f8fafc'},
  walletChooserTitle:{fontSize:11,fontWeight:800,color:'#64748b',marginBottom:8},
  walletChoiceBtn:{
    display:'block',width:'100%',border:'none',borderRadius:10,padding:'12px 14px',
    color:'#fff',fontSize:13,fontWeight:800,cursor:'pointer',marginTop:7,
  },
  appleBtn:{background:'#000000'},
  googleBtn:{background:'#4285f4'},
  walletChoiceDisabled:{opacity:.55,cursor:'not-allowed'},
  businessCta:{marginTop:14,textAlign:'center',fontSize:12,color:'#94a3b8',lineHeight:1.5},
  businessCtaLink:{color:'#0f766e',fontWeight:800,textDecoration:'none'},
  secureNote:{display:'flex',alignItems:'flex-start',gap:7,marginTop:18,color:'#94a3b8',fontSize:10,lineHeight:1.5},
}

export default CustomerJoin
