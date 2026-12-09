import StaffNotices from './StaffNotices'
import React, { useState, useEffect, useRef, useCallback } from 'react'
import { Html5QrcodeScanner } from 'html5-qrcode'
import { useLocation, useNavigate } from 'react-router-dom'
import BenefitsCashier from './BenefitsCashier'
import MenuDailyServings from './MenuDailyServings'
import './menu-daily-servings.css'
import { validBenefitCoupons } from './benefitsManagementModel'
import { cashierActsAsOwner, cashierAttemptKey, cashierBillAmount, cashierNewAttemptKey, cashierStampBill } from './cashierBenefitsModel'

// Only shows the raw scan/debug panel in local dev - never in a production
// build, since it prints internal API paths and response codes on-screen.
const DEBUG = import.meta.env.DEV
const CASHIER_BUILD = 'COMPOSITE-V19-EMPLOYEE-CARD'
const BUSINESS_ICONS={spa:'🌿',salon:'✂️',fitness:'🏋️',restaurant:'🍽️',coffee:'☕',retail:'🛍️',clinic:'🩺',laundry:'🧺',gas_station:'⛽',car_wash:'🚿',pharmacy:'💊',bakery:'🥐',hotel:'🏨',other:'🏪',car_lending:'🚗',cockpit:'🏆'}

// Accept both the new direct Cashier URL and older Gift Card QR formats so
// existing Wallet passes keep working during migration.
function vipTierPerks(tier) {
  if (!tier) return []
  const out = []
  const seen = new Set()
  const add = (value) => {
    const text = String(value || '').trim()
    if (!text) return
    const key = text.replace(/\s+/g, ' ').toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(text)
  }
  const discount = Number(tier.discount_percent || 0)
  if (discount > 0) add(`${Number.isInteger(discount) ? discount : Number(discount.toFixed(2))}% discount`)
  ;(tier.benefits || []).forEach(value => {
    const text = String(value || '').trim()
    const match = text.match(/^(\d+(?:\.\d+)?)\s*%\s*(?:discount|off)$/i)
    if (match && discount > 0 && Math.abs(Number(match[1]) - discount) < 0.000001) return
    add(text)
  })
  return out
}

function formatBirthdayMonthDay(customer) {
  let month = Number(customer?.birthday_month || 0)
  let day = Number(customer?.birthday_day || 0)

  // Legacy customers may still have a YYYY-MM-DD birthday value. Display only
  // month/day so the cashier UI never exposes the birth year.
  if ((!month || !day) && customer?.birthday) {
    const match = String(customer.birthday).match(/^\d{4}-(\d{2})-(\d{2})/)
    if (match) {
      month = Number(match[1])
      day = Number(match[2])
    }
  }

  if (!month || !day) return '—'
  try {
    return new Intl.DateTimeFormat('en-PH', {
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(2000, month - 1, day)))
  } catch (_) {
    return `${month}/${day}`
  }
}

