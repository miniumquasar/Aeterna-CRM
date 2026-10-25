import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Check, ChevronRight, ChevronLeft } from 'lucide-react'
import { GlassButton } from '../../aether-theme/primitives/GlassButton'
import { cn } from '../../lib/utils'
import type { AssignableUser, Client, ClientCategory, ServiceType } from '@shared/types'
import { parsePounds } from '@shared/money'
import {
  CLIENT_CATEGORY_LABELS, CLIENT_CATEGORY_ICONS,
  SERVICE_LABELS, DEFAULT_SERVICES_BY_CATEGORY
} from '@shared/types'
import { showNotice } from '@renderer/components/ui/Confirm'
import { useClientStatuses } from '@renderer/components/forms/client-status'

export interface OnboardingPrefill {
  client_name?: string
  business_name?: string
  reg_no?: string
  type?: string
  inc_date?: string
  year_end_month?: string
  sic_code?: string
  client_category?: ClientCategory
}

interface Props {
  onComplete: (client: Client) => void
  onCancel: () => void
  prefill?: OnboardingPrefill
}

const INPUT = 'w-full h-10 px-3 rounded-lg border border-input bg-white/[0.02] text-sm focus:outline-none focus:ring-2 focus:ring-ring'
const SELECT = 'w-full h-10 px-3 rounded-lg border border-input bg-white/[0.02] text-sm focus:outline-none'
const LABEL = 'text-xs font-semibold text-white/55 block mb-1'
const SECTION = 'space-y-3'

// ─── Category Picker ─────────────────────────────────────────────────────────
const CATEGORY_CARDS: { category: ClientCategory; description: string }[] = [
  { category: 'company',            description: 'Ltd, PLC, CIC, LBG — registered at Companies House' },
  { category: 'sole_trader',        description: 'Self-employed individual trading under their own name' },
  { category: 'individual',         description: 'Personal tax client — PAYE employee, investor, landlord' },
  { category: 'partnership',        description: 'General Partnership — 2+ partners sharing profits' },
  { category: 'llp',                description: 'Limited Liability Partnership — registered at CH' },
  { category: 'limited_partnership',description: 'LP — general & limited partners, registered at CH' },
  { category: 'trust',              description: 'Discretionary, bare, IPDI, mixed or A&M trust' },
  { category: 'estate',             description: 'Estate of a deceased person under administration' },
  { category: 'charity',            description: 'Registered charity (Charity Commission)' },
  { category: 'non_profit',         description: 'Non-profit, unincorporated association, CIC' },
]

// Services applicable per category
const SERVICES_FOR_CATEGORY: Record<ClientCategory, ServiceType[]> = {
  company: ['company_formation','accounts_submission','confirmation_statement','corporation_tax','vat_returns','payroll','bookkeeping','audit','liquidation','advisory','wealth_estate_planning','dormant_accounts'],
  sole_trader: ['self_assessment','bookkeeping','vat_returns','payroll','advisory'],
  individual: ['self_assessment','advisory','wealth_estate_planning'],
  partnership: ['partnership_tax_return','bookkeeping','vat_returns','payroll','advisory'],
  llp: ['accounts_submission','confirmation_statement','vat_returns','payroll','bookkeeping','audit','advisory'],
  limited_partnership: ['partnership_tax_return','accounts_submission','bookkeeping','advisory'],
  trust: ['trust_tax_return','advisory','wealth_estate_planning'],
  estate: ['trust_tax_return','self_assessment','advisory','wealth_estate_planning'],
  charity: ['charity_accounts','vat_returns','payroll','advisory'],
  non_profit: ['accounts_submission','confirmation_statement','vat_returns','advisory'],
}

type StepData = {
  // Step 1 (auto) — Category
  client_category: ClientCategory
  client_sub_type: string

  // Step 2 — Basic Details
  client_name: string
  business_name: string
  ref: string
  status: string
  assigned_to: string
  prev_accountant: string
  engagement_letter: boolean
  signed_64_8: boolean

  // Step 3 — Type-specific
  // Company / LLP / LP
  reg_no: string
  inc_date: string
  year_end_month: string
  sic_code: string
  company_secretary: string
  auth_code: string
  frs_standard: string
  dormant: boolean
  audit_required: boolean
  accounts_preparer: string
  // Individual / Sole Trader
  nino: string
  sa_class: string
  mtd_itsa_status: string
  // Trust
  trust_type: string
  trust_deed_date: string
  iht_applicable: boolean
  // Partnership
  partnership_utr: string
  // Charity
  charity_number: string
  gift_aid_registered: boolean
  // General
  industry_sector: string
  net_assets: string

  // Step 4 — Contact
  title: string
  contact_name: string
  phone: string
  email: string
  director: string

  // Step 5 — Tax References
  utr: string
  paye_ref: string
  paye_scheme: string
  vat_no: string
  vat_scheme: string
  vat_registration_date: string
  mtd_vat_status: string
  ct_ref: string
  payroll_frequency: string
  no_employees: string
  pension_provider: string

  // Step 6 — Services
  selectedServices: ServiceType[]
  annual_fee: string

  // Step 7 — Risk & Notes
  risk_rating: string
  remarks: string
}

const INITIAL: StepData = {
  client_category: 'company',
  client_sub_type: '',
  client_name: '',
  business_name: '',
  ref: '',
  status: 'Active',
  assigned_to: '',
  prev_accountant: '',
  engagement_letter: false,
  signed_64_8: false,
  reg_no: '',
  inc_date: '',
  year_end_month: '',
  sic_code: '',
  company_secretary: '',
  auth_code: '',
  frs_standard: '',
  dormant: false,
  audit_required: false,
  accounts_preparer: 'Practice',
  nino: '',
  sa_class: '',
  mtd_itsa_status: 'not_applicable',
  trust_type: '',
  trust_deed_date: '',
  iht_applicable: false,
  partnership_utr: '',
  charity_number: '',
  gift_aid_registered: false,
  industry_sector: '',
  net_assets: '',
  title: '',
  contact_name: '',
  phone: '',
  email: '',
  director: '',
  utr: '',
  paye_ref: '',
  paye_scheme: '',
  vat_no: '',
  vat_scheme: '',
  vat_registration_date: '',
  mtd_vat_status: 'not_enrolled',
  ct_ref: '',
  payroll_frequency: 'none',
  no_employees: '0',
  pension_provider: '',
  selectedServices: [],
  annual_fee: '',
  risk_rating: 'Low',
  remarks: '',
}

