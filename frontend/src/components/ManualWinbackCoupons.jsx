import React, { useEffect, useRef, useState } from 'react'
import './manual-winback.css'

export default function ManualWinbackCoupons({ API_BASE, user, inactivityDays }) {
  const [kind, setKind] = useState('percent_discount')
  const [freeItem, setFreeItem] = useState('')
  const [percent, setPercent] = useState('10')
  const [days, setDays] = useState('7')
  const [preview, setPreview] = useState(null)
  const [receipt, setReceipt] = useState(null)
  const [batch, setBatch] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState('')
  const busy = useRef(false)
  const scope = useRef('')
  const scopeKey = JSON.stringify([user?.business_slug, user?.token, inactivityDays])
  scope.current = scopeKey
  const base = `${API_BASE}/api/v1/business/${encodeURIComponent(user?.business_slug || '')}/winback-coupons`
  const item = freeItem.trim()
  const validReward = kind === 'free_item' ? item.length >= 2 && item.length <= 80 && !(/[<>\u0000-\u001f\u007f]/.test(item)) :
    /^\d+$/.test(percent) && Number(percent) >= 1 && Number(percent) <= 100
  const valid = validReward && Number.isInteger(inactivityDays) && inactivityDays >= 7 && inactivityDays <= 365
  const terms = { reward_kind:kind, ...(kind === 'free_item' ? { free_item:item } : { discount_percent:Number(percent) }),
    validity_days:Number(days), inactivity_days:inactivityDays }

  useEffect(() => { setPreview(null); setReceipt(null); setBatch(''); setError('') }, [scopeKey])

  async function request(path, payload, signal) {
    const res = await fetch(base + path, {
      method: payload ? 'POST' : 'GET', signal,
      headers: { Authorization:`Bearer ${user.token}`, ...(payload ? { 'Content-Type':'application/json' } : {}) },
      ...(payload ? { body:JSON.stringify(payload) } : {}),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Win-Back coupons are unavailable.')
    return data
  }

  async function act(action) {
    if (busy.current || !valid || (action === 'approve' && (!preview?.issuance_ready || !preview?.eligible))) return
    const requestScope = scopeKey
    busy.current = true
    setPending(action); setError('')
    try {
      const result = await request('/' + action, action === 'approve' ? { ...terms, approval:preview.approval } : terms)
      if (requestScope !== scope.current) return
      if (action === 'preview') {
        setPreview(result); setBatch(''); setReceipt(null)
      } else {
        setPreview(null); setBatch(result.issued ? result.batch_id : ''); setReceipt({ ...result, eligibilitySkipped:result.skipped })
      }
    } catch (e) {
      if (requestScope !== scope.current) return
      if (action === 'approve') setPreview(null)
      setError(e.message || 'Could not finish the request.')
    } finally {
      busy.current = false
      setPending('')
    }
  }

  useEffect(() => {
    if (!batch) return
    const controller = new AbortController()
    let timer, tries = 0
    async function poll() {
      try {
        const result = await request('/batches/' + batch, undefined, controller.signal)
        if (controller.signal.aborted) return
        setReceipt(prev => ({ ...prev, ...result }))
        if (!(result.queued || result.processing)) return
      } catch {
        if (controller.signal.aborted) return
      }
      if (++tries < 30) timer = setTimeout(poll, 2000)
    }
    poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [batch, scopeKey])

  function update(setter) {
    return event => { setter(event.target.value); setPreview(null); setError('') }
  }

  return <section className="lt-winback-coupon" aria-label="Win-Back coupons">
    <div className="lt-winback-heading">
      <div><span>MANUAL CAMPAIGN</span><h4>Win-Back coupons</h4></div>
      <strong>Owner approval required</strong>
    </div>
    <p>Offer a single-use discount or free item to qualifying inactive members after {inactivityDays} days without recorded loyalty activity.</p>
    <div className="lt-winback-fields">
      <label>Reward type<select value={kind} disabled={!!pending} onChange={update(setKind)}>
        <option value="percent_discount">Discount (%)</option><option value="free_item">Free item</option>
      </select></label>
      {kind === 'free_item' ?
        <label>Free item name<input type="text" value={freeItem} maxLength={80} placeholder="e.g. Iced latte" disabled={!!pending} onChange={update(setFreeItem)} /></label> :
        <label>Percentage off<input type="number" min="1" max="100" step="1" value={percent} disabled={!!pending} onChange={update(setPercent)} /></label>}
      <label>Coupon validity<select value={days} disabled={!!pending} onChange={update(setDays)}>{[3,7,14,30].map(d => <option key={d} value={d}>{d} days</option>)}</select></label>
      <button type="button" disabled={!valid || !!pending} onClick={() => act('preview')}>{pending === 'preview' ? 'Checking…' : 'Preview recipients'}</button>
    </div>
    {preview && <div className="lt-winback-review">
      {preview.inactivity && <div className="lt-winback-activity-totals" aria-label="Customer inactivity breakdown">
        <div><strong>{preview.inactivity.inactive_total}</strong><span>No recorded activity in {inactivityDays} days</span></div>
        <div><strong>{preview.eligible}</strong><span>Eligible for this coupon batch</span></div>
        <p>Includes {preview.inactivity.previously_active} previously active and {preview.inactivity.never_active} with no activity since signup.
          {' '}{preview.inactivity.inactive_without_opt_in} of these customers haven’t opted in to promos.</p>
        {preview.inactivity.eligible_before_daily_limit > preview.eligible &&
          <p>{preview.inactivity.eligible_before_daily_limit} meet the coupon rules; the remaining daily limit is {preview.daily_remaining}.</p>}
      </div>}
      <div className="lt-winback-summary"><strong>{preview.inactivity ? 'Coupon preview' : `${preview.eligible} eligible ${preview.eligible === 1 ? 'member' : 'members'}`}</strong><span>{preview.reward_label} · Valid through {preview.expires_at}</span></div>
      <p>One coupon per eligible member for this period of inactivity. {kind === 'free_item' && 'Staff confirm and hand over one listed item at the counter. '}</p>
      {typeof preview.inactivity?.notifications_opted_in === 'number' && <p role="status">
        <strong>{preview.inactivity.notifications_opted_in} of {preview.eligible}</strong> in this batch have opted in to promo notifications.
      </p>}
      <p>Members can get the coupon without a notification. Promo alerts are only attempted for opted-in members with a saved Google Wallet pass. Apple Wallet does not send this promo alert.</p>
      {!preview.issuance_ready && <p role="status">Preview only. Live coupon issuance is not enabled.</p>}
      <button type="button" className="lt-winback-approve" disabled={!!pending || !preview.issuance_ready || !preview.eligible}
        onClick={() => act('approve')}>{pending === 'approve' ? 'Approving…' : 'Approve & issue coupons'}</button>
    </div>}
    {receipt && <div className="lt-winback-review" role="status">
      <strong>{receipt.issued} {receipt.issued === 1 ? 'coupon' : 'coupons'} issued</strong>
      {receipt.eligibilitySkipped > 0 && <p>{receipt.eligibilitySkipped} members became ineligible before approval.</p>}
      {typeof receipt.submitted === 'number' ?
        <p>{receipt.submitted} notification requests accepted by Google Wallet · {receipt.skipped} not sent · {receipt.failed} failed · {receipt.queued + receipt.processing} unconfirmed. Device delivery isn’t confirmed.</p> :
        <p>{receipt.issued ? 'Checking notification status…' : 'No notifications sent.'}</p>}
    </div>}
    {error && <p className="lt-winback-error" role="alert">{error}</p>}
  </section>
}