function giftIdentifierFromScan(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const legacyToken = raw.match(/^LTGC:(gc_[A-Z0-9_-]+)$/i)
  if (legacyToken) return legacyToken[1]
  const legacyPath = raw.match(/\/gift(?:-scan)?\/([^/?#]+)/i)
  if (legacyPath) return legacyPath[1]
  if (/^GC-[A-Z0-9-]+$/i.test(raw)) return raw
  try {
    const url = new URL(raw)
    const queuedGift = String(url.searchParams.get('gift') || '').trim()
    if (queuedGift) return queuedGift
  } catch (_) {}
  return ''
}

function CashierApp({ API_BASE }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [showDailyStock, setShowDailyStock] = useState(false)
  // When the owner taps "Scan Leaf" from their own dashboard, we're handed
  // their business slug and name via router state - they've already
  // authenticated as the business owner, so there's no reason to make them
  // fill out a separate cashier PIN login screen too.
  const ownerState = location.state?.ownerMode ? location.state : null
  const isOwner = !!ownerState
  const ownerAction = cashierActsAsOwner(ownerState)
  const initialQuery = new URLSearchParams(location.search)
  const pendingNfcToken = initialQuery.get('nfc') || ''
  const nfcBusinessSlug = initialQuery.get('business') || ''
  const pendingGiftId = initialQuery.get('gift') || ''
  const hasPendingNfcTap = !!pendingNfcToken
  const hasPendingGiftScan = !!pendingGiftId

  // One login lasts 12 hours on this phone. sessionStorage was wiped every
  // time the stamp tab closed, so cashiers had to sign in again for each stamp.
  // The PIN is never stored.
  const restoredCashierSession = (() => {
    if (ownerState) return null
    try {
      const raw = localStorage.getItem('loyaltree_cashier_session')
      if (!raw) return null
      const saved = JSON.parse(raw)
      if (!saved?.businessSlug || !saved?.sessionToken || !saved?.staffName || !saved?.expiresAt || Date.now() > saved.expiresAt) {
        localStorage.removeItem('loyaltree_cashier_session')
        return null
      }
      if (nfcBusinessSlug && saved.businessSlug !== nfcBusinessSlug) return null
      return saved
    } catch (_) {
      return null
    }
  })()

  const [scanResult, setScanResult] = useState(null)
  const [businessSlug, setBusinessSlug] = useState(ownerState?.businessSlug || nfcBusinessSlug || restoredCashierSession?.businessSlug || '')
  const [staffPin, setStaffPin] = useState('')
  const [staffEmail, setStaffEmail] = useState(restoredCashierSession?.staffEmail || '')
  // Session token from /staff/verify-pin - sent instead of the raw PIN on
  // every scan, so the PIN itself only crosses the wire once per shift.
  const [sessionToken, setSessionToken] = useState(ownerState?.ownerToken || restoredCashierSession?.sessionToken || '')
  const inventoryRequest = useCallback((url,options) => fetch(url,{...options,headers:{...options?.headers,Authorization:`Bearer ${sessionToken}`}}),[sessionToken])
  const lastScanRef = useRef({ id: null, time: 0 })
  const lastNfcRef = useRef({ token: null, time: 0 })
  const [customerData, setCustomerData] = useState(null)
  const [networkScanId, setNetworkScanId] = useState(null)
  const [ltPurchaseAmount, setLtPurchaseAmount] = useState('')
  const [ltPurchaseConfirmed, setLtPurchaseConfirmed] = useState(false)
  const purchaseAttempts = useRef({})
  const [giftCardData, setGiftCardData] = useState(null)
  const [giftRedeemAmount, setGiftRedeemAmount] = useState('')
  const [giftRedeemQuantity, setGiftRedeemQuantity] = useState('1')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [showManual, setShowManual] = useState(false)
  const [manualId, setManualId] = useState('')
  const [debugInfo, setDebugInfo] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [staffName, setStaffName] = useState(isOwner ? (ownerState?.ownerName || 'Owner') : (restoredCashierSession?.staffName || ''))
  const [saleAmount, setSaleAmount] = useState('')
  const [couponTotals, setCouponTotals] = useState({})
  const [vipSaleAmount, setVipSaleAmount] = useState('')
  const [customSessionCount, setCustomSessionCount] = useState('')
  const [entrySource, setEntrySource] = useState(hasPendingGiftScan ? 'gift_qr' : (hasPendingNfcTap ? 'nfc' : 'qr'))

  useEffect(() => {
    if (!businessSlug || !staffName || (!isOwner && !staffPin && !sessionToken)) return
    if (customerData || giftCardData || networkScanId) return // #reader isn't mounted while a customer/gift card is showing

    const scanner = new Html5QrcodeScanner('reader', {
      qrbox: { width: 250, height: 250 },
      fps: 10,
    })

    scanner.render(onScanSuccess, onScanError)

    function onScanSuccess(decodedText) {
      const rawScan = decodedText.trim()
      // The QR inside Wallet opens the Cashier flow directly. Older LTGC and
      // /gift-scan formats remain accepted for already-issued Wallet passes.
      const giftId = giftIdentifierFromScan(rawScan)
      if (giftId) {
        const now = Date.now()
        if (lastScanRef.current.id === `gift:${giftId}` && now - lastScanRef.current.time < 3000) return
        lastScanRef.current = { id: `gift:${giftId}`, time: now }
        scanner.clear()
        setScanResult(giftId)
        fetchGiftCard(giftId)
        return
      }

      // Extract customer ID from URL if needed
      let customerId = rawScan

      // If it's a URL, extract the last path segment
      if (customerId.includes('/')) {
        const parts = customerId.split('/')
        customerId = parts[parts.length - 1]
      }

      // Remove any query params
      if (customerId.includes('?')) {
        customerId = customerId.split('?')[0]
      }

      // Remove any hash
      if (customerId.includes('#')) {
        customerId = customerId.split('#')[0]
      }

      // The scanner reads several frames a second, so the same code can
      // fire onScanSuccess many times before the reader is torn down below.
      // Without this guard a single hold-up-your-phone moment could add
      // more than one stamp.
      const now = Date.now()
      if (lastScanRef.current.id === customerId && now - lastScanRef.current.time < 3000) {
        return
      }
      lastScanRef.current = { id: customerId, time: now }

      scanner.clear()
      if (DEBUG) setDebugInfo('Scanned: ' + decodedText.substring(0, 30) + ' | ID: ' + customerId.substring(0, 20))
      setScanResult(customerId)
      fetchCustomer(customerId)
    }

    function onScanError(err) {
      // Silent - QR scanning has many false errors
    }

    return () => {
      scanner.clear().catch(() => {})
    }
  }, [businessSlug, staffPin, sessionToken, staffName, customerData, giftCardData, networkScanId, isOwner])

  // External NFC reader/native bridge hand-off. If the customer taps before
  // the cashier has logged in, the query stays in the URL; after verify-pin
  // succeeds this effect runs automatically and continues the pending tap.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const nfcToken = params.get('nfc')
    if (!nfcToken || customerData || networkScanId || loading) return
    if (!businessSlug || !staffName) return

    // The NFC resolve endpoint deliberately requires a real cashier session.
    // Owner-mode QR scanning is still supported, but owner NFC should later be
    // wired through an authenticated native reader rather than bypassing auth.
    if (!sessionToken) return

    const source = params.get('nfc_source') || 'terminal'
    resolveNfcToken(nfcToken, source)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, businessSlug, staffName, sessionToken, customerData, networkScanId])

  // NFC itself is read by a Smart Tap/VAS terminal or native reader.
  // That reader can open /scanner?business=<business-slug>&nfc=<token>&nfc_source=google_wallet|apple_wallet.
  // Once the cashier has logged in, we resolve that signed token to the same
  // customer public_id the existing QR flow already understands.
  const resolveNfcToken = async (token, source = 'terminal') => {
    if (!token || !businessSlug || !sessionToken) return

    const now = Date.now()
    if (lastNfcRef.current.token === token && now - lastNfcRef.current.time < 3000) return
    lastNfcRef.current = { token, time: now }

    setLoading(true)
    setMessage('Reading NFC member…')
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/nfc/resolve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ token, source }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.customer_public_id) {
        throw new Error(data.detail || 'Could not identify NFC member')
      }

      setEntrySource('nfc')
      setScanResult(data.customer_public_id)
      // Remove the one-time NFC payload from the address bar before loading
      // the customer, so Reset/refresh cannot accidentally resolve it again.
      navigate('/scanner', { replace: true })
      await fetchCustomer(data.customer_public_id)
    } catch (err) {
      setMessage(`❌ ${err.message || 'NFC read failed'}`)
    }
    setLoading(false)
  }

  const fetchCustomer = async (customerId) => {
    setLoading(true)
    setMessage('')
    const url = `${API_BASE}/api/v1/customer/${customerId}?_=${Date.now()}`
    if (DEBUG) setDebugInfo(prev => prev + ' | URL: ' + url.replace(API_BASE, ''))

    try {
      const res = await fetch(url, { cache: 'no-store' })
      if (DEBUG) setDebugInfo(prev => prev + ' | Status: ' + res.status)

      if (res.ok) {
        const data = await res.json()
        const c = data.customer || {}

        const scannedBusinessSlug = data.business?.public_id || null

        // The scanned customer's business is authoritative. A stale cashier
        // login/localStorage businessSlug must never turn a VIP, Membership,
        // or Multi-Pass customer back into Stamp.
        if (businessSlug && scannedBusinessSlug && businessSlug !== scannedBusinessSlug) {
          // Only the signed, current-business lookup may expose LT coupons.
          // Never open another merchant's customer identity or local rewards.
          if (data.lt_benefits_enabled === true && sessionToken) {
            const response = await fetch(`${API_BASE}/api/v1/business/${encodeURIComponent(businessSlug)}/lt-benefits/customer/${encodeURIComponent(customerId)}`, {
              headers: { Authorization: `Bearer ${sessionToken}` }, cache: 'no-store',
            })
            const benefits = await response.json().catch(() => ({}))
            if (response.ok && validBenefitCoupons(benefits) && benefits.linked) {
              setCustomerData(null); setGiftCardData(null); setNetworkScanId(customerId)
              setLtPurchaseAmount(''); setLtPurchaseConfirmed(false); purchaseAttempts.current = {}
              setMessage('✅ Linked Benefits card found. Only coupons for this business are shown.')
              setLoading(false)
              return
            }
          }
          throw new Error('This customer belongs to another business. Please use the correct cashier account, or ask the customer to link their card to Loyalty Tree Benefits.')
        }
        setNetworkScanId(null)

        // Use the same program object returned with the scanned customer.
        // This is the exact source already used successfully by the Points flow.
        const program = data.program || {}
        const allowedCardTypes = ['stamp', 'points', 'membership', 'vip', 'multipass', 'hybrid', 'employee']
        // The saved loyalty program is authoritative for Hybrid. This prevents
        // any stale/legacy current_card_type value from making a Points-based
        // Hybrid card fall through to the Stamp UI.
        const returnedCardType = program.card_type === 'hybrid'
          ? 'hybrid'
          : (data.current_card_type || program.card_type)

        if (!allowedCardTypes.includes(returnedCardType)) {
          throw new Error(
            `The server returned no valid card type. Current: ${data.current_card_type || 'none'}; Program: ${program.card_type || 'none'}`
          )
        }

        const cardType = returnedCardType
        const goal = program.stamp_goal || 8
        let membershipBenefitState = { benefits: [], membership_name: program.membership_name || 'Membership', benefits_unlocked: true, unlock: { enabled:false, unlocked:true } }
        if (cardType === 'membership' || cardType === 'hybrid' || cardType === 'employee') {
          try {
            const benefitRes = await fetch(`${API_BASE}/api/v1/business/${scannedBusinessSlug || businessSlug}/customers/${c.public_id}/membership-benefits`, { cache:'no-store', headers: { Authorization: `Bearer ${sessionToken}` } })
            const benefitData = await benefitRes.json().catch(() => ({}))
            if (benefitRes.ok) membershipBenefitState = benefitData
          } catch (_) {}
        }

        if (DEBUG) {
          setDebugInfo(prev =>
            `${prev} | Cashier program: ${program.card_type} | Final: ${cardType}`
          )
        }
        setCustomerData({
          public_id: c.public_id,
          name: c.name,
          phone: c.phone,
          birthday: c.birthday || null, // legacy compatibility only
          birthday_month: c.birthday_month || null,
          birthday_day: c.birthday_day || null,
          age: c.age ?? null,
          employee_id_number: c.employee_id_number || '',
          employee_position: c.employee_position || '',
          employee_start_date: c.employee_start_date || null,
          membership_employee_mode: program.membership_employee_mode === true,
          employee_attendance_enabled: program.employee_attendance_enabled === true,
          employee_time_tracking_enabled: program.employee_time_tracking_enabled === true,
          employee_attendance: c.employee_attendance || data.employee_attendance || { last_action: null, last_at: null, is_clocked_in: false },
          business_name: data.business?.name || '',
          business_type: data.business?.business_type || 'other',
          card_type: cardType,
          hybrid_loyalty_type: program.hybrid_loyalty_type === 'stamp' ? 'stamp' : 'points',
          hybrid_tier_enabled: program.hybrid_tier_enabled === true,
          hybrid_tier_progression_type: program.hybrid_tier_progression_type === 'points' ? 'points' : 'stamps',
          tier_progression_type: c.tier_progression_type || program.tier_progression_type || (program.card_type === 'hybrid'
            ? (program.hybrid_tier_progression_type === 'points' ? 'points' : 'stamps')
            : (program.vip_progression_type === 'stamps' || program.vip_stamps_enabled === true ? 'stamps' : 'points')),
          tier_stamp_count: Number(c.tier_stamp_count ?? ((program.card_type === 'vip' && (program.vip_progression_type === 'stamps' || program.vip_stamps_enabled === true)) ? (c.stamp_count || 0) : 0)),
          tier_progress_value: Number(c.tier_progress_value ?? (c.vip_points || 0)),
          tier_stamp_once_per_day: program.tier_stamp_once_per_day === true,
          stamp_count: c.stamp_count || 0,
          reward_unlocked: !!c.reward_unlocked,
          reward_threshold: goal,
          points_balance: c.points_balance || 0,
          points_prizes: Array.isArray(program.points_prizes) ? program.points_prizes : [],
          // Rate used to preview how many points a sale amount will earn,
          // before the cashier taps "Add Points" - same formula the backend
          // uses in /points-sale (amount_spent / points_amount_pesos * points_per_amount).
          points_per_amount: program.points_per_amount || 0,
          points_amount_pesos: program.points_amount_pesos || 1,
          points_cap_limit: program.points_cap_limit || null,
          lt_benefits_enabled: data.lt_benefits_enabled === true,
          active_coupon: data.active_coupon || null,
          active_coupons: Array.isArray(data.active_coupons) ? data.active_coupons : (data.active_coupon ? [data.active_coupon] : []),
          // Multipass fields - sessions_remaining/total come off the customer
          // row, session_count/validity_days are the program's defaults for
          // when a fresh pack is issued.
          sessions_remaining: c.multipass_sessions_remaining || 0,
          sessions_total: c.multipass_total_sessions || 0,
          multipass_expires_at: c.multipass_expires_at || null,
          multipass_session_count: program.multipass_session_count || 12,
          multipass_validity_days: program.multipass_validity_days || 90,
          multipass_description: program.description || '',
          membership_status: c.membership_effective_status || c.membership_status || 'inactive',
          membership_start_date: c.membership_start_date || null,
          membership_expires_at: c.membership_expires_at || null,
          membership_name: membershipBenefitState.membership_name || program.membership_name || program.card_name || (cardType === 'employee' ? 'Employee Benefits' : 'Membership'),
          membership_services: Array.isArray(program.membership_services) ? program.membership_services : [],
          membership_benefits: Array.isArray(membershipBenefitState.benefits) ? membershipBenefitState.benefits : [],
          membership_benefits_unlocked: c.membership_benefits_unlocked ?? membershipBenefitState.benefits_unlocked ?? true,
          membership_unlock: c.membership_unlock || membershipBenefitState.unlock || { enabled:false, unlocked:true },
          membership_description: program.description || '',
          membership_visit_logging_enabled: program.membership_visit_logging_enabled !== false,
          membership_quick_checkin: !!program.membership_quick_checkin,
          vip_points: c.vip_points || 0,
          vip_tier: c.vip_tier || null,
          vip_next_tier: c.vip_next_tier || null,
          vip_points_per_amount: program.vip_points_per_amount || 0,
          vip_amount_pesos: program.vip_amount_pesos || 1,
          vip_stamps_enabled: program.vip_progression_type === 'stamps' || program.vip_stamps_enabled === true,
          stamp_rewards: Array.isArray(program.stamp_rewards) ? program.stamp_rewards : [],
        })
        setMessage(`Found: ${c.name}`)
      } else {
        const errorData = await res.json().catch(() => ({}))
        setMessage(`Not found: ${customerId.substring(0, 12)}...`)
        if (DEBUG) setDebugInfo(prev => prev + ' | Error: ' + (errorData.detail || 'Unknown'))
      }
    } catch (err) {
      setMessage(`❌ ${err.message || 'Could not load customer card'}`)
      if (DEBUG) setDebugInfo(prev => prev + ` | Error: ${err.message || 'unknown'}`)
    }
    setLoading(false)
  }

  const addStamp = async (stampKind = 'reward') => {
    if (!customerData || !businessSlug || (!isOwner && !staffPin && !sessionToken)) {
      setMessage('Missing info - scan again')
      return
    }
    setLoading(true)
    const bill = cashierStampBill({ enabled: customerData.lt_benefits_enabled && !!sessionToken, amount: ltPurchaseAmount, confirmed: ltPurchaseConfirmed })
    if (bill.error) { setMessage(bill.error); setLoading(false); return }
    const payload = { customer_public_id: customerData.public_id, stamp_kind: stampKind, ...(sessionToken ? {} : { staff_pin: staffPin }), as_owner: ownerAction, ...bill.payload }
    const operation = `stamp:${stampKind}`
    const idempotencyKey = cashierAttemptKey(purchaseAttempts.current, operation, payload, cashierNewAttemptKey)
    setMessage(stampKind === 'tier' ? 'Adding Tier stamp...' : 'Adding reward stamp...')

    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/stamp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': idempotencyKey,
          // Preferred: session token from verify-pin, so the PIN itself
          // never has to be resent. Falls back to sending the raw PIN in
          // the body only if the backend hasn't issued a token yet.
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify(payload)
      })

      const data = await res.json()

      if (res.ok) {
        delete purchaseAttempts.current[operation]
        setLtPurchaseAmount(''); setLtPurchaseConfirmed(false)
        const tierStamp = stampKind === 'tier'
        const updatedTierStamps = Number(data.tier_stamp_count ?? data.stamp_count ?? customerData.tier_stamp_count ?? 0)
        let msg = tierStamp
          ? `✅ Tier stamp added! ${customerData.name} now has ${updatedTierStamps} Tier stamps`
          : `✅ Reward stamp added! ${customerData.name} now has ${data.stamp_count} reward stamps`
        if (tierStamp && data.upgraded && data.tier?.name) msg += ` 🎉 Upgraded to ${data.tier.name}!`
        if (tierStamp && data.membership_unlock?.enabled && data.membership_unlock?.unlocked) msg += ' 🔓 Membership benefits unlocked!'
        if (!tierStamp && data.reward_unlocked) msg += ' 🎉 REWARD UNLOCKED!'
        if (data.warning) msg += ` (${data.warning})`
        setMessage(msg)
        setCustomerData(prev => prev ? {
          ...prev,
          ...(tierStamp
            ? { tier_stamp_count: updatedTierStamps, tier_progress_value: updatedTierStamps }
            : { stamp_count: data.stamp_count, reward_unlocked: !!data.reward_unlocked }),
          vip_tier: data.tier || prev.vip_tier,
          vip_next_tier: data.next_tier !== undefined ? data.next_tier : prev.vip_next_tier,
          membership_benefits_unlocked: data.membership_benefits_unlocked ?? prev.membership_benefits_unlocked,
          membership_unlock: data.membership_unlock || prev.membership_unlock,
          active_coupon: data.active_coupon !== undefined ? data.active_coupon : prev.active_coupon,
          active_coupons: Array.isArray(data.active_coupons) ? data.active_coupons : prev.active_coupons,
        } : prev)
        if (tierStamp && data.membership_unlock?.enabled) refreshMembershipBenefits()
      } else {
        setMessage(`❌ Failed: ${data.detail || 'Unknown error'}`)
      }
    } catch (err) {
      setMessage('❌ Connection interrupted. Check the result, or retry this same stamp to reuse its transaction reference.')
    }
    setLoading(false)
  }

  const addPoints = async () => {
    if (!customerData || !businessSlug || (!isOwner && !staffPin && !sessionToken)) {
      setMessage('Missing info - scan again')
      return
    }
    const amount = cashierBillAmount(saleAmount)
    if (!amount || amount <= 0) {
      setMessage('Enter an amount spent first')
      return
    }
    setLoading(true)
    const payload = { customer_public_id: customerData.public_id, amount_spent: amount, ...(sessionToken ? {} : { staff_pin: staffPin }), as_owner: ownerAction }
    const idempotencyKey = cashierAttemptKey(purchaseAttempts.current, 'points-sale', payload, cashierNewAttemptKey)
    setMessage('Adding points...')

    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/points-sale`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': idempotencyKey,
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify(payload)
      })

      const data = await res.json()

      if (res.ok) {
        const capNote = data.points_cap_limit
          ? (data.cap_reached
              ? ` · Cap reached (${Number(data.points_cap_limit).toLocaleString()} pts)`
              : ` · Cap ${Number(data.points_cap_limit).toLocaleString()} pts`)
          : ''
        const limitedNote = data.points_discarded > 0
          ? ` · ${data.points_discarded} pts not added because of the cap`
          : ''
        setMessage(
          data.points_earned > 0
            ? `✅ +${data.points_earned} points! ${customerData.name} now has ${data.points_balance} points${capNote}${limitedNote}`
            : `ℹ️ ${customerData.name} is already at the points cap. Balance remains ${data.points_balance} points.`
        )
        setCustomerData(prev => prev ? {
          ...prev,
          points_balance: data.points_balance,
          points_cap_limit: data.points_cap_limit ?? prev.points_cap_limit,
          active_coupon: data.active_coupon !== undefined ? data.active_coupon : prev.active_coupon,
        } : prev)
        setSaleAmount('')
        setLtPurchaseAmount(''); setLtPurchaseConfirmed(false)
        delete purchaseAttempts.current['points-sale']
      } else {
        setMessage(`❌ Failed: ${data.detail || 'Unknown error'}`)
      }
    } catch (err) {
      setMessage('❌ Connection interrupted. Check the result, or retry this purchase to reuse its transaction reference.')
    }
    setLoading(false)
  }


  const recordVipPurchase = async () => {
    if (!customerData || !businessSlug || (!isOwner && !staffPin && !sessionToken)) {
      setMessage('Missing info - scan again')
      return
    }
    const amount = cashierBillAmount(vipSaleAmount)
    if (!amount || amount <= 0) {
      setMessage('Enter a purchase amount first')
      return
    }

    setLoading(true)
    const payload = { customer_public_id: customerData.public_id, amount_spent: amount, ...(sessionToken ? {} : { staff_pin: staffPin }), as_owner: ownerAction }
    const idempotencyKey = cashierAttemptKey(purchaseAttempts.current, 'vip-sale', payload, cashierNewAttemptKey)
    setMessage('Adding Tier points...')

    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/vip-sale`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': idempotencyKey,
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Tier points sale failed')

      setCustomerData(prev => prev ? {
        ...prev,
        vip_points: Number(data.tier_points ?? data.vip_points ?? prev.vip_points ?? 0),
        tier_progress_value: Number(data.tier_points ?? data.vip_points ?? prev.tier_progress_value ?? 0),
        vip_tier: data.tier,
        vip_next_tier: data.next_tier,
        membership_benefits_unlocked: data.membership_benefits_unlocked ?? prev.membership_benefits_unlocked,
        membership_unlock: data.membership_unlock || prev.membership_unlock,
        active_coupon: data.active_coupon !== undefined ? data.active_coupon : prev.active_coupon,
        active_coupons: Array.isArray(data.active_coupons) ? data.active_coupons : prev.active_coupons,
      } : prev)
      setVipSaleAmount('')
      setLtPurchaseAmount(''); setLtPurchaseConfirmed(false)
      delete purchaseAttempts.current['vip-sale']

      setMessage(
        data.upgraded
          ? `🎉 ${customerData.name} upgraded to ${data.tier.name}! +${data.points_earned} Tier points`
          : `✅ ₱${Number(data.amount_spent || amount).toLocaleString()} recorded · +${data.points_earned} Tier points · ${Number(data.tier_points ?? data.vip_points ?? 0).toLocaleString()} total`
      )
      if (data.membership_unlock?.enabled) refreshMembershipBenefits()
    } catch (err) {
      setMessage(`❌ ${err.message}`)
    }
    setLoading(false)
  }

  const logMembershipVisit = async () => {
    if (!customerData || !businessSlug) return
    if (customerData.membership_visit_logging_enabled === false) {
      setMessage('Membership visit logging is disabled by the business owner')
      return
    }
    const serviceName = customerData.membership_employee_mode
      ? 'Attendance'
      : customerData.membership_quick_checkin
      ? null
      : window.prompt('Visit or service', customerData.membership_services?.[0] || 'Member check-in')
    if (!customerData.membership_quick_checkin && !serviceName) return
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/membership/note`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          customer_public_id: customerData.public_id,
          service_name: serviceName || null,
          entry_source: entrySource === 'nfc' ? 'nfc' : 'qr',
          ...(sessionToken ? {} : { staff_pin: staffPin }),
          as_owner: ownerAction,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not log visit')
      setMessage(customerData.membership_employee_mode ? `✅ Attendance marked for ${customerData.name}` : entrySource === 'nfc' ? `✅ NFC activity logged for ${customerData.name}` : `✅ Visit logged for ${customerData.name}`)
    } catch (err) {
      setMessage(`❌ ${err.message}`)
    }
    setLoading(false)
  }

  const refreshMembershipBenefits = async () => {
    if (!customerData?.public_id || !businessSlug) return
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/customers/${customerData.public_id}/membership-benefits`, {cache:'no-store', headers: { Authorization: `Bearer ${sessionToken}` }})
      const data = await res.json().catch(() => ({}))
      if (res.ok) setCustomerData(prev => prev ? {
        ...prev,
        membership_name:data.membership_name||prev.membership_name,
        membership_benefits:Array.isArray(data.benefits)?data.benefits:[],
        membership_benefits_unlocked:data.benefits_unlocked ?? prev.membership_benefits_unlocked,
        membership_unlock:data.unlock || prev.membership_unlock,
      } : prev)
    } catch (_) {}
  }

  const redeemMembershipBenefit = async (benefit) => {
    if (!customerData || !businessSlug || !benefit?.id) return
    if (customerData.card_type !== 'employee' && !['active','lifetime'].includes(customerData.membership_status)) {
      setMessage(`❌ Membership is ${customerData.membership_status}`); return
    }
    const ok = window.confirm(`Redeem “${benefit.name}” for ${customerData.name}?`)
    if (!ok) return
    setLoading(true)
    try {
      const idempotencyKey = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`)
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/membership-benefit/redeem`, {
        method:'POST',
        headers:{'Content-Type':'application/json','X-Idempotency-Key':idempotencyKey,...(sessionToken?{Authorization:`Bearer ${sessionToken}`}:{})},
        body:JSON.stringify({customer_public_id:customerData.public_id,benefit_id:benefit.id,quantity:1,...(sessionToken?{}:{staff_pin:staffPin}),as_owner:ownerAction}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not redeem benefit')
      setCustomerData(prev => prev ? {...prev,membership_benefits:Array.isArray(data.benefits)?data.benefits:prev.membership_benefits} : prev)
      setMessage(`✅ ${benefit.name} redeemed for ${customerData.name}`)
    } catch (err) { setMessage(`❌ ${err.message}`) }
    setLoading(false)
  }

  const recordEmployeeAttendance = async (action) => {
    if (!customerData?.public_id || !businessSlug || !isEmployeeExperience) return
    const label = action === 'time_in' ? 'Time In' : 'Time Out'
    const ok = window.confirm(`${label} ${customerData.name}?`)
    if (!ok) return
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/employee/attendance`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          customer_public_id: customerData.public_id,
          action,
          ...(sessionToken ? {} : { staff_pin: staffPin }),
          as_owner: ownerAction,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || `Could not ${label.toLowerCase()}`)
      setCustomerData(prev => prev ? { ...prev, employee_attendance: data.state || prev.employee_attendance } : prev)
      setMessage(`✅ ${data.message || label}: ${customerData.name}`)
    } catch (err) {
      setMessage(`❌ ${err.message || `Could not ${label.toLowerCase()}`}`)
    }
    setLoading(false)
  }

  const useMultipassSession = async () => {
    if (!customerData || !businessSlug || (!isOwner && !staffPin && !sessionToken)) {
      setMessage('Missing info - scan again')
      return
    }
    setLoading(true)
    setMessage('Using session...')

    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/multipass/use`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          customer_public_id: customerData.public_id,
          ...(sessionToken ? {} : { staff_pin: staffPin }),
          as_owner: ownerAction,
        })
      })

      const data = await res.json()

      if (res.ok) {
        let msg = `✅ Session used! ${customerData.name} has ${data.sessions_remaining} sessions left`
        if (data.sessions_remaining === 0) msg += ' 🎉 Pass complete!'
        setMessage(msg)
        setCustomerData(prev => prev ? {
          ...prev,
          sessions_remaining: data.sessions_remaining,
          sessions_total: data.sessions_total,
          active_coupon: data.active_coupon !== undefined ? data.active_coupon : prev.active_coupon,
        } : prev)
      } else {
        setMessage(`❌ ${data.detail || 'Could not use session'}`)
      }
    } catch (err) {
      setMessage('❌ Network error - session not used')
    }
    setLoading(false)
  }

  const issueMultipass = async () => {
    if (!customerData || !businessSlug || (!isOwner && !staffPin && !sessionToken)) {
      setMessage('Missing info - scan again')
      return
    }
    const overrideCount = customSessionCount ? parseInt(customSessionCount, 10) : null
    if (customSessionCount && (!overrideCount || overrideCount < 1)) {
      setMessage('Enter a valid session count')
      return
    }
    if (customerData.sessions_remaining > 0) {
      const ok = window.confirm(
        `${customerData.name} still has ${customerData.sessions_remaining} sessions left on their current pass. Issue a new pack anyway? This replaces the old one.`
      )
      if (!ok) return
    }
    setLoading(true)
    setMessage('Issuing pack...')

    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/multipass/issue`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          customer_public_id: customerData.public_id,
          ...(overrideCount ? { session_count: overrideCount } : {}),
          ...(sessionToken ? {} : { staff_pin: staffPin }),
          as_owner: ownerAction,
        })
      })

      const data = await res.json()

      if (res.ok) {
        setMessage(`✅ ${data.sessions_remaining}-session pack issued! Valid until ${data.multipass_expires_at}`)
        setCustomerData(prev => prev ? {
          ...prev,
          sessions_remaining: data.sessions_remaining,
          sessions_total: data.sessions_total,
          multipass_expires_at: data.multipass_expires_at,
        } : prev)
        setCustomSessionCount('')
      } else {
        setMessage(`❌ Failed: ${data.detail || 'Unknown error'}`)
      }
    } catch (err) {
      setMessage('❌ Network error - pack not issued')
    }
    setLoading(false)
  }

  const redeemReward = async () => {
    if (!customerData || !businessSlug || (!isOwner && !staffPin && !sessionToken)) return
    setLoading(true)
    setMessage('Redeeming...')

    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/reward/redeem`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          customer_public_id: customerData.public_id,
          ...(sessionToken ? {} : { staff_pin: staffPin }),
          as_owner: ownerAction,
        })
      })

      const data = await res.json()

      if (res.ok) {
        setMessage('🎁 Reward redeemed!')
        fetchCustomer(customerData.public_id)
      } else {
        setMessage(`❌ ${data.detail || 'No reward to redeem'}`)
      }
    } catch (err) {
      setMessage('❌ Network error')
    }
    setLoading(false)
  }

  const redeemPrize = async (prize) => {
    if (!customerData || !businessSlug || (!isOwner && !staffPin && !sessionToken)) return
    if (customerData.points_balance < prize.points_cost) return
    setLoading(true)
    setMessage(`Redeeming ${prize.name}...`)

    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/points-redeem`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          customer_public_id: customerData.public_id,
          prize_id: prize.id,
          ...(sessionToken ? {} : { staff_pin: staffPin }),
          as_owner: ownerAction,
        })
      })

      const data = await res.json()

      if (res.ok) {
        setMessage(`🎁 ${data.prize_name} redeemed! ${customerData.name} now has ${data.points_balance} points`)
        setCustomerData(prev => prev ? {
          ...prev,
          points_balance: data.points_balance,
        } : prev)
      } else {
        setMessage(`❌ ${data.detail || 'Could not redeem prize'}`)
      }
    } catch (err) {
      setMessage('❌ Network error - prize not redeemed')
    }
    setLoading(false)
  }

  const redeemCoupon = async (coupon = null) => {
    if (!customerData || !businessSlug || (!isOwner && !staffPin && !sessionToken)) return
    const isWinback = coupon?.campaign?.manual_winback === true
    const freeItem = isWinback && coupon.campaign.reward_type === 'free_item'
    const total = Number(couponTotals[coupon?.public_id])
    if (freeItem && !window.confirm(`Confirm one free item: ${coupon.campaign.applicable_product_text || coupon.reward_text}?`)) return
    if (isWinback && !freeItem && (!Number.isFinite(total) || total <= 0)) {
      setMessage('Enter the bill total before redeeming this coupon.')
      return
    }
    setLoading(true)
    setMessage('Redeeming coupon...')

    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/coupon/redeem`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          customer_public_id: customerData.public_id,
          ...(coupon?.public_id ? { coupon_public_id: coupon.public_id } : {}),
          ...(sessionToken ? {} : { staff_pin: staffPin }),
          as_owner: ownerAction,
          ...(freeItem ? {free_item_confirmed:true} : isWinback ? {gross_amount:total} : {}),
        })
      })

      const data = await res.json()

      if (res.ok) {
        const net = data.campaign?.net_amount
        setMessage(freeItem ? `🎟️ Free item redeemed: ${coupon.campaign.applicable_product_text}` :
          isWinback && Number.isFinite(net) ? `🎟️ Coupon redeemed. New bill total: ${Number(net).toFixed(2)}` : '🎟️ Coupon redeemed!')
        setCouponTotals(prev => { const next = {...prev}; delete next[coupon?.public_id]; return next })
        fetchCustomer(customerData.public_id)
      } else {
        setMessage(`❌ ${data.detail || 'No coupon to redeem'}`)
      }
    } catch (err) {
      setMessage('❌ Network error')
    }
    setLoading(false)
  }

  const fetchGiftCard = async (identifier) => {
    if (!identifier || !businessSlug || !sessionToken) {
      setMessage('Cashier login is required before opening a Gift Card')
      return
    }
    setLoading(true); setMessage('')
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/gift-cards/${encodeURIComponent(identifier)}/cashier`, {
        headers: { Authorization: `Bearer ${sessionToken}` }, cache: 'no-store'
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401 || res.status === 403) {
        try { localStorage.removeItem('loyaltree_cashier_session') } catch (_) {}
        setSessionToken('')
        setStaffName('')
        throw new Error('Cashier session expired. Please log in again.')
      }
      if (!res.ok || !data.gift_card) throw new Error(data.detail || 'Gift Card not found')
      setCustomerData(null)
    setGiftCardData(null)
    setGiftRedeemAmount('')
    setGiftRedeemQuantity('1')
      setGiftCardData(data.gift_card)
      setMessage(`🎁 ${data.gift_card.name || 'Gift Card'} found`)
    } catch (err) {
      setGiftCardData(null)
      setMessage(`❌ ${err.message || 'Could not load Gift Card'}`)
    }
    setLoading(false)
  }

  // Wallet QR URLs open /cashier?business=<slug>&gift=<gift-id>.
  // If the cashier is already authenticated, load it immediately. If not,
  // the login form is pre-filled with the correct business and this effect
  // continues automatically after authentication.
  useEffect(() => {
    if (!pendingGiftId || giftCardData || customerData || networkScanId || loading) return
    if (!businessSlug || !staffName || !sessionToken) return

    const dedupeKey = `gift-route:${pendingGiftId}`
    if (lastScanRef.current.id === dedupeKey) return
    lastScanRef.current = { id: dedupeKey, time: Date.now() }
    setEntrySource('gift_qr')

    fetchGiftCard(pendingGiftId).finally(() => {
      navigate('/cashier', { replace: true })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingGiftId, businessSlug, staffName, sessionToken, giftCardData, customerData, networkScanId])

  // USB/2D scanners usually operate as a HID keyboard: they type the QR value
  // very quickly and finish with Enter. Capture only fast bursts so normal
  // human typing in the cashier screen is not mistaken for a scan.
  useEffect(() => {
    if (!businessSlug || !staffName || !sessionToken || customerData || giftCardData || networkScanId) return

    let buffer = ''
    let startedAt = 0
    let lastAt = 0

    const resetBuffer = () => {
      buffer = ''
      startedAt = 0
      lastAt = 0
    }

    const handleUsbScannerKey = (event) => {
      const now = Date.now()

      if (event.key === 'Enter') {
        const raw = buffer.trim()
        const elapsed = startedAt ? Math.max(1, lastAt - startedAt) : 99999
        const avgMs = raw.length ? elapsed / raw.length : 99999
        resetBuffer()

        // A scanner burst is normally much faster than manual typing.
        if (raw.length < 6 || avgMs > 80) return

        const giftIdentifier = giftIdentifierFromScan(raw)

        if (giftIdentifier) {
          const dedupeKey = `gift:${giftIdentifier}`
          if (lastScanRef.current.id === dedupeKey && now - lastScanRef.current.time < 3000) return
          lastScanRef.current = { id: dedupeKey, time: now }
          setEntrySource('gift_qr')
          setScanResult(giftIdentifier)
          fetchGiftCard(giftIdentifier)
          event.preventDefault()
          return
        }

        let customerId = raw
        try {
          if (/^https?:\/\//i.test(customerId)) {
            const u = new URL(customerId)
            customerId = u.pathname.split('/').filter(Boolean).pop() || ''
          }
        } catch (_) {}
        customerId = customerId.split('?')[0].split('#')[0].trim()
        if (!customerId) return

        if (lastScanRef.current.id === customerId && now - lastScanRef.current.time < 3000) return
        lastScanRef.current = { id: customerId, time: now }
        setEntrySource('qr')
        setScanResult(customerId)
        fetchCustomer(customerId)
        event.preventDefault()
        return
      }

      if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return
      if (!startedAt || now - lastAt > 120) {
        buffer = ''
        startedAt = now
      }
      buffer += event.key
      lastAt = now
    }

    window.addEventListener('keydown', handleUsbScannerKey, true)
    return () => window.removeEventListener('keydown', handleUsbScannerKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessSlug, staffName, sessionToken, customerData, giftCardData, networkScanId])


  const markGiftCardSold = async () => {
    if (!giftCardData || !businessSlug || !sessionToken) return
    setLoading(true); setMessage('Marking Gift Card sold/issued…')
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/gift-cards/${giftCardData.public_id}/activate`, { method:'POST', headers:{ Authorization:`Bearer ${sessionToken}` } })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not mark Gift Card sold/issued')
      setGiftCardData(data.gift_card || data)
      setMessage('✅ Gift Card sold/issued. Recipient can now claim and add it to Wallet.')
    } catch (err) { setMessage(`❌ ${err.message || 'Issue failed'}`) }
    setLoading(false)
  }

  const redeemGiftCard = async () => {
    if (!giftCardData || !businessSlug || !sessionToken) return
    const isAmount = giftCardData.gift_type === 'amount'
    const amount = Number(giftRedeemAmount || 0)
    const quantity = Number(giftRedeemQuantity || 0)
    if (isAmount && amount <= 0) return setMessage('Enter the peso amount to redeem')
    if (!isAmount && quantity <= 0) return setMessage('Enter the quantity to redeem')
    const label = isAmount ? `₱${amount.toLocaleString()}` : `${quantity} ${giftCardData.item_name || 'item'}${quantity === 1 ? '' : 's'}`
    if (!window.confirm(`Redeem ${label} from ${giftCardData.code}?`)) return
    setLoading(true); setMessage('Redeeming Gift Card…')
    const idem = `gift-${giftCardData.public_id}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${businessSlug}/gift-cards/${giftCardData.public_id}/redeem`, {
        method:'POST', headers:{ Authorization:`Bearer ${sessionToken}`, 'Content-Type':'application/json', 'X-Idempotency-Key': idem },
        body:JSON.stringify(isAmount ? { amount } : { quantity })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Redemption failed')
      setGiftCardData(data.gift_card || giftCardData)
      setGiftRedeemAmount(''); setGiftRedeemQuantity('1')
      setMessage(`✅ ${label} redeemed successfully`)
      await fetchGiftCard(giftCardData.public_id)
    } catch (err) { setMessage(`❌ ${err.message || 'Redemption failed'}`) }
    setLoading(false)
  }

  const resetScan = () => {
    setNetworkScanId(null)
    setLtPurchaseAmount(''); setLtPurchaseConfirmed(false); purchaseAttempts.current = {}
    setScanResult(null)
    setCustomerData(null)
    setGiftCardData(null)
    setGiftRedeemAmount('')
    setGiftRedeemQuantity('1')
    setShowManual(false)
    setManualId('')
    setMessage('')
    setDebugInfo('')
    setSaleAmount('')
    setVipSaleAmount('')
    setCustomSessionCount('')
    setEntrySource('qr')
  }

  const verifyPinAndStart = async () => {
    if (!businessSlug || !staffEmail || !staffPin) {
      setMessage('Enter Business ID, email, and PIN')
      return
    }
    const cleanSlug = businessSlug.trim()
    const cleanEmail = staffEmail.trim()
    const cleanPin = staffPin.trim()
    setVerifying(true)
    setMessage('')
    try {
      const res = await fetch(`${API_BASE}/api/v1/business/${cleanSlug}/staff/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, pin: cleanPin })
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setBusinessSlug(cleanSlug)
        // If the backend issued a session token, keep it and stop holding
        // onto the raw PIN - it's only sent once, right here.
        const verifiedName = data.name || 'Staff'
        if (data.session_token) {
          setSessionToken(data.session_token)
          setStaffPin('')
          try {
            const hours = Number(data.expires_in_hours) || 12
            localStorage.setItem('loyaltree_cashier_session', JSON.stringify({
              businessSlug: cleanSlug,
              staffEmail: cleanEmail,
              staffName: verifiedName,
              sessionToken: data.session_token,
              expiresAt: Date.now() + hours * 3600 * 1000,
            }))
          } catch (_) {}
        } else {
          // Legacy fallback remains supported, but never persist a raw PIN.
          setStaffPin(cleanPin)
        }
        setStaffName(verifiedName)
        setMessage('')
      } else {
        setMessage(data.detail || 'Invalid email or PIN for this business')
      }
    } catch (err) {
      setMessage('Network error - could not verify PIN')
    }
    setVerifying(false)
  }

  // Login screen (skipped entirely for the owner - they already authenticated
  // on the dashboard, so there's no PIN to collect here)
  if (!isOwner && (!businessSlug || (!staffPin && !sessionToken) || !staffName)) {
    return (
      <div style={styles.container}>
        <div style={styles.loginCard}>
          <div style={styles.logo}>🌳</div>
          <h2 style={styles.title}>Cashier</h2>
          <p style={styles.subtitle}>Scan leaves, grow rewards</p>

          <input
            style={styles.input}
            placeholder="Business ID (from URL)"
            value={businessSlug}
            onChange={e => setBusinessSlug(e.target.value)}
            readOnly={hasPendingNfcTap || hasPendingGiftScan}
            title={hasPendingNfcTap ? 'Business is locked to the NFC terminal that initiated this tap' : hasPendingGiftScan ? 'Business is locked to the Gift Card that was scanned' : undefined}
          />
          <input
            style={styles.input}
            placeholder="Your Email"
            type="email"
            autoComplete="username"
            value={staffEmail}
            onChange={e => setStaffEmail(e.target.value)}
          />
          <input
            style={styles.input}
            placeholder="Staff PIN"
            type="password"
            autoComplete="current-password"
            value={staffPin}
            onChange={e => setStaffPin(e.target.value)}
          />

          {message && <div style={styles.errorBox}>{message}</div>}

          <button
            style={styles.btn}
            onClick={verifyPinAndStart}
            disabled={!businessSlug || !staffEmail || !staffPin || verifying}
          >
            {verifying ? 'Checking...' : hasPendingNfcTap ? 'Authenticate NFC Tap 📡' : hasPendingGiftScan ? 'Login & Redeem Gift Card 🎁' : 'Start Scanning 🍃'}
          </button>

          <p style={styles.hint}>{hasPendingNfcTap ? 'NFC tap pending. Enter your cashier email and PIN to identify the member. No visit is recorded until you confirm Log NFC Activity.' : hasPendingGiftScan ? 'Gift Card ready. Log in with the same cashier email and PIN, then enter the amount or quantity and tap Redeem.' : 'Ask the business owner for the Business ID, your email, and your PIN — shown on their "Your Team" tab'}</p>
        </div>
      </div>
    )
  }

  // Live preview of how many points the current saleAmount will earn, using
  // the same formula the backend applies in /points-sale - lets the cashier
  // (and customer) see the conversion before tapping "Add Points" instead of
  // only finding out afterward.
  const previewPoints = (() => {
    if (!customerData || !(customerData.card_type === 'points' || (customerData.card_type === 'hybrid' && customerData.hybrid_loyalty_type === 'points'))) return 0
    const amount = cashierBillAmount(saleAmount)
    if (!amount || amount <= 0) return 0
    const rate = customerData.points_per_amount || 0
    const pesos = customerData.points_amount_pesos || 1
    const raw = Math.floor((amount / pesos) * rate)
    const cap = Number(customerData.points_cap_limit || 0)
    if (!cap) return raw
    const remaining = Math.max(cap - Number(customerData.points_balance || 0), 0)
    return Math.min(raw, remaining)
  })()

  const previewVipPoints = (() => {
    if (!customerData) return 0
    const tierEnabled = customerData.card_type === 'vip' || (customerData.card_type === 'hybrid' && customerData.hybrid_tier_enabled === true)
    const progression = customerData.tier_progression_type || (customerData.card_type === 'hybrid' ? customerData.hybrid_tier_progression_type : (customerData.vip_stamps_enabled ? 'stamps' : 'points'))
    if (!tierEnabled || progression === 'stamps') return 0
    const amount = cashierBillAmount(vipSaleAmount)
    if (!amount || amount <= 0) return 0
    const rate = customerData.vip_points_per_amount || 0
    const pesos = customerData.vip_amount_pesos || 1
    return Math.floor((amount / pesos) * rate)
  })()

  const isHybrid = customerData?.card_type === 'hybrid'
  const isEmployee = customerData?.card_type === 'employee'
  const isEmployeeMembership = customerData?.card_type === 'membership' && customerData?.membership_employee_mode === true
  const isEmployeeExperience = isEmployee || isEmployeeMembership
  const hybridLoyaltyType = customerData?.hybrid_loyalty_type === 'stamp' ? 'stamp' : 'points'
  const usesPoints = customerData?.card_type === 'points' || (isHybrid && hybridLoyaltyType === 'points')
  const usesStamps = customerData?.card_type === 'stamp' || (isHybrid && hybridLoyaltyType === 'stamp')
  const hybridTierEnabled = isHybrid && customerData?.hybrid_tier_enabled === true
  const tierEnabled = customerData?.card_type === 'vip' || hybridTierEnabled
  const tierProgressionType = customerData?.tier_progression_type === 'points' ? 'points' : 'stamps'
  const tierUsesStamps = tierEnabled && tierProgressionType === 'stamps'
  const tierUsesPoints = tierEnabled && tierProgressionType === 'points'
  const vipUsesStamps = customerData?.card_type === 'vip' && tierUsesStamps
  const tierProgress = tierUsesStamps ? Number(customerData?.tier_stamp_count || 0) : Number(customerData?.vip_points || customerData?.tier_progress_value || 0)
  const hasMembership = customerData?.card_type === 'membership' || isHybrid
  const canLogMembershipVisit = hasMembership && customerData?.membership_visit_logging_enabled !== false

  const cardExperience = isHybrid
    ? {
        accent: '#0d9488',
        soft: '#f0fdfa',
        border: '#99f6e4',
        icon: '✨',
        label: `Composite Card · Membership + ${hybridLoyaltyType === 'points' ? 'Reward Points' : 'Reward Stamps'}${hybridTierEnabled ? ` + Tier ${tierUsesStamps ? 'Stamps' : 'Points'}` : ''}`,
        actionTitle: hybridTierEnabled ? 'Membership, Rewards & Tier Actions' : 'Membership & Reward Actions',
      }
    : isEmployeeMembership
    ? {
        accent: '#1d4ed8',
        soft: '#eff6ff',
        border: '#bfdbfe',
        icon: '🪪',
        label: 'Employee Membership',
        actionTitle: 'Employee Benefits & Attendance',
      }
    : isEmployee
    ? {
        accent: '#1d4ed8',
        soft: '#eff6ff',
        border: '#bfdbfe',
        icon: '🪪',
        label: 'Employee Card (Legacy)',
        actionTitle: 'Employee Benefits & Attendance',
      }
    : customerData?.card_type === 'points'
    ? {
        accent: '#2563eb',
        soft: '#eff6ff',
        border: '#bfdbfe',
        icon: '💎',
        label: 'Points Card',
        actionTitle: 'Record Purchase & Add Points',
      }
    : customerData?.card_type === 'membership'
    ? {
        accent: '#18181b',
        soft: '#fafaf9',
        border: '#d6d3d1',
        icon: '🏋️',
        label: 'Membership Card',
        actionTitle: 'Verify Access & Log Visit',
      }
    : customerData?.card_type === 'multipass'
    ? {
        accent: '#7c3aed',
        soft: '#f5f3ff',
        border: '#ddd6fe',
        icon: '🎫',
        label: 'Multi-Pass',
        actionTitle: 'Use or Issue Sessions',
      }
    : customerData?.card_type === 'vip'
    ? {
        accent: '#ca8a04',
        soft: '#fefce8',
        border: '#fde68a',
        icon: '👑',
        label: 'Tier Card',
        actionTitle: vipUsesStamps ? 'Add Tier Stamp' : 'Enter Amount Spent & Earn Tier Points',
      }
    : {
        accent: '#0d9488',
        soft: '#f0fdfa',
        border: '#99f6e4',
        icon: '🎟️',
        label: 'Stamp Card',
        actionTitle: 'Add Stamp',
      }

  const isMultipassExpired = !!(
    customerData?.card_type === 'multipass' &&
    customerData.multipass_expires_at &&
    customerData.multipass_expires_at < new Date().toISOString().slice(0, 10)
  )

  return (
    <div style={styles.container}>
      {/* Header */}
      <header style={styles.header}>
        <div style={styles.headerBrand}>
          <span style={styles.headerLogo}>🌳</span>
          <div>
            <span style={styles.headerTitle}>
              {isOwner ? 'Card Scanner' : 'Cashier Scanner'}{staffName ? ` · ${staffName}` : ''}
            </span>
            <div style={{fontSize: 9, color: '#94a3b8', marginTop: 2}}>
              {CASHIER_BUILD}
            </div>
          </div>
        </div>
        <button style={styles.resetBtn} onClick={() => {
          if (isOwner) {
            navigate('/dashboard')
            return
          }
          try { localStorage.removeItem('loyaltree_cashier_session') } catch (_) {}
          setBusinessSlug('')
          setStaffPin('')
          setStaffEmail('')
          setSessionToken('')
          setStaffName('')
          resetScan()
        }}>
          {isOwner ? '← Dashboard' : 'Switch'}
        </button>
      </header>

      {sessionToken && businessSlug && <section style={{padding:'8px 16px'}}>
        <button type="button" style={{...styles.btn,width:'100%',marginBottom:6}} onClick={()=>setShowDailyStock(value=>!value)} aria-expanded={showDailyStock}>{showDailyStock?'Hide daily serving inventory':'Daily serving inventory'}</button>
        {showDailyStock && <MenuDailyServings API_BASE={API_BASE} slug={businessSlug} request={inventoryRequest} />}
      </section>}

      {!isOwner && sessionToken && businessSlug && <StaffNotices API_BASE={API_BASE} businessSlug={businessSlug} token={sessionToken} role="cashier"/>}
      {/* Message Area */}
      {message && (
        <div style={message.includes('✅') || message.includes('🎉') ? styles.successToast : styles.errorToast}>
          {message}
        </div>
      )}

      {/* Debug Info (small text for troubleshooting) - dev builds only */}
      {DEBUG && debugInfo && (
        <div style={styles.debugBox}>{debugInfo}</div>
      )}

      {/* Scanner or Customer Card */}
      {giftCardData ? (
        <div style={styles.giftCardPanel}>
          <div style={styles.giftHero}>
            <div style={styles.giftEyebrow}>🎁 GIFT CARD</div>
            <h2 style={styles.giftTitle}>{giftCardData.name || 'Gift Card'}</h2>
            <div style={styles.giftCode}>{giftCardData.code}</div>
            <div style={styles.giftBalanceLabel}>REMAINING</div>
            <div style={styles.giftBalance}>{giftCardData.gift_type === 'amount' ? `₱${Number(giftCardData.remaining_amount || 0).toLocaleString('en-PH',{maximumFractionDigits:2})}` : `${giftCardData.remaining_quantity || 0} / ${giftCardData.original_quantity || 0}`}</div>
            {giftCardData.gift_type === 'item' && <div style={styles.giftItem}>{giftCardData.item_name}</div>}
          </div>
          <div style={styles.giftStatusRow}><span>Status</span><b>{['active_claimed','partially_redeemed'].includes(giftCardData.status) ? 'READY TO REDEEM' : String(giftCardData.status || '').replaceAll('_',' ').toUpperCase()}</b></div>{giftCardData.wallet_platform&&<div style={styles.giftStatusRow}><span>Wallet</span><b>{String(giftCardData.wallet_platform).toUpperCase()} · BOUND</b></div>}
          {giftCardData.status === 'unactivated' ? (
            <div style={styles.giftActionBox}><p style={styles.scanHint}>This is unsold printed inventory. After receiving payment, mark this exact serial as sold/issued. The recipient must then claim it and bind one Wallet before it becomes spendable.</p><button style={styles.giftActivateBtn} disabled={loading} onClick={markGiftCardSold}>{loading?'Saving…':'Mark Sold / Issue'}</button></div>
          ) : giftCardData.status === 'issued_unclaimed' ? (
            <div style={styles.giftActionBox}><p style={styles.scanHint}>This Gift Card has been issued but not claimed yet. Ask the recipient to scan its QR, claim it, and add it to Apple Wallet or Google Wallet.</p></div>
          ) : giftCardData.status === 'claimed_pending_wallet' ? (
            <div style={styles.giftActionBox}><p style={styles.scanHint}>The Gift Card has been claimed, but Wallet binding is not complete yet. It cannot be redeemed until the claimant selects and opens their Wallet pass.</p></div>
          ) : ['active_claimed','partially_redeemed'].includes(giftCardData.status) ? (
            <div style={styles.giftActionBox}>
              {giftCardData.gift_type === 'amount' ? <input style={styles.input} type="number" min="0.01" step="0.01" placeholder="Amount to redeem (₱)" value={giftRedeemAmount} onChange={e=>setGiftRedeemAmount(e.target.value)} /> : <div><div style={{fontWeight:800,marginBottom:7}}>Quantity to redeem</div><input style={styles.input} type="number" min="1" max={giftCardData.remaining_quantity || 1} value={giftRedeemQuantity} onChange={e=>setGiftRedeemQuantity(e.target.value)} /></div>}
              <button style={styles.giftRedeemBtn} disabled={loading} onClick={redeemGiftCard}>{loading?'Processing…':'Redeem Now'}</button>
            </div>
          ) : <div style={styles.giftClosed}>This Gift Card can no longer be redeemed.</div>}
          {!!giftCardData.redemptions?.length && <div style={styles.giftHistory}><b>Recent redemptions</b>{giftCardData.redemptions.slice(0,6).map((r,i)=><div key={r.id||i} style={styles.giftHistoryRow}><span>{r.redeemed_at ? new Date(r.redeemed_at).toLocaleString() : 'Redemption'}</span><b>{giftCardData.gift_type==='amount'?`-₱${Number(r.amount||0).toLocaleString()}`:`-${r.quantity||0}`}</b></div>)}</div>}
          <button style={styles.scanAgainBtn} onClick={resetScan}>🔄 Scan Next</button>
        </div>
      ) : networkScanId ? (
        <div style={styles.customerCard}>
          <h2 style={{fontSize:21,color:'#174d3c'}}>Loyalty Tree Benefits</h2>
          <p style={{fontSize:12,lineHeight:1.7,color:'#64748b'}}>This linked card identifies LT coupons for your business. Another business's customer details and loyalty program are not opened here.</p>
          <BenefitsCashier API_BASE={API_BASE} businessSlug={businessSlug} customerPublicId={networkScanId} ownerToken={isOwner ? sessionToken : undefined} staffSessionToken={!isOwner ? sessionToken : undefined} onRedeemed={() => setMessage('✅ LT Benefits coupon used at this business.')} />
          <button style={styles.scanAgainBtn} onClick={resetScan}>🔄 Scan Next</button>
        </div>
      ) : !customerData ? (
        <div style={styles.scanSection}>
          <div style={styles.scanCard}>
            <h3 style={styles.scanTitle}>📷 Scan Customer or Gift Card</h3>
            <div id="reader" style={styles.reader}></div>
            <p style={styles.scanHint}>Scan any LoyaltyTree loyalty card or Gift Card QR with the camera or a USB 2D scanner.</p>

            <button style={styles.manualBtn} onClick={() => setShowManual(true)}>
              ✏️ Enter ID Manually
            </button>
          </div>

          {showManual && (
            <div style={styles.manualCard}>
              <h4>Manual Entry</h4>
              <input
                style={styles.input}
                placeholder="Customer ID or Gift Card code"
                value={manualId}
                onChange={e => setManualId(e.target.value)}
              />
              <button style={styles.btn} onClick={() => {
                if (!manualId) return
                const raw = manualId.trim()
                const giftIdentifier = giftIdentifierFromScan(raw)
                giftIdentifier ? fetchGiftCard(giftIdentifier) : fetchCustomer(raw)
              }}>
                Find Card
              </button>
              <button style={styles.backBtn} onClick={() => setShowManual(false)}>
                Back
              </button>
            </div>
          )}
        </div>
      ) : (
        <div style={styles.customerCard}>
          {/* Customer Info */}
          <div style={{
            ...styles.customerHeader,
            background: cardExperience.soft,
            border: `1px solid ${cardExperience.border}`,
            borderRadius: 16,
            padding: 14,
          }}>
            <div style={{
              ...styles.customerAvatar,
              background: cardExperience.accent,
            }}>{customerData.name?.[0]?.toUpperCase()}</div>
            <div style={{flex: 1}}>
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                fontWeight: 800,
                color: cardExperience.accent,
                textTransform: 'uppercase',
                letterSpacing: .5,
                marginBottom: 4,
              }}>
                {cardExperience.icon} {cardExperience.label} · {BUSINESS_ICONS[customerData.business_type] || '🏪'}
              </div>
              <h3 style={styles.customerName}>{customerData.name}</h3>
              <p style={styles.customerMeta}>
                {customerData.card_type === 'hybrid'
                  ? `${customerData.membership_status.toUpperCase()}${customerData.membership_expires_at ? ` • until ${customerData.membership_expires_at}` : ''} • ${hybridLoyaltyType === 'points' ? `${customerData.points_balance} reward points` : `${customerData.stamp_count}/${customerData.reward_threshold} reward stamps`}${hybridTierEnabled ? ` • ${customerData.vip_tier?.name || 'Tier'} (${tierProgress} Tier ${tierUsesStamps ? 'stamps' : 'points'})` : ''}`
                  : customerData.card_type === 'employee'
                  ? `ID ${customerData.employee_id_number || '—'}${customerData.employee_start_date ? ` • Started ${customerData.employee_start_date}` : ''}`
                  : customerData.card_type === 'points'
                  ? `${customerData.points_balance} points`
                  : customerData.card_type === 'multipass'
                  ? `${customerData.sessions_remaining}/${customerData.sessions_total} sessions left`
                  : customerData.card_type === 'vip'
                  ? `${customerData.vip_tier?.name || 'Tier'} · ${vipUsesStamps ? `${customerData.tier_stamp_count || 0} Tier stamps` : `${customerData.vip_points || 0} Tier points`}`
                  : customerData.card_type === 'membership'
                  ? (customerData.membership_employee_mode ? `ID ${customerData.employee_id_number || '—'}${customerData.employee_position ? ` • ${customerData.employee_position}` : ''}${customerData.employee_start_date ? ` • Started ${customerData.employee_start_date}` : ''}` : `${customerData.membership_status.toUpperCase()}${customerData.membership_expires_at ? ` • until ${customerData.membership_expires_at}` : ''}`)
                  : `${customerData.stamp_count} rings • ${customerData.reward_threshold - (customerData.stamp_count % customerData.reward_threshold)} to fruit`}
              </p>
            </div>
          </div>

          <div style={{
            margin: '10px 0 2px',
            padding: '7px 10px',
            borderRadius: 8,
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            color: '#475569',
            fontSize: 11,
            fontWeight: 800,
            textAlign: 'center',
          }}>
            SERVER CARD TYPE: {String(customerData.card_type || 'none').toUpperCase()}
          </div>

          {customerData.card_type === 'hybrid' ? (
            <>
              <div style={{
                ...styles.pointsBalanceBox,
                background: ['active','lifetime'].includes(customerData.membership_status) ? '#dcfce7' : '#fee2e2',
                marginBottom: 10,
              }}>
                <span style={{...styles.pointsBalanceNumber,fontSize:26}}>
                  {customerData.membership_status.toUpperCase()}
                </span>
                <span style={styles.pointsBalanceLabel}>
                  {customerData.membership_status === 'lifetime'
                    ? 'Lifetime membership'
                    : customerData.membership_expires_at
                    ? `Membership until ${customerData.membership_expires_at}`
                    : 'No active membership'}
                </span>
              </div>
              {hybridLoyaltyType === 'points' ? (
                <>
                  <div style={styles.pointsBalanceBox}>
                    <span style={styles.pointsBalanceNumber}>{customerData.points_balance}</span>
                    <span style={styles.pointsBalanceLabel}>points</span>
                    {customerData.points_cap_limit && <span style={{...styles.pointsBalanceLabel,marginTop:4}}>Maximum balance: {Number(customerData.points_cap_limit).toLocaleString()} pts</span>}
                  </div>
                  {customerData.points_prizes?.length > 0 && (
                    <div style={styles.prizeList}>
                      {customerData.points_prizes.map(prize => {
                        const affordable = customerData.points_balance >= prize.points_cost
                        return <div key={prize.id} style={{...styles.prizeRow,opacity:affordable?1:.5}}>
                          <div><div style={styles.prizeName}>{prize.name}</div><div style={styles.prizeCost}>{prize.points_cost} pts</div></div>
                          <button style={{...styles.prizeRedeemBtn,background:affordable?'#2563eb':'#cbd5e1',cursor:affordable?'pointer':'not-allowed'}} disabled={!affordable||loading} onClick={()=>redeemPrize(prize)}>Redeem</button>
                        </div>
                      })}
                    </div>
                  )}
                </>
              ) : (
                <div style={styles.stampVisual}>
                  {Array.from({length:customerData.reward_threshold||8}).map((_,i)=><div key={i} style={{...styles.stampDot,background:i<(customerData.stamp_count%(customerData.reward_threshold||8))?'#0d9488':'#e2e8f0'}}>{i<(customerData.stamp_count%(customerData.reward_threshold||8))?'🍃':''}</div>)}
                </div>
              )}
              {hybridTierEnabled && (
                <div style={{margin:'12px 0',padding:'12px 13px',borderRadius:12,background:'#fefce8',border:'1px solid #fde68a'}}>
                  <div style={{fontSize:10,fontWeight:900,color:'#92400e',letterSpacing:.6}}>CURRENT TIER</div>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:10,marginTop:4}}>
                    <strong style={{fontSize:18,color:'#713f12'}}>👑 {customerData.vip_tier?.name || 'Tier'}</strong>
                    <span style={{fontSize:12,fontWeight:800,color:'#92400e'}}>{tierProgress.toLocaleString()} Tier {tierUsesStamps ? 'stamps' : 'points'}</span>
                  </div>
                  {customerData.vip_next_tier && <div style={{fontSize:11,color:'#78716c',marginTop:5}}>{Math.max(0,Number(customerData.vip_next_tier.threshold||0)-tierProgress).toLocaleString()} Tier {tierUsesStamps ? 'stamps' : 'points'} to {customerData.vip_next_tier.name}</div>}
                </div>
              )}
              {customerData.membership_unlock?.enabled && (
                <div style={{margin:'10px 0 12px',padding:'11px 12px',borderRadius:12,background:customerData.membership_unlock.unlocked?'#ecfdf5':'#fff7ed',border:`1px solid ${customerData.membership_unlock.unlocked?'#a7f3d0':'#fed7aa'}`}}>
                  <div style={{fontSize:10,fontWeight:900,color:customerData.membership_unlock.unlocked?'#047857':'#9a3412',letterSpacing:.6}}>MEMBERSHIP BENEFITS</div>
                  <div style={{fontSize:13,fontWeight:800,color:'#334155',marginTop:4}}>{customerData.membership_unlock.unlocked ? '🔓 Full benefits unlocked' : `🔒 Challenge progress ${customerData.membership_unlock.current || 0}/${customerData.membership_unlock.threshold || 7}`}</div>
                  {!customerData.membership_unlock.unlocked && <div style={{fontSize:11,color:'#78716c',marginTop:3}}>{customerData.membership_unlock.remaining || 0} more Tier {customerData.membership_unlock.unit || (tierUsesStamps?'stamps':'points')} to unlock full benefits</div>}
                </div>
              )}
              {customerData.membership_benefits?.length > 0 && <div style={{margin:'14px 0'}}>
                <div style={{fontSize:12,fontWeight:900,color:'#334155',marginBottom:8}}>MEMBER BENEFITS · {customerData.membership_name}</div>
                <div style={styles.prizeList}>
                  {customerData.membership_benefits.map(benefit => {
                    const remaining = benefit.remaining_in_window
                    const rule = remaining == null ? 'Unlimited' : `${remaining} remaining`
                    const next = benefit.next_available_at ? ` · resets ${new Date(benefit.next_available_at).toLocaleString()}` : ''
                    return <div key={benefit.id} style={{...styles.prizeRow,opacity:benefit.available?1:.58}}>
                      <div style={{minWidth:0}}><div style={styles.prizeName}>{benefit.name}</div><div style={styles.prizeCost}>{benefit.available?rule:(benefit.unavailable_reason||'Unavailable')}{next}</div></div>
                      <button style={{...styles.prizeRedeemBtn,background:benefit.available?'#0d9488':'#cbd5e1',cursor:benefit.available?'pointer':'not-allowed'}} disabled={!benefit.available||loading} onClick={()=>redeemMembershipBenefit(benefit)}>{benefit.benefit_type?.includes('discount')?'Apply':'Redeem'}</button>
                    </div>
                  })}
                </div>
              </div>}
            </>
          ) : customerData.card_type === 'employee' ? (
            <>
              <div style={{...styles.pointsBalanceBox,background:'#eff6ff',border:'1px solid #bfdbfe'}}>
                <span style={{...styles.pointsBalanceNumber,fontSize:24}}>🪪 {customerData.employee_id_number || 'No ID'}</span>
                <span style={styles.pointsBalanceLabel}>{customerData.name}</span>
              </div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:8,margin:'12px 0'}}>
                <div style={{padding:'10px 11px',borderRadius:10,background:'#f8fafc',border:'1px solid #e2e8f0'}}>
                  <div style={{fontSize:9.5,fontWeight:900,color:'#64748b',letterSpacing:.55}}>BIRTHDAY</div>
                  <div style={{fontSize:12.5,fontWeight:800,color:'#334155',marginTop:4}}>{formatBirthdayMonthDay(customerData)}</div>
                </div>
                <div style={{padding:'10px 11px',borderRadius:10,background:'#f8fafc',border:'1px solid #e2e8f0'}}>
                  <div style={{fontSize:9.5,fontWeight:900,color:'#64748b',letterSpacing:.55}}>STARTED</div>
                  <div style={{fontSize:12.5,fontWeight:800,color:'#334155',marginTop:4}}>{customerData.employee_start_date || '—'}</div>
                </div>
              </div>
              {customerData.employee_time_tracking_enabled && (
                <div style={{padding:'11px 12px',borderRadius:12,background:customerData.employee_attendance?.is_clocked_in?'#dcfce7':'#f8fafc',border:`1px solid ${customerData.employee_attendance?.is_clocked_in?'#86efac':'#e2e8f0'}`,marginBottom:12}}>
                  <div style={{fontSize:10,fontWeight:900,color:customerData.employee_attendance?.is_clocked_in?'#047857':'#64748b',letterSpacing:.6}}>ATTENDANCE</div>
                  <div style={{fontSize:13,fontWeight:850,color:'#334155',marginTop:4}}>{customerData.employee_attendance?.is_clocked_in ? '🟢 TIMED IN' : '⚪ TIMED OUT'}</div>
                  {customerData.employee_attendance?.last_at && <div style={{fontSize:10.5,color:'#64748b',marginTop:3}}>Last activity: {new Date(customerData.employee_attendance.last_at).toLocaleString()}</div>}
                </div>
              )}
              {customerData.membership_benefits?.length > 0 ? (
                <div style={{margin:'14px 0'}}>
                  <div style={{fontSize:12,fontWeight:900,color:'#334155',marginBottom:8}}>EMPLOYEE BENEFITS · {customerData.membership_name}</div>
                  <div style={styles.prizeList}>{customerData.membership_benefits.map(benefit => {
                    const remaining = benefit.remaining_in_window
                    return <div key={benefit.id} style={{...styles.prizeRow,opacity:benefit.available?1:.58}}>
                      <div style={{minWidth:0}}>
                        <div style={styles.prizeName}>{benefit.name}</div>
                        <div style={styles.prizeCost}>{benefit.available ? (remaining == null ? 'Unlimited' : `${remaining} remaining`) : (benefit.unavailable_reason || 'Unavailable')}{benefit.next_available_at ? ` · resets ${new Date(benefit.next_available_at).toLocaleString()}` : ''}</div>
                      </div>
                      <button style={{...styles.prizeRedeemBtn,background:benefit.available?'#1d4ed8':'#cbd5e1',cursor:benefit.available?'pointer':'not-allowed'}} disabled={!benefit.available||loading} onClick={()=>redeemMembershipBenefit(benefit)}>{benefit.benefit_type?.includes('discount')?'Apply':'Redeem'}</button>
                    </div>
                  })}</div>
                </div>
              ) : <div style={{fontSize:12,color:'#94a3b8',textAlign:'center',padding:'12px 0'}}>No employee benefits configured for this card.</div>}
            </>
          ) : customerData.card_type === 'points' ? (
            <>
              {/* Points Balance */}
              <div style={styles.pointsBalanceBox}>
                <span style={styles.pointsBalanceNumber}>{customerData.points_balance}</span>
                <span style={styles.pointsBalanceLabel}>points</span>
                {customerData.points_cap_limit && (
                  <span style={{ ...styles.pointsBalanceLabel, marginTop: 4 }}>
                    Maximum balance: {Number(customerData.points_cap_limit).toLocaleString()} pts
                  </span>
                )}
              </div>

              {/* Prize catalog - every prize is listed, greyed out and
                  unclickable until the customer's balance covers it. */}
              {customerData.points_prizes?.length > 0 && (
                <div style={styles.prizeList}>
                  {customerData.points_prizes.map(prize => {
                    const affordable = customerData.points_balance >= prize.points_cost
                    return (
                      <div key={prize.id} style={{ ...styles.prizeRow, opacity: affordable ? 1 : 0.5 }}>
                        <div>
                          <div style={styles.prizeName}>{prize.name}</div>
                          <div style={styles.prizeCost}>{prize.points_cost} pts</div>
                        </div>
                        <button
                          style={{
                            ...styles.prizeRedeemBtn,
                            ...(affordable ? {} : styles.prizeRedeemBtnDisabled),
                          }}
                          onClick={() => redeemPrize(prize)}
                          disabled={loading || !affordable}
                        >
                          {loading ? '...' : '🎁 Redeem'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          ) : customerData.card_type === 'multipass' ? (
            <>
              {/* Sessions Balance */}
              <div style={styles.pointsBalanceBox}>
                <span style={styles.pointsBalanceNumber}>{customerData.sessions_remaining}</span>
                <span style={styles.pointsBalanceLabel}>of {customerData.sessions_total} sessions left</span>
              </div>

              {customerData.multipass_description && (
                <p style={styles.multipassDescription}>{customerData.multipass_description}</p>
              )}

              {customerData.multipass_expires_at && (
                <p style={styles.multipassExpiry}>
                  {isMultipassExpired ? '⏰ Expired' : 'Valid until'} {customerData.multipass_expires_at}
                </p>
              )}
            </>
          ) : customerData.card_type === 'vip' ? (
            <>
              <div style={styles.pointsBalanceBox}>
                <span style={{...styles.pointsBalanceNumber,fontSize:28}}>👑 {customerData.vip_tier?.name||'VIP'}</span>
                <span style={styles.pointsBalanceLabel}>{vipUsesStamps ? `${customerData.tier_stamp_count || 0} Tier stamps` : `${customerData.vip_points||0} Tier points`}</span>
              </div>
              {vipTierPerks(customerData.vip_tier).length > 0 && (
                <div style={{marginTop:10,padding:'10px 12px',borderRadius:12,background:'#fff',border:'1px solid #f1f5f9'}}>
                  <div style={{fontSize:10,fontWeight:900,color:'#64748b',letterSpacing:.6,marginBottom:6}}>CURRENT BENEFITS</div>
                  {vipTierPerks(customerData.vip_tier).map((b,i)=><div key={i} style={{fontSize:13,color:'#475569',margin:'4px 0'}}>✓ {b}</div>)}
                </div>
              )}
              {vipUsesStamps && customerData.vip_next_tier && (
                <div style={{marginTop:10,padding:'10px 12px',borderRadius:12,background:'#fff',border:'1px solid #fde68a'}}>
                  <div style={{fontSize:10,fontWeight:900,color:'#92400e',letterSpacing:.6}}>NEXT TIER · {String(customerData.vip_next_tier.name||'').toUpperCase()}</div>
                  <div style={{fontSize:12,color:'#78716c',marginTop:4}}>{Math.max(0,Number(customerData.vip_next_tier.threshold||0)-Number(customerData.tier_stamp_count||0))} Tier stamps to go</div>
                  {vipTierPerks(customerData.vip_next_tier).map((b,i)=><div key={`stamp-next-${i}`} style={{fontSize:12,color:'#475569',margin:'4px 0'}}>✓ {b}</div>)}
                  {(customerData.vip_next_tier.coupons||[]).map((c,i)=><div key={c.id||i} style={{fontSize:12,color:'#92400e',margin:'4px 0'}}>🎟️ {c.reward_text}</div>)}
                </div>
              )}
            </>
          ) : customerData.card_type === 'membership' ? (
            <>
              {customerData.membership_employee_mode ? <>
                <div style={{...styles.pointsBalanceBox,background:'#eff6ff',border:'1px solid #bfdbfe'}}>
                  <span style={{...styles.pointsBalanceNumber,fontSize:24}}>🪪 {customerData.employee_id_number || 'No ID'}</span>
                  <span style={styles.pointsBalanceLabel}>{customerData.employee_position || 'Employee'}</span>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:8,margin:'12px 0'}}>
                  <div style={{padding:'10px 11px',borderRadius:10,background:'#f8fafc',border:'1px solid #e2e8f0'}}><div style={{fontSize:9.5,fontWeight:900,color:'#64748b',letterSpacing:.55}}>STARTED WHEN</div><div style={{fontSize:12.5,fontWeight:800,color:'#334155',marginTop:4}}>{customerData.employee_start_date || '—'}</div></div>
                  <div style={{padding:'10px 11px',borderRadius:10,background:'#f8fafc',border:'1px solid #e2e8f0'}}><div style={{fontSize:9.5,fontWeight:900,color:'#64748b',letterSpacing:.55}}>BIRTHDAY</div><div style={{fontSize:12.5,fontWeight:800,color:'#334155',marginTop:4}}>{formatBirthdayMonthDay(customerData)}</div></div>
                </div>
                {customerData.employee_time_tracking_enabled && <div style={{padding:'11px 12px',borderRadius:12,background:customerData.employee_attendance?.is_clocked_in?'#dcfce7':'#f8fafc',border:`1px solid ${customerData.employee_attendance?.is_clocked_in?'#86efac':'#e2e8f0'}`,marginBottom:12}}>
                  <div style={{fontSize:10,fontWeight:900,color:customerData.employee_attendance?.is_clocked_in?'#047857':'#64748b',letterSpacing:.6}}>TIME STATUS</div>
                  <div style={{fontSize:13,fontWeight:850,color:'#334155',marginTop:4}}>{customerData.employee_attendance?.is_clocked_in ? '🟢 TIMED IN' : '⚪ TIMED OUT'}</div>
                  {customerData.employee_attendance?.last_at && <div style={{fontSize:10.5,color:'#64748b',marginTop:3}}>Last activity: {new Date(customerData.employee_attendance.last_at).toLocaleString()}</div>}
                </div>}
              </> : <div style={{...styles.pointsBalanceBox,background:['active','lifetime'].includes(customerData.membership_status)?'#dcfce7':'#fee2e2'}}>
                <span style={{...styles.pointsBalanceNumber,fontSize:28}}>{customerData.membership_status.toUpperCase()}</span>
                <span style={styles.pointsBalanceLabel}>{customerData.membership_status==='lifetime'?'Lifetime access':customerData.membership_expires_at?`Active until ${customerData.membership_expires_at}`:'No active subscription'}</span>
              </div>}
              {customerData.membership_benefits?.length > 0 && <div style={{margin:'14px 0'}}>
                <div style={{fontSize:12,fontWeight:900,color:'#334155',marginBottom:8}}>{customerData.membership_employee_mode?'EMPLOYEE BENEFITS':'MEMBER BENEFITS'} · {customerData.membership_name}</div>
                <div style={styles.prizeList}>{customerData.membership_benefits.map(benefit => <div key={benefit.id} style={{...styles.prizeRow,opacity:benefit.available?1:.58}}>
                  <div><div style={styles.prizeName}>{benefit.name}</div><div style={styles.prizeCost}>{benefit.remaining_in_window==null?'Unlimited':`${benefit.remaining_in_window} remaining`}{benefit.unavailable_reason?` · ${benefit.unavailable_reason}`:''}</div></div>
                  <button style={{...styles.prizeRedeemBtn,background:benefit.available?'#0d9488':'#cbd5e1'}} disabled={!benefit.available||loading} onClick={()=>redeemMembershipBenefit(benefit)}>{benefit.benefit_type?.includes('discount')?'Apply':'Redeem'}</button>
                </div>)}</div>
              </div>}
            </>
          ) : (
            /* Stamp Rings */
            <div style={styles.stampVisual}>
              {Array.from({length: customerData.reward_threshold || 8}).map((_, i) => (
                <div key={i} style={{
                  ...styles.stampDot,
                  background: i < (customerData.stamp_count % (customerData.reward_threshold || 8)) ? '#0d9488' : '#e2e8f0',
                }}>
                  {i < (customerData.stamp_count % (customerData.reward_threshold || 8)) ? '🍃' : ''}
                </div>
              ))}
            </div>
          )}

          {/* Reward Banner (stamp cards only) */}
          {usesStamps && customerData.reward_unlocked && (
            <div style={styles.rewardBanner}>
              <span style={styles.rewardEmoji}>🍎</span>
              <span style={styles.rewardText}>Fruit Ready!</span>
            </div>
          )}

          {/* Multipass status banners */}
          {customerData.card_type === 'multipass' && isMultipassExpired && (
            <div style={{...styles.rewardBanner, background: '#fee2e2'}}>
              <span style={styles.rewardEmoji}>⏰</span>
              <span style={{...styles.rewardText, color: '#991b1b'}}>Pass expired - issue a new one</span>
            </div>
          )}
          {customerData.card_type === 'multipass' && !isMultipassExpired && customerData.sessions_remaining <= 0 && (
            <div style={styles.rewardBanner}>
              <span style={styles.rewardEmoji}>🎉</span>
              <span style={styles.rewardText}>All sessions used!</span>
            </div>
          )}

          {customerData.lt_benefits_enabled && <BenefitsCashier API_BASE={API_BASE} businessSlug={businessSlug} customerPublicId={customerData.public_id} ownerToken={isOwner ? sessionToken : undefined} staffSessionToken={!isOwner ? sessionToken : undefined} onRedeemed={() => setMessage('✅ LT Benefits coupon used at this business.')} />}

          {/* Active coupons */}
          {(customerData.active_coupons?.length || customerData.active_coupon) ? (
            <div style={{margin:'12px 0',display:'grid',gap:8}}>
              <div style={{fontSize:10,fontWeight:900,color:'#0f766e',letterSpacing:.65}}>AVAILABLE COUPONS</div>
              {(customerData.active_coupons?.length ? customerData.active_coupons : [customerData.active_coupon]).filter(Boolean).map((coupon,i)=>(
                <div key={coupon.public_id || coupon.id || i} style={{padding:'11px 12px',borderRadius:12,background:'#f0fdfa',border:'1px dashed #5eead4',display:'flex',alignItems:'center',justifyContent:'space-between',gap:10}}>
                  <div style={{minWidth:0}}>
                    <div style={{fontSize:13,fontWeight:850,color:'#0f766e'}}>🎟️ {coupon.reward_text}</div>
                    {coupon.expires_at && <div style={{fontSize:10.5,color:'#64748b',marginTop:3}}>Valid until {coupon.expires_at}</div>}
                  </div>
                  <div style={{display:'grid',gap:6,minWidth:0}}>
                    {coupon.campaign?.manual_winback && coupon.campaign.reward_type === 'percent_discount' &&
                      <input type="number" min="0.01" step="0.01" inputMode="decimal" aria-label="Bill total before Win-Back discount"
                        placeholder="Bill total" style={{...styles.input,width:112}} value={couponTotals[coupon.public_id] || ''}
                        onChange={e=>setCouponTotals(prev=>({...prev,[coupon.public_id]:e.target.value}))} />}
                    <button type="button" style={{...styles.actionBtn,background:'#0d9488',flex:'0 0 auto',padding:'9px 12px',fontSize:11}} onClick={()=>redeemCoupon(coupon)} disabled={loading}>
                      {coupon.campaign?.manual_winback && coupon.campaign.reward_type === 'free_item' ? 'Redeem free item' : 'Redeem'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {/* Card-specific transaction */}
          <div style={{
            margin: '18px 0 10px',
            fontSize: 13,
            fontWeight: 850,
            color: cardExperience.accent,
            textTransform: 'uppercase',
            letterSpacing: .5,
          }}>
            {cardExperience.actionTitle}
          </div>

          {customerData.lt_benefits_enabled && (usesStamps || tierUsesStamps) && <section style={{...styles.pointsSaleSection,background:'#f1f7e9',border:'1px solid #d7e6c4'}} aria-label="Optional purchase for LT Points">
            <label style={{display:'block',fontSize:12,fontWeight:800,color:'#426331'}}>Purchase total for LT Points (PHP)
              <input type="number" min="0.01" max="1000000000" step="0.01" inputMode="decimal" style={{...styles.input,marginTop:8}} placeholder="Optional · actual bill amount" value={ltPurchaseAmount} disabled={loading || !sessionToken} onChange={event => { setLtPurchaseAmount(event.target.value); setLtPurchaseConfirmed(false) }}/>
            </label>
            <label style={{display:'flex',gap:8,fontSize:11,lineHeight:1.6,color:'#647759',marginTop:10}}><input type="checkbox" checked={ltPurchaseConfirmed} disabled={loading || !ltPurchaseAmount || !sessionToken} onChange={event => setLtPurchaseConfirmed(event.target.checked)}/>I confirm this is the actual purchase total for the next stamp transaction.</label>
            <p style={{fontSize:10,color:'#7d8e70',lineHeight:1.6,margin:'8px 0 0'}}>Leave blank for a normal stamp. Scanning a card or adding a stamp without a confirmed bill does not earn LT Points.</p>
          </section>}

          {/* Actions */}
          {isEmployeeExperience && customerData.employee_time_tracking_enabled && (
            <div style={{...styles.pointsSaleSection,background:'#eff6ff',border:'1px solid #bfdbfe'}}>
              <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
                <button
                  style={{...styles.actionBtn,background:'#16a34a',flex:1,minWidth:140}}
                  onClick={()=>recordEmployeeAttendance('time_in')}
                  disabled={loading || customerData.employee_attendance?.is_clocked_in}
                >
                  {loading ? '...' : '🕒 Time In'}
                </button>
                <button
                  style={{...styles.actionBtn,background:'#334155',flex:1,minWidth:140}}
                  onClick={()=>recordEmployeeAttendance('time_out')}
                  disabled={loading || !customerData.employee_attendance?.is_clocked_in}
                >
                  {loading ? '...' : '🕒 Time Out'}
                </button>
              </div>
              <p style={styles.pointsPreview}>{customerData.employee_attendance?.is_clocked_in ? 'Employee is currently timed in.' : 'Employee is currently timed out.'}</p>
            </div>
          )}
          {isEmployeeExperience && !customerData.employee_time_tracking_enabled && (
            <div style={{fontSize:11.5,color:'#64748b',textAlign:'center',padding:'6px 0 12px'}}>Time In / Time Out is disabled for this employee membership. Benefits can still be redeemed above.</div>
          )}
          {usesPoints ? (
            <div style={styles.pointsSaleSection}>
              <div style={styles.pointsSaleRow}>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  placeholder="Amount spent (₱)"
                  value={saleAmount}
                  onChange={e => setSaleAmount(e.target.value)}
                  style={styles.pointsSaleInput}
                />
                <button
                  style={{...styles.actionBtn, background: '#0d9488', flex: 'none', padding: '14px 20px'}}
                  onClick={addPoints}
                  disabled={loading || !saleAmount}
                >
                  {loading ? '...' : '💎 Record Sale'}
                </button>
              </div>
              {saleAmount && (
                <p style={styles.pointsPreview}>
                  {previewPoints > 0
                    ? `= +${previewPoints} point${previewPoints === 1 ? '' : 's'}`
                    : 'Enter a valid amount'}
                </p>
              )}
            </div>
          ) : null}
          {tierUsesPoints ? (
            <div style={{
              ...styles.pointsSaleSection,
              background: '#fefce8',
              border: '1px solid #fde68a',
            }}>
              <div style={styles.pointsSaleRow}>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  placeholder="Tier-qualifying purchase (₱)"
                  value={vipSaleAmount}
                  onChange={e => setVipSaleAmount(e.target.value)}
                  style={styles.pointsSaleInput}
                />
                <button
                  style={{
                    ...styles.actionBtn,
                    background: '#ca8a04',
                    flex: 'none',
                    padding: '14px 20px',
                  }}
                  onClick={recordVipPurchase}
                  disabled={loading || !vipSaleAmount}
                >
                  {loading ? '...' : '👑 Add Tier Points'}
                </button>
              </div>
              {vipSaleAmount && (
                <p style={styles.pointsPreview}>
                  {previewVipPoints > 0
                    ? `₱${Number(vipSaleAmount).toLocaleString()} earns +${previewVipPoints} Tier point${previewVipPoints === 1 ? '' : 's'}`
                    : 'Enter a purchase amount to preview Tier points'}
                </p>
              )}
              <p style={styles.pointsPreview}>
                Earning rule: {customerData.vip_points_per_amount} Tier points for every ₱{customerData.vip_amount_pesos} spent
              </p>
              {customerData.vip_next_tier && (
                <div style={{marginTop:12,padding:'12px 13px',borderRadius:12,background:'#fff',border:'1px solid #fde68a'}}>
                  <div style={{fontSize:10,fontWeight:900,letterSpacing:.65,color:'#92400e'}}>WHEN CUSTOMER REACHES {String(customerData.vip_next_tier.name||'NEXT TIER').toUpperCase()}</div>
                  <div style={{fontSize:11,color:'#78716c',marginTop:3}}>
                    {Math.max(0, Number(customerData.vip_next_tier.threshold||0) - tierProgress).toLocaleString()} Tier {tierUsesStamps ? 'stamps' : 'points'} to go
                  </div>
                  {vipTierPerks(customerData.vip_next_tier).length > 0 && (
                    <div style={{marginTop:9}}>
                      <div style={{fontSize:9.5,fontWeight:900,color:'#64748b',letterSpacing:.55,marginBottom:4}}>BENEFITS YOU WILL RECEIVE</div>
                      {vipTierPerks(customerData.vip_next_tier).map((b,i)=><div key={`vip-next-benefit-${i}`} style={{fontSize:12,color:'#475569',margin:'3px 0'}}>✓ {b}</div>)}
                    </div>
                  )}
                  <div style={{marginTop:9}}>
                    <div style={{fontSize:9.5,fontWeight:900,color:'#64748b',letterSpacing:.55,marginBottom:4}}>COUPONS YOU WILL RECEIVE</div>
                    {(customerData.vip_next_tier.coupons||[]).length ? (customerData.vip_next_tier.coupons||[]).map((coupon,i)=>(
                      <div key={coupon.id||i} style={{fontSize:12,color:'#92400e',margin:'3px 0'}}>🎟️ {coupon.reward_text}{coupon.validity_days?` · valid ${coupon.validity_days} days`:''}</div>
                    )) : <div style={{fontSize:11,color:'#94a3b8'}}>No tier-up coupons.</div>}
                  </div>
                </div>
              )}
            </div>
          ) : null}
          {customerData.card_type === 'multipass' ? (
            <div style={styles.pointsSaleSection}>
              <div style={styles.pointsSaleRow}>
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  placeholder={`Sessions (default ${customerData.multipass_session_count})`}
                  value={customSessionCount}
                  onChange={e => setCustomSessionCount(e.target.value)}
                  style={styles.pointsSaleInput}
                />
                <button
                  style={{...styles.actionBtn, background: '#1a73e8', flex: 'none', padding: '14px 20px'}}
                  onClick={issueMultipass}
                  disabled={loading}
                >
                  {loading ? '...' : '🎫 Issue Pack'}
                </button>
              </div>
              <p style={styles.pointsPreview}>Leave blank to use the default pack size and validity.</p>
            </div>
          ) : null}
          <div style={styles.actions}>
            {usesStamps && (
              <button
                style={{...styles.actionBtn, background: '#0d9488'}}
                onClick={() => addStamp('reward')}
                disabled={loading}
              >
                {loading ? '...' : '🎟️ Add Reward Stamp'}
              </button>
            )}
            {tierUsesStamps && (
              <button
                style={{...styles.actionBtn, background: '#ca8a04'}}
                onClick={() => addStamp('tier')}
                disabled={loading}
              >
                {loading ? '...' : '👑 Add Tier Stamp'}
              </button>
            )}
            {canLogMembershipVisit && (
              <button
                style={{...styles.actionBtn, background: '#0d9488'}}
                onClick={logMembershipVisit}
                disabled={loading || !['active','lifetime'].includes(customerData.membership_status)}
              >
                {loading ? '...' : isEmployeeMembership ? '✅ Mark Present' : entrySource === 'nfc' ? '📡 Log NFC Activity' : '🏋️ Check In Member'}
              </button>
            )}
            {canLogMembershipVisit && !['active','lifetime'].includes(customerData.membership_status) && (
              <div style={{width: '100%', color: '#991b1b', fontWeight: 700, textAlign: 'center'}}>
                Access denied — membership is {customerData.membership_status}.
              </div>
            )}
            {customerData.card_type === 'multipass' && (
              <button
                style={{...styles.actionBtn, background: '#0d9488'}}
                onClick={useMultipassSession}
                disabled={loading || isMultipassExpired || customerData.sessions_remaining <= 0}
              >
                {loading ? '...' : '🎫 Use One Session'}
              </button>
            )}
            {usesStamps && customerData.reward_unlocked && (
              <button
                style={{...styles.actionBtn, background: '#f59e0b'}}
                onClick={redeemReward}
                disabled={loading}
              >
                {loading ? '...' : '🍎 Harvest'}
              </button>
            )}
          </div>

          <button style={styles.scanAgainBtn} onClick={resetScan}>
            🔄 Scan Next
          </button>
        </div>
      )}
    </div>
  )
}

const styles = {
  container: {
    minHeight: '100vh',
    background: 'linear-gradient(180deg, #f0fdf4 0%, #ecfdf5 100%)',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '12px 16px',
    background: 'rgba(255,255,255,0.9)',
    backdropFilter: 'blur(10px)',
    borderBottom: '1px solid rgba(13,148,136,0.1)',
  },
  headerBrand: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  headerLogo: {
    fontSize: 24,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 700,
    color: '#0f766e',
  },
  resetBtn: {
    padding: '6px 12px',
    background: 'transparent',
    border: '1px solid #e2e8f0',
    borderRadius: 8,
    fontSize: 12,
    color: '#64748b',
    cursor: 'pointer',
  },
  loginCard: {
    maxWidth: 360,
    margin: '60px auto',
    padding: 32,
    background: 'white',
    borderRadius: 20,
    boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
    textAlign: 'center',
  },
  logo: {
    fontSize: 48,
    marginBottom: 8,
  },
  title: {
    margin: '0 0 4px 0',
    fontSize: 22,
    fontWeight: 700,
    color: '#0f766e',
  },
  subtitle: {
    margin: '0 0 20px 0',
    fontSize: 14,
    color: '#64748b',
  },
  input: {
    width: '100%',
    padding: '14px 16px',
    marginBottom: 12,
    border: '2px solid #e2e8f0',
    borderRadius: 12,
    fontSize: 16,
    boxSizing: 'border-box',
    WebkitTextSizeAdjust: '100%',
  },
  btn: {
    width: '100%',
    padding: '14px',
    background: '#0d9488',
    color: 'white',
    border: 'none',
    borderRadius: 12,
    fontSize: 16,
    fontWeight: 600,
    cursor: 'pointer',
    marginTop: 4,
  },
  hint: {
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 12,
  },
  errorBox: {
    background: '#fee2e2',
    color: '#991b1b',
    padding: 10,
    borderRadius: 8,
    fontSize: 13,
    marginBottom: 12,
  },
  successToast: {
    margin: '12px 16px',
    padding: '14px 16px',
    background: '#dcfce7',
    color: '#166534',
    borderRadius: 12,
    fontSize: 14,
    fontWeight: 500,
    textAlign: 'center',
  },
  errorToast: {
    margin: '12px 16px',
    padding: '14px 16px',
    background: '#fee2e2',
    color: '#991b1b',
    borderRadius: 12,
    fontSize: 14,
    fontWeight: 500,
    textAlign: 'center',
  },
  debugBox: {
    margin: '4px 16px',
    padding: '6px 10px',
    background: '#f1f5f9',
    color: '#64748b',
    borderRadius: 6,
    fontSize: 10,
    fontFamily: 'monospace',
    wordBreak: 'break-all',
  },
  scanSection: {
    padding: 16,
    maxWidth: 500,
    margin: '0 auto',
  },
  scanCard: {
    background: 'white',
    borderRadius: 16,
    padding: 20,
    boxShadow: '0 2px 12px rgba(0,0,0,0.06)',
    textAlign: 'center',
  },
  scanTitle: {
    margin: '0 0 12px 0',
    fontSize: 18,
    color: '#0f766e',
  },
  reader: {
    borderRadius: 12,
    overflow: 'hidden',
  },
  scanHint: {
    margin: '8px 0 0 0',
    fontSize: 13,
    color: '#94a3b8',
  },
  manualBtn: {
    marginTop: 12,
    padding: '10px 20px',
    background: '#f0fdf4',
    color: '#0d9488',
    border: '1px solid #a7f3d0',
    borderRadius: 10,
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  },
  manualCard: {
    background: 'white',
    borderRadius: 16,
    padding: 20,
    marginTop: 12,
    boxShadow: '0 2px 12px rgba(0,0,0,0.06)',
  },
  backBtn: {
    width: '100%',
    padding: '12px',
    background: 'transparent',
    color: '#64748b',
    border: '1px solid #e2e8f0',
    borderRadius: 10,
    fontSize: 14,
    cursor: 'pointer',
    marginTop: 8,
  },
  customerCard: {
    maxWidth: 420,
    margin: '12px auto',
    padding: 20,
    background: 'white',
    borderRadius: 16,
    boxShadow: '0 2px 12px rgba(0,0,0,0.06)',
  },
  customerHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    marginBottom: 16,
    paddingBottom: 12,
    borderBottom: '1px solid #f1f5f9',
  },
  customerAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    background: 'linear-gradient(135deg, #0d9488, #14b8a6)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'white',
    fontSize: 20,
    fontWeight: 700,
  },
  customerName: {
    margin: '0 0 2px 0',
    fontSize: 18,
    color: '#1e293b',
  },
  customerMeta: {
    margin: 0,
    fontSize: 13,
    color: '#64748b',
  },
  stampVisual: {
    display: 'grid',
    gridTemplateColumns: 'repeat(8, 1fr)',
    gap: 6,
    marginBottom: 16,
  },
  pointsBalanceBox: {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 8,
    padding: '18px 0',
    marginBottom: 16,
    background: '#f0fdfa',
    borderRadius: 12,
  },
  pointsBalanceNumber: {
    fontSize: 34,
    fontWeight: 800,
    color: '#0f766e',
  },
  pointsBalanceLabel: {
    fontSize: 14,
    fontWeight: 600,
    color: '#0d9488',
  },
  pointsSaleSection: {
    marginBottom: 12,
  },
  pointsSaleRow: {
    display: 'flex',
    gap: 10,
  },
  pointsPreview: {
    margin: '6px 2px 0',
    fontSize: 13,
    fontWeight: 600,
    color: '#0f766e',
  },
  pointsSaleInput: {
    flex: 1,
    padding: '14px 16px',
    border: '1.5px solid #e2e8f0',
    borderRadius: 10,
    fontSize: 15,
    outline: 'none',
    boxSizing: 'border-box',
  },
  multipassDescription: {
    textAlign: 'center',
    fontSize: 13.5,
    color: '#475569',
    margin: '0 0 12px',
  },
  multipassExpiry: {
    textAlign: 'center',
    fontSize: 12.5,
    color: '#94a3b8',
    margin: '0 0 12px',
  },
  prizeList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    marginBottom: 16,
  },
  prizeRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 14px',
    background: '#f8fafc',
    borderRadius: 10,
    border: '1px solid #e2e8f0',
  },
  prizeName: {
    fontSize: 14,
    fontWeight: 600,
    color: '#0f172a',
  },
  prizeCost: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  prizeRedeemBtn: {
    padding: '8px 14px',
    borderRadius: 8,
    border: 'none',
    background: '#f59e0b',
    color: 'white',
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  prizeRedeemBtnDisabled: {
    background: '#cbd5e1',
    cursor: 'not-allowed',
  },
  stampDot: {
    aspectRatio: '1',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 12,
  },
  rewardBanner: {
    background: 'linear-gradient(135deg, #fef3c7, #fde68a)',
    borderRadius: 10,
    padding: 12,
    textAlign: 'center',
    marginBottom: 16,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  rewardEmoji: {
    fontSize: 20,
  },
  rewardText: {
    fontSize: 15,
    fontWeight: 700,
    color: '#92400e',
  },
  actions: {
    display: 'flex',
    gap: 10,
    marginBottom: 12,
  },
  actionBtn: {
    flex: 1,
    padding: '14px',
    color: 'white',
    border: 'none',
    borderRadius: 10,
    fontSize: 15,
    fontWeight: 600,
    cursor: 'pointer',
  },
  giftCardPanel:{maxWidth:560,margin:'20px auto',padding:'0 16px 28px'},
  giftHero:{background:'linear-gradient(135deg,#0d9488,#0f766e)',color:'#fff',borderRadius:22,padding:22,boxShadow:'0 18px 45px rgba(15,118,110,.18)'},
  giftEyebrow:{fontSize:11,fontWeight:900,letterSpacing:1.4,opacity:.8},
  giftTitle:{margin:'7px 0 2px',fontSize:25},giftCode:{fontFamily:'monospace',fontSize:12,opacity:.75},
  giftBalanceLabel:{fontSize:10,fontWeight:900,letterSpacing:1.2,marginTop:20,opacity:.75},giftBalance:{fontSize:38,fontWeight:900,marginTop:2},giftItem:{fontSize:13,opacity:.85,marginTop:2},
  giftStatusRow:{display:'flex',justifyContent:'space-between',alignItems:'center',background:'#fff',border:'1px solid #dbe7e5',borderRadius:13,padding:'13px 14px',marginTop:12,fontSize:12,color:'#475569'},
  giftActionBox:{background:'#fff',border:'1px solid #dbe7e5',borderRadius:16,padding:16,marginTop:12},giftActivateBtn:{width:'100%',padding:14,border:0,borderRadius:11,background:'#0f172a',color:'#fff',fontSize:15,fontWeight:800,cursor:'pointer'},giftRedeemBtn:{width:'100%',padding:14,border:0,borderRadius:11,background:'#0d9488',color:'#fff',fontSize:15,fontWeight:800,cursor:'pointer',marginTop:10},
  giftClosed:{padding:15,borderRadius:13,background:'#f1f5f9',color:'#64748b',textAlign:'center',marginTop:12,fontWeight:700},giftHistory:{background:'#fff',border:'1px solid #dbe7e5',borderRadius:14,padding:14,marginTop:12,fontSize:12},giftHistoryRow:{display:'flex',justifyContent:'space-between',gap:12,padding:'8px 0',borderBottom:'1px solid #f1f5f9',color:'#64748b'},
  scanAgainBtn: {
    width: '100%',
    padding: '12px',
    background: '#f1f5f9',
    color: '#64748b',
    border: 'none',
    borderRadius: 10,
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  },
}

export default CashierApp
