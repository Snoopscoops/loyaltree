import React, { useState, useEffect } from 'react'
import WalletPassPreview from './WalletPassPreview'
import { buildWalletPassPreview } from './walletPassPreviewModel'
import { CARD_EDITOR_STEPS, SOLID_WALLET_STYLE, cardStepError, cardPublishError } from './simpleCardEditorModel'

const DESCRIPTION_LIMIT = 140

const STAMP_ICON_OPTIONS = [
  { value: 'circle', symbol: '●', label: 'Circle' },
  { value: 'star', symbol: '★', label: 'Star' },
  { value: 'heart', symbol: '♥', label: 'Heart' },
  { value: 'coffee', symbol: '☕', label: 'Coffee' },
  { value: 'gift', symbol: '🎁', label: 'Gift' },
  { value: 'leaf', symbol: '🌿', label: 'Leaf' },
]

function cleanVipBenefits(benefits, discountPercent = 0) {
  const discount = Number(discountPercent || 0)
  const out = []
  const seen = new Set()
  ;(benefits || []).forEach(value => {
    const text = String(value || '').trim()
    if (!text) return
    const match = text.match(/^(\d+(?:\.\d+)?)\s*%\s*(?:discount|off)$/i)
    if (match && discount > 0 && Math.abs(Number(match[1]) - discount) < 0.000001) return
    const key = text.replace(/\s+/g, ' ').toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(text)
  })
  return out
}

function vipTierPerks(tier) {
  if (!tier) return []
  const discount = Number(tier.discount_percent || 0)
  const items = []
  if (discount > 0) items.push(`${Number.isInteger(discount) ? discount : Number(discount.toFixed(2))}% discount`)
  return [...items, ...cleanVipBenefits(tier.benefits || [], discount)]
}

const TIER_ZERO_ID = 'tier-0'

function makeTierZero(color = '#0d9488') {
  return {
    id: TIER_ZERO_ID, name: 'Member', threshold: 0, color: color || '#0d9488',
    discount_percent: 0, benefits: [], coupons: [], active: true,
  }
}

function ensureTierZero(tiers, fallbackColor = '#0d9488') {
  const source = (Array.isArray(tiers) ? tiers : []).filter(t => t && typeof t === 'object').map(t => ({...t}))
  if (!source.length) return [makeTierZero(fallbackColor)]
  const baseIndex = source.findIndex(t => Number(t.threshold || 0) === 0)
  if (baseIndex < 0) return [makeTierZero(fallbackColor), ...source]
  const base = source.splice(baseIndex, 1)[0]
  base.threshold = 0
  base.active = true
  if (!base.id) base.id = TIER_ZERO_ID
  if (!String(base.name || '').trim()) base.name = 'Member'
  if (!base.color) base.color = fallbackColor || '#0d9488'
  return [base, ...source]
}

function isTierZero(tier, index) {
  return index === 0 && Number(tier?.threshold || 0) === 0
}