const TOTAL_STEPS = 8

export function ClientOnboarding({ onComplete, onCancel, prefill }: Props): React.JSX.Element {
  const [step, setStep] = useState(1)
  const [saving, setSaving] = useState(false)
  // Partners and managers choose who looks after the client; a member of staff's new client is theirs.
  const [people, setPeople] = useState<AssignableUser[]>([])
  useEffect(() => {
    window.api.getAssignableUsers().then(setPeople).catch(() => setPeople([]))
  }, [])
  const [data, setData] = useState<StepData>(() => ({
    ...INITIAL,
    client_name: prefill?.client_name ?? '',
    business_name: prefill?.business_name ?? '',
    reg_no: prefill?.reg_no ?? '',
    sic_code: prefill?.sic_code ?? '',
    inc_date: prefill?.inc_date ?? '',
    year_end_month: prefill?.year_end_month ?? '',
    client_category: prefill?.client_category ?? 'company',
    selectedServices: DEFAULT_SERVICES_BY_CATEGORY[prefill?.client_category ?? 'company'],
  }))

  const set = (partial: Partial<StepData>) => setData(d => ({ ...d, ...partial }))

  const handleCategorySelect = (cat: ClientCategory) => {
    set({
      client_category: cat,
      client_sub_type: '',
      selectedServices: DEFAULT_SERVICES_BY_CATEGORY[cat],
      // Reset type-specific fields
      sa_class: cat === 'trust' ? 'SA900' : cat === 'partnership' ? 'SA800' : cat === 'individual' || cat === 'sole_trader' ? 'SA100' : 'N/A',
      mtd_itsa_status: (cat === 'individual' || cat === 'sole_trader') ? 'not_enrolled' : 'not_applicable',
    })
    setStep(2)
  }

  const goNext = () => setStep(s => Math.min(s + 1, TOTAL_STEPS))
  const goBack = () => setStep(s => Math.max(s - 1, 1))

  const handleFinish = async () => {
    // The fee is typed in pounds and held in whole pence.
    const fee = parsePounds(data.annual_fee, { label: 'The annual fee' })
    if (!fee.ok) {
      await showNotice({ title: 'Check the annual fee', body: fee.error })
      return
    }
    setSaving(true)
    try {
      const payload: Partial<Client> = {
        client_name: data.client_name,
        client_category: data.client_category,
        client_sub_type: data.client_sub_type || null,
        business_name: data.business_name || null,
        ref: data.ref || null,
        status: data.status,
        assigned_to: data.assigned_to || null,
        prev_accountant: data.prev_accountant || null,
        engagement_letter: data.engagement_letter ? 1 : 0,
        signed_64_8: data.signed_64_8 ? 1 : 0,
        reg_no: data.reg_no || null,
        inc_date: data.inc_date || null,
        year_end_month: data.year_end_month || null,
        sic_code: data.sic_code || null,
        company_secretary: data.company_secretary || null,
        auth_code: data.auth_code || null,
        frs_standard: data.frs_standard || null,
        dormant: data.dormant ? 1 : 0,
        audit_required: data.audit_required ? 1 : 0,
        accounts_preparer: data.accounts_preparer || null,
        nino: data.nino || null,
        sa_class: data.sa_class || null,
        mtd_itsa_status: data.mtd_itsa_status || null,
        trust_type: data.trust_type || null,
        trust_deed_date: data.trust_deed_date || null,
        iht_applicable: data.iht_applicable ? 1 : 0,
        partnership_utr: data.partnership_utr || null,
        charity_number: data.charity_number || null,
        gift_aid_registered: data.gift_aid_registered ? 1 : 0,
        industry_sector: data.industry_sector || null,
        net_assets: data.net_assets || null,
        title: data.title || null,
        contact_name: data.contact_name || null,
        phone: data.phone || null,
        email: data.email || null,
        director: data.director || null,
        utr: data.utr || null,
        paye_ref: data.paye_ref || null,
        paye_scheme: data.paye_scheme || null,
        vat_no: data.vat_no || null,
        vat_scheme: data.vat_scheme || null,
        vat_registration_date: data.vat_registration_date || null,
        mtd_vat_status: data.mtd_vat_status || null,
        ct_ref: data.ct_ref || null,
        payroll_frequency: data.payroll_frequency || 'none',
        no_employees: parseInt(data.no_employees) || 0,
        pension_provider: data.pension_provider || null,
        annual_fee_pence: fee.pence,
        services: data.selectedServices.join(', '),
        risk_rating: data.risk_rating,
        remarks: data.remarks || null,
      }

      const res = await window.api.createClient(payload)
      if (!res.success || !res.id) {
        await showNotice({ title: 'The client couldn’t be added', body: res.error || 'Try again in a moment.' })
        return
      }

      // Save services to client_services table
      if (data.ref || res.id) {
        // Get the created client to get the ref
        const created = await window.api.getClient(res.id as number)
        if (created) {
          for (const svc of data.selectedServices) {
            await window.api.upsertClientService({
              client_ref: created.ref ?? String(res.id),
              client_id: created.id,
              service_type: svc,
              active: 1,
              frequency: getDefaultFrequency(svc),
            })
          }
          onComplete(created)
        }
      }
    } finally {
      setSaving(false)
    }
  }

  const statuses = useClientStatuses(data.status)
  const cat = data.client_category
  const isCompanyLike = cat === 'company' || cat === 'llp' || cat === 'limited_partnership' || cat === 'non_profit'
  const isPersonLike  = cat === 'individual' || cat === 'sole_trader'
  const isPartnership = cat === 'partnership' || cat === 'llp' || cat === 'limited_partnership'
  const isTrustLike   = cat === 'trust' || cat === 'estate'
  const isCharity     = cat === 'charity'

  const stepLabels = ['Type', 'Basics', 'Entity Details', 'Contact', 'Tax Refs', 'Services', 'Risk', 'Review']

  return (
    <div className="flex flex-col h-full overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-8 py-6 border-b border-white/5 flex-shrink-0">
          <div>
            <h2 className="font-light text-xl text-white tracking-tight">New Client Onboarding</h2>
            <p className="text-[11px] text-white/60 mt-1" aria-live="polite">Step {step} of {TOTAL_STEPS}: {stepLabels[step - 1]}</p>
          </div>
        </div>

        {/* Progress dots */}
        {step > 1 && (
          <div className="flex items-center gap-1 px-6 pt-3 flex-shrink-0">
            {stepLabels.map((label, i) => (
              <div key={i} className="flex-1 flex flex-col items-center gap-1">
                <div className={cn(
                  'h-1.5 w-full rounded-full transition-colors',
                  i + 1 < step ? 'bg-primary' : i + 1 === step ? 'bg-primary/60' : 'bg-border'
                )} />
                <span className={cn('text-[9px] font-medium hidden sm:block', i + 1 <= step ? 'text-aether' : 'text-white/55')}>
                  {label}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.18 }}
              className="p-6"
            >
              {/* ── Step 1: Client Category ─────────────────────────────────────── */}
              {step === 1 && (
                <div className={SECTION}>
                  <div className="mb-4">
                    <h3 className="font-bold text-white/80">What type of client is this?</h3>
                    <p className="text-xs text-white/55 mt-0.5">Select a category to tailor the onboarding to UK accounting requirements.</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {CATEGORY_CARDS.map(({ category, description }) => (
                      <button
                        key={category}
                        onClick={() => handleCategorySelect(category)}
                        className={cn(
                          'p-3.5 rounded-xl border text-left transition-all hover:border-aether/40/60 hover:bg-primary/5',
                          data.client_category === category
                            ? 'border-aether/40 bg-aether/10'
                            : 'border-white/5 bg-white/[0.02]'
                        )}
                      >
                        <div className="text-2xl mb-1">{CLIENT_CATEGORY_ICONS[category]}</div>
                        <p className="text-sm font-semibold text-white/80">{CLIENT_CATEGORY_LABELS[category]}</p>
                        <p className="text-[10px] text-white/55 mt-0.5 leading-tight">{description}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* ── Step 2: Basic Details ──────────────────────────────────────────── */}
              {step === 2 && (
                <div className={SECTION}>
                  <h3 className="font-semibold text-white/80 flex items-center gap-2">
                    {CLIENT_CATEGORY_ICONS[cat]} Basic Details
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label htmlFor="onboard-client-entity-name" className={LABEL}>Client / Entity Name *</label>
                      <input id="onboard-client-entity-name"
                        className={INPUT} autoFocus
                        value={data.client_name}
                        onChange={e => set({ client_name: e.target.value })}
                        placeholder={cat === 'company' ? 'ACME LIMITED' : 'John Smith'}
                      />
                    </div>
                    <div>
                      <label htmlFor="onboard-business-name" className={LABEL}>
                        {isCompanyLike ? 'Trading / Business Name' : 'Known As / DBA'}
                      </label>
                      <input id="onboard-business-name" className={INPUT} value={data.business_name} onChange={e => set({ business_name: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor="onboard-client-reference" className={LABEL}>Client Reference</label>
                      <input id="onboard-client-reference" className={INPUT} value={data.ref} onChange={e => set({ ref: e.target.value })} placeholder="e.g. CL001" />
                    </div>

                    {/* Sub-type picker */}
                    {cat === 'company' && (
                      <div>
                        <label htmlFor="onboard-company-sub-type" className={LABEL}>Company Sub-type</label>
                        <select id="onboard-company-sub-type" className={SELECT} value={data.client_sub_type} onChange={e => set({ client_sub_type: e.target.value })}>
                          <option value="ltd">Private Limited (Ltd)</option>
                          <option value="plc">Public Limited (PLC)</option>
                          <option value="cic">Community Interest (CIC)</option>
                          <option value="lbg">Limited by Guarantee (LBG)</option>
                          <option value="dormant">Dormant Company</option>
                        </select>
                      </div>
                    )}
                    {cat === 'trust' && (
                      <div>
                        <label htmlFor="onboard-trust-type" className={LABEL}>Trust Type</label>
                        <select id="onboard-trust-type" className={SELECT} value={data.trust_type} onChange={e => set({ trust_type: e.target.value })}>
                          <option value="">— Select —</option>
                          <option value="discretionary">Discretionary Trust</option>
                          <option value="bare">Bare Trust</option>
                          <option value="ipdi">Interest in Possession (IPDI)</option>
                          <option value="mixed">Mixed Trust</option>
                          <option value="charitable">Charitable Trust</option>
                          <option value="am">Accumulation & Maintenance</option>
                        </select>
                      </div>
                    )}
                    {cat === 'partnership' && (
                      <div>
                        <label htmlFor="onboard-partnership-type" className={LABEL}>Partnership Type</label>
                        <select id="onboard-partnership-type" className={SELECT} value={data.client_sub_type} onChange={e => set({ client_sub_type: e.target.value })}>
                          <option value="general">General Partnership</option>
                          <option value="professional">Professional Partnership</option>
                        </select>
                      </div>
                    )}
                    {(cat === 'individual') && (
                      <div>
                        <label htmlFor="onboard-individual-type" className={LABEL}>Individual Type</label>
                        <select id="onboard-individual-type" className={SELECT} value={data.client_sub_type} onChange={e => set({ client_sub_type: e.target.value })}>
                          <option value="employee">PAYE Employee</option>
                          <option value="director">Company Director</option>
                          <option value="landlord">Landlord / Property</option>
                          <option value="investor">Investor / Capital Gains</option>
                          <option value="retired">Retired</option>
                          <option value="other">Other</option>
                        </select>
                      </div>
                    )}

                    <div>
                      <label htmlFor="onboard-status" className={LABEL}>Status</label>
                      <select id="onboard-status" className={SELECT} value={data.status} onChange={e => set({ status: e.target.value })}>
                        {statuses.map((s) => (
                          <option key={s.value} value={s.value}>{s.label}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="onboard-assigned-to" className={LABEL}>Assigned To</label>
                      {people.length > 0 ? (
                        <select id="onboard-assigned-to" className={INPUT} value={data.assigned_to} onChange={e => set({ assigned_to: e.target.value })}>
                          <option value="">Nobody yet</option>
                          {people.map(p => <option key={p.id} value={p.name}>{p.name}</option>)}
                        </select>
                      ) : (
                        <input id="onboard-assigned-to" className={INPUT} value="You" disabled title="Clients you add are assigned to you" />
                      )}
                    </div>
                    <div>
                      <label htmlFor="onboard-previous-accountant" className={LABEL}>Previous Accountant</label>
                      <input id="onboard-previous-accountant" className={INPUT} value={data.prev_accountant} onChange={e => set({ prev_accountant: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor="onboard-industry-sector" className={LABEL}>Industry Sector</label>
                      <input id="onboard-industry-sector" className={INPUT} value={data.industry_sector} onChange={e => set({ industry_sector: e.target.value })} placeholder="e.g. Construction, Retail" />
                    </div>
                    <div className="col-span-2 flex items-center gap-6">
                      <label className="flex items-center gap-2 text-sm cursor-pointer">
                        <input type="checkbox" className="w-4 h-4 accent-primary rounded"
                          checked={data.engagement_letter}
                          onChange={e => set({ engagement_letter: e.target.checked })}
                        />
                        <span className="text-white/55 text-xs">Engagement Letter Signed</span>
                      </label>
                      <label className="flex items-center gap-2 text-sm cursor-pointer">
                        <input type="checkbox" className="w-4 h-4 accent-primary rounded"
                          checked={data.signed_64_8}
                          onChange={e => set({ signed_64_8: e.target.checked })}
                        />
                        <span className="text-white/55 text-xs">64-8 Agent Authority Signed</span>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* ── Step 3: Entity-Specific Details ───────────────────────────────── */}
              {step === 3 && (
                <div className={SECTION}>
                  <h3 className="font-semibold text-white/80">
                    {isCompanyLike ? '🏢 Company / Entity Details' :
                     isPersonLike  ? '👤 Personal Details' :
                     isPartnership ? '🤝 Partnership Details' :
                     isTrustLike   ? '🔒 Trust / Estate Details' :
                     isCharity     ? '❤️ Charity Details' : '📋 Entity Details'}
                  </h3>

                  {/* Company / LLP / LP / Non-Profit */}
                  {isCompanyLike && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="onboard-companies-house-number" className={LABEL}>Companies House Number</label>
                        <input id="onboard-companies-house-number" className={INPUT} value={data.reg_no} onChange={e => set({ reg_no: e.target.value })} placeholder="12345678" />
                      </div>
                      <div>
                        <label htmlFor="onboard-incorporation-date" className={LABEL}>Incorporation Date</label>
                        <input id="onboard-incorporation-date" type="date" className={INPUT} value={data.inc_date} onChange={e => set({ inc_date: e.target.value })} />
                      </div>
                      <div>
                        <label htmlFor="onboard-year-end-month-and-day" className={LABEL}>Year End (Month & Day)</label>
                        <input id="onboard-year-end-month-and-day" className={INPUT} value={data.year_end_month} onChange={e => set({ year_end_month: e.target.value })} placeholder="31 March" />
                      </div>
                      <div>
                        <label htmlFor="onboard-sic-code" className={LABEL}>SIC Code</label>
                        <input id="onboard-sic-code" className={INPUT} value={data.sic_code} onChange={e => set({ sic_code: e.target.value })} placeholder="e.g. 62012" />
                      </div>
                      <div>
                        <label htmlFor="onboard-primary-director-manager" className={LABEL}>Primary Director / Manager</label>
                        <input id="onboard-primary-director-manager" className={INPUT} value={data.director} onChange={e => set({ director: e.target.value })} />
                      </div>
                      {cat === 'company' && (
                        <div>
                          <label htmlFor="onboard-company-secretary" className={LABEL}>Company Secretary</label>
                          <input id="onboard-company-secretary" className={INPUT} value={data.company_secretary} onChange={e => set({ company_secretary: e.target.value })} />
                        </div>
                      )}
                      <div>
                        <label htmlFor="onboard-ch-webfiling-auth-code" className={LABEL}>CH WebFiling Auth Code</label>
                        <input id="onboard-ch-webfiling-auth-code" className={INPUT} value={data.auth_code} onChange={e => set({ auth_code: e.target.value })} placeholder="6 characters" />
                      </div>
                      <div>
                        <label htmlFor="onboard-accounting-standard" className={LABEL}>Accounting Standard</label>
                        <select id="onboard-accounting-standard" className={SELECT} value={data.frs_standard} onChange={e => set({ frs_standard: e.target.value })}>
                          <option value="">— Select —</option>
                          <option value="FRS 105">FRS 105 (Micro-entity)</option>
                          <option value="FRS 102">FRS 102 (Small companies)</option>
                          <option value="FRS 102 S1A">FRS 102 Section 1A</option>
                          <option value="FRS 101">FRS 101 (Reduced disclosure)</option>
                          <option value="IFRS">Full IFRS</option>
                          {isCharity && <option value="Charities SORP">Charities SORP</option>}
                          <option value="N/A">N/A</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="onboard-accounts-preparer" className={LABEL}>Accounts Preparer</label>
                        <select id="onboard-accounts-preparer" className={SELECT} value={data.accounts_preparer} onChange={e => set({ accounts_preparer: e.target.value })}>
                          <option value="Practice">Our Practice</option>
                          <option value="Client">Client / In-house</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="onboard-approximate-net-assets-turnover" className={LABEL}>Approximate Net Assets / Turnover</label>
                        <select id="onboard-approximate-net-assets-turnover" className={SELECT} value={data.net_assets} onChange={e => set({ net_assets: e.target.value })}>
                          <option value="">— Select —</option>
                          <option value="<£100k">Under £100k</option>
                          <option value="£100k-£500k">£100k – £500k</option>
                          <option value="£500k-£2m">£500k – £2m</option>
                          <option value="£2m-£10m">£2m – £10m</option>
                          <option value=">£10m">Over £10m</option>
                        </select>
                      </div>
                      <div className="col-span-2 flex items-center gap-6">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" className="w-4 h-4 accent-primary rounded"
                            checked={data.dormant}
                            onChange={e => set({ dormant: e.target.checked })}
                          />
                          <span className="text-xs text-white/55">Dormant Company</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" className="w-4 h-4 accent-primary rounded"
                            checked={data.audit_required}
                            onChange={e => set({ audit_required: e.target.checked })}
                          />
                          <span className="text-xs text-white/55">Audit Required</span>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Individual / Sole Trader */}
                  {isPersonLike && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="onboard-national-insurance-number" className={LABEL}>National Insurance Number</label>
                        <input id="onboard-national-insurance-number" className={INPUT} value={data.nino} onChange={e => set({ nino: e.target.value })} placeholder="AB 12 34 56 C" />
                      </div>
                      {cat === 'sole_trader' && (
                        <div>
                          <label htmlFor="onboard-utr-self-assessment" className={LABEL}>UTR (Self Assessment)</label>
                          <input id="onboard-utr-self-assessment" className={INPUT} value={data.utr} onChange={e => set({ utr: e.target.value })} placeholder="10 digit number" />
                        </div>
                      )}
                      <div>
                        <label htmlFor="onboard-sa-return-class" className={LABEL}>SA Return Class</label>
                        <select id="onboard-sa-return-class" className={SELECT} value={data.sa_class} onChange={e => set({ sa_class: e.target.value })}>
                          <option value="SA100">SA100 — Individual</option>
                          <option value="N/A">N/A — No SA obligation</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="onboard-mtd-for-itsa-status" className={LABEL}>MTD for ITSA Status</label>
                        <select id="onboard-mtd-for-itsa-status" className={SELECT} value={data.mtd_itsa_status} onChange={e => set({ mtd_itsa_status: e.target.value })}>
                          <option value="not_enrolled">Not Enrolled</option>
                          <option value="enrolled">Enrolled</option>
                          <option value="pending">Pending / Pilot</option>
                          <option value="exempt">Exempt</option>
                          <option value="not_applicable">Not Applicable</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="onboard-industry-sector-2" className={LABEL}>Industry Sector</label>
                        <input id="onboard-industry-sector-2" className={INPUT} value={data.industry_sector} onChange={e => set({ industry_sector: e.target.value })} placeholder="e.g. Construction" />
                      </div>
                      {cat === 'sole_trader' && (
                        <>
                          <div>
                            <label htmlFor="onboard-next-sa-filing-due" className={LABEL}>Next SA Filing Due</label>
                            <input id="onboard-next-sa-filing-due" type="date" className={INPUT} value={data.year_end_month} onChange={e => set({ year_end_month: e.target.value })} />
                          </div>
                          <div>
                            <label htmlFor="onboard-approximate-turnover" className={LABEL}>Approximate Turnover</label>
                            <select id="onboard-approximate-turnover" className={SELECT} value={data.net_assets} onChange={e => set({ net_assets: e.target.value })}>
                              <option value="">— Select —</option>
                              <option value="<£30k">Under £30k</option>
                              <option value="£30k-£85k">£30k – £85k (VAT threshold)</option>
                              <option value="£85k-£250k">£85k – £250k</option>
                              <option value=">£250k">Over £250k</option>
                            </select>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {/* Partnership (general, not LLP) */}
                  {cat === 'partnership' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="onboard-partnership-utr" className={LABEL}>Partnership UTR</label>
                        <input id="onboard-partnership-utr" className={INPUT} value={data.partnership_utr} onChange={e => set({ partnership_utr: e.target.value })} placeholder="10 digit number" />
                      </div>
                      <div>
                        <label htmlFor="onboard-sa-return-class-2" className={LABEL}>SA Return Class</label>
                        <select id="onboard-sa-return-class-2" className={SELECT} value={data.sa_class} onChange={e => set({ sa_class: e.target.value })}>
                          <option value="SA800">SA800 — Partnership Return</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="onboard-year-end" className={LABEL}>Year End</label>
                        <input id="onboard-year-end" className={INPUT} value={data.year_end_month} onChange={e => set({ year_end_month: e.target.value })} placeholder="5 April / 31 March" />
                      </div>
                      <div>
                        <label htmlFor="onboard-approximate-turnover-2" className={LABEL}>Approximate Turnover</label>
                        <select id="onboard-approximate-turnover-2" className={SELECT} value={data.net_assets} onChange={e => set({ net_assets: e.target.value })}>
                          <option value="">— Select —</option>
                          <option value="<£100k">Under £100k</option>
                          <option value="£100k-£500k">£100k – £500k</option>
                          <option value=">£500k">Over £500k</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {/* Trust / Estate */}
                  {isTrustLike && (
                    <div className="grid grid-cols-2 gap-3">
                      {cat === 'trust' && (
                        <div>
                          <label htmlFor="onboard-trust-type-2" className={LABEL}>Trust Type</label>
                          <select id="onboard-trust-type-2" className={SELECT} value={data.trust_type} onChange={e => set({ trust_type: e.target.value })}>
                            <option value="">— Select —</option>
                            <option value="discretionary">Discretionary</option>
                            <option value="bare">Bare Trust</option>
                            <option value="ipdi">Interest in Possession (IPDI)</option>
                            <option value="mixed">Mixed Trust</option>
                            <option value="am">Accumulation & Maintenance</option>
                            <option value="charitable">Charitable Trust</option>
                          </select>
                        </div>
                      )}
                      <div>
                        <label htmlFor="onboard-trust-deed-probate-date" className={LABEL}>Trust Deed / Probate Date</label>
                        <input id="onboard-trust-deed-probate-date" type="date" className={INPUT} value={data.trust_deed_date} onChange={e => set({ trust_deed_date: e.target.value })} />
                      </div>
                      <div>
                        <label htmlFor="onboard-utr-trust-sa-utr" className={LABEL}>UTR (Trust SA UTR)</label>
                        <input id="onboard-utr-trust-sa-utr" className={INPUT} value={data.utr} onChange={e => set({ utr: e.target.value })} placeholder="10 digit number" />
                      </div>
                      <div>
                        <label htmlFor="onboard-sa-return-class-3" className={LABEL}>SA Return Class</label>
                        <select id="onboard-sa-return-class-3" className={SELECT} value={data.sa_class} onChange={e => set({ sa_class: e.target.value })}>
                          <option value="SA900">SA900 — Trust & Estate</option>
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" className="w-4 h-4 accent-primary rounded"
                            checked={data.iht_applicable}
                            onChange={e => set({ iht_applicable: e.target.checked })}
                          />
                          <span className="text-xs text-white/55">Inheritance Tax (IHT) Applicable</span>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Charity */}
                  {isCharity && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="onboard-charity-commission-number" className={LABEL}>Charity Commission Number</label>
                        <input id="onboard-charity-commission-number" className={INPUT} value={data.charity_number} onChange={e => set({ charity_number: e.target.value })} placeholder="e.g. 1234567" />
                      </div>
                      <div>
                        <label htmlFor="onboard-companies-house-number-if-inc" className={LABEL}>Companies House Number (if inc.)</label>
                        <input id="onboard-companies-house-number-if-inc" className={INPUT} value={data.reg_no} onChange={e => set({ reg_no: e.target.value })} />
                      </div>
                      <div>
                        <label htmlFor="onboard-year-end-2" className={LABEL}>Year End</label>
                        <input id="onboard-year-end-2" className={INPUT} value={data.year_end_month} onChange={e => set({ year_end_month: e.target.value })} placeholder="31 March" />
                      </div>
                      <div>
                        <label htmlFor="onboard-accounting-standard-2" className={LABEL}>Accounting Standard</label>
                        <select id="onboard-accounting-standard-2" className={SELECT} value={data.frs_standard} onChange={e => set({ frs_standard: e.target.value })}>
                          <option value="Charities SORP">Charities SORP (FRS 102)</option>
                          <option value="FRS 102">FRS 102</option>
                          <option value="Receipts & Payments">Receipts & Payments</option>
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" className="w-4 h-4 accent-primary rounded"
                            checked={data.gift_aid_registered}
                            onChange={e => set({ gift_aid_registered: e.target.checked })}
                          />
                          <span className="text-xs text-white/55">Gift Aid Registered</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ── Step 4: Contact Details ────────────────────────────────────────── */}
              {step === 4 && (
                <div className={SECTION}>
                  <h3 className="font-semibold text-white/80">📞 Contact Details</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="onboard-title" className={LABEL}>Title</label>
                      <select id="onboard-title" className={SELECT} value={data.title} onChange={e => set({ title: e.target.value })}>
                        <option value="">—</option>
                        <option>Mr</option><option>Mrs</option><option>Ms</option><option>Miss</option>
                        <option>Dr</option><option>Prof</option><option>Rev</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="onboard-primary-contact-name" className={LABEL}>Primary Contact Name</label>
                      <input id="onboard-primary-contact-name" className={INPUT} value={data.contact_name} onChange={e => set({ contact_name: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor="onboard-phone-number" className={LABEL}>Phone Number</label>
                      <input id="onboard-phone-number" type="tel" className={INPUT} value={data.phone} onChange={e => set({ phone: e.target.value })} placeholder="07700 900000" />
                    </div>
                    <div>
                      <label htmlFor="onboard-email-address" className={LABEL}>Email Address</label>
                      <input id="onboard-email-address" type="email" className={INPUT} value={data.email} onChange={e => set({ email: e.target.value })} />
                    </div>
                    {(isCompanyLike || isPartnership) && (
                      <div>
                        <label htmlFor="onboard-director" className={LABEL}>{isPartnership ? 'Managing Partner' : 'Primary Director'}</label>
                        <input id="onboard-director" className={INPUT} value={data.director} onChange={e => set({ director: e.target.value })} />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ── Step 5: Tax References ─────────────────────────────────────────── */}
              {step === 5 && (
                <div className={SECTION}>
                  <h3 className="font-semibold text-white/80">🔢 Tax & HMRC References</h3>
                  <div className="grid grid-cols-2 gap-3">
                    {/* UTR — show for individuals, sole traders, partnerships */}
                    {(isPersonLike || cat === 'partnership' || isTrustLike) && (
                      <div>
                        <label htmlFor="onboard-unique-taxpayer-reference-utr" className={LABEL}>Unique Taxpayer Reference (UTR)</label>
                        <input id="onboard-unique-taxpayer-reference-utr" className={INPUT} value={data.utr} onChange={e => set({ utr: e.target.value })} placeholder="10 digits" />
                      </div>
                    )}
                    {/* CT ref — companies */}
                    {(cat === 'company' || cat === 'non_profit') && (
                      <div>
                        <label htmlFor="onboard-corporation-tax-reference" className={LABEL}>Corporation Tax Reference</label>
                        <input id="onboard-corporation-tax-reference" className={INPUT} value={data.ct_ref} onChange={e => set({ ct_ref: e.target.value })} />
                      </div>
                    )}
                    {/* NINO — individuals, sole traders */}
                    {(isPersonLike) && (
                      <div>
                        <label htmlFor="onboard-national-insurance-number-2" className={LABEL}>National Insurance Number</label>
                        <input id="onboard-national-insurance-number-2" className={INPUT} value={data.nino} onChange={e => set({ nino: e.target.value })} placeholder="AB 12 34 56 C" />
                      </div>
                    )}
                    {/* VAT — companies, sole traders, partnerships */}
                    {(isCompanyLike || isPersonLike || isPartnership) && (
                      <>
                        <div>
                          <label htmlFor="onboard-vat-registration-number" className={LABEL}>VAT Registration Number</label>
                          <input id="onboard-vat-registration-number" className={INPUT} value={data.vat_no} onChange={e => set({ vat_no: e.target.value })} placeholder="GB 123 4567 89" />
                        </div>
                        <div>
                          <label htmlFor="onboard-vat-scheme" className={LABEL}>VAT Scheme</label>
                          <select id="onboard-vat-scheme" className={SELECT} value={data.vat_scheme} onChange={e => set({ vat_scheme: e.target.value })}>
                            <option value="">— Not VAT Registered —</option>
                            <option value="standard">Standard Rate</option>
                            <option value="flat_rate">Flat Rate Scheme</option>
                            <option value="cash_accounting">Cash Accounting</option>
                            <option value="annual_accounting">Annual Accounting</option>
                            <option value="margin">Margin Scheme</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="onboard-vat-registration-date" className={LABEL}>VAT Registration Date</label>
                          <input id="onboard-vat-registration-date" type="date" className={INPUT} value={data.vat_registration_date} onChange={e => set({ vat_registration_date: e.target.value })} />
                        </div>
                        <div>
                          <label htmlFor="onboard-mtd-for-vat-status" className={LABEL}>MTD for VAT Status</label>
                          <select id="onboard-mtd-for-vat-status" className={SELECT} value={data.mtd_vat_status} onChange={e => set({ mtd_vat_status: e.target.value })}>
                            <option value="not_enrolled">Not Enrolled</option>
                            <option value="enrolled">Enrolled (Mandatory)</option>
                            <option value="exempt">Exempt</option>
                          </select>
                        </div>
                      </>
                    )}
                    {/* PAYE */}
                    {(isCompanyLike || isPersonLike || isPartnership) && (
                      <>
                        <div>
                          <label htmlFor="onboard-paye-employer-reference" className={LABEL}>PAYE Employer Reference</label>
                          <input id="onboard-paye-employer-reference" className={INPUT} value={data.paye_ref} onChange={e => set({ paye_ref: e.target.value })} placeholder="123/AB456" />
                        </div>
                        <div>
                          <label htmlFor="onboard-paye-scheme-reference" className={LABEL}>PAYE Scheme Reference</label>
                          <input id="onboard-paye-scheme-reference" className={INPUT} value={data.paye_scheme} onChange={e => set({ paye_scheme: e.target.value })} />
                        </div>
                        <div>
                          <label htmlFor="onboard-payroll-frequency" className={LABEL}>Payroll Frequency</label>
                          <select id="onboard-payroll-frequency" className={SELECT} value={data.payroll_frequency} onChange={e => set({ payroll_frequency: e.target.value })}>
                            <option value="none">No Payroll</option>
                            <option value="weekly">Weekly</option>
                            <option value="fortnightly">Fortnightly</option>
                            <option value="monthly">Monthly</option>
                            <option value="quarterly">Quarterly</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="onboard-number-of-employees" className={LABEL}>Number of Employees</label>
                          <input id="onboard-number-of-employees" type="number" min="0" className={INPUT} value={data.no_employees} onChange={e => set({ no_employees: e.target.value })} />
                        </div>
                        <div>
                          <label htmlFor="onboard-pension-provider" className={LABEL}>Pension Provider</label>
                          <input id="onboard-pension-provider" className={INPUT} value={data.pension_provider} onChange={e => set({ pension_provider: e.target.value })} placeholder="NEST / The People's Pension…" />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* ── Step 6: Services ───────────────────────────────────────────────── */}
              {step === 6 && (
                <div className={SECTION}>
                  <h3 className="font-semibold text-white/80">💼 Services We Provide</h3>
                  <p className="text-xs text-white/55">Select all services. Pre-selected based on client type.</p>

                  <div className="grid grid-cols-2 gap-2 mt-3">
                    {SERVICES_FOR_CATEGORY[cat].map(svc => (
                      <label key={svc} className={cn(
                        'flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer transition-all',
                        data.selectedServices.includes(svc)
                          ? 'border-aether/40/60 bg-aether/10'
                          : 'border-white/5 hover:border-white/5/80'
                      )}>
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-primary flex-shrink-0"
                          checked={data.selectedServices.includes(svc)}
                          onChange={e => {
                            if (e.target.checked) {
                              set({ selectedServices: [...data.selectedServices, svc] })
                            } else {
                              set({ selectedServices: data.selectedServices.filter(s => s !== svc) })
                            }
                          }}
                        />
                        <span className="text-xs font-medium text-white/80">{SERVICE_LABELS[svc]}</span>
                      </label>
                    ))}
                  </div>

                  <div className="mt-4">
                    <label htmlFor="onboard-annual-fee" className={LABEL}>Annual Fee (£)</label>
                    <input id="onboard-annual-fee"
                      inputMode="decimal"
                      className={INPUT}
                      value={data.annual_fee}
                      onChange={e => set({ annual_fee: e.target.value })}
                      placeholder="0.00"
                    />
                  </div>
                </div>
              )}

              {/* ── Step 7: Risk & Notes ───────────────────────────────────────────── */}
              {step === 7 && (
                <div className={SECTION}>
                  <h3 className="font-semibold text-white/80">🛡️ Risk Assessment & Notes</h3>
                  <div className="space-y-4">
                    <div>
                      <label className={LABEL}>AML Risk Rating</label>
                      <div className="flex gap-2 mt-1">
                        {['Low', 'Medium', 'High'].map(r => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => set({ risk_rating: r })}
                            className={cn(
                              'flex-1 h-10 rounded-xl border font-semibold text-sm transition-all',
                              data.risk_rating === r
                                ? r === 'Low' ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600'
                                  : r === 'Medium' ? 'border-amber-500 bg-amber-500/15 text-amber-600'
                                  : 'border-red-500 bg-red-500/15 text-red-400'
                                : 'border-input hover:border-white/5/80 text-white/55'
                            )}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label htmlFor="onboard-internal-notes-remarks" className={LABEL}>Internal Notes / Remarks</label>
                      <textarea id="onboard-internal-notes-remarks"
                        rows={4}
                        className="w-full px-3 py-2 rounded-lg border border-input bg-white/[0.02] text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                        value={data.remarks}
                        onChange={e => set({ remarks: e.target.value })}
                        placeholder="Any important notes about this client…"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* ── Step 8: Review & Create ─────────────────────────────────────────── */}
              {step === 8 && (
                <div className={SECTION}>
                  <h3 className="font-semibold text-white/80">✅ Review & Create</h3>
                  <p className="text-xs text-white/55 mb-4">Confirm the details below then click Create Client.</p>

                  <div className="space-y-3">
                    <ReviewRow label="Category" value={`${CLIENT_CATEGORY_ICONS[cat]} ${CLIENT_CATEGORY_LABELS[cat]}${data.client_sub_type ? ` (${data.client_sub_type})` : ''}`} />
                    <ReviewRow label="Name" value={data.client_name} />
                    {data.business_name && <ReviewRow label="Trading Name" value={data.business_name} />}
                    {data.ref && <ReviewRow label="Reference" value={data.ref} />}
                    <ReviewRow label="Status" value={data.status} />
                    {data.reg_no && <ReviewRow label="CH / Reg. Number" value={data.reg_no} />}
                    {data.email && <ReviewRow label="Email" value={data.email} />}
                    {data.phone && <ReviewRow label="Phone" value={data.phone} />}
                    {data.utr && <ReviewRow label="UTR" value={data.utr} />}
                    {data.vat_no && <ReviewRow label="VAT No." value={data.vat_no} />}
                    {data.ct_ref && <ReviewRow label="CT Ref" value={data.ct_ref} />}
                    {data.charity_number && <ReviewRow label="Charity No." value={data.charity_number} />}
                    {data.annual_fee && <ReviewRow label="Annual Fee" value={`£${data.annual_fee}`} />}
                    <ReviewRow label="Services" value={data.selectedServices.map(s => SERVICE_LABELS[s]).join(', ') || 'None selected'} />
                    <ReviewRow label="Risk Rating" value={data.risk_rating} />
                    {data.assigned_to && <ReviewRow label="Assigned To" value={data.assigned_to} />}
                    <div className="flex items-center gap-4 pt-1">
                      {data.engagement_letter && <span className="text-[10px] bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 rounded-full px-2 py-0.5 font-medium">✓ Engagement Letter</span>}
                      {data.signed_64_8 && <span className="text-[10px] bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 rounded-full px-2 py-0.5 font-medium">✓ 64-8 Signed</span>}
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex items-center justify-between px-8 py-6 border-t border-white/5 bg-white/[0.02] flex-shrink-0">
          <GlassButton
            type="button"
            onClick={step === 1 ? onCancel : goBack}
            variant="ghost"
            size="sm"
          >
            <ChevronLeft aria-hidden size={14} />
            {step === 1 ? 'Cancel' : 'Back'}
          </GlassButton>

          {step < TOTAL_STEPS ? (
            <GlassButton
              onClick={goNext}
              disabled={step === 2 && !data.client_name.trim()}
              variant="primary"
              size="sm"
            >
              Next <ChevronRight aria-hidden size={14} />
            </GlassButton>
          ) : (
            <GlassButton
              onClick={handleFinish}
              disabled={saving || !data.client_name.trim()}
              variant="primary"
              size="sm"
              className="!bg-emerald-500/20 !border-emerald-500/40 !text-emerald-400"
            >
              {saving ? (
                <span aria-hidden className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              ) : (
                <Check aria-hidden size={15} />
              )}
              Create Client
            </GlassButton>
          )}
        </div>
    </div>
  )
}

// ─── Review Row ───────────────────────────────────────────────────────────────
function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <span className="text-white/55 min-w-[120px] text-xs pt-0.5">{label}</span>
      <span className="font-medium text-white/80 text-xs flex-1">{value || '—'}</span>
    </div>
  )
}

// ─── Default frequency per service ───────────────────────────────────────────
function getDefaultFrequency(svc: ServiceType): string {
  const map: Partial<Record<ServiceType, string>> = {
    accounts_submission:   'annual',
    confirmation_statement:'annual',
    corporation_tax:       'annual',
    self_assessment:       'annual',
    partnership_tax_return:'annual',
    trust_tax_return:      'annual',
    charity_accounts:      'annual',
    dormant_accounts:      'annual',
    audit:                 'annual',
    vat_returns:           'quarterly',
    payroll:               'monthly',
    bookkeeping:           'monthly',
    company_formation:     'one_off',
    liquidation:           'one_off',
    advisory:              'ad_hoc',
    wealth_estate_planning:'ad_hoc',
  }
  return map[svc] ?? 'annual'
}
