import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Search, Building2, ExternalLink, Calendar, RefreshCw,
  CheckCircle, Info, ChevronRight, UserPlus, Users
} from 'lucide-react'
import { cn, formatDeadline } from '../../lib/utils'
import { useUiStore } from '../../stores/ui'
import { useAuthStore } from '../../stores/crm/auth'
import type { CHCompany, CHCompanyDetail, Client } from '@shared/types'
import { ClientOnboarding, type OnboardingPrefill } from './ClientOnboarding'

// Map CH company_type to our internal ClientCategory
import type { ClientCategory } from '@shared/types'
import { Modal } from '@renderer/components/ui/Modal'

function chTypeToCategory(chType?: string): ClientCategory {
  if (!chType) return 'company'
  const t = chType.toLowerCase()
  if (t.includes('llp') || t.includes('limited-liability-partnership')) return 'llp'
  if (t.includes('limited-partnership')) return 'limited_partnership'
  if (t.includes('industrial') || t.includes('charity') || t.includes('community-interest')) return 'non_profit'
  return 'company'  // all other CH types map to company
}

export function Companies(): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CHCompany[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedCompany, setSelectedCompany] = useState<CHCompanyDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [clients, setClients] = useState<Client[]>([])
  const [showSyncModal, setShowSyncModal] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [onboardingPrefill, setOnboardingPrefill] = useState<OnboardingPrefill | null>(null)
  const [bgSyncing, setBgSyncing] = useState(false)
  const [bgSyncResult, setBgSyncResult] = useState<string | null>(null)
  const [bgSyncFailed, setBgSyncFailed] = useState(false)
  // Checking every client company is for partners and managers.
  const role = useAuthStore((s) => s.user?.role)
  const canCheckAll = role === 'partner' || role === 'manager'
  const { navigateTo } = useUiStore()

  useEffect(() => {
    window.api.getClients().then(setClients)
  }, [])

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!query.trim()) return
    setLoading(true)
    setResults([])
    try {
      const res = await window.api.searchCompanies(query.trim())
      if (res.success && res.items) setResults(res.items)
    } finally {
      setLoading(false)
    }
  }

  const handleViewDetails = async (companyNumber: string) => {
    setLoadingDetail(true)
    try {
      const res = await window.api.getCompanyProfile(companyNumber)
      if (res.success && res.company) setSelectedCompany(res.company)
    } finally {
      setLoadingDetail(false)
    }
  }

  const handleSync = async (clientId: number) => {
    if (!selectedCompany) return
    setSyncing(true)
    try {
      const res = await window.api.syncClientFromCH(clientId, selectedCompany.company_number)
      if (res.success) {
        setShowSyncModal(false)
        setBgSyncFailed(false)
        setBgSyncResult('Synced successfully')
        setTimeout(() => setBgSyncResult(null), 3000)
      }
    } finally {
      setSyncing(false)
    }
  }

  const handleAddToClients = () => {
    if (!selectedCompany) return
    const prefill: OnboardingPrefill = {
      client_name: selectedCompany.title,
      reg_no: selectedCompany.company_number,
      client_category: chTypeToCategory(selectedCompany.company_type),
      inc_date: selectedCompany.date_of_creation,
      sic_code: selectedCompany.sic_codes?.[0]
    }
    setOnboardingPrefill(prefill)
    setShowOnboarding(true)
  }

  // Starts the Companies House check of every client company, in the background (the same check
  // that runs each day); what it finds appears under Activity.
  const handleBgSync = async () => {
    setBgSyncing(true)
    setBgSyncResult(null)
    try {
      const res = await window.api.pulse.syncCompaniesHouse()
      setBgSyncFailed(!res.ok || !res.data.started)
      if (!res.ok) setBgSyncResult(res.error)
      else if (res.data.started) setBgSyncResult(`Checking ${res.data.total} client compan${res.data.total === 1 ? 'y' : 'ies'} in the background. Changes appear under Activity.`)
      else setBgSyncResult(res.data.reason ?? 'Nothing to check.')
    } catch {
      setBgSyncFailed(true)
      setBgSyncResult('The check couldn’t start. Check the API key in Settings.')
    } finally {
      setBgSyncing(false)
      setTimeout(() => setBgSyncResult(null), 8000)
    }
  }

  return (
    <div className="flex h-full overflow-hidden bg-background">
      {/* Left: Search & Results */}
      <div className="w-[320px] flex-shrink-0 border-r border-border flex flex-col">
        {/* Search input */}
        <div className="p-4 border-b border-border space-y-3">
          <form onSubmit={handleSearch} className="relative">
            <Search aria-hidden size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search Companies House…"
              aria-label="Search Companies House by name or number"
              value={query}
              onChange={e => setQuery(e.target.value)}
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              autoFocus
            />
          </form>
          {/* Background sync */}
          {canCheckAll && (
            <button
              onClick={handleBgSync}
              disabled={bgSyncing}
              className="w-full flex items-center justify-center gap-2 h-8 rounded-lg border border-border hover:bg-accent text-xs text-muted-foreground transition-colors disabled:opacity-50"
            >
              <RefreshCw aria-hidden size={12} className={cn(bgSyncing && 'animate-spin')} />
              {bgSyncing ? 'Starting the check…' : 'Check all client companies now'}
            </button>
          )}
          {bgSyncResult && (
            <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              role={bgSyncFailed ? 'alert' : 'status'}
              className={cn('text-[10px] text-center font-medium', bgSyncFailed ? 'text-rose-400' : 'text-emerald-600')}>
              {bgSyncResult}
            </motion.p>
          )}
        </div>

        {/* Results list */}
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="p-8 flex justify-center">
              <RefreshCw aria-hidden size={20} className="text-muted-foreground animate-spin" />
            </div>
          ) : results.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <Building2 aria-hidden size={32} strokeWidth={1} className="mx-auto text-muted-foreground opacity-20" />
              <p className="text-sm text-muted-foreground italic">Search by company name or number</p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {results.map(c => (
                <button
                  key={c.company_number}
                  onClick={() => handleViewDetails(c.company_number)}
                  className={cn(
                    'w-full p-3.5 text-left hover:bg-accent/50 transition-colors group',
                    selectedCompany?.company_number === c.company_number && 'bg-accent'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">{c.title}</p>
                      <p className="text-xs font-mono text-muted-foreground">{c.company_number}</p>
                    </div>
                    <ChevronRight aria-hidden size={13} className="text-muted-foreground group-hover:text-foreground mt-0.5 flex-shrink-0" />
                  </div>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className={cn('text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase', {
                      'bg-emerald-500/10 text-emerald-600': c.company_status === 'active',
                      'bg-muted text-muted-foreground': c.company_status !== 'active'
                    })}>
                      {c.company_status}
                    </span>
                    {c.address?.locality && (
                      <span className="text-[10px] text-muted-foreground truncate">{c.address.locality}</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Company detail */}
      <div className="flex-1 overflow-y-auto bg-accent/5">
        {!selectedCompany && !loadingDetail ? (
          <div className="h-full flex flex-col items-center justify-center p-12 text-center text-muted-foreground">
            <Building2 aria-hidden size={48} strokeWidth={1} className="mb-4 opacity-20" />
            <h2 className="text-lg font-medium text-white/75">No company chosen yet</h2>
            <p className="text-sm max-w-xs mt-2">Search for a company and choose it to see its details from Companies House. Then add it as a client, or use it to update a client you already have.</p>
          </div>
        ) : loadingDetail ? (
          <div className="h-full flex items-center justify-center">
            <RefreshCw aria-hidden size={24} className="text-primary animate-spin" />
          </div>
        ) : selectedCompany ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
            className="p-8 max-w-4xl mx-auto space-y-6 pb-20"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <h2 className="text-2xl font-bold text-foreground truncate">{selectedCompany.title}</h2>
                <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
                  <span className="font-mono font-bold">{selectedCompany.company_number}</span>
                  <span>·</span>
                  <span>Inc. {formatDeadline(selectedCompany.date_of_creation)}</span>
                  {selectedCompany.company_status && (
                    <>
                      <span>·</span>
                      <span className={cn('px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase', {
                        'bg-emerald-500/10 text-emerald-600': selectedCompany.company_status === 'active',
                        'bg-muted text-muted-foreground': selectedCompany.company_status !== 'active'
                      })}>
                        {selectedCompany.company_status}
                      </span>
                    </>
                  )}
                </div>
              </div>
              {/* Action buttons */}
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  onClick={() => setShowSyncModal(true)}
                  className="h-9 px-3 rounded-lg border border-border hover:bg-accent flex items-center gap-2 text-sm transition-all"
                >
                  <RefreshCw aria-hidden size={14} /> Sync to Client
                </button>
                <button
                  onClick={handleAddToClients}
                  className="h-9 px-4 rounded-lg bg-primary text-primary-foreground font-medium flex items-center gap-2 text-sm hover:opacity-90 transition-all shadow-sm"
                >
                  <UserPlus aria-hidden size={15} /> Add to Clients
                </button>
              </div>
            </div>

            {/* Info cards */}
            <div className="grid grid-cols-3 gap-4">
              <InfoCard title="Status" value={selectedCompany.company_status} sub="Official status" icon={<CheckCircle aria-hidden size={15} />} />
              <InfoCard title="Type" value={selectedCompany.company_type?.replace(/-/g, ' ')} sub="Company type" icon={<Info aria-hidden size={15} />} />
              <InfoCard title="SIC Code" value={selectedCompany.sic_codes?.[0] || 'None'} sub="Nature of business" icon={<Building2 aria-hidden size={15} />} />
            </div>

            {/* Filing deadlines */}
            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
              <div className="px-5 py-3.5 border-b border-border bg-muted/30 flex items-center gap-2">
                <Calendar aria-hidden size={14} className="text-primary" />
                <h3 className="text-sm font-semibold">Filing Deadlines</h3>
              </div>
              <div className="grid grid-cols-2 divide-x divide-border">
                <div className="p-5 space-y-1">
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Accounts Due</p>
                  <p className="text-xl font-bold">{formatDeadline(selectedCompany.accounts?.next_due)}</p>
                  <p className="text-xs text-muted-foreground">Made up to {formatDeadline(selectedCompany.accounts?.next_made_up_to)}</p>
                  {selectedCompany.accounts?.last_accounts?.made_up_to && (
                    <p className="text-xs text-muted-foreground">Last: {formatDeadline(selectedCompany.accounts.last_accounts.made_up_to)}</p>
                  )}
                </div>
                <div className="p-5 space-y-1">
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Confirmation Statement</p>
                  <p className="text-xl font-bold">{formatDeadline(selectedCompany.confirmation_statement?.next_due)}</p>
                  <p className="text-xs text-muted-foreground">Made up to {formatDeadline(selectedCompany.confirmation_statement?.next_made_up_to)}</p>
                  {selectedCompany.confirmation_statement?.last_made_up_to && (
                    <p className="text-xs text-muted-foreground">Last: {formatDeadline(selectedCompany.confirmation_statement.last_made_up_to)}</p>
                  )}
                </div>
              </div>
            </div>

            {/* Officers */}
            {selectedCompany.officers && selectedCompany.officers.length > 0 && (
              <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
                <div className="px-5 py-3.5 border-b border-border bg-muted/30">
                  <h3 className="text-sm font-semibold">Officers ({selectedCompany.officers.length})</h3>
                </div>
                <div className="divide-y divide-border">
                  {selectedCompany.officers.slice(0, 6).map((o, i) => (
                    <div key={i} className="px-5 py-3 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium">{o.name}</p>
                        <p className="text-xs text-muted-foreground capitalize">{o.role?.replace(/-/g, ' ')}</p>
                      </div>
                      <div className="text-right text-xs text-muted-foreground">
                        {o.resigned_on ? (
                          <span className="text-red-500">Resigned {formatDeadline(o.resigned_on)}</span>
                        ) : (
                          <span className="text-emerald-600">Active since {formatDeadline(o.appointed_on)}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Address */}
            <div className="bg-card border border-border rounded-xl p-5 shadow-sm">
              <h3 className="text-sm font-semibold mb-2">Registered Office</h3>
              <p className="text-sm text-foreground/80 leading-relaxed">
                {[
                  selectedCompany.registered_office_address.address_line_1,
                  selectedCompany.registered_office_address.address_line_2,
                  selectedCompany.registered_office_address.locality,
                  selectedCompany.registered_office_address.postal_code,
                  selectedCompany.registered_office_address.country
                ].filter(Boolean).join(', ')}
              </p>
              <a
                href={`https://find-and-update.company-information.service.gov.uk/company/${selectedCompany.company_number}`}
                target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline mt-3"
              >
                View on Companies House <ExternalLink aria-hidden size={11} />
              </a>
            </div>
          </motion.div>
        ) : null}
      </div>

      {/* Sync to existing client modal */}
      <Modal open={showSyncModal} onClose={syncing ? undefined : () => setShowSyncModal(false)} labelledBy="ch-sync-title" describedBy="ch-sync-description">
              <div className="flex items-center gap-2 mb-1">
                <Users aria-hidden size={18} className="text-primary" />
                <h2 id="ch-sync-title" className="text-base font-bold">Update a client from Companies House</h2>
              </div>
              <p id="ch-sync-description" className="text-xs text-muted-foreground mb-5">Choose the client this company is. Their accounts and confirmation statement dates and the company status are copied from Companies House.</p>
              <div className="max-h-64 overflow-y-auto space-y-1 mb-5 pr-1">
                {clients.length === 0 && <p className="text-xs text-muted-foreground">There are no clients yet.</p>}
                {clients.map(client => (
                  <button
                    type="button"
                    key={client.id}
                    onClick={() => handleSync(client.id)}
                    disabled={syncing}
                    className="w-full flex items-center justify-between p-3 rounded-lg border border-transparent hover:border-border hover:bg-accent transition-all text-left group"
                  >
                    <div>
                      <p className="text-sm font-medium">{client.client_name}</p>
                      <p className="text-xs text-muted-foreground">{client.ref || 'No client code'} · {client.reg_no || 'No company number'}</p>
                    </div>
                    {syncing
                      ? <RefreshCw aria-hidden size={13} className="animate-spin text-muted-foreground" />
                      : <ChevronRight aria-hidden size={13} className="text-muted-foreground group-hover:text-foreground" />
                    }
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setShowSyncModal(false)} disabled={syncing}
                className="w-full h-9 rounded-lg border border-input text-sm hover:bg-accent disabled:opacity-50">Cancel</button>
      </Modal>

      {/* Add to Clients onboarding wizard */}
      <AnimatePresence>
        {showOnboarding && onboardingPrefill && (
          <ClientOnboarding
            prefill={onboardingPrefill}
            onComplete={(created) => {
              setShowOnboarding(false)
              setOnboardingPrefill(null)
              window.api.getClients().then(setClients)
              // Navigate to Clients screen to see the new client
              navigateTo('clients')
            }}
            onCancel={() => {
              setShowOnboarding(false)
              setOnboardingPrefill(null)
            }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

function InfoCard({ title, value, sub, icon }: { title: string; value?: string; sub: string; icon: React.ReactNode }) {
  return (
    <div className="bg-card border border-border p-4 rounded-xl shadow-sm flex items-start gap-3">
      <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center text-primary flex-shrink-0">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">{title}</p>
        <p className="text-base font-bold text-foreground truncate capitalize">{value || '—'}</p>
        <p className="text-[10px] text-muted-foreground">{sub}</p>
      </div>
    </div>
  )
}