// Drop this into OwnerDashboard, e.g.:
//   import LoyaltyCardCustomizer from './LoyaltyCardCustomizer'
//   <LoyaltyCardCustomizer API_BASE={API_BASE} user={user} onSaved={loadData} />
// It reads/writes the same /loyalty-config endpoint main.py already exposes,
// and the "publish" button also hits /wallet-class, same as before.
// onSaved is optional - call it (e.g. your existing loadData) to refresh any
// parent state that depends on the program, such as OwnerDashboard's
// `program` used for the customer card preview modal.
function LoyaltyCardCustomizer({ API_BASE, user, onSaved, guided = false, programPublicId = '' }) {
  const encodedProgramId = programPublicId ? encodeURIComponent(programPublicId) : ''
  const programQuery = encodedProgramId ? `?program_id=${encodedProgramId}` : ''
  const configReadQuery = encodedProgramId ? `?program_id=${encodedProgramId}&` : '?'
  const [form, setForm] = useState({
    card_type: 'stamp', // Hybrid can combine Subscription + Points + Stamps + optional Tier
    hybrid_loyalty_type: 'points', // legacy/native primary metric; Points wins when both are enabled
    hybrid_points_enabled: true,
    hybrid_stamps_enabled: false,
    hybrid_tier_enabled: false,
    hybrid_tier_progression_type: 'stamps',
    tier_stamp_once_per_day: false,
    subscription_enrollment_mode: 'manual',
    card_name: '',
    primary_color: '#0d9488',
    reward_name: '',
    stamp_goal: 8,
    stamp_display_style: 'number',
    stamp_icon: 'star',
    stamp_rewards: [{ id: 'legacy-final', stamps: 8, reward_name: 'Free Service' }],
    stamp_once_per_day: false,
    lt_points_per_stamp: 1,
    stamp_reset_after_final: true,
    reward_expiry_days: 30,
    card_expiration_enabled: false,
    card_validity_days: 365,
    hybrid_points_expiration_enabled: false,
    hybrid_points_validity_days: 365,
    hybrid_stamps_expiration_enabled: false,
    hybrid_stamps_validity_days: 365,
    hybrid_tier_expiration_enabled: false,
    hybrid_tier_validity_days: 365,
    program_logo_url: '',
    hero_image_url: '',
    wallet_banner_mode: 'standard',
    wallet_progress_type: 'auto',
    wallet_progress_filled_icon_url: '',
    wallet_progress_empty_icon_url: '',
    wallet_progress_scale: 1,
    wallet_progress_density: 0.56,
    wallet_progress_align: 'center',
    wallet_progress_offset: 0.5,
    wallet_detail_font_scale: 1,
    wallet_style: 'classic',
    wallet_secondary_color: '#14b8a6',
    wallet_show_background: true,
    description: '',
    google_review_url: '',
    // Custom Wallet actions shown in Google Wallet links / primary CTA and
    // Apple Wallet Pass Details. These are normal HTTPS destinations and are
    // separate from LoyaltyTree's signed Order Ahead action.
    wallet_actions: [],
    // Points card only
    points_per_amount: 10,
    points_amount_pesos: 100,
    points_cap_limit: '',
    points_notes: '',
    points_prizes: [],
    // Welcome Reward (issued once per customer identity + program)
    welcome_reward_enabled: false,
    welcome_reward_trigger: 'join',
    welcome_reward_type: 'redeemable',
    welcome_reward_name: '',
    welcome_reward_value: '',
    welcome_reward_validity_days: 30,
    welcome_reward_min_purchase: 0,
    welcome_reward_stacking_enabled: true,
    // Membership / Hybrid subscription
    membership_name: '',
    membership_duration_days: 30,
    membership_price: 0,
    membership_services: [], // legacy display compatibility
    membership_benefits: [],
    membership_terms: '',
    membership_expiry_reminders_enabled: true,
    membership_expiry_reminder_days: [7, 3, 1, 0],
    membership_expiry_reminder_message: '',
    membership_visit_logging_enabled: true,
    membership_quick_checkin: false,
    membership_benefits_unlock_enabled: false,
    membership_benefits_unlock_threshold: 7,
    // Employee Membership mode (keeps card_type='membership')
    membership_employee_mode: false,
    employee_attendance_enabled: false,
    employee_time_tracking_enabled: false,
    // Legacy Employee Card only (existing programs remain editable)
    employee_benefits: [],
    // VIP / Tier card only
    vip_points_per_amount: 10,
    vip_amount_pesos: 100,
    vip_progression_type: 'points',
    vip_stamps_enabled: false, // legacy mirror; UI source of truth is vip_progression_type
    vip_tiers: [
      { id: TIER_ZERO_ID, name: 'Member', threshold: 0, color: '#0d9488', discount_percent: 0, benefits: [], coupons: [], active: true },
      { id: 'silver', name: 'Silver', threshold: 1000, color: '#64748b', discount_percent: 5, benefits: [], coupons: [], active: true },
      { id: 'gold', name: 'Gold', threshold: 3000, color: '#ca8a04', discount_percent: 10, benefits: ['Priority service'], coupons: [], active: true },
    ],
    // Multipass card only
    multipass_session_count: 12,
    multipass_validity_days: 90,
  })
  const [loading, setLoading] = useState(true)
  const [publishing, setPublishing] = useState(false)
  const [walletClassId, setWalletClassId] = useState(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  // Photo upload state, keyed by form field ('program_logo_url' /
  // 'hero_image_url'). Same signed-Cloudinary-upload flow the vehicle
  // photo uploader (AddVehicleModal) uses - see uploadImage() below.
  const [imageUpload, setImageUpload] = useState({
    program_logo_url: { uploading: false, error: '' },
    hero_image_url: { uploading: false, error: '' },
    wallet_progress_filled_icon_url: { uploading: false, error: '' },
    wallet_progress_empty_icon_url: { uploading: false, error: '' },
  })
  // 'picker' shows the Stamp vs Points choice first; 'form' shows the
  // full editor for whichever type is selected. Starts on 'form' once
  // fetchConfig confirms a card type was already saved (is_configured) -
  // re-showing the picker every time would be redundant for a business
  // that already chose at onboarding. Only a genuinely new business (no
  // saved program yet) lands on 'picker'. Owners can still get back to
  // the picker any time via the "Change card type" button in the form.
  const [step, setStep] = useState('picker')
  const [guidedStep, setGuidedStep] = useState(0)
  const guidedRootRef=React.useRef(null)
  useEffect(()=>{const root=guidedRootRef.current;if(root){const parent=root.closest('.lt-setup-body');if(parent)parent.scrollTop=0;else root.scrollIntoView({block:'start'})}},[guidedStep])
  const [advancedEditing, setAdvancedEditing] = useState(false)
  const [configReady, setConfigReady] = useState(false)
  const [welcomeAnswered, setWelcomeAnswered] = useState(false)
  const [existingCardType, setExistingCardType] = useState(null)
  const simpleEditor = guided || !advancedEditing
  const [guidedError, setGuidedError] = useState('')
  const [guidedMobile, setGuidedMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth <= 640)
  const [previewSurface, setPreviewSurface] = useState('apple')
  const [previewTierId, setPreviewTierId] = useState('')
  const [hybridEditorSection, setHybridEditorSection] = useState('subscription')
  const [hybridRewardEditorType, setHybridRewardEditorType] = useState('points')
  const [showMobilePreview, setShowMobilePreview] = useState(false)
  const [plan, setPlan] = useState('starter')
  const [planFeatures, setPlanFeatures] = useState({ hybrid_cards: false, gift_cards: false, dynamic_progress_banner: false })
  const [branches, setBranches] = useState([])
  const [branchesLoading, setBranchesLoading] = useState(false)
  const [branchReviewError, setBranchReviewError] = useState('')
  const [agreementSettings, setAgreementSettings] = useState({
    program_exists: false,
    mode: 'off',
    draft_title: 'Customer Terms & Conditions',
    draft_body: '',
    draft_acknowledgment_text: 'I have read and agree to these terms.',
    current_version: null,
    versions: [],
  })
  const [agreementLoading, setAgreementLoading] = useState(false)
  const [agreementSaving, setAgreementSaving] = useState(false)
  const [agreementPublishing, setAgreementPublishing] = useState(false)
  const [agreementError, setAgreementError] = useState('')
  const [agreementSaved, setAgreementSaved] = useState(false)

  useEffect(() => {
    const onResize = () => setGuidedMobile(window.innerWidth <= 640)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])


  useEffect(() => {
    if (form.card_type !== 'hybrid') return
    if (hybridRewardEditorType === 'points' && form.hybrid_points_enabled === false && form.hybrid_stamps_enabled === true) {
      setHybridRewardEditorType('stamp')
    } else if (hybridRewardEditorType === 'stamp' && form.hybrid_stamps_enabled !== true && form.hybrid_points_enabled !== false) {
      setHybridRewardEditorType('points')
    }
  }, [form.card_type, form.hybrid_points_enabled, form.hybrid_stamps_enabled, hybridRewardEditorType])

  // New-prize draft form (points card)
  const [prizeDraft, setPrizeDraft] = useState({ name: '', points_cost: '', description: '' })
  const [prizeError, setPrizeError] = useState('')
  const [stampRewardDraft, setStampRewardDraft] = useState({ stamps: '', reward_name: '' })
  const [stampRewardError, setStampRewardError] = useState('')
  const [benefitDraft, setBenefitDraft] = useState({
    name: '', benefit_type: 'free_item', value: '', description: '',
    usage_limit: '1', reset_period: 'daily', unlimited: false,
  })
  const [benefitError, setBenefitError] = useState('')

  useEffect(() => {
    fetchConfig()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programPublicId])

  useEffect(() => {
    fetchBranches()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.business_slug, user?.token])


  useEffect(() => {
    fetchCustomerAgreement()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programPublicId, user?.business_slug, user?.token])

  const fetchConfig = async () => {
    setConfigReady(false)
    setGuidedStep(0)
    setWelcomeAnswered(false)
    setLoading(true)
    setError('')
    try {
      const res = await fetch(
        `${API_BASE}/api/v1/business/${user.business_slug}/loyalty-config${configReadQuery}_=${Date.now()}`,
        { cache: 'no-store' }
      )
      const data = await res.json()
      if (res.ok) {
        setPlan(String(data.plan || 'starter').toLowerCase())
        setPlanFeatures({
          hybrid_cards: data.plan_features?.hybrid_cards === true,
          gift_cards: data.plan_features?.gift_cards === true,
          dynamic_progress_banner: data.plan_features?.dynamic_progress_banner === true,
        })
        setForm(f => ({
          ...f,
          card_type: ['stamp', 'points', 'membership', 'multipass', 'vip', 'hybrid', 'employee'].includes(data.card_type) ? data.card_type : 'stamp',
          hybrid_loyalty_type: ['points','stamp'].includes(data.hybrid_loyalty_type) ? data.hybrid_loyalty_type : 'points',
          hybrid_points_enabled: typeof data.hybrid_points_enabled === 'boolean' ? data.hybrid_points_enabled : data.hybrid_loyalty_type !== 'stamp',
          hybrid_stamps_enabled: typeof data.hybrid_stamps_enabled === 'boolean' ? data.hybrid_stamps_enabled : data.hybrid_loyalty_type === 'stamp',
          hybrid_tier_enabled: data.hybrid_tier_enabled === true,
          hybrid_tier_progression_type: ['points','stamps'].includes(data.hybrid_tier_progression_type) ? data.hybrid_tier_progression_type : 'stamps',
          tier_stamp_once_per_day: data.tier_stamp_once_per_day === true,
          subscription_enrollment_mode: data.subscription_enrollment_mode === 'automatic' ? 'automatic' : 'manual',
          card_name: data.card_name || '',
          primary_color: data.primary_color || '#0d9488',
          reward_name: data.reward_name || '',
          stamp_goal: data.stamp_goal || 8,
          stamp_display_style: data.stamp_display_style === 'logo' ? 'icon' : (['number','icon'].includes(data.stamp_display_style) ? data.stamp_display_style : 'number'),
          stamp_icon: STAMP_ICON_OPTIONS.some(opt => opt.value === data.stamp_icon) ? data.stamp_icon : 'star',
          stamp_rewards: Array.isArray(data.stamp_rewards) && data.stamp_rewards.length
            ? data.stamp_rewards
            : [{ id: 'legacy-final', stamps: data.stamp_goal || 8, reward_name: data.reward_name || 'Free Service' }],
          stamp_once_per_day: data.stamp_once_per_day === true,
          lt_points_per_stamp: data.lt_points_per_stamp == null || data.lt_points_per_stamp === '' ? 1 : Number(data.lt_points_per_stamp),
          stamp_reset_after_final: data.stamp_reset_after_final !== false,
          reward_expiry_days: data.reward_expiry_days || 30,
          card_expiration_enabled: data.card_expiration_enabled === true,
          card_validity_days: data.card_validity_days ?? 365,
          hybrid_points_expiration_enabled: data.hybrid_points_expiration_enabled === true,
          hybrid_points_validity_days: data.hybrid_points_validity_days ?? 365,
          hybrid_stamps_expiration_enabled: data.hybrid_stamps_expiration_enabled === true,
          hybrid_stamps_validity_days: data.hybrid_stamps_validity_days ?? 365,
          hybrid_tier_expiration_enabled: data.hybrid_tier_expiration_enabled === true,
          hybrid_tier_validity_days: data.hybrid_tier_validity_days ?? 365,
          program_logo_url: data.program_logo_url || '',
          hero_image_url: data.hero_image_url || '',
          wallet_banner_mode: data.plan_features?.dynamic_progress_banner === true && data.wallet_banner_mode === 'progress' ? 'progress' : 'standard',
          wallet_progress_type: ['auto','stamps','sessions','points','tier'].includes(data.wallet_progress_type) ? data.wallet_progress_type : 'auto',
          wallet_progress_filled_icon_url: data.wallet_progress_filled_icon_url || '',
          wallet_progress_empty_icon_url: data.wallet_progress_empty_icon_url || '',
          wallet_progress_scale: Number(data.wallet_progress_scale) >= 0.7 && Number(data.wallet_progress_scale) <= 1.3 ? Number(data.wallet_progress_scale) : 1,
          wallet_progress_density: Number(data.wallet_progress_density) >= 0.4 && Number(data.wallet_progress_density) <= 1.05 ? Number(data.wallet_progress_density) : 0.56,
          wallet_progress_align: ['start','center','end'].includes(data.wallet_progress_align) ? data.wallet_progress_align : 'center',
          wallet_progress_offset: Number(data.wallet_progress_offset) >= 0 && Number(data.wallet_progress_offset) <= 1 ? Number(data.wallet_progress_offset) : (data.wallet_progress_align === 'start' ? 0 : data.wallet_progress_align === 'end' ? 1 : 0.5),
          wallet_detail_font_scale: Number(data.wallet_detail_font_scale) >= 0.75 && Number(data.wallet_detail_font_scale) <= 1.5 ? Number(data.wallet_detail_font_scale) : 1,
          wallet_style: data.wallet_style === 'minimal' ? 'classic' : data.wallet_style === 'modern' ? 'gradient' : (['classic','gradient','premium'].includes(data.wallet_style) ? data.wallet_style : 'gradient'),
          wallet_secondary_color: data.wallet_secondary_color || '#14b8a6',
          wallet_show_background: data.wallet_show_background !== false,
          description: data.description || '',
          google_review_url: data.google_review_url || '',
          wallet_actions: Array.isArray(data.wallet_actions)
            ? data.wallet_actions.slice(0, 5).map((action, i) => ({
                id: action?.id || `action-${i+1}`,
                label: action?.label || '',
                url: action?.url || '',
                enabled: action?.enabled !== false,
                primary: action?.primary === true,
              }))
            : [],
          points_per_amount: data.points_per_amount ?? 10,
          points_amount_pesos: data.points_amount_pesos ?? 100,
          points_cap_limit: data.points_cap_limit ?? '',
          points_notes: data.points_notes || '',
          points_prizes: Array.isArray(data.points_prizes) ? data.points_prizes : [],
          welcome_reward_enabled: data.welcome_reward_enabled === true,
          welcome_reward_trigger: data.welcome_reward_trigger === 'first_purchase' ? 'first_purchase' : 'join',
          welcome_reward_type: ['redeemable','points','stamps','fixed_discount','percentage_discount'].includes(data.welcome_reward_type) ? data.welcome_reward_type : 'redeemable',
          welcome_reward_name: data.welcome_reward_name || '',
          welcome_reward_value: data.welcome_reward_value ?? '',
          welcome_reward_validity_days: data.welcome_reward_validity_days ?? 30,
          welcome_reward_min_purchase: data.welcome_reward_min_purchase ?? 0,
          welcome_reward_stacking_enabled: data.welcome_reward_stacking_enabled !== false,
          membership_name: data.membership_name || '',
          membership_duration_days: data.membership_duration_days ?? 30,
          membership_price: data.membership_price ?? 0,
          membership_services: Array.isArray(data.membership_services) ? data.membership_services : [],
          membership_benefits: Array.isArray(data.membership_benefits) && data.membership_benefits.length
            ? data.membership_benefits
            : (Array.isArray(data.membership_services) ? data.membership_services : []).map((name, i) => ({
                id: `legacy-${i+1}`, name, benefit_type: 'custom', value: null, description: null,
                usage_limit: null, reset_period: 'never', active: true,
              })),
          membership_terms: data.membership_terms || '',
          membership_expiry_reminders_enabled: data.membership_expiry_reminders_enabled !== false,
          membership_expiry_reminder_days: Array.isArray(data.membership_expiry_reminder_days)
            ? data.membership_expiry_reminder_days.map(Number).filter(v => [7,3,1,0].includes(v))
            : [7,3,1,0],
          membership_expiry_reminder_message: data.membership_expiry_reminder_message || '',
          membership_visit_logging_enabled: data.membership_visit_logging_enabled !== false,
          membership_quick_checkin: data.membership_quick_checkin === true,
          membership_benefits_unlock_enabled: data.membership_benefits_unlock_enabled === true,
          membership_benefits_unlock_threshold: data.membership_benefits_unlock_threshold ?? 7,
          membership_employee_mode: data.membership_employee_mode === true,
          employee_attendance_enabled: data.employee_attendance_enabled === true,
          employee_time_tracking_enabled: data.employee_time_tracking_enabled === true,
          employee_benefits: Array.isArray(data.employee_benefits) ? data.employee_benefits : [],
          vip_points_per_amount: data.vip_points_per_amount ?? 10,
          vip_amount_pesos: data.vip_amount_pesos ?? 100,
          vip_progression_type: ['points','stamps'].includes(data.vip_progression_type)
            ? data.vip_progression_type
            : (data.vip_stamps_enabled === true ? 'stamps' : 'points'),
          vip_stamps_enabled: (
            data.vip_progression_type === 'stamps'
            || (!data.vip_progression_type && data.vip_stamps_enabled === true)
          ),
          vip_tiers: ensureTierZero(
            Array.isArray(data.vip_tiers) && data.vip_tiers.length
              ? data.vip_tiers.map(t => ({
                  ...t,
                  coupons: Array.isArray(t.coupons)
                    ? t.coupons.map((c, ci) => ({
                        id: c.id || `coupon-${ci+1}`,
                        reward_text: c.reward_text || '',
                        validity_days: c.validity_days ?? 30,
                        active: c.active !== false,
                      }))
                    : (t.coupon_enabled === true && t.coupon_reward_text
                        ? [{ id: `legacy-${t.id || 'tier'}`, reward_text: t.coupon_reward_text, validity_days: t.coupon_validity_days ?? 30, active: true }]
                        : []),
                }))
              : f.vip_tiers,
            data.primary_color || f.primary_color || '#0d9488'
          ),
          multipass_session_count: data.multipass_session_count ?? 12,
          multipass_validity_days: data.multipass_validity_days ?? 90,
        }))
        setWalletClassId(data.google_wallet_class_id || null)
        setExistingCardType(data.is_configured ? data.card_type : null)
        setWelcomeAnswered(data.is_configured === true)
        setConfigReady(true)
        // Already chose a card type (at onboarding or a previous edit) -
        // skip straight to the editor instead of making them re-pick.
        if (data.is_configured && !guided) setStep('form')
      } else {
        setError(data.detail || 'Failed to load your card settings')
      }
    } catch (err) {
      setError('Network error')
    }
    setLoading(false)
  }

  const fetchBranches = async () => {
    if (!user?.business_slug || !user?.token) {
      setBranches([])
      return
    }
    setBranchesLoading(true)
    setBranchReviewError('')
    try {
      const res = await fetch(
        `${API_BASE}/api/v1/business/${user.business_slug}/branches`,
        {
          cache: 'no-store',
          headers: { 'Authorization': `Bearer ${user.token}` },
        }
      )
      const data = await res.json().catch(() => [])
      if (!res.ok) {
        const detail = data?.detail
        throw new Error(typeof detail === 'string' ? detail : 'Could not load branches')
      }
      setBranches((Array.isArray(data) ? data : []).map(branch => ({
        ...branch,
        google_review_url: branch?.google_review_url || '',
        _saved_google_review_url: branch?.google_review_url || '',
      })))
    } catch (err) {
      setBranches([])
      setBranchReviewError(err?.message || 'Could not load branch review links')
    } finally {
      setBranchesLoading(false)
    }
  }

  const fetchCustomerAgreement = async () => {
    if (!user?.business_slug || !user?.token) return
    setAgreementLoading(true)
    setAgreementError('')
    try {
      const res = await fetch(
        `${API_BASE}/api/v1/business/${user.business_slug}/customer-agreement${programQuery}`,
        {
          cache: 'no-store',
          headers: { 'Authorization': `Bearer ${user.token}` },
        }
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Could not load customer agreement')
      setAgreementSettings(current => ({
        ...current,
        ...data,
        mode: ['off','checkbox','signature'].includes(data.mode) ? data.mode : 'off',
        draft_title: data.draft_title || 'Customer Terms & Conditions',
        draft_body: data.draft_body || '',
        draft_acknowledgment_text: data.draft_acknowledgment_text || 'I have read and agree to these terms.',
        versions: Array.isArray(data.versions) ? data.versions : [],
      }))
    } catch (err) {
      setAgreementError(err?.message || 'Could not load customer agreement')
    } finally {
      setAgreementLoading(false)
    }
  }

  const updateAgreement = (key, value) => {
    setAgreementSettings(current => ({ ...current, [key]: value }))
    setAgreementSaved(false)
    setAgreementError('')
  }

  const saveCustomerAgreementDraft = async () => {
    if (!user?.token) throw new Error('Your owner session expired. Please sign in again.')
    if (!agreementSettings.program_exists) throw new Error('Publish/save this loyalty card first, then add customer terms.')
    const res = await fetch(`${API_BASE}/api/v1/business/${user.business_slug}/customer-agreement${programQuery}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        mode: agreementSettings.mode || 'off',
        draft_title: String(agreementSettings.draft_title || '').trim() || null,
        draft_body: String(agreementSettings.draft_body || '').trim() || null,
        draft_acknowledgment_text: String(agreementSettings.draft_acknowledgment_text || '').trim() || 'I have read and agree to these terms.',
      }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Could not save customer agreement draft')
    setAgreementSettings(current => ({ ...current, ...data }))
    return data
  }

  const handleSaveAgreementDraft = async () => {
    if (agreementSaving || agreementPublishing) return
    setAgreementSaving(true)
    setAgreementError('')
    setAgreementSaved(false)
    try {
      await saveCustomerAgreementDraft()
      setAgreementSaved(true)
      setTimeout(() => setAgreementSaved(false), 2500)
    } catch (err) {
      setAgreementError(err?.message || 'Could not save customer agreement draft')
    } finally {
      setAgreementSaving(false)
    }
  }

  const handlePublishAgreement = async () => {
    if (agreementSaving || agreementPublishing) return
    if (agreementSettings.mode === 'off') {
      setAgreementError('Choose Checkbox Only or Terms + Signature before publishing.')
      return
    }
    if (!String(agreementSettings.draft_title || '').trim()) {
      setAgreementError('Enter an agreement title before publishing.')
      return
    }
    if (!String(agreementSettings.draft_body || '').trim()) {
      setAgreementError('Enter the customer terms before publishing.')
      return
    }
    setAgreementPublishing(true)
    setAgreementError('')
    setAgreementSaved(false)
    try {
      await saveCustomerAgreementDraft()
      const res = await fetch(`${API_BASE}/api/v1/business/${user.business_slug}/customer-agreement/publish${programQuery}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${user.token}` },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Could not publish customer agreement')
      setAgreementSettings(current => ({ ...current, ...data }))
      setAgreementSaved(true)
      setTimeout(() => setAgreementSaved(false), 3000)
    } catch (err) {
      setAgreementError(err?.message || 'Could not publish customer agreement')
    } finally {
      setAgreementPublishing(false)
    }
  }

  const updateBranchReviewUrl = (branchPublicId, value) => {
    setBranches(current => current.map(branch => (
      branch.public_id === branchPublicId
        ? { ...branch, google_review_url: value }
        : branch
    )))
    setSaved(false)
    setBranchReviewError('')
  }

  const saveBranchReviewLinks = async () => {
    if (!['growth', 'pro'].includes(String(plan || '').toLowerCase())) return
    if (!user?.token) throw new Error('Your owner session expired. Please sign in again.')

    const dirtyBranches = branches.filter(branch => (
      String(branch.google_review_url || '').trim()
      !== String(branch._saved_google_review_url || '').trim()
    ))
    if (!dirtyBranches.length) return

    const savedById = {}
    for (const branch of dirtyBranches) {
      const url = String(branch.google_review_url || '').trim()
      if (url && !/^https?:\/\//i.test(url)) {
        throw new Error(`${branch.name || 'Branch'} review link must start with https://`)
      }

      const res = await fetch(
        `${API_BASE}/api/v1/business/${user.business_slug}/branches/${encodeURIComponent(branch.public_id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${user.token}`,
          },
          body: JSON.stringify({ google_review_url: url || null }),
        }
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const detail = data?.detail
        throw new Error(
          `${branch.name || 'Branch'}: ${typeof detail === 'string' ? detail : 'Could not save Google review link'}`
        )
      }
      savedById[branch.public_id] = {
        ...branch,
        ...data,
        google_review_url: data?.google_review_url || '',
        _saved_google_review_url: data?.google_review_url || '',
      }
    }

    setBranches(current => current.map(branch => savedById[branch.public_id] || branch))
    setBranchReviewError('')
  }

  const update = (key, value) => {
    setForm(f => ({ ...f, [key]: value }))
    setSaved(false)
  }

  const updateVipProgression = (type) => {
    const normalized = type === 'stamps' ? 'stamps' : 'points'
    setForm(f => ({
      ...f,
      vip_progression_type: normalized,
      vip_stamps_enabled: normalized === 'stamps',
    }))
    setSaved(false)
  }


  const updateHybridTierProgression = (type) => {
    const normalized = type === 'points' ? 'points' : 'stamps'
    setForm(f => ({ ...f, hybrid_tier_progression_type: normalized }))
    setSaved(false)
  }


  const setHybridRewardEngine = (type, enabled) => {
    const key = type === 'stamp' ? 'hybrid_stamps_enabled' : 'hybrid_points_enabled'
    const otherType = type === 'stamp' ? 'points' : 'stamp'
    const otherEnabled = type === 'stamp' ? form.hybrid_points_enabled !== false : form.hybrid_stamps_enabled === true
    // Never leave a Hybrid card with zero reward engines. If this is the last
    // enabled one, ignore the uncheck instead of producing an invalid setup.
    if (!enabled && !otherEnabled) return
    setForm(f => ({
      ...f,
      [key]: enabled,
      hybrid_loyalty_type: enabled && type === 'points' ? 'points' : (!enabled && f.hybrid_loyalty_type === type ? otherType : f.hybrid_loyalty_type),
    }))
    setHybridRewardEditorType(enabled ? type : otherType)
    setSaved(false)
  }

  const updateVipTier = (index, patch) => {
    const tiers = ensureTierZero(form.vip_tiers, form.primary_color)
    update('vip_tiers', tiers.map((tier, i) => {
      if (i !== index) return tier
      const next = { ...tier, ...patch }
      if (i === 0) {
        next.threshold = 0
        next.active = true
      }
      return next
    }))
  }

  const addVipTier = () => {
    const tiers = ensureTierZero(form.vip_tiers, form.primary_color)
    const maxThreshold = Math.max(0, ...tiers.map(t => Number(t.threshold) || 0))
    const usesStamps = form.card_type === 'vip'
      ? form.vip_progression_type === 'stamps'
      : form.hybrid_tier_progression_type !== 'points'
    update('vip_tiers', [
      ...tiers,
      {
        id: Math.random().toString(16).slice(2, 14),
        name: 'New Tier', threshold: maxThreshold + (usesStamps ? 1 : 500), color: '#64748b', discount_percent: 0,
        benefits: [], coupons: [], active: true,
      },
    ])
  }

  const addVipCoupon = (tierIndex) => {
    const tier = (form.vip_tiers || [])[tierIndex] || {}
    const coupons = Array.isArray(tier.coupons) ? tier.coupons : []
    if (coupons.length >= 20) return
    updateVipTier(tierIndex, {
      coupons: [...coupons, {
        id: Math.random().toString(16).slice(2, 14),
        reward_text: '', validity_days: 30, active: true,
      }],
    })
  }

  const updateVipCoupon = (tierIndex, couponIndex, patch) => {
    const tier = (form.vip_tiers || [])[tierIndex] || {}
    const coupons = Array.isArray(tier.coupons) ? tier.coupons : []
    updateVipTier(tierIndex, {
      coupons: coupons.map((coupon, i) => i === couponIndex ? { ...coupon, ...patch } : coupon),
    })
  }

  const removeVipCoupon = (tierIndex, couponIndex) => {
    const tier = (form.vip_tiers || [])[tierIndex] || {}
    const coupons = Array.isArray(tier.coupons) ? tier.coupons : []
    updateVipTier(tierIndex, { coupons: coupons.filter((_, i) => i !== couponIndex) })
  }

  const renderVipTierEditor = (tier, i, compact = false) => {
    const tierCoupons = Array.isArray(tier.coupons) ? tier.coupons : []
    const baseTier = isTierZero(tier, i)
    return (
      <div key={tier.id || i} style={{...styles.vipTierCard,...(baseTier?{borderColor:'#5eead4',background:'#f0fdfa'}:{})}}>
        <div style={styles.vipTierHeader}>
          <div style={{display:'flex',alignItems:'center',gap:10,minWidth:0}}>
            <span style={{...styles.vipTierColorDot,background:tier.color || '#64748b'}} />
            <div style={{minWidth:0}}>
              <div style={styles.vipTierEyebrow}>{baseTier ? 'Tier 0 · Base Member' : `Tier ${i}`}</div>
              <div style={styles.vipTierTitle}>{tier.name || (baseTier ? 'Member' : 'Unnamed tier')}</div>
            </div>
          </div>
          {baseTier
            ? <span style={{fontSize:11,fontWeight:900,color:'#0f766e',background:'#ccfbf1',border:'1px solid #99f6e4',borderRadius:999,padding:'6px 9px'}}>Default tier</span>
            : <button type="button" style={styles.vipRemoveTierBtn} onClick={() => update('vip_tiers', ensureTierZero(form.vip_tiers, form.primary_color).filter((_, j) => j !== i))}>Remove tier</button>}
        </div>

        <div style={{display:'grid',gridTemplateColumns:guidedMobile || compact ? '1fr' : 'minmax(180px,1fr) 150px 110px',gap:10}}>
          <div>
            <label style={styles.miniLabel}>Tier name</label>
            <input style={styles.input} value={tier.name || ''} placeholder={baseTier ? 'Member' : 'Gold'} onChange={e => updateVipTier(i,{name:e.target.value})}/>
          </div>
          <div>
            <label style={styles.miniLabel}>{baseTier ? 'Starts at · fixed' : 'Starts at'}</label>
            <div style={styles.inputWithSuffix}><input disabled={baseTier} style={{...styles.input,border:0,padding:'11px 10px',...(baseTier?{background:'#f1f5f9',color:'#64748b',cursor:'not-allowed'}:{})}} type="number" min="0" value={baseTier ? 0 : (tier.threshold ?? 0)} onChange={e => !baseTier && updateVipTier(i,{threshold:Number(e.target.value)})}/><span>{tierUsesStamps ? 'stamps' : 'pts'}</span></div>
          </div>
          <div>
            <label style={styles.miniLabel}>Tier color {form.card_type === 'hybrid' ? '· card accent' : ''}</label>
            <input type="color" style={styles.vipColorInput} value={tier.color || '#64748b'} onChange={e => updateVipTier(i,{color:e.target.value})}/>
          </div>
        </div>
        {baseTier && <div style={{fontSize:11.5,color:'#0f766e',fontWeight:700,marginTop:8}}>Every new member starts at Tier 0. You can change its name and color, but its threshold stays at 0.</div>}

        <div style={styles.vipSubsection}>
          <div style={styles.vipSubsectionHeader}>
            <div><div style={styles.vipSubsectionTitle}>Tier benefits</div><div style={styles.vipSubsectionHint}>These remain available while the customer is in this tier.</div></div>
          </div>
          <div style={{display:'grid',gridTemplateColumns:guidedMobile || compact ? '1fr' : '145px 1fr',gap:10}}>
            <div>
              <label style={styles.miniLabel}>Ongoing discount</label>
              <div style={styles.inputWithSuffix}><input style={{...styles.input,border:0,padding:'11px 10px'}} type="number" min="0" max="100" value={tier.discount_percent || 0} onChange={e => updateVipTier(i,{discount_percent:Number(e.target.value)})}/><span>%</span></div>
            </div>
            <div>
              <label style={styles.miniLabel}>Other benefits</label>
              <textarea style={{...styles.textarea,width:'100%',boxSizing:'border-box'}} rows={compact?3:4}
                value={(tier.benefits || []).join('\n')}
                onChange={e => updateVipTier(i,{benefits:e.target.value.split('\n').map(v=>v.trim()).filter(Boolean)})}
                placeholder={'Priority service\nMember-only offers'}/>
            </div>
          </div>
        </div>

        <div style={{...styles.vipSubsection,background:'#f8fbff',borderColor:'#dbeafe'}}>
          <div style={styles.vipSubsectionHeader}>
            <div>
              <div style={styles.vipSubsectionTitle}>Coupons unlocked at this tier</div>
              <div style={styles.vipSubsectionHint}>Each coupon is issued once when the customer reaches this tier. Add as many as you need.</div>
            </div>
            <span style={styles.vipCouponCount}>{tierCoupons.length} coupon{tierCoupons.length === 1 ? '' : 's'}</span>
          </div>

          {tierCoupons.length === 0 ? (
            <div style={styles.vipCouponEmpty}>No coupons yet. Customers can still receive the ongoing tier benefits above.</div>
          ) : (
            <div style={{display:'flex',flexDirection:'column',gap:8}}>
              {tierCoupons.map((coupon, ci) => (
                <div key={coupon.id || ci} style={styles.vipCouponRow}>
                  <div style={{flex:1,minWidth:0}}>
                    <label style={styles.miniLabel}>Coupon {ci + 1}</label>
                    <input style={styles.input} maxLength={200} value={coupon.reward_text || ''}
                      onChange={e => updateVipCoupon(i,ci,{reward_text:e.target.value})}
                      placeholder="e.g. Free drink on your next visit"/>
                  </div>
                  <div style={{width:guidedMobile || compact?'100%':135}}>
                    <label style={styles.miniLabel}>Valid for</label>
                    <div style={styles.inputWithSuffix}><input style={{...styles.input,border:0,padding:'11px 10px'}} type="number" min="1" max="3650" value={coupon.validity_days || 30}
                      onChange={e => updateVipCoupon(i,ci,{validity_days:Number(e.target.value)})}/><span>days</span></div>
                  </div>
                  <button type="button" aria-label={`Remove coupon ${ci+1}`} style={styles.vipCouponRemoveBtn} onClick={() => removeVipCoupon(i,ci)}>×</button>
                </div>
              ))}
            </div>
          )}

          <button type="button" disabled={tierCoupons.length >= 20} style={{...styles.vipAddCouponBtn,...(tierCoupons.length>=20?{opacity:.5,cursor:'not-allowed'}:{})}} onClick={() => addVipCoupon(i)}>
            + Add coupon
          </button>
          {tierCoupons.length >= 20 && <div style={{...styles.vipSubsectionHint,marginTop:6}}>Maximum 20 coupons per tier.</div>}
        </div>
      </div>
    )
  }

  const addWalletAction = () => {
    if ((form.wallet_actions || []).length >= 5) return
    const first = (form.wallet_actions || []).length === 0
    update('wallet_actions', [
      ...(form.wallet_actions || []),
      { id: Math.random().toString(16).slice(2, 14), label: '', url: '', enabled: true, primary: first },
    ])
  }

  const updateWalletAction = (index, patch) => {
    const actions = (form.wallet_actions || []).map((action, i) => {
      if (i !== index) {
        return patch.primary === true ? { ...action, primary: false } : action
      }
      return { ...action, ...patch }
    })
    update('wallet_actions', actions)
  }

  const removeWalletAction = (index) => {
    const before = form.wallet_actions || []
    const removedWasPrimary = before[index]?.primary === true
    const next = before.filter((_, i) => i !== index)
    if (removedWasPrimary && next.length && !next.some(action => action.primary === true)) {
      next[0] = { ...next[0], primary: true }
    }
    update('wallet_actions', next)
  }

  const IMAGE_UPLOAD_MAX_MB = 8

  // Uploads a photo picked from the device to Cloudinary and stores the
  // resulting URL in the given form field. Same two-step flow as
  // AddVehicleModal's vehicle photo uploader: (1) ask our server for a
  // short-lived signature scoped to this business, (2) upload the file
  // straight to Cloudinary using that signature - the file itself never
  // passes through our server.
  const uploadImage = async (field, file) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setImageUpload(u => ({ ...u, [field]: { uploading: false, error: 'Please choose an image file' } }))
      return
    }
    if (file.size > IMAGE_UPLOAD_MAX_MB * 1024 * 1024) {
      setImageUpload(u => ({ ...u, [field]: { uploading: false, error: `Image must be under ${IMAGE_UPLOAD_MAX_MB}MB` } }))
      return
    }
    setImageUpload(u => ({ ...u, [field]: { uploading: true, error: '' } }))
    try {
      const role = field === 'hero_image_url' ? 'hero' : field === 'program_logo_url' ? 'logo' : 'progress_icon'
      const sigRes = await fetch(`${API_BASE}/api/v1/business/${user.business_slug}/cloudinary-signature?purpose=branding&asset_role=${role}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}` },
      })
      const sig = await sigRes.json()
      if (!sigRes.ok) throw new Error(sig.detail || 'Could not start upload')

      const body = new FormData()
      body.append('file', file)
      body.append('api_key', sig.api_key)
      body.append('timestamp', sig.timestamp)
      body.append('signature', sig.signature)
      body.append('upload_preset', sig.upload_preset)
      body.append('folder', sig.folder)
      if (sig.eager) body.append('eager', sig.eager)

      const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloud_name}/image/upload`, {
        method: 'POST',
        body,
      })
      const uploaded = await uploadRes.json()
      if (!uploadRes.ok || !uploaded.secure_url) throw new Error((uploaded.error && uploaded.error.message) || 'Upload failed')

      update(field, uploaded.secure_url)
      setImageUpload(u => ({ ...u, [field]: { uploading: false, error: '' } }))
    } catch (err) {
      setImageUpload(u => ({ ...u, [field]: { uploading: false, error: err.message || 'Upload failed, try again' } }))
    }
  }

  const buildPayload = () => ({
    card_type: form.card_type,
    hybrid_loyalty_type: form.card_type === 'hybrid' && form.hybrid_points_enabled !== false ? 'points' : 'stamp',
    hybrid_points_enabled: form.card_type === 'hybrid' && form.hybrid_points_enabled !== false,
    hybrid_stamps_enabled: form.card_type === 'hybrid' && form.hybrid_stamps_enabled === true,
    hybrid_tier_enabled: form.card_type === 'hybrid' && form.hybrid_tier_enabled === true,
    hybrid_tier_progression_type: form.card_type === 'hybrid' && form.hybrid_tier_progression_type === 'points' ? 'points' : 'stamps',
    tier_stamp_once_per_day: form.tier_stamp_once_per_day === true,
    subscription_enrollment_mode: form.subscription_enrollment_mode === 'automatic' ? 'automatic' : 'manual',
    card_name: form.card_name || null,
    primary_color: form.primary_color,
    reward_name: form.reward_name || 'Free Service',
    stamp_goal: Number(form.stamp_goal) || 8,
    stamp_display_style: ['number','icon'].includes(form.stamp_display_style) ? form.stamp_display_style : 'number',
    stamp_icon: STAMP_ICON_OPTIONS.some(opt => opt.value === form.stamp_icon) ? form.stamp_icon : 'star',
    stamp_rewards: (form.stamp_rewards || []).map(r => ({
      id: r.id || Math.random().toString(16).slice(2, 14),
      stamps: Number(r.stamps) || 1,
      reward_name: (r.reward_name || 'Reward').trim(),
    })).sort((a,b) => a.stamps - b.stamps),
    stamp_once_per_day: form.stamp_once_per_day === true,
    lt_points_per_stamp: Number.isFinite(Number(form.lt_points_per_stamp)) ? Math.max(0, Math.min(100, Number(form.lt_points_per_stamp))) : 1,
    stamp_reset_after_final: form.stamp_reset_after_final !== false,
    reward_expiry_days: Number(form.reward_expiry_days) || 30,
    card_expiration_enabled: form.card_type === 'hybrid' ? false : form.card_expiration_enabled === true,
    card_validity_days: Math.max(1, Math.min(3650, Number(form.card_validity_days) || 365)),
    hybrid_points_expiration_enabled: form.card_type === 'hybrid' && form.hybrid_points_enabled !== false && form.hybrid_points_expiration_enabled === true,
    hybrid_points_validity_days: Math.max(1, Math.min(3650, Number(form.hybrid_points_validity_days) || 365)),
    hybrid_stamps_expiration_enabled: form.card_type === 'hybrid' && form.hybrid_stamps_enabled === true && form.hybrid_stamps_expiration_enabled === true,
    hybrid_stamps_validity_days: Math.max(1, Math.min(3650, Number(form.hybrid_stamps_validity_days) || 365)),
    hybrid_tier_expiration_enabled: form.card_type === 'hybrid' && form.hybrid_tier_enabled === true && form.hybrid_tier_expiration_enabled === true,
    hybrid_tier_validity_days: Math.max(1, Math.min(3650, Number(form.hybrid_tier_validity_days) || 365)),
    program_logo_url: form.program_logo_url || null,
    hero_image_url: form.hero_image_url || null,
    wallet_banner_mode: planFeatures.dynamic_progress_banner === true && form.wallet_banner_mode === 'progress' ? 'progress' : 'standard',
    wallet_progress_type: ['auto','stamps','sessions','points','tier'].includes(form.wallet_progress_type) ? form.wallet_progress_type : 'auto',
    wallet_progress_filled_icon_url: form.wallet_progress_filled_icon_url || null,
    wallet_progress_empty_icon_url: form.wallet_progress_empty_icon_url || null,
    wallet_progress_scale: Math.max(0.7, Math.min(1.3, Number(form.wallet_progress_scale) || 1)),
    wallet_progress_density: Math.max(0.4, Math.min(1.05, Number(form.wallet_progress_density) || 0.56)),
    wallet_progress_align: ['start','center','end'].includes(form.wallet_progress_align) ? form.wallet_progress_align : 'center',
    wallet_progress_offset: Math.max(0, Math.min(1, Number(form.wallet_progress_offset ?? (form.wallet_progress_align === 'start' ? 0 : form.wallet_progress_align === 'end' ? 1 : 0.5)))),
    wallet_detail_font_scale: Math.max(0.75, Math.min(1.5, Number(form.wallet_detail_font_scale) || 1)),
    // UI calls the legacy backend styles Gradient/Classic. Persist the
    // schema-compatible values so FastAPI + the DB CHECK constraint accept it.
    wallet_style: SOLID_WALLET_STYLE,
    wallet_secondary_color: form.primary_color,
    wallet_show_background: form.wallet_show_background !== false,
    description: form.description || '',
    google_review_url: form.google_review_url || null,
    wallet_actions: (form.wallet_actions || []).slice(0, 5).map((action, i) => ({
      id: action.id || `action-${i+1}`,
      label: (action.label || '').trim(),
      url: (action.url || '').trim(),
      enabled: action.enabled !== false,
      primary: action.primary === true,
    })),
    points_per_amount: Number(form.points_per_amount) || 0,
    points_amount_pesos: Number(form.points_amount_pesos) || 1,
    points_cap_limit: form.points_cap_limit === '' || form.points_cap_limit == null
      ? null
      : Math.max(1, Math.floor(Number(form.points_cap_limit) || 1)),
    points_notes: String(form.points_notes || '').trim() || null,
    points_prizes: form.points_prizes,
    welcome_reward_enabled: form.welcome_reward_enabled === true,
    welcome_reward_trigger: form.welcome_reward_trigger === 'first_purchase' ? 'first_purchase' : 'join',
    welcome_reward_type: form.welcome_reward_type || 'redeemable',
    welcome_reward_name: (form.welcome_reward_name || '').trim() || null,
    welcome_reward_value: form.welcome_reward_value === '' || form.welcome_reward_value == null ? null : Number(form.welcome_reward_value),
    welcome_reward_validity_days: Math.max(1, Math.min(3650, Number(form.welcome_reward_validity_days) || 30)),
    welcome_reward_min_purchase: Math.max(0, Number(form.welcome_reward_min_purchase) || 0),
    welcome_reward_stacking_enabled: form.welcome_reward_stacking_enabled !== false,
    membership_name: form.membership_name || null,
    membership_duration_days: Number(form.membership_duration_days) || 30,
    membership_price: Number(form.membership_price) || 0,
    membership_benefits: ((form.membership_benefits || []).length
      ? (form.membership_benefits || [])
      : (form.membership_services || []).map((name, i) => ({
          id: `simple-${i+1}`, name, benefit_type: 'custom', value: null,
          description: null, usage_limit: null, reset_period: 'never', active: true,
        }))
    ).map(b => ({
      id: b.id || Math.random().toString(16).slice(2, 14),
      name: (b.name || 'Benefit').trim(),
      benefit_type: b.benefit_type || 'custom',
      value: b.value === '' || b.value == null ? null : Number(b.value),
      description: b.description || null,
      usage_limit: b.usage_limit == null ? null : Math.max(1, Number(b.usage_limit) || 1),
      reset_period: b.reset_period || 'daily',
      active: b.active !== false,
    })),
    membership_services: (form.membership_benefits || []).length
      ? (form.membership_benefits || []).map(b => (b.name || '').trim()).filter(Boolean)
      : (form.membership_services || []).map(v => (v || '').trim()).filter(Boolean),
    membership_terms: form.membership_terms || null,
    membership_expiry_reminders_enabled: form.membership_expiry_reminders_enabled !== false,
    membership_expiry_reminder_days: [7,3,1,0].filter(day => (form.membership_expiry_reminder_days || []).map(Number).includes(day)),
    membership_expiry_reminder_message: (form.membership_expiry_reminder_message || '').trim() || null,
    membership_visit_logging_enabled: form.membership_visit_logging_enabled !== false,
    membership_quick_checkin: form.membership_quick_checkin === true,
    membership_benefits_unlock_enabled: form.card_type === 'hybrid' && form.hybrid_tier_enabled === true && form.membership_benefits_unlock_enabled === true,
    membership_benefits_unlock_threshold: Math.max(1, Number(form.membership_benefits_unlock_threshold) || 7),
    membership_employee_mode: form.card_type === 'membership' && form.membership_employee_mode === true,
    employee_attendance_enabled: form.card_type === 'membership' && form.membership_employee_mode === true && form.employee_attendance_enabled === true,
    employee_time_tracking_enabled: (form.card_type === 'employee' || (form.card_type === 'membership' && form.membership_employee_mode === true)) && form.employee_time_tracking_enabled === true,
    employee_benefits: (form.employee_benefits || []).map(b => ({
      id: b.id || Math.random().toString(16).slice(2, 14),
      name: (b.name || 'Benefit').trim(), benefit_type: b.benefit_type || 'custom',
      value: b.value === '' || b.value == null ? null : Number(b.value),
      description: b.description || null,
      usage_limit: b.usage_limit == null ? null : Math.max(1, Number(b.usage_limit) || 1),
      reset_period: ['daily','weekly','monthly','never'].includes(b.reset_period) ? b.reset_period : 'never',
      active: b.active !== false,
    })),
    vip_points_per_amount: Number(form.vip_points_per_amount) || 0,
    vip_amount_pesos: Number(form.vip_amount_pesos) || 100,
    vip_progression_type: form.card_type === 'vip'
      ? (form.vip_progression_type === 'stamps' ? 'stamps' : 'points')
      : 'points',
    vip_stamps_enabled: form.card_type === 'vip' && form.vip_progression_type === 'stamps',
    vip_tiers: ensureTierZero(form.vip_tiers, form.primary_color).map((t, i) => ({
      ...t,
      name: (t.name || (i === 0 ? 'Member' : `Tier ${i}`)).trim(),
      threshold: i === 0 ? 0 : Math.max(1, Number(t.threshold) || 1),
      discount_percent: Math.max(0, Math.min(100, Number(t.discount_percent) || 0)),
      benefits: cleanVipBenefits(t.benefits || [], t.discount_percent || 0),
      coupons: (Array.isArray(t.coupons) ? t.coupons : []).map(c => ({
        id: c.id || Math.random().toString(16).slice(2, 14),
        reward_text: (c.reward_text || '').trim(),
        validity_days: Math.max(1, Math.min(3650, Number(c.validity_days) || 30)),
        active: c.active !== false,
      })),
      active: i === 0 ? true : t.active !== false,
    })),
    multipass_session_count: Number(form.multipass_session_count) || 12,
    multipass_validity_days: Number(form.multipass_validity_days) || 90,
  })

  const addPrize = () => {
    setPrizeError('')
    const cost = parseInt(prizeDraft.points_cost, 10)
    if (!prizeDraft.name.trim()) {
      setPrizeError('Enter a prize name')
      return
    }
    if (!cost || cost < 1) {
      setPrizeError('Enter a points cost of at least 1')
      return
    }
    update('points_prizes', [
      ...form.points_prizes,
      {
        id: Math.random().toString(16).slice(2, 14),
        name: prizeDraft.name.trim(),
        points_cost: cost,
        description: prizeDraft.description.trim() || null,
      },
    ])
    setPrizeDraft({ name: '', points_cost: '', description: '' })
  }

  const removePrize = (id) => {
    update('points_prizes', form.points_prizes.filter(p => p.id !== id))
  }

  const benefitRuleLabel = (benefit) => {
    const employeeMembership = form.card_type === 'membership' && form.membership_employee_mode === true
    const legacyEmployeeCard = form.card_type === 'employee'
    const employeeExperience = employeeMembership || legacyEmployeeCard
    const activeLabel = employeeMembership ? 'Employee Membership' : legacyEmployeeCard ? 'Employee Card' : 'subscription'
    if (benefit.usage_limit == null) return `Unlimited while ${activeLabel} is active`
    const unit = benefit.reset_period === 'daily' ? 'day'
      : benefit.reset_period === 'weekly' ? 'week'
      : benefit.reset_period === 'monthly' ? 'month'
      : benefit.reset_period === 'membership_cycle' ? (employeeExperience ? 'employment cycle' : 'subscription cycle')
      : activeLabel
    return `${benefit.usage_limit} use${Number(benefit.usage_limit) === 1 ? '' : 's'} per ${unit}`
  }

  const addMembershipBenefit = () => {
    setBenefitError('')
    const name = benefitDraft.name.trim()
    if (!name) { setBenefitError('Enter a benefit name'); return }
    const needsValue = ['percentage_discount','fixed_discount'].includes(benefitDraft.benefit_type)
    const value = benefitDraft.value === '' ? null : Number(benefitDraft.value)
    if (needsValue && (!(value >= 0) || (benefitDraft.benefit_type === 'percentage_discount' && value > 100))) {
      setBenefitError(benefitDraft.benefit_type === 'percentage_discount' ? 'Enter a percentage from 0 to 100' : 'Enter a valid discount amount')
      return
    }
    const benefit = {
      id: Math.random().toString(16).slice(2, 14),
      name, benefit_type: benefitDraft.benefit_type, value,
      description: benefitDraft.description.trim() || null,
      usage_limit: benefitDraft.unlimited ? null : Math.max(1, Number(benefitDraft.usage_limit) || 1),
      reset_period: benefitDraft.unlimited ? 'never' : benefitDraft.reset_period,
      active: true,
    }
    update('membership_benefits', [...(form.membership_benefits || []), benefit])
    setBenefitDraft({ name:'', benefit_type:'free_item', value:'', description:'', usage_limit:'1', reset_period:'daily', unlimited:false })
  }

  const removeMembershipBenefit = (id) => update('membership_benefits', (form.membership_benefits || []).filter(b => b.id !== id))

  const renderMembershipBenefitsEditor = ({ compact = false } = {}) => {
    const employeeMode = form.card_type === 'membership' && form.membership_employee_mode === true
    return (
      <div style={{...styles.fieldGroup,marginTop:compact?14:0}}>
        <label style={styles.label}>{employeeMode ? 'Employee Benefits' : 'Membership Benefits'}</label>
        <p style={{...styles.hint,margin:'0 0 10px'}}>
          Add benefits members can use when their card is scanned. Set each benefit as unlimited or give it a daily, weekly, monthly, or {employeeMode ? 'employment' : 'membership'}-cycle limit.
        </p>
        {(form.membership_benefits || []).map((b,i)=><div key={b.id||i} style={styles.prizeRow}>
          <div style={{minWidth:0,flex:1}}>
            <div style={styles.prizeName}>{b.name}</div>
            <div style={styles.prizeDesc}>
              {benefitRuleLabel(b)}
              {b.benefit_type==='percentage_discount'&&b.value!=null?` · ${b.value}% discount`:b.benefit_type==='fixed_discount'&&b.value!=null?` · ₱${Number(b.value).toLocaleString()} discount`:''}
            </div>
            {b.description && <div style={styles.prizeDesc}>{b.description}</div>}
          </div>
          <button type="button" style={styles.prizeRemoveBtn} onClick={()=>removeMembershipBenefit(b.id)}>✕</button>
        </div>)}

        <div style={{...styles.prizeForm,marginTop:10}}>
          <input style={styles.input} placeholder={employeeMode ? 'Benefit name, e.g. Free Staff Meal' : 'Benefit name, e.g. Free Monthly Service'} value={benefitDraft.name} onChange={e=>setBenefitDraft(d=>({...d,name:e.target.value}))}/>
          <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 160px',gap:8}}>
            <select style={styles.input} value={benefitDraft.benefit_type} onChange={e=>setBenefitDraft(d=>({...d,benefit_type:e.target.value,value:''}))}>
              <option value="free_item">Free item / service</option>
              <option value="percentage_discount">Percentage discount</option>
              <option value="fixed_discount">Fixed discount</option>
              <option value="custom">Custom benefit</option>
            </select>
            {['percentage_discount','fixed_discount'].includes(benefitDraft.benefit_type) && <input style={styles.input} type="number" min="0" max={benefitDraft.benefit_type==='percentage_discount'?100:undefined} step="any" placeholder={benefitDraft.benefit_type==='percentage_discount'?'Discount %':'₱ discount'} value={benefitDraft.value} onChange={e=>setBenefitDraft(d=>({...d,value:e.target.value}))}/>} 
          </div>
          <input style={styles.input} placeholder="Description (optional)" value={benefitDraft.description} onChange={e=>setBenefitDraft(d=>({...d,description:e.target.value}))}/>
          <label style={{display:'flex',gap:9,alignItems:'center',fontSize:13,fontWeight:700}}><input type="checkbox" checked={benefitDraft.unlimited} onChange={e=>setBenefitDraft(d=>({...d,unlimited:e.target.checked}))}/> Unlimited uses while {employeeMode ? 'employment is active' : 'membership is active'}</label>
          {!benefitDraft.unlimited && <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'110px auto minmax(150px,1fr)',gap:8,alignItems:'center'}}>
            <input style={styles.input} type="number" min="1" value={benefitDraft.usage_limit} onChange={e=>setBenefitDraft(d=>({...d,usage_limit:e.target.value}))}/>
            <span style={styles.earnRateText}>use(s) per</span>
            <select style={styles.input} value={benefitDraft.reset_period} onChange={e=>setBenefitDraft(d=>({...d,reset_period:e.target.value}))}>
              <option value="daily">Day</option>
              <option value="weekly">Week</option>
              <option value="monthly">Month</option>
              <option value="membership_cycle">{employeeMode ? 'Employment cycle' : 'Membership cycle'}</option>
              <option value="never">Never resets</option>
            </select>
          </div>}
          {benefitError && <div style={styles.error}>{benefitError}</div>}
          <button type="button" onClick={addMembershipBenefit} style={{...styles.addPrizeBtn,width:guidedMobile?'100%':'auto'}}>+ Add Benefit</button>
        </div>
      </div>
    )
  }

  const toggleMembershipExpiryReminderDay = (day) => {
    const current = (form.membership_expiry_reminder_days || []).map(Number)
    const next = current.includes(day) ? current.filter(v => v !== day) : [...current, day]
    update('membership_expiry_reminder_days', [7,3,1,0].filter(v => next.includes(v)))
  }

  const renderMembershipExpiryReminderEditor = ({ compact = false } = {}) => (
    <div style={{...styles.fieldGroup,marginTop:compact?14:0,padding:14,border:'1px solid #a7f3d0',borderRadius:12,background:'#ecfdf5'}}>
      <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:850,lineHeight:1.45,cursor:'pointer'}}>
        <input type="checkbox" checked={form.membership_expiry_reminders_enabled !== false} onChange={e=>update('membership_expiry_reminders_enabled',e.target.checked)} style={{marginTop:3}}/>
        <span><strong>Automatic expiry reminders</strong><span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:4}}>Notify active members through their Apple / Google Wallet card before a finite subscription expires.</span></span>
      </label>
      {form.membership_expiry_reminders_enabled !== false && <>
        <div style={{marginTop:12}}>
          <label style={styles.miniLabel}>Send reminders</label>
          <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:7}}>
            {[[7,'7 days before'],[3,'3 days before'],[1,'1 day before'],[0,'Expiry day']].map(([day,label])=><label key={day} style={{display:'flex',gap:7,alignItems:'center',padding:'8px 10px',background:'#fff',border:'1px solid #bbf7d0',borderRadius:9,fontSize:12,fontWeight:750,cursor:'pointer'}}><input type="checkbox" checked={(form.membership_expiry_reminder_days||[]).map(Number).includes(day)} onChange={()=>toggleMembershipExpiryReminderDay(day)}/>{label}</label>)}
          </div>
          {(form.membership_expiry_reminder_days||[]).length===0 && <div style={{...styles.hint,color:'#b45309',marginTop:7}}>Select at least one timing, or turn automatic reminders off.</div>}
        </div>
        <div style={{marginTop:12}}>
          <label style={styles.miniLabel}>Custom message <span style={{fontWeight:500,color:'#94a3b8'}}>· optional</span></label>
          <textarea style={{...styles.textarea,width:'100%',boxSizing:'border-box'}} rows={compact?3:4} maxLength={500} value={form.membership_expiry_reminder_message||''} onChange={e=>update('membership_expiry_reminder_message',e.target.value)} placeholder={'Hi {first_name}, your {membership_name} expires {timing} on {expiry_date}. Renew to keep your benefits active.'}/>
          <div style={{...styles.hint,marginTop:5}}>Available: {'{first_name}'} · {'{membership_name}'} · {'{business_name}'} · {'{expiry_date}'} · {'{days_left}'} · {'{timing}'}</div>
        </div>
      </>}
    </div>
  )

  const addEmployeeBenefit = () => {
    setBenefitError('')
    const name = benefitDraft.name.trim()
    if (!name) { setBenefitError('Enter a benefit name'); return }
    const needsValue = ['percentage_discount','fixed_discount'].includes(benefitDraft.benefit_type)
    const value = benefitDraft.value === '' ? null : Number(benefitDraft.value)
    if (needsValue && (!(value >= 0) || (benefitDraft.benefit_type === 'percentage_discount' && value > 100))) {
      setBenefitError(benefitDraft.benefit_type === 'percentage_discount' ? 'Enter a percentage from 0 to 100' : 'Enter a valid discount amount')
      return
    }
    const benefit = {
      id: Math.random().toString(16).slice(2, 14), name,
      benefit_type: benefitDraft.benefit_type, value,
      description: benefitDraft.description.trim() || null,
      usage_limit: benefitDraft.unlimited ? null : Math.max(1, Number(benefitDraft.usage_limit) || 1),
      reset_period: benefitDraft.unlimited ? 'never' : (benefitDraft.reset_period === 'membership_cycle' ? 'never' : benefitDraft.reset_period),
      active: true,
    }
    update('employee_benefits', [...(form.employee_benefits || []), benefit])
    setBenefitDraft({ name:'', benefit_type:'free_item', value:'', description:'', usage_limit:'1', reset_period:'daily', unlimited:false })
  }
  const removeEmployeeBenefit = (id) => update('employee_benefits', (form.employee_benefits || []).filter(b => b.id !== id))

  const renderWelcomeRewardEditor = (showToggle = true) => {
    const type = form.welcome_reward_type || 'redeemable'
    const needsValue = ['points','stamps','fixed_discount','percentage_discount'].includes(type)
    const couponLike = ['redeemable','fixed_discount','percentage_discount'].includes(type)
    const pointsAvailable = form.card_type === 'points' || (form.card_type === 'hybrid' && form.hybrid_points_enabled !== false)
    const stampsAvailable = form.card_type === 'stamp' || (form.card_type === 'hybrid' && form.hybrid_stamps_enabled === true) || (form.card_type === 'vip' && form.vip_progression_type === 'stamps')
    return (
      <section style={{...styles.editorSection,border:'1px solid #bbf7d0',background:'#f7fff9'}}>
        <div style={styles.editorSectionHead}>
          <div>{showToggle&&<div style={styles.editorSectionEyebrow}>WELCOME REWARD</div>}<h3 style={styles.editorSectionTitle}>{showToggle?'Give new members a reason to come back':'Welcome reward details'}</h3></div>
          {showToggle && <label style={{display:'flex',gap:8,alignItems:'center',fontSize:13,fontWeight:800}}><input type="checkbox" checked={form.welcome_reward_enabled===true} onChange={e=>update('welcome_reward_enabled',e.target.checked)}/> Enable</label>}
        </div>
        <p style={{...styles.hint,margin:'0 0 14px'}}>Issued once per customer, per loyalty program. Re-adding a Wallet pass does not issue another reward.</p>
        {form.welcome_reward_enabled && <div style={{display:'grid',gap:12}}>
          <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 1fr',gap:10}}>
            <label style={{display:'grid',gap:6}}><span style={styles.label}>Issue when</span><select style={styles.input} value={form.welcome_reward_trigger} onChange={e=>update('welcome_reward_trigger',e.target.value)}><option value="join">Immediately after joining</option><option value="first_purchase">After first successful purchase</option></select></label>
            <label style={{display:'grid',gap:6}}><span style={styles.label}>Reward type</span><select style={styles.input} value={type} onChange={e=>{update('welcome_reward_type',e.target.value);update('welcome_reward_value','')}}>
              <option value="redeemable">Redeemable / free item</option>
              {pointsAvailable && <option value="points">Welcome points</option>}
              {stampsAvailable && <option value="stamps">Welcome stamps</option>}
              <option value="fixed_discount">Fixed ₱ discount</option>
              <option value="percentage_discount">Percentage discount</option>
            </select></label>
          </div>
          {couponLike && <label style={{display:'grid',gap:6}}><span style={styles.label}>Reward name</span><input style={styles.input} placeholder="e.g. Free Iced Americano" value={form.welcome_reward_name} onChange={e=>update('welcome_reward_name',e.target.value)}/></label>}
          {needsValue && <label style={{display:'grid',gap:6}}><span style={styles.label}>{type==='points'?'Points to give':type==='stamps'?'Stamps to give':type==='fixed_discount'?'Discount amount (₱)':'Discount (%)'}</span><input style={styles.input} type="number" min="0" max={type==='percentage_discount'?100:undefined} step="any" value={form.welcome_reward_value} onChange={e=>update('welcome_reward_value',e.target.value)}/></label>}
          {couponLike && <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 1fr',gap:10}}>
            <label style={{display:'grid',gap:6}}><span style={styles.label}>Valid for</span><div style={{display:'flex',gap:8,alignItems:'center'}}><input style={styles.input} type="number" min="1" max="3650" value={form.welcome_reward_validity_days} onChange={e=>update('welcome_reward_validity_days',e.target.value)}/><span style={styles.earnRateText}>days</span></div></label>
            <label style={{display:'grid',gap:6}}><span style={styles.label}>Minimum purchase</span><div style={{display:'flex',gap:8,alignItems:'center'}}><span>₱</span><input style={styles.input} type="number" min="0" step="any" value={form.welcome_reward_min_purchase} onChange={e=>update('welcome_reward_min_purchase',e.target.value)}/></div></label>
          </div>}
          {couponLike && <label style={{display:'flex',gap:9,alignItems:'center',fontSize:13,fontWeight:700}}><input type="checkbox" checked={form.welcome_reward_stacking_enabled!==false} onChange={e=>update('welcome_reward_stacking_enabled',e.target.checked)}/> Allow combining with points or employee benefits</label>}
          <div style={{padding:12,borderRadius:12,background:'#ecfdf5',border:'1px solid #a7f3d0',fontSize:12,color:'#065f46'}}>
            <b>Customer experience:</b> {form.welcome_reward_trigger==='first_purchase'?'Join → complete first purchase → reward unlocks for the next visit':'Join → reward is issued immediately'}.
            {type==='redeemable' && ` ${form.welcome_reward_name||'The redeemable'} appears under Available Rewards.`}
            {type==='points' && ` ${Number(form.welcome_reward_value||0)} points are added to the normal points balance.`}
            {type==='stamps' && ` ${Number(form.welcome_reward_value||0)} stamp(s) are added to the normal stamp progress.`}
          </div>
        </div>}
      </section>
    )
  }

  const postConfig = async () => {
    if (form.card_type === 'hybrid' && !hybridAllowed) {
      throw new Error('Hybrid Card is available on the Growth and Pro plans. Upgrade to Growth to continue.')
    }
    if (form.card_type === 'hybrid' && form.hybrid_points_enabled === false && form.hybrid_stamps_enabled !== true) {
      throw new Error('Enable Points, Stamp Rewards, or both for the Hybrid Card.')
    }
    if ((form.card_type === 'membership' || form.card_type === 'hybrid') && form.membership_expiry_reminders_enabled !== false && (form.membership_expiry_reminder_days || []).length === 0) {
      throw new Error('Choose at least one subscription expiry reminder timing, or turn automatic reminders off.')
    }
    if (form.welcome_reward_enabled) {
      const wrType=form.welcome_reward_type||'redeemable'
      const wrValue=Number(form.welcome_reward_value||0)
      if (['points','stamps','fixed_discount','percentage_discount'].includes(wrType) && !(wrValue>0)) throw new Error('Enter a Welcome Reward value greater than zero.')
      if (['redeemable','fixed_discount','percentage_discount'].includes(wrType) && !String(form.welcome_reward_name||'').trim()) throw new Error('Enter the Welcome Reward name customers will see.')
      if (wrType==='percentage_discount' && wrValue>100) throw new Error('Welcome discount cannot be more than 100%.')
    }
    if (form.card_type === 'vip' || (form.card_type === 'hybrid' && form.hybrid_tier_enabled === true)) {
      const tierList = ensureTierZero(form.vip_tiers, form.primary_color)
      if (Number(tierList[0]?.threshold || 0) !== 0) throw new Error('Tier 0 must start at 0.')
      for (let i = 1; i < tierList.length; i += 1) {
        if (Number(tierList[i]?.threshold || 0) <= Number(tierList[i - 1]?.threshold || 0)) {
          throw new Error(`Tier ${i} must start above Tier ${i - 1}.`)
        }
      }
      const tooManyCouponTier = tierList.find(t => (Array.isArray(t.coupons) ? t.coupons.length : 0) > 20)
      if (tooManyCouponTier) throw new Error(`${tooManyCouponTier.name || 'A tier'} has more than 20 coupons.`)
      const badCoupon = tierList.flatMap(t => (Array.isArray(t.coupons) ? t.coupons : []).map(c => ({tier:t,coupon:c}))).find(x => !String(x.coupon.reward_text || '').trim())
      if (badCoupon) throw new Error(`Enter the coupon reward for ${badCoupon.tier.name || 'this tier'}, or remove the empty coupon.`)
    }
    const res = await fetch(`${API_BASE}/api/v1/business/${user.business_slug}/loyalty-config${programQuery}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(user?.token ? { 'Authorization': `Bearer ${user.token}` } : {}),
      },
      body: JSON.stringify(buildPayload())
    })
    const data = await res.json()
    if (!res.ok) {
      const validationMessage = Array.isArray(data.detail)
        ? data.detail.map(item => {
            const field = Array.isArray(item?.loc) ? item.loc.filter(x => x !== 'body').join('.') : ''
            return `${field ? field + ': ' : ''}${item?.msg || 'Invalid value'}`
          }).join(' · ')
        : data.detail
      throw new Error(validationMessage || 'Failed to save changes')
    }

    if (data.card_type !== form.card_type) {
      throw new Error(
        `The server did not save the selected card type. Selected: ${form.card_type}; saved: ${data.card_type || 'none'}.`
      )
    }

    return data
  }

  const handlePublish = async (e) => {
    if (e?.preventDefault) e.preventDefault()
    if (publishing || !configReady) return

    setPublishing(true)
    setError('')
    setSaved(false)

    try {
      // One tap does both jobs: persist the latest editor settings first,
      // then publish/update the Google Wallet class.
      const savedData = await postConfig()
      setForm(current => ({ ...current, card_type: savedData.card_type }))
      // Branch review destinations are stored on branches, not loyalty_programs.
      // Save them as part of the same one-tap Publish workflow.
      await saveBranchReviewLinks()

      // The Google Wallet class endpoint can occasionally fail on the first
      // create/update request while the just-saved config/class state settles.
      // Retry transient server/rate-limit errors automatically so the owner
      // still only taps Publish once.
      let published = null
      let lastError = null

      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt > 0) {
          await new Promise(resolve => setTimeout(resolve, 650 * attempt))
        }

        try {
          const res = await fetch(`${API_BASE}/api/v1/business/${user.business_slug}/wallet-class${programQuery}`, {
            method: 'POST',
            headers: (user?.token ? { 'Authorization': `Bearer ${user.token}` } : {}),
          })
          const data = await res.json().catch(() => ({}))

          if (res.ok && data.success) {
            published = data
            break
          }

          const detail = data.detail ? (typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)) : `HTTP ${res.status}`
          lastError = new Error(`Publish failed: ${detail}`)

          // Validation/configuration failures will not improve by retrying.
          if (![409, 429, 500, 502, 503, 504].includes(res.status)) break
          // The backend already attempted provider recovery. Respect a wait
          // request rather than starting several long publish attempts.
          if (res.headers.get('Retry-After')) break
        } catch (err) {
          lastError = err
        }
      }

      if (!published) throw lastError || new Error('Publish failed')

      setWalletClassId(published.class_id)
      setForm(current => ({...current, wallet_style:'classic', wallet_secondary_color:current.primary_color}))
      setSaved(true)
      await fetchCustomerAgreement()
      if (onSaved) await onSaved()
      setTimeout(() => setSaved(false), 3500)
    } catch (err) {
      setError(err.message || 'Network error publishing card design')
    } finally {
      setPublishing(false)
    }
  }

  if (loading) {
    return <div style={styles.loading}>Loading your card settings...</div>
  }

  if (!configReady) return <div style={styles.error} role="alert">{error || 'Could not load your saved card settings.'} <button type="button" onClick={fetchConfig}>Try again</button></div>

  const rawStampGoal = Math.max(1, Number(form.stamp_goal) || 8)
  const stampGoal = Math.min(20, Math.max(3, rawStampGoal))
  const previewFilled = Math.min(stampGoal, Math.ceil(stampGoal / 2))
  const stampDisplayStyle = ['number','icon'].includes(form.stamp_display_style) ? form.stamp_display_style : 'number'
  const selectedStampIcon = STAMP_ICON_OPTIONS.find(opt => opt.value === form.stamp_icon) || STAMP_ICON_OPTIONS[1]
  const stampVisualSupported = rawStampGoal <= 20
  const multipassSessionCount = Math.min(200, Math.max(2, Number(form.multipass_session_count) || 12))
  const multipassPreviewUsed = Math.ceil(multipassSessionCount / 3)
  const displayName = form.card_name || `${user?.business_name || 'Your Business'} Rewards`
  const hybridAllowed = planFeatures.hybrid_cards === true
  const googleReviewEnabled = ['growth', 'pro'].includes(String(plan || '').toLowerCase())
  const isHybrid = form.card_type === 'hybrid'
  const hybridPointsEnabled = isHybrid && form.hybrid_points_enabled !== false
  const hybridStampsEnabled = isHybrid && form.hybrid_stamps_enabled === true
  const effectiveLoyaltyType = isHybrid ? (hybridPointsEnabled ? 'points' : 'stamp') : form.card_type
  const rewardEditorType = isHybrid ? hybridRewardEditorType : effectiveLoyaltyType
  const hybridRewardLabel = [hybridPointsEnabled ? 'Points' : '', hybridStampsEnabled ? 'Stamps' : ''].filter(Boolean).join(' + ') || 'Rewards'
  const hasMembership = form.card_type === 'membership' || isHybrid
  const isEmployee = form.card_type === 'employee'
  const isEmployeeMembership = form.card_type === 'membership' && form.membership_employee_mode === true
  const isEmployeeExperience = isEmployee || isEmployeeMembership
  const hybridTierEnabled = isHybrid && form.hybrid_tier_enabled === true
  const tierConfigActive = form.card_type === 'vip' || hybridTierEnabled
  const tierUsesStamps = form.card_type === 'vip'
    ? form.vip_progression_type === 'stamps'
    : form.hybrid_tier_progression_type !== 'points'

  const previewTiers = ensureTierZero(form.vip_tiers, form.primary_color)
  const previewVipTier = previewTiers.find((tier, index) => String(tier.id || index) === previewTierId) || previewTiers[0] || {}

  const walletProgressOptions = []
  const hasPointsProgressGoal = (form.points_prizes || []).some(prize => Number(prize?.points_cost || 0) > 0)
  if (form.card_type === 'stamp' || (isHybrid && hybridStampsEnabled)) walletProgressOptions.push({value:'stamps',label:'Stamp progress'})
  if (form.card_type === 'multipass') walletProgressOptions.push({value:'sessions',label:'Session progress'})
  if ((form.card_type === 'points' || (isHybrid && hybridPointsEnabled)) && hasPointsProgressGoal) walletProgressOptions.push({value:'points',label:'Next reward progress'})
  if (form.card_type === 'vip' || (isHybrid && hybridTierEnabled)) walletProgressOptions.push({value:'tier',label:'Tier progress'})
  const dynamicProgressSupported = walletProgressOptions.length > 0
  const dynamicProgressProAllowed = planFeatures.dynamic_progress_banner === true
  const effectiveWalletProgressType = walletProgressOptions.some(opt => opt.value === form.wallet_progress_type)
    ? form.wallet_progress_type
    : (walletProgressOptions[0]?.value || 'stamps')
  const dynamicBannerActive = form.wallet_banner_mode === 'progress' && dynamicProgressSupported && dynamicProgressProAllowed

  const dynamicProgressPreview = (() => {
    const type = effectiveWalletProgressType
    if (type === 'stamps') {
      const goal = Math.max(1, rawStampGoal)
      const exact = goal <= 20
      const slots = exact ? goal : 10
      const current = Math.min(goal, Math.max(0, previewFilled))
      const filled = exact ? current : Math.max(current > 0 ? 1 : 0, Math.min(slots, Math.round((current / goal) * slots)))
      return {slots,filled,label:`${current} / ${goal} stamps`}
    }
    if (type === 'sessions') {
      const goal = Math.max(2, multipassSessionCount)
      const current = Math.max(0, Math.min(goal, multipassPreviewUsed))
      const slots = goal <= 20 ? goal : 10
      const filled = goal <= 20 ? current : Math.max(current > 0 ? 1 : 0, Math.min(slots, Math.round((current / goal) * slots)))
      return {slots,filled,label:`${goal-current} of ${goal} sessions left`}
    }
    if (type === 'points') {
      const costs = (form.points_prizes || []).map(p=>Number(p.points_cost)||0).filter(v=>v>0).sort((a,b)=>a-b)
      const goal = costs[0] || 500
      const current = Math.min(Math.max(1, Math.round(goal * .58)), Math.max(1, Number(form.points_cap_limit) || Infinity))
      return {slots:10,filled:Math.min(10, Math.round((current / goal) * 10)),label:`${current.toLocaleString()} / ${goal.toLocaleString()} points`}
    }
    const tiers = ensureTierZero(form.vip_tiers, form.primary_color)
    const current = Math.max(0, Number(previewVipTier.threshold) || 0)
    const next = tiers.find(t=>Number(t.threshold||0)>current)
    const goal = Number(next?.threshold || current || (tierUsesStamps ? 10 : 1000))
    return {slots:10,filled:Math.min(10, Math.round((current / goal) * 10)),label:`${current.toLocaleString()} / ${goal.toLocaleString()} ${tierUsesStamps?'stamps':'points'}`}
  })()

  const renderDynamicProgressPreview = (compact = false) => {
    if (!dynamicBannerActive) return null
    const filledUrl = String(form.wallet_progress_filled_icon_url || '').trim()
    const emptyUrl = String(form.wallet_progress_empty_icon_url || '').trim()
    const fallbackFilled = effectiveWalletProgressType === 'stamps' ? selectedStampIcon.symbol : '●'
    const slotCount = Math.min(20, dynamicProgressPreview.slots)
    const availableWidth = compact ? 260 : 620
    const scale = Math.max(0.7, Math.min(1.3, Number(form.wallet_progress_scale) || 1))
    const density = Math.max(0.4, Math.min(1.05, Number(form.wallet_progress_density) || 0.56))
    const offset = Math.max(0, Math.min(1, Number(form.wallet_progress_offset ?? 0.5)))
    const sideMargin = 16
    const fitWidth = availableWidth - sideMargin * 2
    const base = slotCount <= 10 ? (compact ? 54 : 105) : Math.max(compact ? 24 : 38, Math.min(compact ? 48 : 86, Math.floor(fitWidth / (1 + Math.max(0, slotCount - 1) * 0.5))))
    let cellSize = Math.max(compact ? 18 : 28, Math.min(compact ? 72 : 130, Math.round(base * scale)))
    let stride = slotCount <= 1 ? 0 : Math.max(1, Math.round(cellSize * density))
    let totalWidth = cellSize + Math.max(0, slotCount - 1) * stride
    if (slotCount > 1 && totalWidth > fitWidth) {
      stride = Math.max(1, Math.floor((fitWidth - cellSize) / (slotCount - 1)))
      totalWidth = cellSize + (slotCount - 1) * stride
      if (totalWidth > fitWidth) {
        cellSize = Math.max(compact ? 16 : 22, Math.floor(fitWidth / (1 + (slotCount - 1) * density)))
        stride = Math.max(1, Math.round(cellSize * density))
        totalWidth = cellSize + (slotCount - 1) * stride
      }
    }
    const leftEdge = sideMargin
    const rightEdge = Math.max(leftEdge, availableWidth - sideMargin - totalWidth)
    const rowLeft = leftEdge + (rightEdge - leftEdge) * offset
    const wave = Math.max(compact ? 10 : 16, Math.min(compact ? 20 : 34, Math.round(cellSize * .25)))
    return (
      <div style={{marginTop:compact?6:10}}>
        <div style={{position:'relative',width:'100%',height:cellSize+(wave*2)+4,overflow:'hidden'}}>
          <div style={{position:'absolute',left:rowLeft,top:'50%',width:totalWidth,height:cellSize,transform:'translateY(-50%)'}}>
            {Array.from({length:slotCount}).map((_,i)=>{
              const filled = i < dynamicProgressPreview.filled
              const src = filled ? filledUrl : (emptyUrl || filledUrl)
              const y = i % 2 === 0 ? -wave : wave
              return <span key={i} style={{position:'absolute',left:i*stride,top:y,width:cellSize,height:cellSize,display:'inline-flex',alignItems:'center',justifyContent:'center',borderRadius:'50%',border:src?'none':'1px solid rgba(255,255,255,.48)',background:src?'transparent':(filled?'rgba(255,255,255,.94)':'rgba(255,255,255,.12)'),color:filled?(form.primary_color||'#0d9488'):'rgba(255,255,255,.6)',fontSize:compact?16:22,fontWeight:900,opacity:(!filled&&src&&!emptyUrl)?.32:1}}>
                {src ? <img src={src} alt="" style={{width:'100%',height:'100%',objectFit:'contain'}}/> : (filled ? fallbackFilled : '○')}
              </span>
            })}
          </div>
        </div>
        {!compact && <div style={{textAlign:'center',fontSize:11,fontWeight:800,color:'rgba(255,255,255,.92)',marginTop:5}}>{dynamicProgressPreview.label}</div>}
      </div>
    )
  }

  const walletPreset = 'classic'
  const previewPrimary = (form.card_type === 'vip' || (form.card_type === 'hybrid' && hybridTierEnabled)) ? (previewVipTier.color || form.primary_color || '#0d9488') : (form.primary_color || '#0d9488')
  const previewSecondary = form.card_type === 'vip'
    ? (previewVipTier.secondary_color || form.wallet_secondary_color || '#111827')
    : (form.wallet_secondary_color || '#14b8a6')
  const walletPreviewBackground = walletPreset === 'classic'
    ? previewPrimary
    : walletPreset === 'premium'
    ? `linear-gradient(135deg,#050505 0%,${previewPrimary} 135%)`
    : `linear-gradient(135deg,${previewPrimary} 0%,${previewSecondary} 100%)`
  const renderStampVisualPreview = (filled = previewFilled, compact = false) => {
    if (stampDisplayStyle === 'number' || !stampVisualSupported) return null
    const goal = Math.min(20, Math.max(1, rawStampGoal))
    const current = Math.max(0, Math.min(Number(filled) || 0, goal))
    return (
      <div style={{
        ...styles.stampVisualRow,
        ...(compact ? {gap:4,margin:'6px 0 0',justifyContent:'flex-start',maxWidth:330} : {}),
      }}>
        {Array.from({ length: goal }).map((_, i) => {
          const isFilled = i < current
          if (isFilled) {
            return <span key={i} style={{
              ...styles.visualStampCell,...(compact?styles.visualStampCellCompact:{}),
              background:compact?'#fff':(form.primary_color||'#0d9488'),
              color:compact?(form.primary_color||'#0d9488'):'#fff',
              borderColor:compact?'rgba(255,255,255,.9)':(form.primary_color||'#0d9488'),
            }}>
              {selectedStampIcon.symbol}
            </span>
          }
          return <span key={i} style={{
            ...styles.visualStampCell,...(compact?styles.visualStampCellCompact:{}),
            background:compact?'rgba(255,255,255,.08)':'#f8fafc',
            borderColor:compact?'rgba(255,255,255,.35)':'#cbd5e1',
          }} />
        })}
      </div>
    )
  }
  const walletStampGlyphMap = {
    circle: ['●','○'],
    star: ['★','☆'],
    heart: ['♥','♡'],
    coffee: ['☕︎','○'],
    gift: ['◆','◇'],
    leaf: ['❧','○'],
  }
  const walletStampLines = (() => {
    if (stampDisplayStyle !== 'icon' || !stampVisualSupported) return []
    const goal = Math.min(20, Math.max(1, rawStampGoal))
    const current = Math.max(0, Math.min(previewFilled, goal))
    const [filledGlyph, emptyGlyph] = walletStampGlyphMap[form.stamp_icon] || walletStampGlyphMap.star
    const tokens = Array.from({length:goal}, (_,i) => i < current ? filledGlyph : emptyGlyph)
    const lines = []
    for(let i=0;i<tokens.length;i+=10) lines.push(tokens.slice(i,i+10).join(''))
    return lines
  })()
  const walletPrimaryIsStamps = (!isHybrid && effectiveLoyaltyType==='stamp') || (isHybrid && hybridStampsEnabled && !hybridPointsEnabled)
  const walletStampNativeValue = stampDisplayStyle==='icon' && walletPrimaryIsStamps && rawStampGoal<=10 && walletStampLines.length
    ? walletStampLines[0]
    : `${Math.min(previewFilled,rawStampGoal)} / ${rawStampGoal}`
  const walletPreviewModel = buildWalletPassPreview(form, {
    businessName: user?.business_name || 'Your Business',
    tier: previewVipTier,
    stampValue: walletStampNativeValue,
    sampleStamps: Math.min(previewFilled, rawStampGoal),
    stampProgress: walletStampLines,
  })
  // Native Wallet surfaces use a solid color; the chosen finish belongs to
  // the artwork/banner. Tier colors stay exact, matching issued passes.
  const nativePreviewColor = (() => {
    if (tierConfigActive || walletPreset !== 'premium') return previewPrimary
    const hex = String(previewPrimary).replace('#', '')
    if (!/^[a-f\d]{6}$/i.test(hex)) return previewPrimary
    return '#' + [0, 2, 4].map(index => Math.round(parseInt(hex.slice(index, index + 2), 16) * .42 + 5 * .58).toString(16).padStart(2, '0')).join('')
  })()

  const guidedCardLabel = form.card_type === 'hybrid'
    ? `Hybrid Card · Subscription + ${hybridRewardLabel}${hybridTierEnabled ? ` + Tier ${tierUsesStamps ? 'Stamps' : 'Points'}` : ''}`
    : form.card_type === 'points'
    ? 'Points Card'
    : form.card_type === 'membership'
    ? (form.membership_employee_mode ? 'Employee Membership' : 'Membership Card')
    : form.card_type === 'employee'
    ? 'Employee Card'
    : form.card_type === 'vip'
    ? 'Tier Card'
    : form.card_type === 'multipass'
    ? 'Multi-Pass'
    : 'Stamp Card'

  const imagesUploading = Object.values(imageUpload).some(x=>x.uploading)
  const wizardOptions = {hybridAllowed, uploading:imagesUploading}
  const guidedNext = () => {
    setGuidedError('')
    if (guidedStep === 4 && !welcomeAnswered) {
      setGuidedError('Choose Yes or No to continue.')
      return
    }
    const problem=cardStepError(guidedStep,form,wizardOptions)
    if(problem){setGuidedError(problem);return}
    setGuidedStep(s => Math.min(CARD_EDITOR_STEPS.length-1, s + 1))
  }
  const guidedBack = () => {
    setGuidedError('')
    setGuidedStep(s => Math.max(0, s - 1))
  }
  const guidedPublish = async () => {
    setGuidedError('')
    const invalid=cardPublishError(form,wizardOptions)
    if(invalid){setGuidedStep(invalid.step);setGuidedError(invalid.error);return}
    if(!welcomeAnswered){setGuidedStep(4);setGuidedError('Choose Yes or No to continue.');return}
    await handlePublish({ preventDefault: () => {} })
  }
  if (simpleEditor) {
    const businessName = user?.business_name || 'your business'
    const guidedTitles = CARD_EDITOR_STEPS
    return (
      <div className="lt-setup-card-editor" ref={guidedRootRef} style={{...styles.page, maxWidth:920, margin:'0 auto', padding: guidedMobile ? '0' : '12px 0'}}>
        <div style={{marginBottom:18}}>
          <div style={{fontSize:12,fontWeight:850,color:'#0d9488',textTransform:'uppercase',letterSpacing:.7}}>
            Card editor · {guidedStep + 1} of {CARD_EDITOR_STEPS.length}
          </div>
          <h2 className="lt-setup-question" style={{...styles.title,margin:'5px 0 5px'}}>{guidedTitles[guidedStep]}</h2>
          <div style={{display:'flex',gap:5,marginTop:10}}>
            {Array.from({length:CARD_EDITOR_STEPS.length}).map((_,i)=><span key={i} style={{
              height:7,flex:1,borderRadius:99,background:i<=guidedStep?'#0d9488':'#e2e8f0'
            }}/>)}
          </div>
        </div>

        {!guided && <button type="button" disabled={publishing||imagesUploading} style={{...styles.typeChangeBtn,marginBottom:12}} onClick={()=>{setAdvancedEditing(true);setStep('form')}}>Advanced settings</button>}
        {guidedError && <div role="alert" style={{...styles.error,marginBottom:14}}>{guidedError}</div>}
        {saved && <div role="status" style={styles.success}>Card published successfully.</div>}
        {([1,2,3,7].includes(guidedStep))&&<div className="lt-setup-card-preview" style={{maxWidth:420,margin:'0 auto 16px',background:form.primary_color||'#0d9488',color:'#fff',borderRadius:16,padding:16,overflow:'hidden'}} aria-label="Card preview">
          <div style={{display:'flex',gap:10,alignItems:'center'}}>{form.program_logo_url && <img src={form.program_logo_url} alt="Logo" style={{width:44,height:44,objectFit:'contain'}}/>}<div><small>{businessName}</small><div style={{fontWeight:850,fontSize:19}}>{form.card_name||'Your card name'}</div></div></div>
          {form.hero_image_url && <img src={form.hero_image_url} alt="Cover photo" style={{marginTop:12,width:'100%',height:100,objectFit:'cover',borderRadius:8}}/>}
          <div style={{marginTop:12,fontSize:13}}>{guidedCardLabel}</div>
        </div>}
        {error && <div style={{...styles.error,marginBottom:14}}>{error}</div>}

        <div style={{background:'#fff',border:'1px solid #e2e8f0',borderRadius:guidedMobile?14:18,padding:guidedMobile?14:22,minWidth:0,overflow:'hidden'}}>
          {guidedStep === 0 && (
            <>
              <p style={{margin:'0 0 18px',color:'#64748b',lineHeight:1.6}}>
                Choose how your customers earn or use rewards.
              </p>
              <div style={{...styles.pickerGrid,gridTemplateColumns:guidedMobile?'1fr':'repeat(auto-fit, minmax(260px, 1fr))',gap:guidedMobile?10:20,marginBottom:0}}>
                {[
                  ['stamp','🎟️','Stamp Card','Customers collect stamps and unlock rewards at milestones.'],
                  ['points','💎','Points Card','Customers earn points from spending and redeem them for prizes.'],
                  ['membership','🏋️','Subscription Card','For recurring subscriptions, access plans, and included benefits.'],
                  ['hybrid','✨','Hybrid Card','Subscription + Points, Stamp Rewards, and optional Tier on one Wallet card. Enable Points, Stamps, or both.'],
                  ['vip','👑','Tier Card','Customers build tier progress and automatically move through reward levels.'],
                  ['multipass','🎫','Multi-Pass','Customers receive a fixed number of sessions or visits that count down.'],
                  ...(existingCardType==='employee'?[['employee','🪪','Employee Card','Existing employee program']]:[]),
                ].map(([type,icon,label,desc])=>(
                  <button key={type} type="button"
                    onClick={()=>{
                      if(type==='hybrid' && !hybridAllowed){
                        setGuidedError('Hybrid Card is available on the Growth and Pro plans. Upgrade to Growth to unlock it.')
                        return
                      }
                      setGuidedError('')
                      if(type!==form.card_type && existingCardType && !window.confirm('Changing the card type may affect existing members. Continue editing?')) return
                      update('card_type',type)
                    }}
                    aria-disabled={type==='hybrid' && !hybridAllowed}
                    style={{...styles.pickerCard,padding:guidedMobile?'16px 15px':'28px 24px',...(type==='hybrid'&&!hybridAllowed?{opacity:.62,cursor:'not-allowed',background:'#f8fafc'}:{}),...(form.card_type===type?{borderColor:'#0d9488',background:'#f0fdfa',boxShadow:'0 0 0 2px rgba(13,148,136,.08)'}:{})}}>
                    <span style={styles.pickerCardIcon}>{icon}</span>
                    <span style={styles.pickerCardLabel}>{label}</span>
                    <span style={styles.pickerCardDesc}>{desc}</span>
                    {type==='hybrid'&&!hybridAllowed && <span style={styles.pickerCardBadge}>Growth</span>}
                    {(!(type==='hybrid'&&!hybridAllowed) && form.card_type===type) && <span style={styles.pickerCardBadge}>Selected</span>}
                  </button>
                ))}
              </div>
            </>
          )}

          {guidedStep === 1 && (
            <>
              <p style={{margin:'0 0 16px',color:'#64748b',lineHeight:1.6}}>
                Your business name is <b>{businessName}</b>, but your loyalty card can have its own name.
                For example, a business called “JUS Beverage Manufacturing” could call its card “JUS Rewards”.
              </p>
              <label style={styles.label}>Card name</label>
              <input autoFocus style={{...styles.input,fontSize:17,padding:'14px 15px'}}
                value={form.card_name} onChange={e=>update('card_name',e.target.value)}
                placeholder={`${businessName} Rewards`} maxLength={80}/>
              <p style={styles.hint}>This will be the main title customers see on their digital card.</p>
            </>
          )}

          {guidedStep === 5 && (
            <>
              <p style={{margin:'0 0 18px',color:'#64748b',lineHeight:1.6}}>Add the rewards for your {guidedCardLabel}.</p>

              {isHybrid && (
                <div style={{...styles.fieldGroup,background:'#f8fafc',border:'1px solid #e2e8f0',borderRadius:12,padding:14,marginBottom:18}}>
                  <label style={styles.label}>Choose the 3 parts of your Hybrid Card</label>
                  <p style={{...styles.hint,margin:'0 0 10px'}}>Subscription is included. Enable Points, Stamp Rewards, or both; Tier is optional and has its own progression setting.</p>
                  <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'repeat(3,1fr)',gap:9}}>
                    <div style={{padding:12,border:'1px solid #99f6e4',borderRadius:10,background:'#fff'}}>
                      <strong>Subscription</strong><div style={{fontSize:11,color:'#64748b',marginTop:5}}>Included</div>
                    </div>
                    <div style={{padding:12,border:'1px solid #bfdbfe',borderRadius:10,background:'#fff'}}>
                      <strong>Reward Programs</strong>
                      <div style={{display:'grid',gap:7,marginTop:8}}>
                        <label style={{display:'flex',gap:8,alignItems:'center',fontSize:12,fontWeight:800}}><input type="checkbox" checked={hybridPointsEnabled} onChange={e=>setHybridRewardEngine('points',e.target.checked)}/> Points</label>
                        <label style={{display:'flex',gap:8,alignItems:'center',fontSize:12,fontWeight:800}}><input type="checkbox" checked={hybridStampsEnabled} onChange={e=>setHybridRewardEngine('stamp',e.target.checked)}/> Stamp Rewards</label>
                      </div>
                    </div>
                    <div style={{padding:12,border:'1px solid #fde68a',borderRadius:10,background:'#fff'}}>
                      <strong>Tier</strong>
                      <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:4,marginTop:7}}>
                        <button type="button" onClick={()=>{update('hybrid_tier_enabled',false);update('membership_benefits_unlock_enabled',false)}} style={{...styles.typeChangeBtn,padding:'7px 4px',...(!hybridTierEnabled?{background:'#64748b',color:'#fff',borderColor:'#64748b'}:{})}}>Off</button>
                        <button type="button" onClick={()=>{update('hybrid_tier_enabled',true);updateHybridTierProgression('points')}} style={{...styles.typeChangeBtn,padding:'7px 4px',...(hybridTierEnabled&&!tierUsesStamps?{background:'#ca8a04',color:'#fff',borderColor:'#ca8a04'}:{})}}>Pts</button>
                        <button type="button" onClick={()=>{update('hybrid_tier_enabled',true);updateHybridTierProgression('stamps')}} style={{...styles.typeChangeBtn,padding:'7px 4px',...(hybridTierEnabled&&tierUsesStamps?{background:'#ca8a04',color:'#fff',borderColor:'#ca8a04'}:{})}}>Stamps</button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {isHybrid && (
                <div style={{...styles.pointsSection,border:'1px solid #99f6e4',background:'#f0fdfa',marginBottom:20}}>
                  <div style={{...styles.wallet20Eyebrow,marginBottom:6}}>Subscription</div>
                  <h3 style={{margin:'0 0 6px',fontSize:17,color:'#0f172a'}}>Set up the subscription side</h3>
                  <p style={{...styles.hint,margin:'0 0 16px'}}>The Hybrid Card keeps subscription access, rewards, and optional Tier progress together on one customer card. Configure the subscription details and included benefits here.</p>

                  <label style={styles.label}>How should customers become subscribers?</label>
                  <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 1fr',gap:10,marginBottom:14}}>
                    <button type="button" onClick={()=>update('subscription_enrollment_mode','automatic')} style={{...styles.pickerCard,padding:14,...(form.subscription_enrollment_mode==='automatic'?{borderColor:'#0d9488',background:'#fff'}:{})}}>
                      <span style={styles.pickerCardIcon}>⚡</span>
                      <span style={styles.pickerCardLabel}>Automatic Enrollment</span>
                      <span style={styles.pickerCardDesc}>Everyone who joins immediately receives active subscription access for the configured duration. Best for free or included subscriptions.</span>
                    </button>
                    <button type="button" onClick={()=>update('subscription_enrollment_mode','manual')} style={{...styles.pickerCard,padding:14,...(form.subscription_enrollment_mode!=='automatic'?{borderColor:'#0d9488',background:'#fff'}:{})}}>
                      <span style={styles.pickerCardIcon}>👤</span>
                      <span style={styles.pickerCardLabel}>Manual Enrollment</span>
                      <span style={styles.pickerCardDesc}>Customers join the loyalty card first. You choose who receives subscription access. Recommended for paid subscriptions.</span>
                    </button>
                  </div>
                  {form.subscription_enrollment_mode==='automatic' && Number(form.membership_price||0)>0 && (
                    <p style={{...styles.hint,color:'#b45309',fontWeight:700,margin:'0 0 14px'}}>Automatic enrollment activates subscription access before payment is verified. Use Manual for paid subscriptions unless access is intentionally included.</p>
                  )}

                  <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'minmax(180px,1.4fr) 130px 140px',gap:10}}>
                    <div>
                      <label style={styles.label}>Subscription Name</label>
                      <input style={{...styles.input,width:'100%',boxSizing:'border-box'}} value={form.membership_name} onChange={e=>update('membership_name',e.target.value)} placeholder="Coffee Club"/>
                    </div>
                    <div>
                      <label style={styles.label}>Duration</label>
                      <div style={{display:'flex',alignItems:'center',gap:6}}><input style={{...styles.input,width:'100%'}} type="number" min="1" max="3650" value={form.membership_duration_days} onChange={e=>update('membership_duration_days',e.target.value)}/><span style={styles.unit}>days</span></div>
                    </div>
                    <div>
                      <label style={styles.label}>Price</label>
                      <div style={{display:'flex',alignItems:'center',gap:6}}><span style={styles.unit}>₱</span><input style={{...styles.input,width:'100%'}} type="number" min="0" step="any" value={form.membership_price} onChange={e=>update('membership_price',e.target.value)}/></div>
                    </div>
                  </div>

                  <div style={{marginTop:18}}>
                    <label style={styles.label}>Redeemable Subscription Benefits</label>
                    <p style={{...styles.hint,margin:'0 0 10px'}}>Examples: 1 free coffee per day, 1 free sandwich per week, or 10% off pastries. LoyaltyTree tracks each redemption and restores availability according to the reset rule.</p>
                    {(form.membership_benefits || []).map((b,i)=><div key={b.id||i} style={styles.prizeRow}>
                      <div style={{minWidth:0}}>
                        <div style={styles.prizeName}>{b.name}</div>
                        <div style={styles.prizeDesc}>{benefitRuleLabel(b)}{b.benefit_type==='percentage_discount'&&b.value!=null?` · ${b.value}% discount`:b.benefit_type==='fixed_discount'&&b.value!=null?` · ₱${Number(b.value).toLocaleString()} discount`:''}</div>
                        {b.description && <div style={styles.prizeDesc}>{b.description}</div>}
                      </div>
                      <button type="button" style={styles.prizeRemoveBtn} onClick={()=>removeMembershipBenefit(b.id)}>✕</button>
                    </div>)}

                    <div style={{...styles.prizeForm,marginTop:10}}>
                      <input style={styles.input} placeholder="Benefit name, e.g. Free Brewed Coffee" value={benefitDraft.name} onChange={e=>setBenefitDraft(d=>({...d,name:e.target.value}))}/>
                      <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 160px',gap:8}}>
                        <select style={styles.input} value={benefitDraft.benefit_type} onChange={e=>setBenefitDraft(d=>({...d,benefit_type:e.target.value,value:''}))}>
                          <option value="free_item">Free item / service</option>
                          <option value="percentage_discount">Percentage discount</option>
                          <option value="fixed_discount">Fixed discount</option>
                          <option value="custom">Custom benefit</option>
                        </select>
                        {['percentage_discount','fixed_discount'].includes(benefitDraft.benefit_type) && <input style={styles.input} type="number" min="0" max={benefitDraft.benefit_type==='percentage_discount'?100:undefined} step="any" placeholder={benefitDraft.benefit_type==='percentage_discount'?'Discount %':'₱ discount'} value={benefitDraft.value} onChange={e=>setBenefitDraft(d=>({...d,value:e.target.value}))}/>} 
                      </div>
                      <input style={styles.input} placeholder="Description (optional)" value={benefitDraft.description} onChange={e=>setBenefitDraft(d=>({...d,description:e.target.value}))}/>
                      <label style={{display:'flex',gap:9,alignItems:'center',fontSize:13,fontWeight:700}}><input type="checkbox" checked={benefitDraft.unlimited} onChange={e=>setBenefitDraft(d=>({...d,unlimited:e.target.checked}))}/> Unlimited uses while subscription is active</label>
                      {!benefitDraft.unlimited && <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'110px auto minmax(150px,1fr)',gap:8,alignItems:'center'}}>
                        <input style={styles.input} type="number" min="1" value={benefitDraft.usage_limit} onChange={e=>setBenefitDraft(d=>({...d,usage_limit:e.target.value}))}/>
                        <span style={styles.earnRateText}>use(s) per</span>
                        <select style={styles.input} value={benefitDraft.reset_period} onChange={e=>setBenefitDraft(d=>({...d,reset_period:e.target.value}))}>
                          <option value="daily">Day</option><option value="weekly">Week</option><option value="monthly">Month</option><option value="membership_cycle">Subscription cycle</option><option value="never">Subscription lifetime / never resets</option>
                        </select>
                      </div>}
                      {benefitError && <div style={styles.error}>{benefitError}</div>}
                      <button type="button" onClick={addMembershipBenefit} style={{...styles.addPrizeBtn,width:guidedMobile?'100%':'auto'}}>+ Add Benefit</button>
                    </div>
                  </div>

                  <label style={{display:'flex',gap:10,alignItems:'flex-start',marginTop:18,padding:14,border:'1px solid #dbeafe',borderRadius:12,background:'#f8fafc',fontSize:13,fontWeight:700,lineHeight:1.45,cursor:'pointer'}}>
                    <input type="checkbox" checked={form.membership_visit_logging_enabled !== false} onChange={e=>update('membership_visit_logging_enabled',e.target.checked)} style={{marginTop:3}}/>
                    <span><strong>Show “Log Subscriber Visit” in cashier</strong><span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:4}}>Track general subscriber visits/services from the cashier screen. Turn this off if you only need subscription status, benefits, and {isHybrid ? hybridRewardLabel : (effectiveLoyaltyType === 'points' ? 'Points' : 'Stamps')}.</span></span>
                  </label>

                  <label style={{...styles.label,marginTop:18}}>Subscription Terms <span style={{fontWeight:500,color:'#94a3b8'}}>(optional)</span></label>
                  <textarea style={{...styles.textarea,width:'100%',boxSizing:'border-box'}} rows={3} value={form.membership_terms} onChange={e=>update('membership_terms',e.target.value)} placeholder="Renewal, usage, or subscription rules."/>
                </div>
              )}

              {isHybrid && hybridPointsEnabled && hybridStampsEnabled && <div style={{display:'flex',gap:8,margin:'0 0 14px'}}>
                <button type="button" onClick={()=>setHybridRewardEditorType('points')} style={{...styles.typeChangeBtn,...(hybridRewardEditorType==='points'?{background:'#2563eb',color:'#fff',borderColor:'#2563eb'}:{})}}>Configure Points</button>
                <button type="button" onClick={()=>setHybridRewardEditorType('stamp')} style={{...styles.typeChangeBtn,...(hybridRewardEditorType==='stamp'?{background:'#0f766e',color:'#fff',borderColor:'#0f766e'}:{})}}>Configure Stamps</button>
              </div>}

              {rewardEditorType==='stamp' && <>
                <p style={{...styles.hint,margin:'0 0 14px'}}>Set one or more reward milestones. Customers keep progressing after an intermediate reward until they reach the highest milestone.</p>
                {(form.stamp_rewards || []).map((r,i) => (
                  <div key={r.id || i} style={{display:'flex',flexDirection:guidedMobile?'column':'row',gap:8,alignItems:guidedMobile?'stretch':'center',padding:'10px 0',borderBottom:'1px solid #eef2f7'}}>
                    <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'120px minmax(180px,1fr)',gap:8,flex:1,minWidth:0}}>
                      <input style={{...styles.input,width:'100%',boxSizing:'border-box'}} type="number" min="1" max="500" value={r.stamps}
                        onChange={e=>{
                          const next=(form.stamp_rewards||[]).map((x,j)=>j===i?{...x,stamps:e.target.value}:x)
                          update('stamp_rewards',next)
                          const sorted=[...next].sort((a,b)=>Number(a.stamps)-Number(b.stamps)); const final=sorted[sorted.length-1]
                          if(final){ update('stamp_goal',Number(final.stamps)||8); update('reward_name',final.reward_name||'Reward') }
                        }}/>
                      <input style={{...styles.input,width:'100%',boxSizing:'border-box'}} value={r.reward_name}
                        onChange={e=>{
                          const next=(form.stamp_rewards||[]).map((x,j)=>j===i?{...x,reward_name:e.target.value}:x)
                          update('stamp_rewards',next)
                          const sorted=[...next].sort((a,b)=>Number(a.stamps)-Number(b.stamps)); const final=sorted[sorted.length-1]
                          if(final){ update('reward_name',final.reward_name||'Reward') }
                        }} placeholder="Reward, e.g. Free Drink"/>
                    </div>
                    <button type="button" onClick={()=>{
                      const next=(form.stamp_rewards||[]).filter((_,j)=>j!==i)
                      if(!next.length) return setGuidedError('Keep at least one stamp milestone.')
                      update('stamp_rewards',next)
                      const sorted=[...next].sort((a,b)=>Number(a.stamps)-Number(b.stamps)); const final=sorted[sorted.length-1]
                      update('stamp_goal',Number(final.stamps)||8); update('reward_name',final.reward_name||'Reward')
                    }} style={{...styles.prizeRemoveBtn,alignSelf:guidedMobile?'flex-end':'center'}}>✕</button>
                  </div>
                ))}
                <button type="button" onClick={()=>{
                  const current=[...(form.stamp_rewards||[])].sort((a,b)=>Number(a.stamps)-Number(b.stamps))
                  const max=current.length?Number(current[current.length-1].stamps)||0:0
                  update('stamp_rewards',[...current,{id:Math.random().toString(16).slice(2,14),stamps:max+5,reward_name:''}])
                }} style={{...styles.addPrizeBtn,width:guidedMobile?'100%':'auto',marginTop:12}}>+ Add Reward Milestone</button>
                <label style={{display:'flex',gap:10,alignItems:'flex-start',marginTop:18,fontSize:13,fontWeight:700,lineHeight:1.4}}>
                  <input type="checkbox" checked={form.stamp_once_per_day===true} onChange={e=>update('stamp_once_per_day',e.target.checked)} style={{marginTop:2}}/>
                  <span>Limit each customer to 1 stamp per day</span>
                </label>
                <label style={{...styles.label,display:'block',marginTop:16}}>LT Points per stamp</label>
                <input style={{...styles.input,width:120}} type="number" min="0" max="100" step="0.01" value={form.lt_points_per_stamp ?? 1} onChange={e=>update('lt_points_per_stamp', e.target.value)}/>
                <p style={styles.hint}>Standard is 1. One stamp LT Point per customer per business per day. ₱500 spent = 1 LT Point. 0 turns this off.</p>
              </>}

              {rewardEditorType==='points' && <>
                <label style={styles.label}>How customers earn points</label>
                <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                  <span>Earn</span>
                  <input style={{...styles.input,width:guidedMobile?'100%':95}} type="number" min="1" value={form.points_per_amount} onChange={e=>update('points_per_amount',e.target.value)}/>
                  <span>points for every ₱</span>
                  <input style={{...styles.input,width:guidedMobile?'100%':110}} type="number" min="1" value={form.points_amount_pesos} onChange={e=>update('points_amount_pesos',e.target.value)}/>
                  <span>spent</span>
                </div>

                <div style={{marginTop:18}}>
                  <label style={styles.label}>Maximum points balance <span style={{fontWeight:500,color:'#94a3b8'}}>(optional)</span></label>
                  <input
                    style={{...styles.input,width:guidedMobile?'100%':190}}
                    type="number"
                    min="1"
                    step="1"
                    value={form.points_cap_limit}
                    onChange={e=>update('points_cap_limit',e.target.value)}
                    placeholder="No limit"
                  />
                  <p style={{...styles.hint,margin:'7px 0 0'}}>
                    Leave blank for unlimited points. At the cap, purchases stop adding points until the member redeems some.
                  </p>
                </div>

                <div style={{marginTop:20}}>
                  <label style={styles.label}>Points rewards</label>
                  <p style={{...styles.hint,margin:'0 0 12px'}}>Add the prizes customers can redeem with their points.</p>
                  {(form.points_prizes || []).map((p,i)=>(
                    <div key={p.id || i} style={{display:'flex',flexDirection:guidedMobile?'column':'row',gap:8,alignItems:guidedMobile?'stretch':'center',padding:'10px 0',borderBottom:'1px solid #eef2f7'}}>
                      <input style={{...styles.input,flex:1}} value={p.name || ''} placeholder="Reward, e.g. Free Drink"
                        onChange={e=>update('points_prizes',(form.points_prizes||[]).map((x,j)=>j===i?{...x,name:e.target.value}:x))}/>
                      <input style={{...styles.input,width:guidedMobile?'100%':150}} type="number" min="1" value={p.points_cost || ''}
                        placeholder="Points"
                        onChange={e=>update('points_prizes',(form.points_prizes||[]).map((x,j)=>j===i?{...x,points_cost:Number(e.target.value)}:x))}/>
                      <button type="button" style={{...styles.prizeRemoveBtn,alignSelf:guidedMobile?'flex-end':'center'}}
                        onClick={()=>update('points_prizes',(form.points_prizes||[]).filter((_,j)=>j!==i))}>✕</button>
                    </div>
                  ))}
                  <button type="button" style={{...styles.addPrizeBtn,width:guidedMobile?'100%':'auto',marginTop:12}}
                    onClick={()=>update('points_prizes',[...(form.points_prizes||[]),{id:Math.random().toString(16).slice(2,14),name:'',points_cost:100}])}>
                    + Add Points Reward
                  </button>
                </div>
              </>}

              {form.card_type==='membership' && <>
                <label style={{...styles.label,display:'flex',gap:9,alignItems:'center'}}><input type="checkbox" checked={form.membership_employee_mode===true} onChange={e=>update('membership_employee_mode',e.target.checked)}/> Use this Membership for employees</label>
                <p style={{...styles.hint,margin:'0 0 14px'}}>Employee Membership adds Employee ID, position, optional start date, benefits, and optional attendance tools.</p>
                {!form.membership_employee_mode && <>
                  <label style={styles.label}>Default subscription duration</label><div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}><input style={{...styles.input,width:guidedMobile?'100%':130}} type="number" min="1" max="3650" value={form.membership_duration_days} onChange={e=>update('membership_duration_days',e.target.value)}/><span>days</span></div>
                  <label style={{...styles.label,marginTop:14}}>Default subscription price</label><div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}><span>₱</span><input style={{...styles.input,width:guidedMobile?'100%':160}} type="number" min="0" step="any" value={form.membership_price} onChange={e=>update('membership_price',e.target.value)}/></div>
                </>}
                {form.membership_employee_mode && <>
                  <div style={{padding:12,border:'1px solid #dbeafe',background:'#eff6ff',borderRadius:12,fontSize:12,color:'#1e3a8a',marginTop:10}}>Enrollment requires <b>Employee ID and Position</b>. Started When and Birthday are optional.</div>
                  <label style={{...styles.label,marginTop:14,display:'flex',gap:9,alignItems:'center'}}><input type="checkbox" checked={form.employee_attendance_enabled===true} onChange={e=>update('employee_attendance_enabled',e.target.checked)}/> Enable Attendance</label><p style={styles.hint}>Adds a quick Mark Present action when the membership is scanned.</p>
                  <label style={{...styles.label,marginTop:12,display:'flex',gap:9,alignItems:'center'}}><input type="checkbox" checked={form.employee_time_tracking_enabled===true} onChange={e=>update('employee_time_tracking_enabled',e.target.checked)}/> Enable Time In / Time Out</label><p style={styles.hint}>Separate optional clocking with branch/staff attribution.</p>
                </>}
                {renderMembershipBenefitsEditor({ compact: true })}
              </>}

              {form.card_type==='vip' && <>
                <label style={styles.label}>How should customers move up tiers?</label>
                <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 1fr',gap:10,marginBottom:16}}>
                  <button type="button" onClick={()=>updateVipProgression('points')} style={{...styles.pickerCard,padding:14,...(!form.vip_stamps_enabled?{borderColor:'#ca8a04',background:'#fefce8'}:{})}}><span style={styles.pickerCardIcon}>💰</span><span style={styles.pickerCardLabel}>Points / Spending</span><span style={styles.pickerCardDesc}>Tier points come from purchase amounts.</span></button>
                  <button type="button" onClick={()=>updateVipProgression('stamps')} style={{...styles.pickerCard,padding:14,...(form.vip_stamps_enabled?{borderColor:'#ca8a04',background:'#fefce8'}:{})}}><span style={styles.pickerCardIcon}>🎟️</span><span style={styles.pickerCardLabel}>Stamps / Visits</span><span style={styles.pickerCardDesc}>Each qualifying visit adds one cumulative Tier stamp.</span></button>
                </div>
                {!form.vip_stamps_enabled && <>
                <label style={styles.label}>Tier earning rule</label>
                <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                  <span>Earn</span>
                  <input style={{...styles.input,width:guidedMobile?'100%':95}} type="number" min="1" value={form.vip_points_per_amount} onChange={e=>update('vip_points_per_amount',e.target.value)}/>
                  <span>Tier points for every ₱</span>
                  <input style={{...styles.input,width:guidedMobile?'100%':110}} type="number" min="1" value={form.vip_amount_pesos} onChange={e=>update('vip_amount_pesos',e.target.value)}/>
                  <span>spent</span>
                </div>
                </>}
                {form.vip_stamps_enabled && <label style={{display:'flex',gap:10,alignItems:'center',fontSize:13,fontWeight:700,marginTop:4}}><input type="checkbox" checked={form.stamp_once_per_day === true} onChange={e=>update('stamp_once_per_day',e.target.checked)}/> Maximum 1 Tier stamp per customer per day</label>}

                {/* Legacy additive VIP+Stamp reward editor retained hidden for rollback safety. */}
                <div style={{display:'none',marginTop:18,padding:14,border:'1px solid #dbeafe',borderRadius:12,background:'#f8fafc'}}>
                  <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:800,cursor:'pointer'}}>
                    <input type="checkbox" checked={form.vip_stamps_enabled === true} onChange={e=>update('vip_stamps_enabled',e.target.checked)} style={{marginTop:3}}/>
                    <span>Enable Stamp Rewards on this Tier Card<span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:4}}>Customers keep their VIP tier progression and also collect stamps on the same card.</span></span>
                  </label>
                  {form.vip_stamps_enabled && <div style={{marginTop:14}}>
                    <label style={styles.label}>Stamp milestones</label>
                    {(form.stamp_rewards || []).map((r,i) => <div key={r.id||i} style={{...styles.prizeRow,marginBottom:8}}>
                      <span style={{fontWeight:800}}>{r.stamps} stamps → {r.reward_name}</span>
                      <button type="button" style={styles.prizeRemoveBtn} onClick={()=>{
                        const next=(form.stamp_rewards||[]).filter((_,j)=>j!==i); update('stamp_rewards',next)
                        if(next.length){ const final=[...next].sort((a,b)=>Number(a.stamps)-Number(b.stamps)).slice(-1)[0]; update('stamp_goal',Number(final.stamps)||8); update('reward_name',final.reward_name||'Reward') }
                      }}>✕</button>
                    </div>)}
                    <button type="button" style={{...styles.addPrizeBtn,width:guidedMobile?'100%':'auto'}} onClick={()=>{
                      const current=[...(form.stamp_rewards||[])].sort((a,b)=>Number(a.stamps)-Number(b.stamps)); const max=Number(current[current.length-1]?.stamps||0)
                      update('stamp_rewards',[...current,{id:Math.random().toString(16).slice(2,14),stamps:max+5,reward_name:'Reward'}]); update('stamp_goal',max+5); update('reward_name','Reward')
                    }}>+ Add Stamp Milestone</button>
                  </div>}
                </div>

                <div style={{marginTop:20}}>
                  <label style={styles.label}>Tier levels, benefits & coupons</label>
                  <p style={{...styles.hint,margin:'0 0 12px'}}>Tier 0 is the default member tier at 0 {form.vip_stamps_enabled ? 'stamps' : 'points'}. Set Tier 1+ thresholds and ongoing benefits, then use + Add coupon for one-time upgrade rewards.</p>
                  {(form.vip_tiers || []).map((tier,i)=>renderVipTierEditor(tier,i,true))}
                  <button type="button" style={{...styles.addPrizeBtn,width:guidedMobile?'100%':'auto'}} onClick={addVipTier}>+ Add Tier</button>
                </div>
              </>}

              {hybridTierEnabled && <div style={{marginTop:20}}>
                <label style={styles.label}>Tier levels and rewards</label>
                {!tierUsesStamps && <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}><span>Earn</span><input style={{...styles.input,width:100}} type="number" min="1" value={form.vip_points_per_amount} onChange={e=>update('vip_points_per_amount',e.target.value)}/><span>tier points per ₱</span><input style={{...styles.input,width:100}} type="number" min="1" value={form.vip_amount_pesos} onChange={e=>update('vip_amount_pesos',e.target.value)}/></div>}
                {(form.vip_tiers||[]).map((tier,i)=>renderVipTierEditor(tier,i,true))}
                <button type="button" style={styles.addPrizeBtn} onClick={addVipTier}>+ Add Tier</button>
              </div>}
              {form.card_type==='multipass' && <>
                <label style={styles.label}>Sessions / visits included</label>
                <input style={{...styles.input,width:guidedMobile?'100%':150}} type="number" min="2" max="200" value={form.multipass_session_count} onChange={e=>update('multipass_session_count',e.target.value)}/>
                <p style={styles.hint}>For Multi-Pass, the included sessions are the customer's redeemable benefit. Each use reduces the remaining session count.</p>
                <label style={{...styles.label,marginTop:14}}>Pass validity</label>
                <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                  <input style={{...styles.input,width:guidedMobile?'100%':150}} type="number" min="1" value={form.multipass_validity_days} onChange={e=>update('multipass_validity_days',e.target.value)}/>
                  <span>days</span>
                </div>
              </>}
            </>
          )}

          {guidedStep === 2 && (
            <>
              <p style={{margin:'0 0 18px',color:'#64748b',lineHeight:1.6}}>Choose one solid color for your card.</p>
              <label style={styles.label}>Primary color</label>
              <div style={{display:'flex',gap:12,alignItems:'center'}}>
                <input type="color" value={form.primary_color || '#0d9488'} onChange={e=>update('primary_color',e.target.value)}
                  style={{width:58,height:48,border:'1px solid #cbd5e1',borderRadius:10,padding:4,background:'#fff'}}/>
                <input style={{...styles.input,maxWidth:180}} value={form.primary_color || '#0d9488'} onChange={e=>update('primary_color',e.target.value)}/>
              </div>
              <div style={{marginTop:18,borderRadius:16,padding:20,color:'#fff',background:form.primary_color || '#0d9488'}}>
                <div style={{fontSize:12,opacity:.85}}>{businessName}</div>
                <div style={{fontSize:22,fontWeight:850,marginTop:4}}>{form.card_name || `${businessName} Rewards`}</div>
                <div style={{fontSize:13,opacity:.9,marginTop:22}}>{guidedCardLabel}</div>
              </div>
            </>
          )}

          {guidedStep === 3 && (
            <>
              <p style={{margin:'0 0 18px',color:'#64748b',lineHeight:1.6}}>
                Add your logo and optional cover photo. You can skip either one and add it later from Edit Card.
              </p>
              <label style={styles.label}>Business / card logo</label>
              <input type="file" accept="image/png,image/webp,image/*" disabled={publishing||imageUpload.program_logo_url.uploading} onChange={e=>{uploadImage('program_logo_url',e.target.files?.[0]);e.target.value=''}}/>
              {imageUpload.program_logo_url.uploading && <p style={styles.hint}>Uploading logo…</p>}
              {imageUpload.program_logo_url.error && <p role="alert" style={styles.uploadError}>{imageUpload.program_logo_url.error}</p>}
              <p style={styles.hint}>PNG with a transparent background works on Google Wallet. Do not export the logo on a white square.</p>
              {form.program_logo_url && <img src={form.program_logo_url} alt="Logo preview" style={{width:72,height:72,objectFit:'contain',borderRadius:14,marginTop:10,border:'1px solid #e2e8f0',background:'repeating-conic-gradient(#e2e8f0 0% 25%, #fff 0% 50%) 50% / 12px 12px'}}/>}
              <div style={{height:18}}/>
              <label style={styles.label}>Cover photo <span style={{fontWeight:500,color:'#94a3b8'}}>(optional)</span></label>
              <input type="file" accept="image/*" disabled={publishing||imageUpload.hero_image_url.uploading} onChange={e=>{uploadImage('hero_image_url',e.target.files?.[0]);e.target.value=''}}/>
              {imageUpload.hero_image_url.uploading && <p style={styles.hint}>Uploading image…</p>}
              {imageUpload.hero_image_url.error && <p role="alert" style={styles.uploadError}>{imageUpload.hero_image_url.error}</p>}
              {form.hero_image_url && <img src={form.hero_image_url} alt="Background preview" style={{width:'100%',maxWidth:360,height:130,objectFit:'cover',borderRadius:14,marginTop:10,border:'1px solid #e2e8f0'}}/>}
            </>
          )}

          {guidedStep === 4 && <><div className="lt-setup-choice" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>{[true,false].map(value=><button key={String(value)} type="button" aria-pressed={welcomeAnswered&&form.welcome_reward_enabled===value} style={{...styles.pickerCard,...(welcomeAnswered&&form.welcome_reward_enabled===value?{borderColor:'#0d9488',background:'#f0fdfa'}:{})}} onClick={()=>{update('welcome_reward_enabled',value);setWelcomeAnswered(true);setGuidedError('')}}>{value?'Yes':'No'}</button>)}</div>
            {welcomeAnswered && form.welcome_reward_enabled && renderWelcomeRewardEditor(false)}
          </>}
          {guidedStep === 6 && <>
            {isHybrid ? <><p style={styles.hint}>Choose expiration separately for each reward program. Subscription duration remains independent.</p>{[['points','Points',hybridPointsEnabled],['stamps','Stamps',hybridStampsEnabled],['tier','Tier',hybridTierEnabled]].filter(x=>x[2]).map(([part,label])=><div key={part} style={{...styles.fieldGroup,marginBottom:14}}><label style={styles.label}>{label} expiration</label><select style={styles.input} value={form['hybrid_'+part+'_expiration_enabled']?'yes':'no'} onChange={e=>update('hybrid_'+part+'_expiration_enabled',e.target.value==='yes')}><option value="no">N/A — No expiration</option><option value="yes">Set validity period</option></select>{form['hybrid_'+part+'_expiration_enabled']&&<label>Days <input style={styles.input} type="number" min="1" max="3650" value={form['hybrid_'+part+'_validity_days']} onChange={e=>update('hybrid_'+part+'_validity_days',e.target.value)}/></label>}</div>)}</>:<><label style={styles.label}>Card expiration</label><select style={styles.input} value={form.card_expiration_enabled?'yes':'no'} onChange={e=>update('card_expiration_enabled',e.target.value==='yes')}><option value="no">N/A — No expiration</option><option value="yes">Set validity period</option></select>{form.card_expiration_enabled&&<><label>Valid for (days) <input style={styles.input} type="number" min="1" max="3650" value={form.card_validity_days} onChange={e=>update('card_validity_days',e.target.value)}/></label><p style={styles.hint}>At expiry, the configured card cycle ends. Turning expiration on starts a cycle for existing members; changing the duration applies to new or next cycles.</p></>}</>}
            {hasMembership&&<p style={styles.hint}>Subscription duration still applies separately.</p>}{form.card_type==='multipass'&&<p style={styles.hint}>Multi-pass session validity still applies separately.</p>}
          </>}
          {guidedStep === 7 && (
            <>
              <p style={{margin:'0 0 18px',color:'#64748b',lineHeight:1.6}}>
                Here’s what we’ll publish. You can change any advanced setting later from <b>Edit Card</b>.
              </p>
              <div style={{display:'grid',gap:10}}>
                <div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Card type:</b> {guidedCardLabel}</div>
                <div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Card name:</b> {form.card_name || `${businessName} Rewards`}</div>
                <div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Welcome reward:</b> {form.welcome_reward_enabled?(form.welcome_reward_name||form.welcome_reward_value+' '+form.welcome_reward_type):'None'}</div>
                {(form.card_type==='stamp'||hybridStampsEnabled)&&<div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Stamp milestones:</b>{[...(form.stamp_rewards||[])].sort((a,b)=>Number(a.stamps)-Number(b.stamps)).map(r=><div key={r.id}>{r.stamps} stamps · {r.reward_name}</div>)}</div>}
                {(form.card_type==='points'||hybridPointsEnabled)&&<div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Points:</b> Earn {form.points_per_amount} per ₱{form.points_amount_pesos}{(form.points_prizes||[]).map(r=><div key={r.id}>{r.points_cost} points · {r.name}</div>)}</div>}
                {form.card_type==='multipass'&&<div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Multi-pass:</b> {form.multipass_session_count} sessions · {form.multipass_validity_days} days</div>}
                {form.card_type==='membership'&&<div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Membership:</b> {form.membership_employee_mode?'Employee membership':form.membership_duration_days+' days · ₱'+form.membership_price}{(form.membership_benefits||[]).map(r=><div key={r.id}>{r.name}</div>)}</div>}
                {tierConfigActive&&<div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Tier milestones:</b>{(form.vip_tiers||[]).map(r=><div key={r.id}>{r.name} · {r.threshold} {tierUsesStamps?'stamps':'points'}</div>)}</div>}
                <div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Card expiration:</b> {isHybrid?'Separate reward cycles':form.card_expiration_enabled?form.card_validity_days+' days':'N/A'}</div>
                {isHybrid && <>
                  <div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Subscription:</b> {form.membership_name || 'Subscription'} · ₱{Number(form.membership_price || 0).toLocaleString()} / {Number(form.membership_duration_days || 30)} days · {form.subscription_enrollment_mode === 'automatic' ? 'Automatic enrollment' : 'Manual enrollment'}</div>
                  <div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Subscription benefits:</b> {(form.membership_benefits || []).length ? (form.membership_benefits || []).map(b=>b.name).join(', ') : 'None added yet'}</div>
                  <div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Rewards:</b> {[hybridPointsEnabled?`Points · ${form.points_per_amount} point(s) per ₱${form.points_amount_pesos}`:'',hybridStampsEnabled?`Stamps · ${form.stamp_goal} stamp final goal`:''].filter(Boolean).join(' + ')}</div>
                  <div style={{padding:13,borderRadius:12,background:'#f8fafc'}}><b>Tier:</b> {hybridTierEnabled ? `${tierUsesStamps ? 'Stamps' : 'Points'} · cumulative progression` : 'Off'}</div>
                </>}
                <div style={{padding:13,borderRadius:12,background:'#f8fafc',display:'flex',alignItems:'center',gap:9}}>
                  <b>Color:</b><span style={{width:22,height:22,borderRadius:6,background:form.primary_color,border:'1px solid #cbd5e1'}}/> {form.primary_color}
                </div>
              </div>
              <div style={{marginTop:18,padding:14,borderRadius:12,background:'#f0fdfa',border:'1px solid #99f6e4',color:'#0f766e',fontSize:13,lineHeight:1.55}}>
                Publishing saves your card settings and updates the Wallet configuration. {guided?'Next: set up your team.':'Your existing card will use the new design after publishing.'}
              </div>
            </>
          )}
        </div>

        <div className="lt-setup-card-actions" style={{display:'flex',flexDirection:'row',justifyContent:'space-between',gap:10,marginTop:16,flexWrap:'wrap'}}>
          <button type="button" className="lt-setup-secondary" onClick={guidedBack} disabled={guidedStep===0 || publishing}
            style={{...styles.typeChangeBtn,padding:'11px 18px',width:guidedMobile?'100%':'auto',opacity:guidedStep===0?.45:1}}>
            Back
          </button>

          {guidedStep < CARD_EDITOR_STEPS.length-1 ? (
            <button type="button" className="lt-setup-primary" onClick={guidedNext} disabled={publishing||imagesUploading} style={{...styles.pickerContinueBtn,margin:0,width:guidedMobile?'100%':'auto',minWidth:guidedMobile?0:170}}>
              Next
            </button>
          ) : (
            <button type="button" className="lt-setup-primary" onClick={guidedPublish} disabled={publishing||imagesUploading} style={{...styles.publishBtn,flex:guidedMobile?'1 1 auto':'0 1 240px',width:guidedMobile?'100%':'auto'}}>
              {publishing ? 'Publishing…' : guided?'Publish and continue':'Publish card'}
            </button>
          )}
        </div>
      </div>
    )
  }

  if (step === 'picker') {
    return (
      <div style={styles.page}>
        <div style={styles.header}>
          <h2 style={styles.title}>🎨 Choose Your Card</h2>
          <p style={styles.subtitle}>Choose how your business serves customers. Your business runs one active card at a time.</p>
        </div>

        <div style={styles.pickerGrid}>
          <button
            type="button"
            onClick={() => update('card_type', 'stamp')}
            style={{
              ...styles.pickerCard,
              ...(form.card_type === 'stamp' ? { borderColor: form.primary_color || '#0d9488', background: '#f0fdfa' } : {}),
            }}
          >
            <span style={styles.pickerCardIcon}>🎟️</span>
            <span style={styles.pickerCardLabel}>Stamp Card</span>
            <span style={styles.pickerCardDesc}>Customers collect a stamp on every visit and unlock a reward after a set number of stamps.</span>
            {form.card_type === 'stamp' && <span style={styles.pickerCardBadge}>Selected</span>}
          </button>

          <button
            type="button"
            onClick={() => update('card_type', 'points')}
            style={{
              ...styles.pickerCard,
              ...(form.card_type === 'points' ? { borderColor: form.primary_color || '#0d9488', background: '#f0fdfa' } : {}),
            }}
          >
            <span style={styles.pickerCardIcon}>💎</span>
            <span style={styles.pickerCardLabel}>Points Card</span>
            <span style={styles.pickerCardDesc}>Customers earn points based on how much they spend, then redeem points for prizes you set.</span>
            {form.card_type === 'points' && <span style={styles.pickerCardBadge}>Selected</span>}
          </button>


          <button
            type="button"
            onClick={() => update('card_type', 'membership')}
            style={{
              ...styles.pickerCard,
              ...(form.card_type === 'membership' ? { borderColor: form.primary_color || '#0d9488', background: '#f0fdfa' } : {}),
            }}
          >
            <span style={styles.pickerCardIcon}>🏋️</span>
            <span style={styles.pickerCardLabel}>Membership Card</span>
            <span style={styles.pickerCardDesc}>For customers or employees. Supports subscriptions, benefits, access, and optional employee attendance tools.</span>
            {form.card_type === 'membership' && <span style={styles.pickerCardBadge}>Selected</span>}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!hybridAllowed) {
                setError('Hybrid Card is a Growth feature. Upgrade to Growth to unlock it.')
                return
              }
              update('card_type', 'hybrid')
            }}
            aria-disabled={!hybridAllowed}
            style={{
              ...styles.pickerCard,
              ...(!hybridAllowed ? { opacity: .62, cursor: 'not-allowed', background: '#f8fafc' } : {}),
              ...(form.card_type === 'hybrid' ? { borderColor: form.primary_color || '#0d9488', background: '#f0fdfa' } : {}),
            }}
          >
            <span style={styles.pickerCardIcon}>✨</span>
            <span style={styles.pickerCardLabel}>Hybrid Card</span>
            <span style={styles.pickerCardDesc}>Subscription + Points, Stamp Rewards, and optional Tier on one Wallet card. Points and Stamps can run together.</span>
            {!hybridAllowed && <span style={styles.pickerCardBadge}>Growth</span>}
            {hybridAllowed && form.card_type === 'hybrid' && <span style={styles.pickerCardBadge}>Selected</span>}
          </button>

          <button type="button" onClick={() => update('card_type','vip')} style={{...styles.pickerCard,...(form.card_type==='vip'?{borderColor:form.primary_color||'#0d9488',background:'#fefce8'}:{})}}><span style={styles.pickerCardIcon}>👑</span><span style={styles.pickerCardLabel}>Tier Card</span><span style={styles.pickerCardDesc}>Customers progress through levels using either spend-based Tier points or visit-based Tier stamps.</span>{form.card_type==='vip'&&<span style={styles.pickerCardBadge}>Selected</span>}</button>

          <button
            type="button"
            onClick={() => update('card_type', 'multipass')}
            style={{
              ...styles.pickerCard,
              ...(form.card_type === 'multipass' ? { borderColor: form.primary_color || '#0d9488', background: '#f0fdfa' } : {}),
            }}
          >
            <span style={styles.pickerCardIcon}>🎫</span>
            <span style={styles.pickerCardLabel}>Multi-Pass</span>
            <span style={styles.pickerCardDesc}>Customers buy a bulk session pack (e.g. 12 sessions for the price of 10) that counts down as they're used.</span>
            {form.card_type === 'multipass' && <span style={styles.pickerCardBadge}>Selected</span>}
          </button>
        </div>

        <button type="button" onClick={() => {
          if(form.card_type==='hybrid' && !hybridAllowed){
            setError('Hybrid Card is a Growth feature. Upgrade to Growth to unlock it.')
            return
          }
          setStep('form')
        }} style={styles.pickerContinueBtn}>
          Continue with {form.card_type === 'hybrid' ? 'Hybrid Card' : form.card_type === 'points' ? 'Points Card' : form.card_type === 'membership' ? (form.membership_employee_mode ? 'Employee Membership' : 'Membership Card') : form.card_type === 'employee' ? 'Employee Card' : form.card_type === 'vip' ? 'Tier Card' : form.card_type === 'multipass' ? 'Multi-Pass' : 'Stamp Card'} →
        </button>
      </div>
    )
  }

  return (
    <div style={styles.page}>
      <style>{`
        @media (max-width: 900px) {
          .lc-grid { grid-template-columns: 1fr !important; grid-template-areas: 'preview' 'form' !important; }
          .lc-preview-sticky { position: static !important; }
        }
      `}</style>

      <div style={styles.header}>
        <h2 style={styles.title}>Advanced card settings</h2>
        <button type="button" style={styles.typeChangeBtn} disabled={publishing} onClick={()=>setAdvancedEditing(false)}>Back to simple editor</button>
        <p style={styles.subtitle}>Changes here update what customers see on their wallet pass and join page.</p>
      </div>

      {guidedMobile && !showMobilePreview && (
        <button type="button" onClick={()=>setShowMobilePreview(true)} style={{position:'fixed',right:14,bottom:16,zIndex:40,border:0,borderRadius:999,padding:'12px 16px',background:'#0d9488',color:'#fff',fontWeight:900,boxShadow:'0 10px 28px rgba(13,148,136,.28)'}}>Preview Card</button>
      )}

      <div className="lc-grid" style={styles.grid}>
        {/* Live preview */}
        <div style={{
          ...styles.previewCol,
          gridArea:'preview',
          ...(guidedMobile ? (showMobilePreview ? {display:'block',position:'fixed',inset:0,zIndex:50,overflowY:'auto',background:'#f8fafc',padding:16} : {display:'none'}) : {}),
        }}>
          <div className="lc-preview-sticky" style={{...styles.previewSticky,...(guidedMobile?{position:'static',maxWidth:520,margin:'0 auto'}:{})}}>
            {guidedMobile && <button type="button" onClick={()=>setShowMobilePreview(false)} style={{...styles.typeChangeBtn,width:'100%',marginBottom:10,padding:'10px 12px'}}>Close Preview</button>}
            <div style={styles.previewLabel}>Preview</div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:6,marginBottom:10}}>
              {[
                ['apple','Apple Wallet'],['google','Google Wallet'],['card','Join page']
              ].map(([value,label]) => <button key={value} type="button" onClick={()=>setPreviewSurface(value)} style={{...styles.typeChangeBtn,padding:'8px 6px',...(previewSurface===value?{background:'#0d9488',color:'#fff',borderColor:'#0d9488'}:{})}}>{label}</button>)}
            </div>
            {tierConfigActive && <label style={{...styles.miniLabel,display:'grid',gap:6,marginBottom:12}}>
              Preview member tier
              <select aria-label="Preview member tier" value={String(previewVipTier.id || previewTiers.indexOf(previewVipTier))} onChange={event => setPreviewTierId(event.target.value)} style={{...styles.input,padding:'8px 10px',fontSize:12}}>
                {previewTiers.map((tier,index) => <option key={tier.id || index} value={String(tier.id || index)}>{tier.name || `Tier ${index}`}</option>)}
              </select>
            </label>}
            {previewSurface === 'card' ? (
              <>
            <div style={styles.card}>
              <div style={{ ...styles.cardHeader, background: (form.card_type === 'vip' || (form.card_type === 'hybrid' && hybridTierEnabled)) ? (previewVipTier.color || form.primary_color || '#0d9488') : (form.primary_color || '#0d9488') }}>
                <span style={styles.cardHeaderTitle}>
                  {form.card_type === 'hybrid'
                    ? `Hybrid · ${hybridRewardLabel}${hybridTierEnabled ? ` + Tier ${tierUsesStamps ? 'Stamps' : 'Points'}` : ''}`
                    : form.card_type === 'points'
                    ? 'Points Rewards'
                    : form.card_type === 'membership'
                    ? 'Subscription'
                    : form.card_type === 'vip'
                    ? 'Tier Status'
                    : form.card_type === 'multipass'
                    ? `${Number(form.multipass_session_count) || 12}-Session Pass`
                    : (form.reward_name || 'Free Service')}
                </span>
                <span style={styles.cardHeaderSub}>{displayName}</span>
              </div>
              {form.hero_image_url ? (
                <img src={form.hero_image_url} alt="" style={styles.cardHero} onError={e => { e.target.style.display = 'none' }} />
              ) : null}
              <div style={styles.cardBody}>
                {form.program_logo_url ? (
                  <img src={form.program_logo_url} alt="" style={styles.cardLogo} onError={e => { e.target.style.display = 'none' }} />
                ) : null}
                {form.card_type === 'hybrid' ? (
                  <>
                    <div style={{display:'grid',gridTemplateColumns:hybridTierEnabled?'repeat(3,1fr)':'1fr 1fr',gap:10,marginBottom:12}}>
                      <div style={{...styles.previewPrizeRow,display:'block',textAlign:'center'}}><small style={{display:'block',color:'#64748b'}}>SUBSCRIPTION</small><b style={{color:form.primary_color||'#0d9488'}}>ACTIVE</b></div>
                      <div style={{...styles.previewPrizeRow,display:'block',textAlign:'center'}}><small style={{display:'block',color:'#64748b'}}>REWARDS</small><b style={{color:form.primary_color||'#0d9488'}}>{[hybridPointsEnabled?'240 pts':'',hybridStampsEnabled?`5/${stampGoal} stamps`:''].filter(Boolean).join(' · ')}</b></div>
                      {hybridTierEnabled && <div style={{...styles.previewPrizeRow,display:'block',textAlign:'center',borderColor:previewVipTier.color||'#fde68a'}}><small style={{display:'block',color:'#64748b'}}>TIER</small><b style={{color:previewVipTier.color||'#ca8a04'}}>{String(previewVipTier.name||'Gold').toUpperCase()}</b></div>}
                    </div>
                    {hybridStampsEnabled && renderStampVisualPreview(previewFilled)}
                    <div style={styles.cardFoot}>
                      {Number(form.membership_price)>0?`₱${Number(form.membership_price).toLocaleString()} / ${Number(form.membership_duration_days)||30} days · `:''}
                      {[hybridPointsEnabled?`Earn ${Number(form.points_per_amount)||0} pts per ₱${Number(form.points_amount_pesos)||0}`:'',hybridStampsEnabled?`${stampGoal} stamps to final reward`:''].filter(Boolean).join(' · ')}
                    </div>
                    {Array.isArray(form.membership_services) && form.membership_services.length > 0 && (
                      <div style={styles.previewPrizeList}>{form.membership_services.slice(0,2).map((benefit,i)=><div key={i} style={styles.previewPrizeRow}><span>✓ {benefit}</span></div>)}</div>
                    )}
                  </>
                ) : form.card_type === 'points' ? (
                  <>
                    <div style={styles.previewPointsBalance}>
                      <span style={{ color: form.primary_color || '#0d9488' }}>240</span> pts
                    </div>
                    <div style={styles.cardFoot}>
                      Earn {Number(form.points_per_amount) || 0} pts per ₱{Number(form.points_amount_pesos) || 0} spent
                      {form.points_cap_limit !== '' && (
                        <><br />Maximum balance: {Number(form.points_cap_limit).toLocaleString()} pts</>
                      )}
                    </div>
                    {form.points_prizes.length > 0 && (
                      <div style={styles.previewPrizeList}>
                        {form.points_prizes.slice(0, 3).map(p => (
                          <div key={p.id} style={styles.previewPrizeRow}>
                            <span>{p.name}</span>
                            <span style={{ color: form.primary_color || '#0d9488', fontWeight: 700 }}>{p.points_cost} pts</span>
                          </div>
                        ))}
                        {form.points_prizes.length > 3 && (
                          <div style={styles.previewMoreText}>+{form.points_prizes.length - 3} more</div>
                        )}
                      </div>
                    )}
                  </>
                ) : form.card_type === 'membership' ? (
                  <>
                    <div style={styles.previewPointsBalance}>
                      <span style={{ color: form.primary_color || '#0d9488' }}>ACTIVE</span>
                    </div>
                    <div style={styles.cardFoot}>
                      valid for {Number(form.membership_duration_days) || 30} days
                      {Number(form.membership_price) > 0 ? ` · ₱${Number(form.membership_price).toLocaleString()}` : ''}
                    </div>
                    {((form.membership_benefits || []).length > 0 || (form.membership_services || []).length > 0) && (
                      <div style={styles.previewPrizeList}>
                        {((form.membership_benefits || []).length
                          ? (form.membership_benefits || []).map(b => b.name).filter(Boolean)
                          : (form.membership_services || [])
                        ).slice(0, 4).map((benefit, i) => (
                          <div key={i} style={styles.previewPrizeRow}>
                            <span>✓ {benefit}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : form.card_type === 'vip' ? (
                  <>
                    <div style={styles.previewPointsBalance}><span style={{color:previewVipTier.color || '#111827'}}>{String(previewVipTier.name || 'VIP').toUpperCase()} VIP</span></div>
                    <div style={styles.cardFoot}>{form.vip_stamps_enabled ? '12 Tier stamps · progressing by visits' : '3,450 Tier points · progressing by spending'}</div>
                    {vipTierPerks(previewVipTier).slice(0,2).map((benefit,i)=><div key={i} style={styles.previewPrizeRow}><span>✓ {benefit}</span></div>)}
                    {(previewVipTier.coupons || []).slice(0,2).map((coupon,i)=>(
                      <div key={coupon.id||i} style={{...styles.previewPrizeRow,marginTop:6,background:'#eff6ff',border:'1px solid #bfdbfe',padding:'7px 9px',borderRadius:8}}>
                        <span>🎟️ Coupon</span><span>{coupon.reward_text}</span>
                      </div>
                    ))}
                    <div style={{...styles.previewPrizeList,marginTop:10}}>{(form.vip_tiers||[]).slice(0,4).map((t,i)=><div key={t.id||i} style={styles.previewPrizeRow}><span>{t.name}</span><span>{t.threshold} {form.vip_stamps_enabled ? 'stamps' : 'pts'} · {(t.coupons||[]).length} coupon{(t.coupons||[]).length===1?'':'s'}</span></div>)}</div>
                  </>
                ) : form.card_type === 'multipass' ? (
                  <>
                    <div style={styles.previewPointsBalance}>
                      <span style={{ color: form.primary_color || '#0d9488' }}>{multipassSessionCount - multipassPreviewUsed}</span> sessions left
                    </div>
                    <div style={styles.stampGrid}>
                      {Array.from({ length: Math.min(multipassSessionCount, 20) }).map((_, i) => (
                        <div
                          key={i}
                          style={{
                            ...styles.stampDot,
                            background: i < multipassPreviewUsed ? '#e2e8f0' : (form.primary_color || '#0d9488'),
                          }}
                        />
                      ))}
                    </div>
                    <div style={styles.cardFoot}>valid {form.multipass_validity_days || 90} days after purchase</div>
                  </>
                ) : (
                  <>
                    {(stampDisplayStyle === 'number' || !stampVisualSupported) ? (
                      <div style={styles.previewPointsBalance}><span style={{color:form.primary_color||'#0d9488'}}>{previewFilled} / {rawStampGoal}</span> stamps</div>
                    ) : renderStampVisualPreview(previewFilled)}
                    <div style={styles.cardFoot}>{previewFilled} of {rawStampGoal} stamps</div>
                  </>
                )}
              </div>
            </div>

            {/* The bit you asked for: a short description shown below the card */}
            {form.description ? (
              <p style={styles.cardDescription}>{form.description}</p>
            ) : (
              <p style={styles.cardDescriptionPlaceholder}>Add a short description below &mdash; it'll appear right here, under the card.</p>
            )}
              </>
            ) : (
              <>
                <WalletPassPreview
                  key={previewSurface}
                  provider={previewSurface}
                  form={form}
                  model={walletPreviewModel}
                  primaryColor={nativePreviewColor}
                  bannerBackground={walletPreviewBackground}
                  progressBanner={dynamicBannerActive ? renderDynamicProgressPreview(true) : null}
                />

              </>
            )}
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handlePublish} style={{ ...styles.form, gridArea: 'form' }}>
          {error && <div style={styles.error}>{error}</div>}
          {saved && <div style={styles.success}>✓ Card published successfully</div>}
          {form.card_type === 'hybrid' && !hybridAllowed && (
            <div style={{...styles.error,background:'#fffbeb',borderColor:'#fde68a',color:'#92400e'}}>
              🔒 Hybrid Card is a Growth feature. Your existing customer cards remain usable, but editing or republishing is locked until this business upgrades to Growth.
            </div>
          )}

          <div style={styles.typeSummary}>
            <span style={styles.typeSummaryText}>
              {form.card_type === 'hybrid' ? `✨ Hybrid Card · Subscription + ${hybridRewardLabel}${hybridTierEnabled ? ` + Tier ${tierUsesStamps ? 'Stamps' : 'Points'}` : ''}` : form.card_type === 'points' ? '💎 Points Card' : form.card_type === 'membership' ? (form.membership_employee_mode ? '🪪 Employee Membership' : '🏋️ Membership Card') : form.card_type === 'employee' ? '🪪 Employee Card' : form.card_type === 'vip' ? '👑 Tier Card' : form.card_type === 'multipass' ? '🎫 Multi-Pass' : '🎟️ Stamp Card'}
            </span>
            <button type="button" onClick={() => setStep('picker')} style={styles.typeChangeBtn}>
              Change card type
            </button>
          </div>

          <section style={styles.editorSection}>
            <div style={styles.editorSectionHead}>
              <div><div style={styles.editorSectionEyebrow}>CARD DETAILS</div><h3 style={styles.editorSectionTitle}>Name & customer-facing description</h3></div>
              <span style={styles.editorSectionBadge}>1</span>
            </div>
            <div style={styles.fieldGroup}>
              <label style={styles.label}>Card name</label>
              <input style={styles.input} placeholder={`${user?.business_name || 'Your Business'} Rewards`} value={form.card_name} onChange={e => update('card_name', e.target.value)}/>
              <p style={styles.hint}>Leave blank to use "[Business name] Rewards".</p>
            </div>
            <div style={{...styles.fieldGroup,marginTop:14}}>
              <div style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'center'}}><label style={styles.label}>Description</label><span style={{fontSize:11,fontWeight:800,color:form.description.length>=DESCRIPTION_LIMIT?'#ef4444':'#94a3b8'}}>{form.description.length}/{DESCRIPTION_LIMIT}</span></div>
              <textarea style={styles.textarea} placeholder={isEmployee ? 'e.g. Official employee card and staff benefits.' : hasMembership ? 'e.g. Monthly subscription benefits plus loyalty rewards.' : 'e.g. Collect rewards every time you visit.'} value={form.description} maxLength={DESCRIPTION_LIMIT} onChange={e => update('description', e.target.value)} rows={3}/>
              <p style={styles.hint}>Keep this short; Wallet details can carry the deeper reward information.</p>
            </div>
          </section>

          <section style={{...styles.editorSection,border:'1px solid #ddd6fe',background:'#faf8ff'}}>
            <div style={styles.editorSectionHead}>
              <div>
                <div style={styles.editorSectionEyebrow}>CUSTOMER AGREEMENT · OPTIONAL PER CARD</div>
                <h3 style={styles.editorSectionTitle}>Terms & agreement shown when customers join</h3>
              </div>
              <span style={{...styles.editorSectionBadge,background:'#ede9fe',color:'#6d28d9'}}>✍</span>
            </div>

            <p style={{...styles.hint,margin:'0 0 14px'}}>
              This applies only to this loyalty card/program. Keep it Off for normal signup, require a checkbox acknowledgment, or require both acknowledgment and a drawn signature.
            </p>

            {agreementLoading ? (
              <div style={{padding:12,border:'1px solid #e2e8f0',borderRadius:10,background:'#fff',fontSize:12,color:'#64748b'}}>Loading customer agreement…</div>
            ) : <>
              {!agreementSettings.program_exists && (
                <div style={{padding:12,border:'1px solid #fde68a',borderRadius:10,background:'#fffbeb',fontSize:12,color:'#92400e',marginBottom:12}}>
                  Publish/save this card first. After the program exists, this section will unlock automatically.
                </div>
              )}

              <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'220px 1fr',gap:12,alignItems:'start'}}>
                <label style={{display:'grid',gap:6}}>
                  <span style={styles.label}>Agreement requirement</span>
                  <select
                    style={styles.input}
                    value={agreementSettings.mode || 'off'}
                    disabled={!agreementSettings.program_exists}
                    onChange={e=>updateAgreement('mode',e.target.value)}
                  >
                    <option value="off">Off · normal signup</option>
                    <option value="checkbox">Terms checkbox only</option>
                    <option value="signature">Terms + customer signature</option>
                  </select>
                </label>
                <div style={{padding:12,border:'1px solid #e2e8f0',borderRadius:11,background:'#fff',fontSize:12,lineHeight:1.55,color:'#475569'}}>
                  {agreementSettings.current_version
                    ? <>Current published version: <b>v{agreementSettings.current_version.version_number}</b> · {agreementSettings.current_version.mode === 'signature' ? 'Signature required' : 'Checkbox only'}.</>
                    : 'No published agreement yet. Draft changes are not shown to customers until you publish a version.'}
                </div>
              </div>

              {agreementSettings.mode !== 'off' && (
                <div style={{display:'grid',gap:12,marginTop:14}}>
                  <label style={{display:'grid',gap:6}}>
                    <span style={styles.label}>Agreement title</span>
                    <input
                      style={styles.input}
                      maxLength={160}
                      disabled={!agreementSettings.program_exists}
                      placeholder="e.g. Membership Terms & Conditions"
                      value={agreementSettings.draft_title || ''}
                      onChange={e=>updateAgreement('draft_title',e.target.value)}
                    />
                  </label>

                  <label style={{display:'grid',gap:6}}>
                    <span style={styles.label}>Terms & conditions</span>
                    <textarea
                      style={{...styles.textarea,minHeight:220,width:'100%',boxSizing:'border-box'}}
                      maxLength={20000}
                      disabled={!agreementSettings.program_exists}
                      placeholder={'Add the exact terms customers should review before joining this card.\n\nExample:\n1. Rewards are non-transferable.\n2. Rewards cannot be converted to cash.\n3. The business may apply the published loyalty mechanics.'}
                      value={agreementSettings.draft_body || ''}
                      onChange={e=>updateAgreement('draft_body',e.target.value)}
                    />
                    <span style={{...styles.hint,margin:0,textAlign:'right'}}>{String(agreementSettings.draft_body || '').length.toLocaleString()} / 20,000</span>
                  </label>

                  <label style={{display:'grid',gap:6}}>
                    <span style={styles.label}>Customer acknowledgment text</span>
                    <input
                      style={styles.input}
                      maxLength={500}
                      disabled={!agreementSettings.program_exists}
                      value={agreementSettings.draft_acknowledgment_text || ''}
                      onChange={e=>updateAgreement('draft_acknowledgment_text',e.target.value)}
                      placeholder="I have read and agree to these terms."
                    />
                  </label>

                  <div style={{padding:13,border:'1px solid #ddd6fe',borderRadius:12,background:'#fff'}}>
                    <div style={{fontSize:10,fontWeight:900,letterSpacing:1,color:'#7c3aed',marginBottom:7}}>CUSTOMER PREVIEW</div>
                    <div style={{fontSize:14,fontWeight:850,color:'#0f172a'}}>{agreementSettings.draft_title || 'Customer Terms & Conditions'}</div>
                    <div style={{fontSize:12,color:'#64748b',whiteSpace:'pre-wrap',lineHeight:1.6,maxHeight:120,overflow:'auto',marginTop:7}}>{agreementSettings.draft_body || 'Your terms will appear here.'}</div>
                    <div style={{fontSize:12,fontWeight:750,color:'#334155',marginTop:10}}>☐ {agreementSettings.draft_acknowledgment_text || 'I have read and agree to these terms.'}</div>
                    {agreementSettings.mode === 'signature' && <div style={{marginTop:9,padding:16,border:'1px dashed #c4b5fd',borderRadius:10,color:'#7c3aed',fontSize:11}}>Customer signature box</div>}
                  </div>

                  <div style={{display:'flex',gap:9,flexWrap:'wrap'}}>
                    <button type="button" onClick={handleSaveAgreementDraft} disabled={!agreementSettings.program_exists || agreementSaving || agreementPublishing} style={{...styles.addPrizeBtn,...((!agreementSettings.program_exists || agreementSaving || agreementPublishing)?{opacity:.5,cursor:'not-allowed'}:{})}}>
                      {agreementSaving ? 'Saving draft…' : 'Save Draft'}
                    </button>
                    <button type="button" onClick={handlePublishAgreement} disabled={!agreementSettings.program_exists || agreementSaving || agreementPublishing} style={{...styles.publishBtn,width:'auto',minHeight:42,padding:'0 16px',...((!agreementSettings.program_exists || agreementSaving || agreementPublishing)?{opacity:.5,cursor:'not-allowed'}:{})}}>
                      {agreementPublishing ? 'Publishing agreement…' : (agreementSettings.current_version ? 'Publish New Version' : 'Publish Agreement')}
                    </button>
                  </div>
                </div>
              )}

              {agreementSettings.mode === 'off' && agreementSettings.program_exists && (
                <div style={{marginTop:12,display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
                  <button type="button" onClick={handleSaveAgreementDraft} disabled={agreementSaving || agreementPublishing} style={styles.addPrizeBtn}>
                    {agreementSaving ? 'Saving…' : 'Save Off Setting'}
                  </button>
                  <span style={{fontSize:11.5,color:'#64748b'}}>Turning this Off stops showing the agreement to new joiners; previously signed versions remain preserved.</span>
                </div>
              )}

              {agreementSaved && <div style={{marginTop:10,padding:'9px 11px',borderRadius:9,background:'#ecfdf5',border:'1px solid #a7f3d0',fontSize:12,fontWeight:750,color:'#047857'}}>✓ Customer agreement saved</div>}
              {agreementError && <div style={{marginTop:10,padding:'10px 12px',borderRadius:9,background:'#fff1f2',border:'1px solid #fecdd3',fontSize:12,color:'#be123c'}}>{agreementError}</div>}

              {(agreementSettings.versions || []).length > 0 && (
                <details style={{marginTop:12}}>
                  <summary style={{cursor:'pointer',fontSize:12,fontWeight:800,color:'#475569'}}>Version history ({agreementSettings.versions.length})</summary>
                  <div style={{display:'grid',gap:7,marginTop:9}}>
                    {(agreementSettings.versions || []).slice(0,10).map(version => (
                      <div key={version.public_id || version.version_number} style={{padding:'9px 11px',border:'1px solid #e2e8f0',borderRadius:9,background:'#fff',fontSize:11.5,color:'#64748b'}}>
                        <b style={{color:'#334155'}}>v{version.version_number}</b> · {version.title || 'Customer Agreement'} · {version.mode === 'signature' ? 'Signature' : 'Checkbox'}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </>}
          </section>

          {renderWelcomeRewardEditor()}

          {isHybrid && (
            <div style={{...styles.pointsSection,border:'1px solid #cbd5e1',background:'#f8fafc'}}>
              <div style={{...styles.wallet20Eyebrow,marginBottom:6}}>HYBRID SETUP</div>
              <h3 style={{margin:'0 0 6px',fontSize:18,color:'#0f172a'}}>Subscription + Rewards + Tier</h3>
              <p style={{...styles.hint,margin:'0 0 14px'}}>Subscription is always included. Enable Points, Stamp Rewards, or both. Tier is optional and runs independently on the same customer card.</p>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:10}}>
                <div style={{padding:14,border:`1px solid ${hybridEditorSection==='subscription'?'#0d9488':'#99f6e4'}`,borderRadius:12,background:'#fff',boxShadow:hybridEditorSection==='subscription'?'0 0 0 2px rgba(13,148,136,.08)':'none'}}>
                  <div style={{display:'flex',justifyContent:'space-between',gap:8,alignItems:'center'}}><strong style={{fontSize:14}}>1 · Subscription</strong><button type="button" onClick={()=>setHybridEditorSection('subscription')} style={{...styles.typeChangeBtn,padding:'5px 8px'}}>Edit</button></div>
                  <div style={{fontSize:12,color:'#64748b',marginTop:7,lineHeight:1.45}}>Controls access, duration, price, and member benefits.</div>
                </div>
                <div style={{padding:14,border:`1px solid ${hybridEditorSection==='rewards'?'#2563eb':'#bfdbfe'}`,borderRadius:12,background:'#fff',boxShadow:hybridEditorSection==='rewards'?'0 0 0 2px rgba(37,99,235,.08)':'none'}}>
                  <div style={{display:'flex',justifyContent:'space-between',gap:8,alignItems:'center'}}><strong style={{fontSize:14}}>2 · Reward Programs</strong><button type="button" onClick={()=>setHybridEditorSection('rewards')} style={{...styles.typeChangeBtn,padding:'5px 8px'}}>Configure</button></div>
                  <div style={{display:'grid',gap:7,marginTop:9}}>
                    <label style={{display:'flex',gap:8,alignItems:'center',fontSize:12,fontWeight:800}}><input type="checkbox" checked={hybridPointsEnabled} onChange={e=>setHybridRewardEngine('points',e.target.checked)}/> Points</label>
                    <label style={{display:'flex',gap:8,alignItems:'center',fontSize:12,fontWeight:800}}><input type="checkbox" checked={hybridStampsEnabled} onChange={e=>setHybridRewardEngine('stamp',e.target.checked)}/> Stamp Rewards</label>
                  </div>
                  <div style={{fontSize:12,color:'#64748b',marginTop:7,lineHeight:1.45}}>Enable either one or both. Their balances and redemptions remain independent.</div>
                </div>
                <div style={{padding:14,border:`1px solid ${hybridEditorSection==='tier'?'#ca8a04':'#fde68a'}`,borderRadius:12,background:'#fff',boxShadow:hybridEditorSection==='tier'?'0 0 0 2px rgba(202,138,4,.08)':'none'}}>
                  <div style={{display:'flex',justifyContent:'space-between',gap:8,alignItems:'center'}}><strong style={{fontSize:14}}>3 · Tier</strong><button type="button" onClick={()=>setHybridEditorSection('tier')} style={{...styles.typeChangeBtn,padding:'5px 8px'}}>Edit</button></div>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:5,marginTop:9}}>
                    <button type="button" onClick={()=>{update('hybrid_tier_enabled',false);update('membership_benefits_unlock_enabled',false)}} style={{...styles.typeChangeBtn,padding:'8px 6px',...(!hybridTierEnabled?{background:'#64748b',color:'#fff',borderColor:'#64748b'}:{})}}>Off</button>
                    <button type="button" onClick={()=>{update('hybrid_tier_enabled',true);updateHybridTierProgression('points')}} style={{...styles.typeChangeBtn,padding:'8px 6px',...(hybridTierEnabled&&!tierUsesStamps?{background:'#ca8a04',color:'#fff',borderColor:'#ca8a04'}:{})}}>Points</button>
                    <button type="button" onClick={()=>{update('hybrid_tier_enabled',true);updateHybridTierProgression('stamps')}} style={{...styles.typeChangeBtn,padding:'8px 6px',...(hybridTierEnabled&&tierUsesStamps?{background:'#ca8a04',color:'#fff',borderColor:'#ca8a04'}:{})}}>Stamps</button>
                  </div>
                  <div style={{fontSize:12,color:'#64748b',marginTop:7,lineHeight:1.45}}>Cumulative progress used only to move customers through levels.</div>
                </div>
              </div>
              <div style={{marginTop:12,padding:'10px 12px',borderRadius:10,background:'#fff',border:'1px solid #e2e8f0',fontSize:12,color:'#475569'}}>
                <strong>Current setup:</strong> Subscription + {hybridRewardLabel}{hybridTierEnabled ? ` + Tier ${tierUsesStamps ? 'Stamps' : 'Points'}` : ' · Tier off'}
              </div>
            </div>
          )}

          {isHybrid && hybridEditorSection === 'subscription' && (
            <div style={{...styles.pointsSection,border:'1px solid #99f6e4',background:'#f0fdfa'}}>
              <div style={{...styles.wallet20Eyebrow,marginBottom:6}}>1 · Subscription</div>
              <h3 style={{margin:'0 0 6px',fontSize:18,color:'#0f172a'}}>Set up the subscription side</h3>
              <p style={{...styles.hint,margin:'0 0 18px'}}>Subscription is the access layer of the Hybrid Card. Configure its name, duration, price, and included benefits here.</p>

              <div style={styles.fieldGroup}>
                <label style={styles.label}>How should customers become subscribers?</label>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(210px,1fr))',gap:10}}>
                  <button type="button" onClick={()=>update('subscription_enrollment_mode','automatic')} style={{...styles.pickerCard,padding:15,...(form.subscription_enrollment_mode==='automatic'?{borderColor:'#0d9488',background:'#fff'}:{})}}>
                    <span style={styles.pickerCardIcon}>⚡</span><span style={styles.pickerCardLabel}>Automatic Enrollment</span>
                    <span style={styles.pickerCardDesc}>Everyone who joins immediately receives active subscription access for the configured duration. Best for free/included subscriptions.</span>
                  </button>
                  <button type="button" onClick={()=>update('subscription_enrollment_mode','manual')} style={{...styles.pickerCard,padding:15,...(form.subscription_enrollment_mode!=='automatic'?{borderColor:'#0d9488',background:'#fff'}:{})}}>
                    <span style={styles.pickerCardIcon}>👤</span><span style={styles.pickerCardLabel}>Manual Enrollment</span>
                    <span style={styles.pickerCardDesc}>Customers join the loyalty card first. You choose who gets subscription access. Recommended for paid plans.</span>
                  </button>
                </div>
                {form.subscription_enrollment_mode==='automatic' && Number(form.membership_price||0)>0 && <p style={{...styles.hint,color:'#b45309',fontWeight:700}}>Automatic enrollment will activate the subscription even before payment is verified. Use Manual for paid subscriptions unless access is intentionally included/free.</p>}
              </div>

              <div style={styles.row}>
                <div style={{...styles.fieldGroup,flex:1}}>
                  <label style={styles.label}>Subscription Name</label>
                  <input style={styles.input} value={form.membership_name} onChange={e=>update('membership_name',e.target.value)} placeholder="Coffee Club"/>
                </div>
                <div style={{...styles.fieldGroup,flex:1}}>
                  <label style={styles.label}>Duration</label>
                  <div style={styles.colorRow}><input style={styles.input} type="number" min="1" max="3650" value={form.membership_duration_days} onChange={e=>update('membership_duration_days',e.target.value)}/><span style={styles.unit}>days</span></div>
                </div>
                <div style={{...styles.fieldGroup,flex:1}}>
                  <label style={styles.label}>Price</label>
                  <div style={styles.colorRow}><span style={styles.unit}>₱</span><input style={styles.input} type="number" min="0" step="any" value={form.membership_price} onChange={e=>update('membership_price',e.target.value)}/></div>
                </div>
              </div>

              <div style={styles.fieldGroup}>
                <label style={styles.label}>Benefits</label>
                <p style={styles.hint}>Add benefits such as “1 free coffee per day”, “1 free sandwich per week”, or “10% off pastries”. LT3 tracks each redemption and automatically restores availability when its rule resets.</p>
                {(form.membership_benefits || []).map((b,i)=><div key={b.id||i} style={styles.prizeRow}>
                  <div style={{minWidth:0}}>
                    <div style={styles.prizeName}>{b.name}</div>
                    <div style={styles.prizeDesc}>{benefitRuleLabel(b)}{b.benefit_type==='percentage_discount'&&b.value!=null?` · ${b.value}% discount`:b.benefit_type==='fixed_discount'&&b.value!=null?` · ₱${Number(b.value).toLocaleString()} discount`:''}</div>
                    {b.description && <div style={styles.prizeDesc}>{b.description}</div>}
                  </div>
                  <button type="button" style={styles.prizeRemoveBtn} onClick={()=>removeMembershipBenefit(b.id)}>✕</button>
                </div>)}

                <div style={styles.prizeForm}>
                  <input style={styles.input} placeholder="Benefit name, e.g. Free Brewed Coffee" value={benefitDraft.name} onChange={e=>setBenefitDraft(d=>({...d,name:e.target.value}))}/>
                  <div style={styles.row}>
                    <select style={{...styles.input,flex:1}} value={benefitDraft.benefit_type} onChange={e=>setBenefitDraft(d=>({...d,benefit_type:e.target.value,value:''}))}>
                      <option value="free_item">Free item / service</option><option value="percentage_discount">Percentage discount</option><option value="fixed_discount">Fixed discount</option><option value="custom">Custom benefit</option>
                    </select>
                    {['percentage_discount','fixed_discount'].includes(benefitDraft.benefit_type) && <input style={{...styles.input,width:150}} type="number" min="0" max={benefitDraft.benefit_type==='percentage_discount'?100:undefined} step="any" placeholder={benefitDraft.benefit_type==='percentage_discount'?'Discount %':'₱ discount'} value={benefitDraft.value} onChange={e=>setBenefitDraft(d=>({...d,value:e.target.value}))}/>} 
                  </div>
                  <input style={styles.input} placeholder="Description (optional)" value={benefitDraft.description} onChange={e=>setBenefitDraft(d=>({...d,description:e.target.value}))}/>
                  <label style={{display:'flex',gap:9,alignItems:'center',fontSize:13,fontWeight:700}}><input type="checkbox" checked={benefitDraft.unlimited} onChange={e=>setBenefitDraft(d=>({...d,unlimited:e.target.checked}))}/> Unlimited uses while subscription is active</label>
                  {!benefitDraft.unlimited && <div style={styles.row}>
                    <input style={{...styles.input,width:120}} type="number" min="1" value={benefitDraft.usage_limit} onChange={e=>setBenefitDraft(d=>({...d,usage_limit:e.target.value}))}/>
                    <span style={styles.earnRateText}>use(s) per</span>
                    <select style={{...styles.input,flex:1}} value={benefitDraft.reset_period} onChange={e=>setBenefitDraft(d=>({...d,reset_period:e.target.value}))}>
                      <option value="daily">Day</option><option value="weekly">Week</option><option value="monthly">Month</option><option value="membership_cycle">Subscription cycle</option><option value="never">Subscription lifetime / never resets</option>
                    </select>
                  </div>}
                  {benefitError && <div style={styles.error}>{benefitError}</div>}
                  <button type="button" onClick={addMembershipBenefit} style={styles.addPrizeBtn}>+ Add Benefit</button>
                </div>
              </div>

              <div style={{...styles.fieldGroup,padding:14,border:'1px solid #c7d2fe',borderRadius:12,background:'#eef2ff'}}>
                <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:800,lineHeight:1.45,cursor:'pointer'}}>
                  <input type="checkbox" checked={form.membership_benefits_unlock_enabled === true} disabled={!form.hybrid_tier_enabled} onChange={e=>update('membership_benefits_unlock_enabled',e.target.checked)} style={{marginTop:3}}/>
                  <span><strong>Challenge gate: unlock membership benefits after Tier progress</strong><span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:4}}>Use this when the customer buys/activates the membership first, then must complete a challenge target before the real recurring benefits become redeemable.</span></span>
                </label>
                {!form.hybrid_tier_enabled && <p style={{...styles.hint,color:'#92400e'}}>Enable the Tier engine below first to use a challenge gate.</p>}
                {form.membership_benefits_unlock_enabled && form.hybrid_tier_enabled && <div style={{...styles.row,marginTop:12,alignItems:'center'}}>
                  <label style={{...styles.label,margin:0}}>Unlock after</label>
                  <input style={{...styles.input,width:110}} type="number" min="1" value={form.membership_benefits_unlock_threshold} onChange={e=>update('membership_benefits_unlock_threshold',e.target.value)}/>
                  <span style={styles.earnRateText}>Tier {form.hybrid_tier_progression_type === 'points' ? 'points' : 'stamps'} (e.g. 7 challenges)</span>
                </div>}
              </div>

              {renderMembershipExpiryReminderEditor()}

              <div style={styles.fieldGroup}>
                <label style={{display:'flex',gap:10,alignItems:'flex-start',padding:14,border:'1px solid #dbeafe',borderRadius:12,background:'#f8fafc',fontSize:13,fontWeight:700,lineHeight:1.45,cursor:'pointer'}}>
                  <input type="checkbox" checked={form.membership_visit_logging_enabled !== false} onChange={e=>update('membership_visit_logging_enabled',e.target.checked)} style={{marginTop:3}}/>
                  <span><strong>Show “Log Subscriber Visit” in cashier</strong><span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:4}}>When disabled, cashiers still see subscription status, redeemable benefits, and loyalty actions, but general visit/service logging is hidden.</span></span>
                </label>
              </div>

              <div style={styles.fieldGroup}>
                <label style={styles.label}>Subscription terms</label>
                <textarea style={styles.textarea} rows={4} value={form.membership_terms} onChange={e=>update('membership_terms',e.target.value)} placeholder="Optional renewal, usage, or subscription rules."/>
              </div>
            </div>
          )}

          {(!isHybrid || hybridEditorSection === 'rewards') && (
            <>
          {isHybrid && <>
            <div style={{...styles.wallet20Eyebrow,margin:'4px 0 8px'}}>2 · Reward Programs</div>
            {hybridPointsEnabled && hybridStampsEnabled && <div style={{display:'flex',gap:8,marginBottom:12}}>
              <button type="button" onClick={()=>setHybridRewardEditorType('points')} style={{...styles.typeChangeBtn,...(hybridRewardEditorType==='points'?{background:'#2563eb',color:'#fff',borderColor:'#2563eb'}:{})}}>Configure Points</button>
              <button type="button" onClick={()=>setHybridRewardEditorType('stamp')} style={{...styles.typeChangeBtn,...(hybridRewardEditorType==='stamp'?{background:'#0f766e',color:'#fff',borderColor:'#0f766e'}:{})}}>Configure Stamps</button>
            </div>}
          </>}

          {rewardEditorType === 'stamp' ? (
            <div style={styles.pointsSection}>
              <div style={styles.fieldGroup}>
                <label style={styles.label}>Stamp rewards</label>
                <p style={styles.hint}>Add milestones such as 10 stamps → Free Drink and 20 stamps → Grand Prize. Customers keep their stamps after intermediate rewards.</p>
                {(form.stamp_rewards || []).map((r, i) => (
                  <div key={r.id || i} style={styles.prizeRow}>
                    <div>
                      <div style={styles.prizeName}>{r.stamps} stamps → {r.reward_name}</div>
                      <div style={styles.prizeDesc}>{i === (form.stamp_rewards || []).length - 1 ? 'Final milestone' : 'Intermediate reward · stamp count continues'}</div>
                    </div>
                    <button type="button" style={styles.prizeRemoveBtn} onClick={() => {
                      const next = form.stamp_rewards.filter((_, j) => j !== i)
                      update('stamp_rewards', next)
                      if (next.length) {
                        const final = [...next].sort((a,b)=>Number(a.stamps)-Number(b.stamps)).slice(-1)[0]
                        update('stamp_goal', final.stamps); update('reward_name', final.reward_name)
                      }
                    }}>✕</button>
                  </div>
                ))}
                <div style={styles.prizeForm}>
                  <div style={styles.row}>
                    <input style={{...styles.input,width:130}} type="number" min="1" max="500" placeholder="Stamps" value={stampRewardDraft.stamps} onChange={e=>setStampRewardDraft(d=>({...d,stamps:e.target.value}))}/>
                    <input style={{...styles.input,flex:1}} placeholder="Reward, e.g. Free Drink" value={stampRewardDraft.reward_name} onChange={e=>setStampRewardDraft(d=>({...d,reward_name:e.target.value}))}/>
                  </div>
                  {stampRewardError && <div style={styles.error}>{stampRewardError}</div>}
                  <button type="button" style={styles.addPrizeBtn} onClick={() => {
                    setStampRewardError('')
                    const stamps = Number(stampRewardDraft.stamps)
                    const name = stampRewardDraft.reward_name.trim()
                    if (!stamps || stamps < 1) return setStampRewardError('Enter a valid stamp milestone')
                    if (!name) return setStampRewardError('Enter the reward name')
                    if ((form.stamp_rewards || []).some(r => Number(r.stamps) === stamps)) return setStampRewardError('That stamp milestone already has a reward')
                    const next = [...(form.stamp_rewards || []), {id:Math.random().toString(16).slice(2,14),stamps,reward_name:name}].sort((a,b)=>Number(a.stamps)-Number(b.stamps))
                    update('stamp_rewards', next)
                    const final = next[next.length-1]
                    update('stamp_goal', final.stamps); update('reward_name', final.reward_name)
                    setStampRewardDraft({stamps:'',reward_name:''})
                  }}>+ Add Stamp Reward</button>
                </div>
              </div>

              <div style={{...styles.fieldGroup,padding:14,border:'1px solid #dbeafe',borderRadius:14,background:'#f8fbff'}}>
                <label style={styles.label}>Stamp appearance</label>
                <p style={{...styles.hint,margin:'0 0 12px'}}>Choose how customers see the native STAMPS field. Icon Stamps use a compact Wallet layout: up to 10 replace the count; 11–20 appear in a dedicated progress row below. A separate Dynamic Progress Banner can be enabled under Card Design.</p>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:8}}>
                  {[
                    ['number','4 / 10','Number Only','Clean numeric progress'],
                    ['icon',selectedStampIcon.symbol,'Icon Stamps','Repeated reward icons'],
                  ].map(([value,preview,label,desc]) => (
                    <button key={value} type="button" onClick={()=>update('stamp_display_style',value)}
                      style={{...styles.stampAppearanceOption,...(stampDisplayStyle===value?{borderColor:form.primary_color||'#0d9488',boxShadow:`0 0 0 2px ${(form.primary_color||'#0d9488')}18`,background:'#fff'}:{})}}>
                      <span style={styles.stampAppearancePreview}>{preview}</span>
                      <span style={styles.stampAppearanceLabel}>{label}</span>
                      <span style={styles.stampAppearanceDesc}>{desc}</span>
                    </button>
                  ))}
                </div>

                {stampDisplayStyle === 'icon' && (
                  <div style={{marginTop:14}}>
                    <label style={styles.miniLabel}>Choose stamp icon</label>
                    <div style={{display:'flex',gap:7,flexWrap:'wrap',marginTop:7}}>
                      {STAMP_ICON_OPTIONS.map(opt => (
                        <button key={opt.value} type="button" onClick={()=>update('stamp_icon',opt.value)} title={opt.label}
                          style={{...styles.stampIconOption,...(form.stamp_icon===opt.value?{borderColor:form.primary_color||'#0d9488',background:'#fff',boxShadow:`0 0 0 2px ${(form.primary_color||'#0d9488')}18`}:{})}}>
                          <span>{opt.symbol}</span><small>{opt.label}</small>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!stampVisualSupported && stampDisplayStyle !== 'number' && (
                  <div style={{...styles.hint,marginTop:10,color:'#92400e'}}>Your final milestone is {rawStampGoal} stamps. Visual rows support up to 20, so customers will see numeric progress until the goal is 20 or less.</div>
                )}
              </div>

              <div style={styles.fieldGroup}>
                <label style={styles.label}>Stamp rules</label>
                <label style={{display:'flex',gap:10,alignItems:'center',fontSize:13,fontWeight:700}}>
                  <input type="checkbox" checked={form.stamp_once_per_day === true} onChange={e=>update('stamp_once_per_day',e.target.checked)}/>
                  Maximum 1 stamp per customer per day
                </label>
                <p style={styles.hint}>When enabled, the backend blocks a second stamp for the same customer until the next day, even from another cashier/device.</p>
                <label style={styles.label}>LT Points per stamp</label>
                <input style={{...styles.input,width:120}} type="number" min="0" max="100" step="0.01" value={form.lt_points_per_stamp ?? 1} onChange={e=>update('lt_points_per_stamp', e.target.value)}/>
                <p style={styles.hint}>Standard is 1. One stamp LT Point per customer per business per day. ₱500 spent = 1 LT Point. 0 turns this off. A typed purchase amount uses the peso rule instead.</p>
                <label style={{display:'flex',gap:10,alignItems:'center',fontSize:13,fontWeight:700}}>
                  <input type="checkbox" checked={form.stamp_reset_after_final !== false} onChange={e=>update('stamp_reset_after_final',e.target.checked)}/>
                  Reset stamps after the final reward is redeemed
                </label>
              </div>
            </div>
          ) : form.card_type === 'membership' ? (
            <div style={styles.pointsSection}>
              <div style={{...styles.fieldGroup,padding:14,background:form.membership_employee_mode?'#eff6ff':'#f0fdfa',border:`1px solid ${form.membership_employee_mode?'#bfdbfe':'#99f6e4'}`,borderRadius:12}}>
                <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:800}}><input type="checkbox" checked={form.membership_employee_mode===true} onChange={e=>update('membership_employee_mode',e.target.checked)} style={{marginTop:2}}/><span>Use this Membership for employees<br/><small style={{fontWeight:500,color:'#64748b'}}>Adds Employee ID, position, optional start date, benefits, and optional attendance tools without creating a separate Employee card type.</small></span></label>
              </div>
              {form.membership_employee_mode ? <>
                <div style={{...styles.fieldGroup,padding:14,background:'#eff6ff',border:'1px solid #bfdbfe',borderRadius:12}}><label style={styles.label}>Employee profile</label><p style={{...styles.hint,margin:0}}><b>Required:</b> Employee ID and Position. <b>Optional:</b> Started When and Birthday. Employee Membership is activated automatically and has no subscription expiry by default.</p></div>
                <div style={styles.fieldGroup}><label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:750}}><input type="checkbox" checked={form.employee_attendance_enabled===true} onChange={e=>update('employee_attendance_enabled',e.target.checked)} style={{marginTop:2}}/><span>Enable Attendance<br/><small style={{fontWeight:500,color:'#64748b'}}>Optional. Adds a quick Mark Present action using Membership activity history.</small></span></label></div>
                <div style={styles.fieldGroup}><label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:750}}><input type="checkbox" checked={form.employee_time_tracking_enabled===true} onChange={e=>update('employee_time_tracking_enabled',e.target.checked)} style={{marginTop:2}}/><span>Enable Time In / Time Out<br/><small style={{fontWeight:500,color:'#64748b'}}>Optional separate clock events with time, branch, and staff attribution.</small></span></label></div>
              </> : <>
                <div style={styles.row}><div style={{...styles.fieldGroup,flex:1}}><label style={styles.label}>Default subscription duration</label><div style={styles.colorRow}><input style={styles.input} type="number" min={1} max={3650} value={form.membership_duration_days} onChange={e=>update('membership_duration_days',e.target.value)}/><span style={styles.unit}>days</span></div><p style={styles.hint}>Used when activating or renewing a member.</p></div><div style={{...styles.fieldGroup,flex:1}}><label style={styles.label}>Default price</label><div style={styles.colorRow}><span style={styles.unit}>₱</span><input style={styles.input} type="number" min={0} step="any" value={form.membership_price} onChange={e=>update('membership_price',e.target.value)}/></div></div></div>
              </>}
              {renderMembershipBenefitsEditor()}
              {!form.membership_employee_mode && renderMembershipExpiryReminderEditor()}
              {!form.membership_employee_mode && <div style={styles.fieldGroup}><label style={styles.label}>Subscription terms</label><textarea style={styles.textarea} rows={4} value={form.membership_terms} onChange={e=>update('membership_terms',e.target.value)} placeholder="Optional rules, renewal terms, and usage conditions."/></div>}
            </div>
          ) : form.card_type === 'employee' ? (
            <div style={styles.pointsSection}>
              <div style={{...styles.fieldGroup,padding:14,background:'#eff6ff',border:'1px solid #bfdbfe',borderRadius:12}}>
                <label style={styles.label}>Employee profile on each card</label>
                <p style={{...styles.hint,margin:0}}>Employee enrollment collects <b>ID number, name, birthday, and employment start date</b>. These details are stored per employee and shown on the digital card.</p>
              </div>
              <div style={styles.fieldGroup}>
                <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:750}}>
                  <input type="checkbox" checked={form.employee_time_tracking_enabled===true} onChange={e=>update('employee_time_tracking_enabled',e.target.checked)} style={{marginTop:2}}/>
                  <span>Enable Time In / Time Out when Employee Card is scanned<br/><small style={{fontWeight:500,color:'#64748b'}}>Optional. Attendance events are logged with time, branch and staff account.</small></span>
                </label>
              </div>
              <div style={styles.fieldGroup}>
                <label style={styles.label}>Redeemable employee benefits</label>
                <p style={styles.hint}>When the Employee Card is scanned, staff can redeem these benefits. Limits reset daily, weekly, monthly, or never.</p>
                {(form.employee_benefits || []).map((b,i)=><div key={b.id||i} style={styles.prizeRow}>
                  <div style={{flex:1,minWidth:0}}><b>{b.name}</b><div style={{fontSize:11,color:'#64748b',marginTop:3}}>{benefitRuleLabel(b)}{b.description?` · ${b.description}`:''}</div></div>
                  <button type="button" style={styles.prizeRemoveBtn} onClick={()=>removeEmployeeBenefit(b.id)}>✕</button>
                </div>)}
                <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1.1fr .9fr .6fr',gap:8,marginTop:12}}>
                  <input style={styles.input} placeholder="Benefit, e.g. Free drink" value={benefitDraft.name} onChange={e=>setBenefitDraft({...benefitDraft,name:e.target.value})}/>
                  <select style={styles.input} value={benefitDraft.benefit_type} onChange={e=>setBenefitDraft({...benefitDraft,benefit_type:e.target.value})}>
                    <option value="free_item">Free item / service</option><option value="percentage_discount">% discount</option><option value="fixed_discount">Fixed discount</option><option value="custom">Custom</option>
                  </select>
                  {['percentage_discount','fixed_discount'].includes(benefitDraft.benefit_type)?<input style={styles.input} type="number" min="0" placeholder="Value" value={benefitDraft.value} onChange={e=>setBenefitDraft({...benefitDraft,value:e.target.value})}/>:<div/>}
                </div>
                <input style={{...styles.input,marginTop:8}} placeholder="Description (optional)" value={benefitDraft.description} onChange={e=>setBenefitDraft({...benefitDraft,description:e.target.value})}/>
                <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 1fr',gap:8,marginTop:8}}>
                  <input style={styles.input} type="number" min="1" disabled={benefitDraft.unlimited} placeholder="Uses" value={benefitDraft.usage_limit} onChange={e=>setBenefitDraft({...benefitDraft,usage_limit:e.target.value})}/>
                  <select style={styles.input} disabled={benefitDraft.unlimited} value={benefitDraft.reset_period==='membership_cycle'?'never':benefitDraft.reset_period} onChange={e=>setBenefitDraft({...benefitDraft,reset_period:e.target.value})}>
                    <option value="daily">Per day</option><option value="weekly">Per week</option><option value="monthly">Per month</option><option value="never">Never resets</option>
                  </select>
                </div>
                <label style={{display:'flex',gap:8,alignItems:'center',fontSize:12,marginTop:8}}><input type="checkbox" checked={benefitDraft.unlimited} onChange={e=>setBenefitDraft({...benefitDraft,unlimited:e.target.checked})}/> Unlimited uses</label>
                {benefitError && <div style={{...styles.error,marginTop:8}}>{benefitError}</div>}
                <button type="button" onClick={addEmployeeBenefit} style={{...styles.addPrizeBtn,marginTop:10}}>+ Add Employee Benefit</button>
              </div>
            </div>
          ) : form.card_type === 'vip' ? (
            <div style={styles.pointsSection}>
              <div style={styles.fieldGroup}>
                <label style={styles.label}>How should customers move up tiers?</label>
                <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 1fr',gap:10}}>
                  <button type="button" onClick={()=>updateVipProgression('points')} style={{...styles.pickerCard,padding:14,...(!form.vip_stamps_enabled?{borderColor:'#ca8a04',background:'#fefce8'}:{})}}><span style={styles.pickerCardIcon}>💰</span><span style={styles.pickerCardLabel}>Points / Spending</span><span style={styles.pickerCardDesc}>Purchase amounts earn non-spendable Tier points.</span></button>
                  <button type="button" onClick={()=>updateVipProgression('stamps')} style={{...styles.pickerCard,padding:14,...(form.vip_stamps_enabled?{borderColor:'#ca8a04',background:'#fefce8'}:{})}}><span style={styles.pickerCardIcon}>🎟️</span><span style={styles.pickerCardLabel}>Stamps / Visits</span><span style={styles.pickerCardDesc}>Each qualifying scan adds one cumulative Tier stamp.</span></button>
                </div>
              </div>
              {!form.vip_stamps_enabled && <div style={styles.fieldGroup}>
                <label style={styles.label}>Tier points earning rule</label>
                <div style={styles.earnRateRow}>
                  <span style={styles.earnRateText}>Earn</span>
                  <input
                    style={styles.earnRateInput}
                    type="number"
                    min={0}
                    step="any"
                    value={form.vip_points_per_amount}
                    onChange={e => update('vip_points_per_amount', e.target.value)}
                  />
                  <span style={styles.earnRateText}>Tier points for every ₱</span>
                  <input
                    style={styles.earnRateInput}
                    type="number"
                    min={1}
                    step="any"
                    value={form.vip_amount_pesos}
                    onChange={e => update('vip_amount_pesos', e.target.value)}
                  />
                  <span style={styles.earnRateText}>spent</span>
                </div>
                <p style={styles.hint}>
                  Cashiers enter the customer’s purchase amount. Tier points are calculated automatically and are used only for tier progression.
                </p>
              </div>}
              {form.vip_stamps_enabled && <div style={styles.fieldGroup}><label style={{display:'flex',gap:10,alignItems:'center',fontSize:13,fontWeight:700}}><input type="checkbox" checked={form.stamp_once_per_day === true} onChange={e=>update('stamp_once_per_day',e.target.checked)}/> Maximum 1 Tier stamp per customer per day</label><p style={styles.hint}>Tier stamps are cumulative and are not redeemed or reset like normal Stamp Card rewards.</p></div>}
              {/* Legacy additive VIP+Stamp reward editor retained hidden for rollback safety. */}
              <div style={{...styles.fieldGroup,display:'none'}}>
                <label style={{display:'flex',gap:10,alignItems:'flex-start',padding:14,border:'1px solid #dbeafe',borderRadius:12,background:'#f8fafc',fontSize:13,fontWeight:800,lineHeight:1.45,cursor:'pointer'}}>
                  <input type="checkbox" checked={form.vip_stamps_enabled === true} onChange={e=>update('vip_stamps_enabled',e.target.checked)} style={{marginTop:3}}/>
                  <span><strong>Enable Stamp Rewards on Tier Card</strong><span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:4}}>The same customer card will track both VIP/Tier progress and Stamp rewards.</span></span>
                </label>
              </div>

              {false && form.vip_stamps_enabled && <div style={{...styles.fieldGroup,padding:16,border:'1px solid #ccfbf1',borderRadius:14,background:'#f0fdfa'}}>
                <label style={styles.label}>Stamp rewards</label>
                <p style={styles.hint}>Stamps are independent from Tier points. Reaching/redeeming a stamp reward does not change the customer’s VIP tier.</p>
                {(form.stamp_rewards || []).map((r, i) => (
                  <div key={r.id || i} style={styles.prizeRow}>
                    <div>
                      <div style={styles.prizeName}>{r.stamps} stamps → {r.reward_name}</div>
                      <div style={styles.prizeDesc}>{i === (form.stamp_rewards || []).length - 1 ? 'Final milestone' : 'Intermediate reward · stamp count continues'}</div>
                    </div>
                    <button type="button" style={styles.prizeRemoveBtn} onClick={() => {
                      const next = form.stamp_rewards.filter((_, j) => j !== i)
                      update('stamp_rewards', next)
                      if (next.length) {
                        const final = [...next].sort((a,b)=>Number(a.stamps)-Number(b.stamps)).slice(-1)[0]
                        update('stamp_goal', final.stamps); update('reward_name', final.reward_name)
                      }
                    }}>✕</button>
                  </div>
                ))}
                <div style={styles.prizeForm}>
                  <div style={styles.row}>
                    <input style={{...styles.input,width:130}} type="number" min="1" max="500" placeholder="Stamps" value={stampRewardDraft.stamps} onChange={e=>setStampRewardDraft(d=>({...d,stamps:e.target.value}))}/>
                    <input style={{...styles.input,flex:1}} placeholder="Reward, e.g. Free Wheel Balancing" value={stampRewardDraft.reward_name} onChange={e=>setStampRewardDraft(d=>({...d,reward_name:e.target.value}))}/>
                  </div>
                  {stampRewardError && <div style={styles.error}>{stampRewardError}</div>}
                  <button type="button" style={styles.addPrizeBtn} onClick={() => {
                    setStampRewardError('')
                    const stamps = Number(stampRewardDraft.stamps)
                    const name = stampRewardDraft.reward_name.trim()
                    if (!stamps || stamps < 1) return setStampRewardError('Enter a valid stamp milestone')
                    if (!name) return setStampRewardError('Enter the reward name')
                    if ((form.stamp_rewards || []).some(r => Number(r.stamps) === stamps)) return setStampRewardError('That stamp milestone already has a reward')
                    const next = [...(form.stamp_rewards || []), {id:Math.random().toString(16).slice(2,14),stamps,reward_name:name}].sort((a,b)=>Number(a.stamps)-Number(b.stamps))
                    update('stamp_rewards', next)
                    const final = next[next.length-1]
                    update('stamp_goal', final.stamps); update('reward_name', final.reward_name)
                    setStampRewardDraft({stamps:'',reward_name:''})
                  }}>+ Add Stamp Reward</button>
                </div>
                <div style={{marginTop:14,display:'grid',gap:10}}>
                  <label style={{display:'flex',gap:10,alignItems:'center',fontSize:13,fontWeight:700}}>
                    <input type="checkbox" checked={form.stamp_once_per_day === true} onChange={e=>update('stamp_once_per_day',e.target.checked)}/> Maximum 1 stamp per customer per day
                  </label>
                  <label style={{display:'flex',gap:10,alignItems:'center',fontSize:13,fontWeight:700}}>
                    <input type="checkbox" checked={form.stamp_reset_after_final !== false} onChange={e=>update('stamp_reset_after_final',e.target.checked)}/> Reset stamps after the final reward is redeemed
                  </label>
                </div>
              </div>}

              <div style={styles.fieldGroup}>
                <label style={styles.label}>Tier levels, benefits & coupons</label>
                <p style={{...styles.hint,margin:'0 0 12px'}}>Tier 0 is the default member tier and controls the starting card color. Keep permanent benefits separate from one-time upgrade rewards.</p>
                {(form.vip_tiers||[]).map((tier,i)=>renderVipTierEditor(tier,i,false))}
                <button type="button" style={styles.addPrizeBtn} onClick={addVipTier}>+ Add Tier</button>
                <p style={styles.hint}>Thresholds must increase from lowest to highest. {form.vip_stamps_enabled ? 'Tier stamps are cumulative and are not redeemed.' : 'Tier points are not spent.'} If one action crosses several tiers, all coupons from every crossed tier are issued in order.</p>
              </div>
            </div>
          ) : form.card_type === 'multipass' ? (
            <div style={styles.pointsSection}>
              <div style={styles.row}>
                <div style={{ ...styles.fieldGroup, flex: 1 }}>
                  <label style={styles.label}>Sessions per pass</label>
                  <input
                    style={styles.input}
                    type="number"
                    min={2}
                    max={200}
                    value={form.multipass_session_count}
                    onChange={e => update('multipass_session_count', e.target.value)}
                  />
                  <p style={styles.hint}>e.g. 12 sessions sold at the price of 10 &mdash; set the total count here, not the price.</p>
                </div>
                <div style={{ ...styles.fieldGroup, width: 130 }}>
                  <label style={styles.label}>Valid for</label>
                  <div style={styles.colorRow}>
                    <input
                      style={styles.input}
                      type="number"
                      min={1}
                      value={form.multipass_validity_days}
                      onChange={e => update('multipass_validity_days', e.target.value)}
                    />
                    <span style={styles.unit}>days</span>
                  </div>
                  <p style={styles.hint}>From the day a pass is issued.</p>
                </div>
              </div>
            </div>
          ) : (
            <div style={styles.pointsSection}>
              <div style={styles.fieldGroup}>
                <label style={styles.label}>Points earn rate</label>
                <div style={styles.earnRateRow}>
                  <span style={styles.earnRateText}>Customers earn</span>
                  <input
                    style={styles.earnRateInput}
                    type="number"
                    min={0}
                    step="any"
                    value={form.points_per_amount}
                    onChange={e => update('points_per_amount', e.target.value)}
                  />
                  <span style={styles.earnRateText}>points per ₱</span>
                  <input
                    style={styles.earnRateInput}
                    type="number"
                    min={1}
                    step="any"
                    value={form.points_amount_pesos}
                    onChange={e => update('points_amount_pesos', e.target.value)}
                  />
                  <span style={styles.earnRateText}>spent</span>
                </div>
                <p style={styles.hint}>Adjustable any time — a change only affects points earned on transactions going forward.</p>
              </div>

              <div style={styles.fieldGroup}>
                <label style={styles.label}>Points notes / additional mechanics <span style={{fontWeight:500,color:'#94a3b8'}}>(optional)</span></label>
                <textarea
                  style={styles.textarea}
                  rows={4}
                  maxLength={2000}
                  value={form.points_notes || ''}
                  onChange={e => update('points_notes', e.target.value)}
                  placeholder={'e.g. Points are based on net purchases after discounts. Promo items are excluded. Points cannot be converted to cash.'}
                />
                <p style={styles.hint}>
                  Customer-facing. Shown on the Join page and Wallet details when this card uses Points. Use this for exclusions, special earning rules, expiry reminders, or other points mechanics.
                  {' '}{String(form.points_notes || '').length}/2000
                </p>
              </div>

              <div style={styles.fieldGroup}>
                <label style={styles.label}>Points balance cap <span style={{fontWeight:500,color:'#94a3b8'}}>(optional)</span></label>

                <label style={{
                  display:'flex',
                  alignItems:'center',
                  gap:10,
                  fontSize:13,
                  fontWeight:700,
                  color:'#334155',
                  cursor:'pointer'
                }}>
                  <input
                    type="checkbox"
                    checked={form.points_cap_limit !== ''}
                    onChange={e => update('points_cap_limit', e.target.checked ? 500 : '')}
                  />
                  Set a maximum points balance
                </label>

                {form.points_cap_limit !== '' && (
                  <div style={{...styles.row, marginTop:10}}>
                    <input
                      style={{ ...styles.input, flex: 1 }}
                      type="number"
                      min={1}
                      step={1}
                      value={form.points_cap_limit}
                      onChange={e => update('points_cap_limit', e.target.value)}
                      placeholder="e.g. 500"
                    />
                    <span style={styles.unit}>points max</span>
                  </div>
                )}

                <p style={styles.hint}>
                  {form.points_cap_limit === ''
                    ? 'No cap is enabled. Members can keep earning points without a maximum balance.'
                    : 'Once a member reaches this balance, new purchases stop adding points until they redeem some.'}
                </p>
              </div>

              <div style={styles.fieldGroup}>
                <label style={styles.label}>Prizes to claim with points</label>
                {form.points_prizes.length > 0 && (
                  <div style={styles.prizeList}>
                    {form.points_prizes.map(p => (
                      <div key={p.id} style={styles.prizeRow}>
                        <div>
                          <div style={styles.prizeName}>{p.name}</div>
                          {p.description && <div style={styles.prizeDesc}>{p.description}</div>}
                        </div>
                        <div style={styles.prizeRight}>
                          <span style={styles.prizeCost}>{p.points_cost} pts</span>
                          <button type="button" onClick={() => removePrize(p.id)} style={styles.prizeRemoveBtn}>✕</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div style={styles.prizeForm}>
                  <input
                    style={styles.input}
                    placeholder="Prize name, e.g. Free Coffee"
                    value={prizeDraft.name}
                    onChange={e => setPrizeDraft(d => ({ ...d, name: e.target.value }))}
                  />
                  <div style={styles.row}>
                    <input
                      style={{ ...styles.input, width: 130 }}
                      type="number"
                      min={1}
                      placeholder="Points cost"
                      value={prizeDraft.points_cost}
                      onChange={e => setPrizeDraft(d => ({ ...d, points_cost: e.target.value }))}
                    />
                    <input
                      style={{ ...styles.input, flex: 1 }}
                      placeholder="Description (optional)"
                      value={prizeDraft.description}
                      onChange={e => setPrizeDraft(d => ({ ...d, description: e.target.value }))}
                    />
                  </div>
                  {prizeError && <div style={styles.error}>{prizeError}</div>}
                  <button type="button" onClick={addPrize} style={styles.addPrizeBtn}>+ Add Prize</button>
                </div>
                <p style={styles.hint}>Customers redeem points for whichever prize they can afford — add as many tiers as you like.</p>
              </div>
            </div>
          )}
            </>
          )}

          {isHybrid && hybridEditorSection === 'tier' && !hybridTierEnabled && (
            <div style={{...styles.pointsSection,border:'1px dashed #cbd5e1',background:'#f8fafc',textAlign:'center'}}>
              <div style={{fontSize:28,marginBottom:6}}>👑</div>
              <h3 style={{margin:'0 0 6px'}}>Tier is off</h3>
              <p style={{...styles.hint,margin:'0 auto 12px',maxWidth:420}}>Turn Tier on from the Hybrid Setup above and choose Points or Stamps. Then the Tier rules will appear here.</p>
            </div>
          )}

          {isHybrid && hybridEditorSection === 'tier' && hybridTierEnabled && (
            <div style={{...styles.pointsSection,border:'1px solid #fde68a',background:'#fffbeb'}}>
              <div style={{...styles.wallet20Eyebrow,marginBottom:6}}>3 · Tier</div>
              <h3 style={{margin:'0 0 6px',fontSize:18,color:'#0f172a'}}>Tier by {tierUsesStamps ? 'Stamps' : 'Points'}</h3>
              <p style={{...styles.hint,margin:'0 0 14px'}}>Tier progress is cumulative and never spent on rewards. Change the Tier type anytime from the Hybrid Setup above.</p>

                {form.hybrid_tier_progression_type === 'points' ? <div style={styles.fieldGroup}>
                  <label style={styles.label}>Tier points earning rule</label>
                  <div style={styles.earnRateRow}>
                    <span style={styles.earnRateText}>Earn</span>
                    <input style={styles.earnRateInput} type="number" min="0" step="any" value={form.vip_points_per_amount} onChange={e=>update('vip_points_per_amount',e.target.value)}/>
                    <span style={styles.earnRateText}>Tier points for every ₱</span>
                    <input style={styles.earnRateInput} type="number" min="1" step="any" value={form.vip_amount_pesos} onChange={e=>update('vip_amount_pesos',e.target.value)}/>
                    <span style={styles.earnRateText}>spent</span>
                  </div>
                </div> : <div style={styles.fieldGroup}>
                  <label style={{display:'flex',gap:10,alignItems:'center',fontSize:13,fontWeight:700}}><input type="checkbox" checked={form.tier_stamp_once_per_day === true} onChange={e=>update('tier_stamp_once_per_day',e.target.checked)}/> Maximum 1 Tier stamp per customer per day</label>
                  <p style={styles.hint}>Tier stamps are cumulative. Reward-stamp redemption never removes Tier stamps.</p>
                </div>}

                <div style={styles.fieldGroup}>
                  <label style={styles.label}>Tier levels, benefits & coupons</label>
                  <p style={{...styles.hint,margin:'0 0 12px'}}>Tier 0 is the default state at 0 and controls the starting card accent. For a 7-challenge model, rename Tier 0 to Challenge Phase, set Tier 1 to Member at 7, then add higher tiers later.</p>
                  {(form.vip_tiers||[]).map((tier,i)=>renderVipTierEditor(tier,i,false))}
                  <button type="button" style={styles.addPrizeBtn} onClick={addVipTier}>+ Add Tier</button>
                  <p style={styles.hint}>Tier {form.hybrid_tier_progression_type === 'points' ? 'points are cumulative and non-spendable' : 'stamps are cumulative and never redeemed'}. One-time tier coupons are issued when a customer crosses the configured threshold.</p>
                </div>
            </div>
          )}

          <section style={{...styles.editorSection,border:'1px solid #bfdbfe',background:'#f8fbff'}}>
            <div style={styles.editorSectionHead}>
              <div>
                <div style={styles.editorSectionEyebrow}>WALLET ACTIONS</div>
                <h3 style={styles.editorSectionTitle}>Add links customers can open from their card</h3>
              </div>
              <span style={{...styles.editorSectionBadge,background:'#dbeafe',color:'#1d4ed8'}}>↗</span>
            </div>
            <p style={{...styles.hint,margin:'0 0 14px'}}>
              Examples: <b>Book Appointment</b>, <b>View Activities</b>, <b>Dream Block</b>, <b>Visit Website</b>, or a custom ordering page.
              Google Wallet can use the Primary action as its main web CTA; Apple Wallet shows these as tappable links in Pass Details.
            </p>

            {(form.wallet_actions || []).length === 0 && (
              <div style={{padding:14,border:'1px dashed #bfdbfe',borderRadius:12,background:'#fff',color:'#64748b',fontSize:12.5,lineHeight:1.55}}>
                No custom actions yet. LoyaltyTree's normal Card &amp; History / Feedback links still remain available.
              </div>
            )}

            <div style={{display:'grid',gap:10,marginTop:(form.wallet_actions || []).length ? 0 : 12}}>
              {(form.wallet_actions || []).map((action, i) => (
                <div key={action.id || i} style={{padding:12,border:'1px solid #dbeafe',borderRadius:12,background:'#fff'}}>
                  <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'minmax(150px,.8fr) minmax(260px,1.7fr) auto',gap:8,alignItems:'end'}}>
                    <label style={{display:'grid',gap:6}}>
                      <span style={styles.miniLabel}>Button / action name</span>
                      <input style={styles.input} maxLength={40} placeholder="e.g. View Activities" value={action.label || ''} onChange={e=>updateWalletAction(i,{label:e.target.value})}/>
                    </label>
                    <label style={{display:'grid',gap:6}}>
                      <span style={styles.miniLabel}>Destination URL</span>
                      <input style={styles.input} maxLength={2000} inputMode="url" placeholder="https://..." value={action.url || ''} onChange={e=>updateWalletAction(i,{url:e.target.value})}/>
                    </label>
                    <button type="button" style={{...styles.prizeRemoveBtn,height:42,width:42,alignSelf:'end'}} aria-label={`Remove wallet action ${i+1}`} onClick={()=>removeWalletAction(i)}>✕</button>
                  </div>
                  <div style={{display:'flex',gap:16,flexWrap:'wrap',marginTop:10}}>
                    <label style={{display:'flex',gap:8,alignItems:'center',fontSize:12,fontWeight:750,cursor:'pointer'}}>
                      <input type="radio" name="primary-wallet-action" checked={action.primary === true} onChange={()=>updateWalletAction(i,{primary:true})}/> Primary action
                    </label>
                    <label style={{display:'flex',gap:8,alignItems:'center',fontSize:12,fontWeight:750,cursor:'pointer'}}>
                      <input type="checkbox" checked={action.enabled !== false} onChange={e=>updateWalletAction(i,{enabled:e.target.checked})}/> Active
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <button type="button" disabled={(form.wallet_actions || []).length >= 5} onClick={addWalletAction} style={{...styles.addPrizeBtn,marginTop:12,...((form.wallet_actions || []).length>=5?{opacity:.5,cursor:'not-allowed'}:{})}}>
              + Add Wallet Action
            </button>
            <p style={{...styles.hint,marginTop:8}}>Maximum 5 actions. Use a full <b>https://</b> URL. Only one action can be Primary.</p>
          </section>

          <div style={styles.wallet20Box}>
            <div style={styles.wallet20TitleRow}>
              <div>
                <div style={styles.wallet20Eyebrow}>Card Design</div>
                <h3 style={styles.wallet20Title}>Make it look like your business</h3>
              </div>
              <span style={styles.wallet20Badge}>Apple + Google</span>
            </div>

            <div style={styles.walletExplain}>
              <strong>One design, both wallets.</strong>
              <span>Choose the look you want once. LoyaltyTree adapts it automatically for Apple Wallet and Google Wallet, so you do not need separate designs.</span>
            </div>

            <div style={styles.fieldGroup}>
              <label style={styles.label}>Card color</label>
              <div style={styles.colorRow}><input type="color" style={styles.colorSwatch} value={form.primary_color} onChange={e=>update('primary_color',e.target.value)}/><input style={{...styles.input,flex:1}} value={form.primary_color} onChange={e=>update('primary_color',e.target.value)}/></div>
              <p style={styles.hint}>One solid color. Existing Tier cards keep their individual tier colors.</p>
            </div>
            <div style={styles.fieldGroup}>
              <label style={styles.label}>3. Add your logo</label>
              <div style={styles.uploadRow}>
                <input style={styles.input} placeholder="https://..." value={form.program_logo_url} onChange={e=>update('program_logo_url',e.target.value)}/>
                <label style={{...styles.uploadBtn,...(imageUpload.program_logo_url.uploading?styles.uploadBtnDisabled:{})}}>
                  {imageUpload.program_logo_url.uploading?'Uploading…':'📤 Upload logo'}
                  <input type="file" accept="image/png,image/webp,image/*" style={styles.uploadInputHidden} disabled={imageUpload.program_logo_url.uploading} onChange={e=>{uploadImage('program_logo_url',e.target.files[0]);e.target.value=''}}/>
                </label>
              </div>
              {form.program_logo_url && <img src={form.program_logo_url} alt="" style={{...styles.uploadPreview,objectFit:'contain',background:'repeating-conic-gradient(#e2e8f0 0% 25%, #fff 0% 50%) 50% / 12px 12px'}} onError={e=>{e.target.style.display='none'}}/>}
              {imageUpload.program_logo_url.error && <p style={styles.uploadError}>{imageUpload.program_logo_url.error}</p>}
              <p style={styles.hint}>Upload a square PNG with a transparent background for Google Wallet. LoyaltyTree keeps the alpha channel and places the logo on the card color, so a white or colored plate is not added. Apple Wallet uses the same transparent artwork in the logo slot.</p>
            </div>

            <details style={styles.optionalBranding}>
              <summary>Optional: add a photo banner</summary>
              <div style={{...styles.fieldGroup,marginTop:12}}>
                <div style={styles.uploadRow}>
                  <input style={styles.input} placeholder="https://..." value={form.hero_image_url} onChange={e=>update('hero_image_url',e.target.value)}/>
                  <label style={{...styles.uploadBtn,...(imageUpload.hero_image_url.uploading?styles.uploadBtnDisabled:{})}}>
                    {imageUpload.hero_image_url.uploading?'Uploading…':'📤 Upload photo'}
                    <input type="file" accept="image/*" style={styles.uploadInputHidden} disabled={imageUpload.hero_image_url.uploading} onChange={e=>{uploadImage('hero_image_url',e.target.files[0]);e.target.value=''}}/>
                  </label>
                </div>
                {form.hero_image_url && <img src={form.hero_image_url} alt="" style={styles.uploadPreviewWide} onError={e=>{e.target.style.display='none'}}/>}
                {imageUpload.hero_image_url.error && <p style={styles.uploadError}>{imageUpload.hero_image_url.error}</p>}
                <p style={styles.hint}>Optional. A wide business photo can appear as branded artwork where the wallet platform supports it.</p>
              </div>
            </details>

            <div style={{...styles.fieldGroup,marginTop:16,padding:14,border:'1px solid #dbeafe',borderRadius:14,background:'#f8fbff'}}>
              <label style={styles.label}>4. Banner behavior</label>
              <p style={{...styles.hint,margin:'0 0 12px'}}>Standard keeps the normal one-image banner. Dynamic Progress automatically rebuilds the banner for each member as their balance changes on Apple Wallet and Google Wallet. Dynamic Progress is a Pro feature.</p>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:8}}>
                {[
                  ['standard','Static / Standard','One banner image'],
                  ['progress','Dynamic Progress · PRO','Filled + empty progress artwork'],
                ].map(([value,label,desc])=>{
                  const progressLocked = value==='progress' && (!dynamicProgressProAllowed || !dynamicProgressSupported)
                  return <button key={value} type="button" onClick={()=>{update('wallet_banner_mode',value);if(value==='progress')update('wallet_show_background',true)}}
                    disabled={progressLocked}
                    style={{...styles.stampAppearanceOption,...(form.wallet_banner_mode===value?{borderColor:form.primary_color||'#0d9488',boxShadow:`0 0 0 2px ${(form.primary_color||'#0d9488')}18`,background:'#fff'}:{}),...(progressLocked?{opacity:.45,cursor:'not-allowed'}:{})}}>
                    <span style={styles.stampAppearancePreview}>{value==='standard'?'▣':'● ○'}</span>
                    <span style={styles.stampAppearanceLabel}>{label}</span>
                    <span style={styles.stampAppearanceDesc}>{desc}</span>
                  </button>
                })}
              </div>

              {!dynamicProgressProAllowed && <p style={{...styles.hint,marginTop:10,color:'#7c3aed',fontWeight:800}}>Pro only · Upgrade to Pro to enable a live Dynamic Progress Banner.</p>}
              {dynamicProgressProAllowed && !dynamicProgressSupported && <p style={{...styles.hint,marginTop:10,color:'#64748b'}}>This card does not currently have a fixed progress target. Dynamic Progress is available for Stamp, Multi-Pass, Points with prizes, Tier, and supported Hybrid reward engines.</p>}

              {form.wallet_banner_mode==='progress' && dynamicProgressSupported && dynamicProgressProAllowed && <div style={{marginTop:14}}>
                <label style={styles.miniLabel}>Progress shown on the banner</label>
                <select style={{...styles.input,marginTop:6}} value={form.wallet_progress_type==='auto'?'auto':effectiveWalletProgressType} onChange={e=>update('wallet_progress_type',e.target.value)}>
                  <option value="auto">Automatic · recommended</option>
                  {walletProgressOptions.map(opt=><option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
                <p style={styles.hint}>Automatic chooses the best live metric for this card. Hybrid cards can choose which enabled reward engine should be featured.</p>

                <div style={{display:'grid',gridTemplateColumns:guidedMobile?'1fr':'1fr 1fr',gap:12,marginTop:12}}>
                  <div>
                    <label style={styles.miniLabel}>Filled / active image</label>
                    <label style={{...styles.uploadBtn,display:'inline-flex',marginTop:6,...(imageUpload.wallet_progress_filled_icon_url.uploading?styles.uploadBtnDisabled:{})}}>
                      {imageUpload.wallet_progress_filled_icon_url.uploading?'Uploading…':'📤 Upload filled PNG'}
                      <input type="file" accept="image/png,image/webp,image/*" style={styles.uploadInputHidden} disabled={imageUpload.wallet_progress_filled_icon_url.uploading} onChange={e=>{uploadImage('wallet_progress_filled_icon_url',e.target.files?.[0]);e.target.value=''}}/>
                    </label>
                    {form.wallet_progress_filled_icon_url && <img src={form.wallet_progress_filled_icon_url} alt="Filled progress icon" style={{width:64,height:64,objectFit:'contain',display:'block',marginTop:8,border:'1px dashed #cbd5e1',borderRadius:10,padding:6,background:'#fff'}}/>}
                    {imageUpload.wallet_progress_filled_icon_url.error && <p style={styles.uploadError}>{imageUpload.wallet_progress_filled_icon_url.error}</p>}
                  </div>
                  <div>
                    <label style={styles.miniLabel}>Empty / inactive image</label>
                    <label style={{...styles.uploadBtn,display:'inline-flex',marginTop:6,...(imageUpload.wallet_progress_empty_icon_url.uploading?styles.uploadBtnDisabled:{})}}>
                      {imageUpload.wallet_progress_empty_icon_url.uploading?'Uploading…':'📤 Upload empty PNG'}
                      <input type="file" accept="image/png,image/webp,image/*" style={styles.uploadInputHidden} disabled={imageUpload.wallet_progress_empty_icon_url.uploading} onChange={e=>{uploadImage('wallet_progress_empty_icon_url',e.target.files?.[0]);e.target.value=''}}/>
                    </label>
                    {form.wallet_progress_empty_icon_url && <img src={form.wallet_progress_empty_icon_url} alt="Empty progress icon" style={{width:64,height:64,objectFit:'contain',display:'block',marginTop:8,border:'1px dashed #cbd5e1',borderRadius:10,padding:6,background:'#fff'}}/>}
                    {imageUpload.wallet_progress_empty_icon_url.error && <p style={styles.uploadError}>{imageUpload.wallet_progress_empty_icon_url.error}</p>}
                  </div>
                </div>
                <p style={{...styles.hint,marginTop:10}}>Transparent PNG is recommended. You only upload these two source images once; LoyaltyTree composes every 0/N → N/N banner automatically. If the empty image is omitted, LoyaltyTree fades the filled image as a fallback.</p>
                <div style={{display:'grid',gap:12,marginTop:14}}>
                  <label style={{fontSize:12,fontWeight:800,color:'#334155'}}>
                    Stamp size · {Math.round((Number(form.wallet_progress_scale)||1)*100)}%
                    <input type="range" min="70" max="130" step="1" value={Math.round((Number(form.wallet_progress_scale)||1)*100)} onChange={e=>update('wallet_progress_scale', Number(e.target.value)/100)} style={{width:'100%',marginTop:6}} />
                  </label>
                  <label style={{fontSize:12,fontWeight:800,color:'#334155'}}>
                    Spacing · {(Number(form.wallet_progress_density)||0.56) <= 0.48 ? 'Tight' : (Number(form.wallet_progress_density)||0.56) >= 0.8 ? 'Loose' : 'Normal'}
                    <input type="range" min="40" max="105" step="1" value={Math.round((Number(form.wallet_progress_density)||0.56)*100)} onChange={e=>update('wallet_progress_density', Number(e.target.value)/100)} style={{width:'100%',marginTop:6}} />
                  </label>
                  <div>
                    <div style={styles.miniLabel}>Stamp group</div>
                    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                      {[[0,'start','Far left'],[0.5,'center','Center'],[1,'end','Far right']].map(([offset,align,label]) => (
                        <button key={align} type="button" onClick={()=>{setForm(f=>({...f,wallet_progress_offset:offset,wallet_progress_align:align})); setSaved(false)}} style={{...styles.walletStyleBtn,...(Math.abs((Number(form.wallet_progress_offset)||0.5)-offset)<0.02?styles.walletStyleBtnActive:{}),flex:'1 1 120px'}}>{label}</button>
                      ))}
                    </div>
                    <label style={{fontSize:12,fontWeight:800,color:'#334155',display:'block',marginTop:10}}>
                      How far left or right · {Math.round((Number(form.wallet_progress_offset)||0.5)*100)}%
                      <input type="range" min="0" max="100" step="1" value={Math.round((Number(form.wallet_progress_offset)||0.5)*100)} onChange={e=>{const offset=Number(e.target.value)/100; setForm(f=>({...f,wallet_progress_offset:offset,wallet_progress_align:offset<=0.02?'start':offset>=0.98?'end':Math.abs(offset-0.5)<0.02?'center':f.wallet_progress_align})); setSaved(false)}} style={{width:'100%',marginTop:6}} />
                    </label>
                    <p style={{...styles.hint,marginTop:6}}>0% sits the whole stamp group on the left edge, so the background stays open on the right. 100% sits it on the right edge. Anything in between parks the group between those edges. Count changes still reflow as one group.</p>
                  </div>
                </div>
                <div style={{marginTop:12,padding:12,borderRadius:14,background:walletPreviewBackground,color:'#fff',overflow:'hidden'}}>
                  <div style={{fontSize:10,fontWeight:900,letterSpacing:.8,opacity:.8}}>DYNAMIC BANNER PREVIEW</div>
                  {renderDynamicProgressPreview(false)}
                </div>
              </div>}
            </div>

            <div style={styles.walletPlatformNote}>
              <div><b> Apple Wallet</b><span>Uses your main color plus LoyaltyTree's branded artwork for the closest match.</span></div>
              <div><b>Google Wallet</b><span>Uses your main native color plus the matching branded hero/header treatment.</span></div>
            </div>

          </div>

          <details style={{...styles.optionalBranding,marginTop:16}}>
            <summary style={{fontWeight:900,fontSize:14,color:'#334155',cursor:'pointer'}}>Advanced Settings</summary>
            <div style={{marginTop:14}}>
              {isHybrid ? (
                <div style={styles.wallet20Box}>
                  <div style={styles.wallet20TitleRow}>
                    <div>
                      <div style={styles.wallet20Eyebrow}>Hybrid Expiry</div>
                      <h3 style={styles.wallet20Title}>Isolated expiry &amp; reset schedules</h3>
                    </div>
                    <span style={styles.wallet20Badge}>Independent</span>
                  </div>

                  <p style={{...styles.hint,marginTop:0,marginBottom:14}}>
                    Each Hybrid engine keeps its own clock. Expiring one engine never resets another engine and never expires the subscription.
                  </p>

                  {hybridPointsEnabled && (
                    <div style={{padding:'13px 14px',border:'1px solid #dbeafe',background:'#eff6ff',borderRadius:12,marginBottom:10}}>
                      <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:800,cursor:'pointer'}}>
                        <input type="checkbox" checked={form.hybrid_points_expiration_enabled === true} onChange={e=>update('hybrid_points_expiration_enabled',e.target.checked)} style={{marginTop:2}}/>
                        <span style={{flex:1}}>Reward Points expiry
                          <span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:3}}>When this cycle ends, only the reward-points balance resets to 0.</span>
                        </span>
                      </label>
                      {form.hybrid_points_expiration_enabled && <div style={{...styles.colorRow,maxWidth:220,marginTop:10}}><input style={styles.input} type="number" min={1} max={3650} value={form.hybrid_points_validity_days} onChange={e=>update('hybrid_points_validity_days',e.target.value)}/><span style={styles.unit}>days</span></div>}
                    </div>
                  )}

                  {hybridStampsEnabled && (
                    <div style={{padding:'13px 14px',border:'1px solid #ccfbf1',background:'#f0fdfa',borderRadius:12,marginBottom:10}}>
                      <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:800,cursor:'pointer'}}>
                        <input type="checkbox" checked={form.hybrid_stamps_expiration_enabled === true} onChange={e=>update('hybrid_stamps_expiration_enabled',e.target.checked)} style={{marginTop:2}}/>
                        <span style={{flex:1}}>Reward Stamps expiry
                          <span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:3}}>When this cycle ends, only reward stamps reset to 0 and stamp milestones restart.</span>
                        </span>
                      </label>
                      {form.hybrid_stamps_expiration_enabled && <div style={{...styles.colorRow,maxWidth:220,marginTop:10}}><input style={styles.input} type="number" min={1} max={3650} value={form.hybrid_stamps_validity_days} onChange={e=>update('hybrid_stamps_validity_days',e.target.value)}/><span style={styles.unit}>days</span></div>}
                    </div>
                  )}

                  {hybridTierEnabled && (
                    <div style={{padding:'13px 14px',border:'1px solid #fde68a',background:'#fefce8',borderRadius:12,marginBottom:10}}>
                      <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:800,cursor:'pointer'}}>
                        <input type="checkbox" checked={form.hybrid_tier_expiration_enabled === true} onChange={e=>update('hybrid_tier_expiration_enabled',e.target.checked)} style={{marginTop:2}}/>
                        <span style={{flex:1}}>Tier progression expiry
                          <span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:3}}>When this cycle ends, only Tier progress resets to the starting tier. Reward Points and Reward Stamps stay untouched.</span>
                        </span>
                      </label>
                      {form.hybrid_tier_expiration_enabled && <div style={{...styles.colorRow,maxWidth:220,marginTop:10}}><input style={styles.input} type="number" min={1} max={3650} value={form.hybrid_tier_validity_days} onChange={e=>update('hybrid_tier_validity_days',e.target.value)}/><span style={styles.unit}>days</span></div>}
                    </div>
                  )}

                  <div style={{padding:'13px 14px',border:'1px solid #e2e8f0',background:'#f8fafc',borderRadius:12}}>
                    <div style={{fontSize:13,fontWeight:800,color:'#334155'}}>Subscription / Membership</div>
                    <div style={{fontSize:12.5,color:'#64748b',lineHeight:1.5,marginTop:4}}>
                      Already isolated: each member uses <b>{Number(form.membership_duration_days)||30} days</b> per activation/renewal. Its <code>membership_expires_at</code> does not reset Reward Points, Reward Stamps, or Tier progress.
                    </div>
                  </div>

                  <p style={{...styles.hint,marginTop:12,marginBottom:0}}>Changing a duration affects the next cycle. Saving these settings never wipes a current balance.</p>
                </div>
              ) : (
                <div style={styles.wallet20Box}>
                  <div style={styles.wallet20TitleRow}>
                    <div>
                      <div style={styles.wallet20Eyebrow}>Card Cycle</div>
                      <h3 style={styles.wallet20Title}>Card expiration</h3>
                    </div>
                    <span style={styles.wallet20Badge}>{form.card_expiration_enabled ? 'Enabled' : 'Optional'}</span>
                  </div>

                  <label style={{display:'flex',gap:10,alignItems:'flex-start',fontSize:13,fontWeight:800,cursor:'pointer',marginBottom:12}}>
                    <input type="checkbox" checked={form.card_expiration_enabled === true} onChange={e => update('card_expiration_enabled', e.target.checked)} style={{marginTop:2}}/>
                    <span>
                      Automatically expire each customer's card
                      <span style={{display:'block',fontWeight:500,color:'#64748b',marginTop:4,lineHeight:1.5}}>Each customer gets their own cycle starting from enrollment. Turning this on starts existing members from today.</span>
                    </span>
                  </label>

                  {form.card_expiration_enabled && (
                    <div style={styles.fieldGroup}>
                      <label style={styles.label}>Card valid for</label>
                      <div style={{...styles.colorRow,maxWidth:190}}><input style={styles.input} type="number" min={1} max={3650} value={form.card_validity_days} onChange={e => update('card_validity_days', e.target.value)}/><span style={styles.unit}>days</span></div>
                      <p style={styles.hint}>{effectiveLoyaltyType === 'stamp' ? 'At expiry, stamps reset to 0 and reward milestones become available again in the new cycle.' : effectiveLoyaltyType === 'points' ? 'At expiry, the current points balance resets to 0. Purchase/redemption history is kept.' : form.card_type === 'vip' ? 'At expiry, tier progress resets and the customer returns to the starting tier. Tier history is kept.' : form.card_type === 'multipass' ? 'At expiry, the current multi-pass becomes unusable even if sessions remain. A new pass must be issued.' : 'At expiry, the subscription becomes EXPIRED and must be renewed or reactivated.'}</p>
                      <p style={styles.hint}>Changing the number of days affects new/next cycles; it does not wipe current balances when you save.</p>
                    </div>
                  )}
                </div>
              )}
              <div style={{...styles.fieldGroup,marginTop:14}}>
                <label style={styles.label}>Google Review links</label>
                <p style={{...styles.hint,margin:'4px 0 12px'}}>
                  Growth &amp; Pro plans only. The review prompt follows the branch that actually handled the redemption.
                </p>

                {!googleReviewEnabled ? (
                  <div style={{padding:12,border:'1px solid #e2e8f0',borderRadius:10,background:'#f8fafc',fontSize:13,color:'#64748b'}}>
                    Upgrade to Growth or Pro to configure Google Review prompts.
                  </div>
                ) : (
                  <>
                    {branchesLoading ? (
                      <div style={{...styles.hint,padding:'8px 0'}}>Loading branches...</div>
                    ) : branches.length > 0 ? (
                      <div style={{display:'grid',gap:10}}>
                        {branches.map(branch => (
                          <div
                            key={branch.public_id}
                            style={{
                              padding:12,
                              border:'1px solid #e2e8f0',
                              borderRadius:12,
                              background: branch.is_active === false ? '#f8fafc' : '#fff',
                            }}
                          >
                            <div style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'flex-start',marginBottom:8}}>
                              <div>
                                <div style={{fontSize:13,fontWeight:850,color:'#334155'}}>{branch.name || 'Branch'}</div>
                                {branch.address && <div style={{fontSize:11,color:'#94a3b8',marginTop:2}}>{branch.address}</div>}
                              </div>
                              {branch.is_active === false && <span style={{fontSize:10,fontWeight:800,color:'#94a3b8'}}>INACTIVE</span>}
                            </div>
                            <input
                              style={styles.input}
                              placeholder="https://g.page/r/..."
                              value={branch.google_review_url || ''}
                              onChange={e => updateBranchReviewUrl(branch.public_id, e.target.value)}
                            />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={{padding:12,border:'1px solid #e2e8f0',borderRadius:10,background:'#f8fafc',fontSize:12,color:'#64748b'}}>
                        No branches yet. Add branches first, then each location will get its own Google Review field here.
                      </div>
                    )}

                    <div style={{marginTop:12,paddingTop:12,borderTop:'1px solid #e2e8f0'}}>
                      <label style={styles.miniLabel}>Default / fallback review link <span style={{fontWeight:500,color:'#94a3b8'}}>· optional</span></label>
                      <input
                        style={{...styles.input,marginTop:6}}
                        placeholder="Used when the redemption has no branch-specific link"
                        value={form.google_review_url}
                        onChange={e => update('google_review_url', e.target.value)}
                      />
                      <p style={{...styles.hint,marginTop:6}}>
                        Used for owner-direct redemptions, unassigned staff, or a branch with no review URL.
                      </p>
                    </div>

                    {branchReviewError && (
                      <div style={{marginTop:8,fontSize:12,fontWeight:700,color:'#b91c1c'}}>{branchReviewError}</div>
                    )}
                  </>
                )}
              </div>
            </div>
          </details>

          <div style={styles.walletStatus}>
            <span>🎫 Google Wallet card</span>
            <span style={{ color: walletClassId ? '#0d9488' : '#94a3b8', fontWeight: 700 }}>
              {walletClassId ? 'Published' : 'Not published yet'}
            </span>
          </div>

          <div style={styles.btnRow}>
            <button
              type="submit"
              style={styles.publishBtn}
              disabled={publishing}
            >
              {publishing ? 'Publishing card...' : (walletClassId ? '🔄 Publish Card Changes' : '🎨 Publish Card')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

const styles = {
  page: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    color: '#0f172a',
    maxWidth: 1000,
    margin: '0 auto',
  },
  loading: {
    textAlign: 'center',
    padding: 60,
    fontSize: 16,
    color: '#64748b',
  },
  header: {
    marginBottom: 24,
  },
  title: {
    margin: '0 0 6px',
    fontSize: 22,
    fontWeight: 800,
    color: '#0f172a',
  },
  subtitle: {
    margin: 0,
    fontSize: 14,
    color: '#64748b',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: '300px 1fr',
    gridTemplateAreas: "'preview form'",
    gap: 28,
    alignItems: 'start',
  },
  previewCol: {},
  previewSticky: {
    position: 'sticky',
    top: 20,
  },
  previewLabel: {
    fontSize: 12,
    fontWeight: 700,
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 10,
    textAlign: 'center',
  },
  card: {
    background: 'white',
    borderRadius: 20,
    overflow: 'hidden',
    boxShadow: '0 12px 30px rgba(15,23,42,0.12)',
    border: '1px solid #e2e8f0',
  },
  cardHeader: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    padding: '14px 16px',
    color: 'white',
  },
  cardHeaderTitle: {
    fontWeight: 700,
    fontSize: 15,
  },
  cardHeaderSub: {
    fontSize: 11.5,
    opacity: 0.85,
  },
  cardHero: {
    width: '100%',
    height: 90,
    objectFit: 'cover',
    display: 'block',
  },
  cardBody: {
    padding: 16,
  },
  cardLogo: {
    width: 40,
    height: 40,
    borderRadius: 10,
    objectFit: 'cover',
    marginBottom: 10,
  },
  stampGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(22px, 1fr))',
    gap: 8,
    marginBottom: 10,
  },
  stampDot: {
    width: '100%',
    aspectRatio: '1',
    borderRadius: '50%',
  },
  stampVisualRow: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 7,
    margin: '10px 0 12px',
  },
  visualStampCell: {
    width: 34,
    height: 34,
    borderRadius: 999,
    border: '1px solid rgba(255,255,255,.45)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 18,
    fontWeight: 900,
    overflow: 'hidden',
    boxSizing: 'border-box',
  },
  visualStampCellCompact: { width: 22, height: 22, fontSize: 12 },
  visualStampLogo: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  stampAppearanceOption: {
    border: '1px solid #dbe3ef', background: '#f8fafc', borderRadius: 12,
    padding: '12px 10px', cursor: 'pointer', textAlign: 'left', display: 'flex',
    flexDirection: 'column', gap: 4, minHeight: 108,
  },
  stampAppearancePreview: { fontSize: 24, fontWeight: 900, minHeight: 30, display: 'flex', alignItems: 'center' },
  stampAppearanceLogo: { width: 30, height: 30, borderRadius: 999, objectFit: 'cover', border: '1px solid #e2e8f0' },
  stampAppearanceLabel: { fontSize: 12, fontWeight: 900, color: '#0f172a' },
  stampAppearanceDesc: { fontSize: 10.5, lineHeight: 1.35, color: '#64748b' },
  stampIconOption: {
    border: '1px solid #dbe3ef', background: '#f8fafc', borderRadius: 10,
    padding: '8px 9px', minWidth: 62, cursor: 'pointer', display: 'flex',
    flexDirection: 'column', alignItems: 'center', gap: 2,
  },
  walletStampVisualPreview: {
    position: 'absolute', zIndex: 2, left: 18, right: 92, top: 86,
    display: 'flex', alignItems: 'center', minHeight: 34,
  },
  cardFoot: {
    fontSize: 11,
    color: '#64748b',
    textAlign: 'center',
    lineHeight: 1.4,
  },
  cardDescription: {
    marginTop: 14,
    fontSize: 13,
    lineHeight: 1.6,
    color: '#475569',
    textAlign: 'center',
    padding: '0 8px',
  },
  cardDescriptionPlaceholder: {
    marginTop: 14,
    fontSize: 12.5,
    lineHeight: 1.6,
    color: '#cbd5e1',
    textAlign: 'center',
    fontStyle: 'italic',
    padding: '0 8px',
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: 18,
    padding: 18,
  },
  row: {
    display: 'flex',
    gap: 14,
    flexWrap: 'wrap',
  },
  fieldGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: 700,
    color: '#334155',
  },
  input: {
    padding: '11px 14px',
    border: '1.5px solid #e2e8f0',
    borderRadius: 10,
    fontSize: 14,
    outline: 'none',
    fontFamily: 'inherit',
    boxSizing: 'border-box',
    width: '100%',
  },
  textarea: {
    padding: '11px 14px',
    border: '1.5px solid #e2e8f0',
    borderRadius: 10,
    fontSize: 14,
    outline: 'none',
    fontFamily: 'inherit',
    resize: 'vertical',
    boxSizing: 'border-box',
    width: '100%',
  },
  hint: {
    margin: 0,
    fontSize: 12,
    color: '#94a3b8',
    lineHeight: 1.5,
  },
  uploadRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'stretch',
  },
  uploadBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0 16px',
    border: '1.5px solid #e2e8f0',
    borderRadius: 10,
    fontSize: 13,
    fontWeight: 700,
    color: '#0d9488',
    background: '#f0fdfa',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  uploadBtnDisabled: {
    opacity: 0.6,
    cursor: 'default',
  },
  uploadInputHidden: {
    display: 'none',
  },
  uploadPreview: {
    marginTop: 4,
    width: 64,
    height: 64,
    objectFit: 'cover',
    borderRadius: 10,
    border: '1.5px solid #e2e8f0',
  },
  uploadPreviewWide: {
    marginTop: 4,
    width: '100%',
    maxHeight: 120,
    objectFit: 'cover',
    borderRadius: 10,
    border: '1.5px solid #e2e8f0',
  },
  uploadError: {
    margin: 0,
    fontSize: 12,
    color: '#dc2626',
    lineHeight: 1.5,
  },
  colorRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
  },
  colorSwatch: {
    width: 44,
    height: 44,
    padding: 0,
    border: '1.5px solid #e2e8f0',
    borderRadius: 10,
    cursor: 'pointer',
    flexShrink: 0,
  },
  unit: {
    fontSize: 13,
    color: '#64748b',
  },
  pickerGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
    gap: 20,
    maxWidth: 720,
    margin: '0 auto',
  },
  pickerCard: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 8,
    position: 'relative',
    padding: '28px 24px',
    borderRadius: 18,
    border: '2px solid #e2e8f0',
    background: 'white',
    cursor: 'pointer',
    textAlign: 'left',
    boxShadow: '0 4px 14px rgba(15,23,42,0.05)',
    transition: 'all 0.15s',
  },
  pickerCardIcon: {
    fontSize: 34,
    marginBottom: 4,
  },
  pickerCardLabel: {
    fontSize: 17,
    fontWeight: 800,
    color: '#0f172a',
  },
  pickerCardDesc: {
    fontSize: 13,
    color: '#64748b',
    lineHeight: 1.5,
  },
  pickerCardBadge: {
    position: 'absolute',
    top: 16,
    right: 16,
    fontSize: 11,
    fontWeight: 700,
    color: '#0f766e',
    background: '#ccfbf1',
    padding: '4px 10px',
    borderRadius: 999,
  },
  pickerContinueBtn: {
    display: 'block',
    margin: '28px auto 0',
    padding: '14px 28px',
    borderRadius: 12,
    border: 'none',
    background: '#0d9488',
    color: 'white',
    fontSize: 15,
    fontWeight: 700,
    cursor: 'pointer',
  },
  typeSummary: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 14px',
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: 10,
  },
  typeSummaryText: {
    fontSize: 14,
    fontWeight: 700,
    color: '#0f172a',
  },
  typeChangeBtn: {
    background: 'none',
    border: 'none',
    color: '#0d9488',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
    textDecoration: 'underline',
  },
  pointsSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
    padding: 16,
    background: '#f8fafc',
    borderRadius: 14,
    border: '1px solid #e2e8f0',
  },
  earnRateRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  earnRateText: {
    fontSize: 14,
    color: '#334155',
  },
  earnRateInput: {
    width: 72,
    padding: '10px 10px',
    borderRadius: 10,
    border: '1.5px solid #e2e8f0',
    fontSize: 14,
    outline: 'none',
    fontFamily: 'inherit',
    textAlign: 'center',
  },
  prizeList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    marginBottom: 12,
  },
  prizeRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 14px',
    background: 'white',
    border: '1px solid #e2e8f0',
    borderRadius: 10,
  },
  prizeName: {
    fontSize: 13.5,
    fontWeight: 600,
    color: '#0f172a',
  },
  prizeDesc: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  prizeRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  prizeCost: {
    fontSize: 13,
    fontWeight: 700,
    color: '#0d9488',
    whiteSpace: 'nowrap',
  },
  prizeRemoveBtn: {
    width: 26,
    height: 26,
    borderRadius: 8,
    border: 'none',
    background: '#fef2f2',
    color: '#dc2626',
    fontSize: 13,
    cursor: 'pointer',
  },
  prizeForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    padding: 14,
    background: 'white',
    border: '1.5px dashed #cbd5e1',
    borderRadius: 12,
  },
  addPrizeBtn: {
    alignSelf: 'flex-start',
    padding: '10px 18px',
    borderRadius: 10,
    border: 'none',
    background: '#0d9488',
    color: 'white',
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
  },
  previewPointsBalance: {
    fontSize: 26,
    fontWeight: 800,
    color: '#0f172a',
    textAlign: 'center',
    margin: '4px 0 10px',
  },
  previewPrizeList: {
    marginTop: 12,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    borderTop: '1px solid #f1f5f9',
    paddingTop: 10,
  },
  previewPrizeRow: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: 12,
    color: '#334155',
  },
  previewMoreText: {
    fontSize: 11,
    color: '#94a3b8',
    textAlign: 'center',
  },
  vipColorNotice:{margin:'0 0 14px',padding:'11px 13px',borderRadius:10,background:'#f8fafc',border:'1px solid #e2e8f0',color:'#475569',fontSize:12,lineHeight:1.55,fontWeight:600},
  walletExplain:{display:'flex',flexDirection:'column',gap:4,padding:'12px 14px',margin:'12px 0 16px',borderRadius:12,background:'#f8fafc',border:'1px solid #e2e8f0',color:'#475569',fontSize:12,lineHeight:1.55},
  simpleColorGrid:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12},
  miniLabel:{display:'block',fontSize:11,fontWeight:800,color:'#64748b',marginBottom:6},
  optionalBranding:{margin:'4px 0 16px',padding:'12px 14px',border:'1px solid #e2e8f0',borderRadius:12,background:'#fff',color:'#334155',fontSize:12},
  walletPlatformNote:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(210px,1fr))',gap:10,margin:'12px 0 16px'},

  editorSection:{padding:18,border:'1px solid #e2e8f0',borderRadius:16,background:'#fff',boxShadow:'0 1px 2px rgba(15,23,42,.03)'},
  editorSectionHead:{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:12,marginBottom:16},
  editorSectionEyebrow:{fontSize:10,fontWeight:900,letterSpacing:1,color:'#64748b'},
  editorSectionTitle:{fontSize:16,margin:'3px 0 0',color:'#0f172a'},
  editorSectionBadge:{width:26,height:26,borderRadius:999,background:'#f1f5f9',display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,fontWeight:900,color:'#64748b'},
  vipTierCard:{padding:16,marginBottom:14,border:'1px solid #e2e8f0',borderRadius:16,background:'#fff',boxShadow:'0 1px 3px rgba(15,23,42,.04)'},
  vipTierHeader:{display:'flex',justifyContent:'space-between',gap:12,alignItems:'center',marginBottom:14,flexWrap:'wrap'},
  vipTierColorDot:{width:12,height:12,borderRadius:999,boxShadow:'0 0 0 4px #f1f5f9',flexShrink:0},
  vipTierEyebrow:{fontSize:10,fontWeight:900,color:'#94a3b8',textTransform:'uppercase',letterSpacing:.8},
  vipTierTitle:{fontSize:16,fontWeight:900,color:'#0f172a',marginTop:2,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'},
  vipRemoveTierBtn:{border:'1px solid #fecaca',background:'#fff',color:'#b91c1c',padding:'7px 10px',borderRadius:9,fontSize:11,fontWeight:800,cursor:'pointer'},
  vipSubsection:{marginTop:14,padding:13,border:'1px solid #e2e8f0',borderRadius:12,background:'#f8fafc'},
  vipSubsectionHeader:{display:'flex',justifyContent:'space-between',gap:10,alignItems:'flex-start',marginBottom:10,flexWrap:'wrap'},
  vipSubsectionTitle:{fontSize:13,fontWeight:900,color:'#0f172a'},
  vipSubsectionHint:{fontSize:11.5,color:'#64748b',lineHeight:1.45,marginTop:2},
  vipCouponCount:{fontSize:10,fontWeight:900,color:'#1d4ed8',background:'#dbeafe',padding:'5px 8px',borderRadius:999,whiteSpace:'nowrap'},
  vipCouponEmpty:{padding:'11px 12px',border:'1px dashed #bfdbfe',borderRadius:10,color:'#64748b',fontSize:12,background:'#fff'},
  vipCouponRow:{display:'flex',gap:8,alignItems:'flex-end',padding:10,border:'1px solid #dbeafe',borderRadius:11,background:'#fff',flexWrap:'wrap'},
  vipCouponRemoveBtn:{width:34,height:40,border:'1px solid #fecaca',borderRadius:9,background:'#fff',color:'#dc2626',fontSize:20,lineHeight:1,cursor:'pointer'},
  vipAddCouponBtn:{marginTop:10,padding:'9px 13px',border:'1px solid #93c5fd',borderRadius:9,background:'#fff',color:'#1d4ed8',fontSize:12,fontWeight:900,cursor:'pointer'},
  inputWithSuffix:{display:'flex',alignItems:'center',border:'1.5px solid #e2e8f0',borderRadius:10,overflow:'hidden',background:'#fff',paddingRight:10,color:'#64748b',fontSize:11,fontWeight:800},
  vipColorInput:{width:'100%',height:42,border:'1.5px solid #e2e8f0',borderRadius:10,padding:4,background:'#fff',cursor:'pointer'},

    wallet20Box:{border:'1px solid #dbeafe',background:'#f8fbff',borderRadius:16,padding:16,marginBottom:18},
  wallet20TitleRow:{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:12,marginBottom:14},
  wallet20Eyebrow:{fontSize:10.5,fontWeight:900,letterSpacing:.9,textTransform:'uppercase',color:'#2563eb'},
  wallet20Title:{margin:'3px 0 0',fontSize:17,color:'#0f172a'},
  wallet20Badge:{padding:'5px 9px',borderRadius:999,background:'#dbeafe',color:'#1d4ed8',fontSize:10,fontWeight:800},
  walletStyleGrid:{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:8,marginBottom:14},
  walletStyleBtn:{padding:'11px 10px',border:'1px solid #cbd5e1',borderRadius:10,background:'#fff',color:'#475569',fontWeight:700,cursor:'pointer',display:'flex',flexDirection:'column',gap:3,textAlign:'left'},
  walletStyleBtnActive:{borderColor:'#2563eb',background:'#eff6ff',color:'#1d4ed8',boxShadow:'0 0 0 2px rgba(37,99,235,.08)'},
  walletToggle:{display:'flex',alignItems:'flex-start',gap:9,flex:1,minWidth:220,padding:'10px 0',color:'#334155',fontSize:12,cursor:'pointer'},
  walletStatus: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: 13,
    color: '#475569',
    background: '#f8fafc',
    borderRadius: 10,
    padding: '10px 14px',
  },
  btnRow: {
    display: 'flex',
    gap: 10,
    flexWrap: 'wrap',
  },
  saveBtn: {
    padding: '13px 20px',
    background: '#0d9488',
    color: 'white',
    border: 'none',
    borderRadius: 10,
    fontSize: 14,
    fontWeight: 700,
    cursor: 'pointer',
    flex: 1,
  },
  publishBtn: {
    padding: '13px 20px',
    background: '#1a73e8',
    color: 'white',
    border: 'none',
    borderRadius: 10,
    fontSize: 14,
    fontWeight: 700,
    cursor: 'pointer',
    flex: 1,
  },
  error: {
    background: '#fee2e2',
    color: '#991b1b',
    padding: '10px 14px',
    borderRadius: 10,
    fontSize: 13,
  },
  success: {
    background: '#dcfce7',
    color: '#166534',
    padding: '10px 14px',
    borderRadius: 10,
    fontSize: 13,
    fontWeight: 600,
  },
}

export default LoyaltyCardCustomizer
