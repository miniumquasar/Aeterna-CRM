import { useEffect, useMemo, useState, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Plus,
  Search,
  FileDown,
  Trash2,
  Edit2,
  Building2,
  UserPlus,
  X,
  Calendar,
  Phone,
  Mail,
  FileText,
  ChevronRight,
  Eye,
  EyeOff,
  ClipboardPaste,
  CheckCircle,
  AlertCircle,
  FolderOpen
} from 'lucide-react'
import { GlassBadge, GlassButton, GlassCard } from '@aether/index'
import { cn, formatDeadline } from '../../lib/utils'
import { useUiStore } from '../../stores/ui'
import { useDataStore } from '../../stores/crm/data'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { AssignableUser, Client, ClientCategory, Payment, PaymentReceipt } from '@shared/types'
import { CLIENT_CATEGORY_ICONS, CLIENT_CATEGORY_LABELS } from '@shared/types'
import { formatPence, parsePounds, penceToPounds } from '@shared/money'
import { useAuthStore } from '../../stores/crm/auth'
import { ClientOnboarding } from './ClientOnboarding'
import { ClientEditModal } from '../../components/clients/ClientEditModal'
import { ClientQuickAddModal } from '../../components/clients/ClientQuickAddModal'
import { DocumentManager } from '../../components/clients/DocumentManager'
import { ClientTimeline } from '../../components/clients/ClientTimeline'
import { ComplianceChecklist } from '../../components/clients/ComplianceChecklist'
import { EmailTemplates } from '../../components/clients/EmailTemplates'
import { OnboardingGapsPanel } from '../../components/clients/OnboardingGapsPanel'
import type { ClientAR } from '@shared/types'
import { useLicence } from '@renderer/hooks/useLicence'
import { openClient } from '@renderer/lib/open-client'
import { useClientListTarget } from './data/target'
import { csvText, downloadText, firmForFileName } from '@renderer/lib/csv'
import { BulkAssignBar } from '../../components/clients/BulkAssignBar'
import { ServicesEditor } from '../../components/clients/ServicesEditor'
import { MembersEditor } from '../../components/clients/MembersEditor'
import { assignmentSummary } from '../../components/clients/assignment-text'
import { confirmAction, showNotice } from '@renderer/components/ui/Confirm'
import { Modal } from '@renderer/components/ui/Modal'
import { parsePastedCells } from '@renderer/lib/paste-cells'
import { useClientStatuses } from '@renderer/components/forms/client-status'
import { dayText } from '@renderer/lib/dates'
import { CLIENT_VIEW_LABELS, inClientView, isNoLongerClient, noLongerLabel, type ClientView } from '@shared/client-status'

const pluralClients = (n: number): string => `${n.toLocaleString('en-GB')} client${n === 1 ? '' : 's'}`
const pluralRows = (n: number, noun = 'row'): string => `${n.toLocaleString('en-GB')} ${noun}${n === 1 ? '' : 's'}`

/** The file name says whose licence produced the export ("clients_Made-Up-Ltd_2026-10-12.csv"). */
function exportToCSV(clients: Client[], licensedTo: string | null | undefined): void {
  const fields: (keyof Client)[] = [
    'ref', 'client_name', 'business_name', 'client_category', 'status',
    'contact_name', 'email', 'phone', 'director',
    'reg_no', 'inc_date', 'year_end_month',
    'utr', 'vat_no', 'paye_ref', 'ct_ref',
    'accounts_due', 'ct_next_due', 'vat_due', 'conf_stmt_due',
    'annual_fee_pence', 'payment_status', 'services',
    'risk_rating', 'assigned_to', 'remarks'
  ]
  // Money is held in pence; the spreadsheet gets pounds (annual_fee = 1250.00).
  const header = fields.map(f => (f === 'annual_fee_pence' ? 'annual_fee' : f))
  const rows = clients.map(c => fields.map(f => (f === 'annual_fee_pence' && c[f] != null ? penceToPounds(c[f] as number) : c[f])))
  downloadText(`clients_${firmForFileName(licensedTo)}_${localToday()}.csv`, csvText(header, rows))
}

type QuickFilter = 'All' | 'Active' | 'Onboarding' | 'Late-Paying' | 'VIP' | 'Dormant'
const QUICK_FILTER_LABELS: Record<QuickFilter, string> = {
  All: 'All',
  Active: 'Active',
  Onboarding: 'Prospects',
  'Late-Paying': 'Owing money',
  VIP: 'Top fees',
  Dormant: 'Dormant'
}
const QUICK_FILTER_HINTS: Record<QuickFilter, string> = {
  All: 'Every client in the list chosen above',
  Active: 'Clients whose status is Active',
  Onboarding: 'Prospects, and clients still being taken on',
  'Late-Paying': 'Clients with an invoice past its due date',
  VIP: 'Clients paying £2,000 a year or more',
  Dormant: 'Clients marked dormant'
}
type SortField = 'client_name' | 'status' | 'accounts_due' | 'ct_next_due' | 'outstanding'

const CLIENT_VIEWS: readonly ClientView[] = ['current', 'no_longer', 'all']
const CLIENT_VIEW_HINTS: Record<ClientView, string> = {
  current: 'The clients the practice acts for now',
  no_longer: 'Former clients, ceased and dissolved: kept in full, left out of everyday work',
  all: 'Every client on file'
}

/** What the search box looks through: name, client code, email, company number, trading name and other names. */
const searchableText = (c: Client): string =>
  [c.client_name, c.ref, c.email, c.reg_no, c.reg_no?.replace(/\s+/g, ''), c.business_name, c.other_names]
    .filter((v): v is string => typeof v === 'string' && v !== '')
    .join('\n')
    .toLowerCase()
/** £2,000 a year and more, in whole pence. */
const VIP_THRESHOLD_PENCE = 200_000

export function Clients(): React.JSX.Element {
  const { clients, arMap, overdueClientRefs, fetchClients, clientsLoaded } = useDataStore()
  const loading = !clientsLoaded

  const [searchQuery, setSearchQuery] = useState(
    () => sessionStorage.getItem('crm:clients:search') ?? ''
  )
  const [statusFilter, setStatusFilter] = useState('All')
  // The practice's statuses, and any older ones still on a client, so every client can be found by its status.
  const statusList = useClientStatuses()
  const statusOptions = useMemo(() => {
    const known = new Set(statusList.map((s) => s.value.toLowerCase()))
    const older = [...new Set(clients.map((c) => c.status?.trim()).filter((v): v is string => !!v && !known.has(v.toLowerCase())))].sort()
    return [...statusList, ...older.map((v) => ({ value: v, label: `${v} (older status)` }))]
  }, [statusList, clients])
  const [categoryFilter, setCategoryFilter] = useState<ClientCategory | 'all'>('all')
  // Current clients to start with; no-longer clients are kept, and shown when asked for.
  const [view, setView] = useState<ClientView>(() => {
    const saved = sessionStorage.getItem('crm:clients:view')
    return CLIENT_VIEWS.includes(saved as ClientView) ? (saved as ClientView) : 'current'
  })
  const [quickFilter, setQuickFilter] = useState<QuickFilter>(
    () => (sessionStorage.getItem('crm:clients:quickFilter') as QuickFilter) ?? 'All'
  )
  const [sortField, setSortField] = useState<SortField>(
    () => (sessionStorage.getItem('crm:clients:sortField') as SortField) ?? 'client_name'
  )
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(
    () => (sessionStorage.getItem('crm:clients:sortDir') as 'asc' | 'desc') ?? 'asc'
  )
  const [showAddModal, setShowAddModal] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [selectedClient, setSelectedClient] = useState<Client | null>(null)
  const [editingClient, setEditingClient] = useState<Client | null>(null)
  const { hidePrivateData, togglePrivateData } = useUiStore()
  // Exports name the licensed firm.
  const { status: licence } = useLicence()
  // Deleting and assigning clients are for partners and managers (the main process refuses anyone else).
  const me = useAuthStore((s) => s.user)
  const canDeleteClients = me?.role === 'partner' || me?.role === 'manager'
  const canAssign = canDeleteClients
  // Whose clients to list: 'all', 'me', 'nobody' or 'p:<name>'. Staff only ever have their own.
  const [whose, setWhose] = useState(() => sessionStorage.getItem('crm:clients:whose') ?? 'all')
  // Clients ticked for assigning, by client code (a client with no code can't be assigned).
  const [ticked, setTicked] = useState<Set<string>>(() => new Set())
  const [assignNote, setAssignNote] = useState<string | null>(null)

  // Persist filter/sort preferences
  useEffect(() => { sessionStorage.setItem('crm:clients:search',      searchQuery) }, [searchQuery])
  useEffect(() => { sessionStorage.setItem('crm:clients:quickFilter', quickFilter) }, [quickFilter])
  useEffect(() => { sessionStorage.setItem('crm:clients:sortField',   sortField)   }, [sortField])
  useEffect(() => { sessionStorage.setItem('crm:clients:sortDir',     sortDir)     }, [sortDir])
  useEffect(() => { sessionStorage.setItem('crm:clients:whose',       whose)       }, [whose])
  useEffect(() => { sessionStorage.setItem('crm:clients:view',        view)        }, [view])

  useEffect(() => { fetchClients() }, [fetchClients])

  // Arriving from elsewhere (Home, Go to…): select a client, or start a new one.
  const target = useClientListTarget()
  useEffect(() => {
    if (target.newClient) {
      setShowOnboarding(true)
      target.startNewClient(false)
    }
  }, [target])
  useEffect(() => {
    if (target.clientId === null || !clientsLoaded) return
    const c = clients.find((x) => x.id === target.clientId)
    if (c) {
      setSelectedClient(c)
      // A client opened from Go to… is shown in the list, whichever list it is in.
      setView((v) => (inClientView(c, v) ? v : 'all'))
    }
    target.select(null)
  }, [target, clients, clientsLoaded])

  const loadClients = async () => {
    await fetchClients(true)
  }

  const handleDeleteClient = async (id: number) => {
    const ok = await confirmAction({
      title: 'Delete this client?',
      body: 'Their contacts, deadlines and other registers are deleted with them. A client with invoices, receipts, HMRC submissions, AML checks or documents can’t be deleted: the practice must keep those.',
      confirm: 'Delete client',
      tone: 'danger'
    })
    if (ok) {
      const res = await window.api.deleteClient(id)
      if (res.success) {
        loadClients()
        if (selectedClient?.id === id) setSelectedClient(null)
      } else {
        await showNotice({ title: 'The client couldn’t be deleted', body: res.error || 'Try again in a moment.' })
      }
    }
  }

  const handleUpdateClient = async (updated: Client) => {
    const res = await window.api.updateClient(updated.id, updated)
    if (res.success) {
      setEditingClient(null)
      loadClients()
      if (selectedClient?.id === updated.id) setSelectedClient(updated)
    } else {
      await showNotice({ title: 'The client couldn’t be saved', body: res.error || 'Try again in a moment.' })
    }
  }

  const handleQuickAdd = async (data: Partial<Client>) => {
    const res = await window.api.createClient(data)
    if (res.success) {
      setShowAddModal(false)
      loadClients()
    } else {
      await showNotice({ title: 'The client couldn’t be added', body: res.error || 'Try again in a moment.' })
    }
  }

  const q = searchQuery.trim().toLowerCase()
  const matching = clients
    .filter((c: Client) => {
      const matchSearch = !q || searchableText(c).includes(q)
      const matchStatus = statusFilter === 'All' || c.status === statusFilter
      const matchCategory = categoryFilter === 'all' || c.client_category === categoryFilter
      const matchWhose =
        !canAssign || whose === 'all' ? true :
        whose === 'nobody' ? !(c.assigned_to ?? '').trim() :
        sameName(c.assigned_to, whose === 'me' ? (me?.name ?? '') : whose.slice(2))
      const matchQuick =
        quickFilter === 'All' ? true :
        quickFilter === 'Active' ? c.status === 'Active' :
        quickFilter === 'Onboarding' ? (c.status === 'Prospect' || c.status === 'Onboarding') :
        quickFilter === 'Late-Paying' ? (c.ref ? overdueClientRefs.has(c.ref) : false) :
        quickFilter === 'VIP' ? ((c.annual_fee_pence ?? 0) >= VIP_THRESHOLD_PENCE) :
        quickFilter === 'Dormant' ? (c.status === 'Dormant' || c.dormant === 1) :
        true
      return matchSearch && matchStatus && matchCategory && matchQuick && matchWhose
    })
  // A status chosen in the list is shown whichever view is chosen: picking "Ceased" shows ceased clients.
  const viewApplies = statusFilter === 'All'
  const filteredClients = matching
    .filter((c) => !viewApplies || inClientView(c, view))
    .sort((a: Client, b: Client) => {
      const dir = sortDir === 'asc' ? 1 : -1
      if (sortField === 'client_name') return dir * a.client_name.localeCompare(b.client_name)
      if (sortField === 'status') return dir * ((a.status ?? '').localeCompare(b.status ?? ''))
      if (sortField === 'accounts_due') return dir * ((a.accounts_due ?? '9999').localeCompare(b.accounts_due ?? '9999'))
      if (sortField === 'ct_next_due')  return dir * ((a.ct_next_due ?? '9999').localeCompare(b.ct_next_due ?? '9999'))
      if (sortField === 'outstanding')  {
        const aO = a.ref ? (arMap.get(a.ref) ?? 0) : 0
        const bO = b.ref ? (arMap.get(b.ref) ?? 0) : 0
        return dir * (aO - bO)
      }
      return 0
    })

  // The search covers every client: say when it matches some in the other list.
  const elsewhere = viewApplies && view !== 'all' && q ? matching.length - filteredClients.length : 0
  const viewCounts = useMemo(() => {
    const noLonger = clients.filter((c) => isNoLongerClient(c)).length
    return { current: clients.length - noLonger, no_longer: noLonger, all: clients.length } satisfies Record<ClientView, number>
  }, [clients])

  // Everyone clients are with, for "Looked after by".
  const people = [...new Map(clients.filter((c) => (c.assigned_to ?? '').trim()).map((c) => [c.assigned_to!.trim().toLowerCase(), c.assigned_to!.trim()])).values()]
    .sort((a, b) => a.localeCompare(b, 'en-GB'))
  const tickable = filteredClients.filter((c) => c.ref)
  const tickedShown = tickable.filter((c) => ticked.has(c.ref!)).length
  const allTicked = tickable.length > 0 && tickedShown === tickable.length
  const tickAll = (on: boolean): void => {
    setTicked((prev) => {
      const next = new Set(prev)
      for (const c of tickable) {
        if (on) next.add(c.ref!)
        else next.delete(c.ref!)
      }
      return next
    })
  }
  const tick = (ref: string, on: boolean): void => {
    setTicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(ref)
      else next.delete(ref)
      return next
    })
  }
  const columns = 8 + (canAssign ? 2 : 0)

  // Counts per category for tabs
  const parentRef = useRef<HTMLDivElement>(null)
  
  const virtualizer = useVirtualizer({
    count: filteredClients.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 56, // Row height estimate
    overscan: 15,
  })

  const virtualItems = virtualizer.getVirtualItems()
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0
  const paddingBottom = virtualItems.length > 0 ? virtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end : 0

  if (loading && clients.length === 0) return (
    <div className="flex items-center justify-center h-full">
      <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  )

  return (
    <div className="flex h-full overflow-hidden bg-void p-6 gap-6">
      {/* Main list pane */}
      <div className={cn('flex flex-col h-full overflow-hidden transition-all duration-300', selectedClient ? 'flex-1 min-w-0' : 'w-full')}>
        <GlassCard glow="aether" className="flex flex-col h-full overflow-hidden">
          {/* Header */}
          <div className="p-6 border-b border-white/5 space-y-5 flex-shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div role="group" aria-label="Which clients to list" className="flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-white/[0.02] p-1" data-testid="clients-view">
                {CLIENT_VIEWS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={view === v}
                    title={CLIENT_VIEW_HINTS[v]}
                    onClick={() => setView(v)}
                    data-testid={`clients-view-${v}`}
                    className={cn(
                      'h-8 rounded-lg px-3 text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-aether',
                      view === v ? 'bg-white/10 text-white' : 'text-white/65 hover:text-white/90'
                    )}
                  >
                    {CLIENT_VIEW_LABELS[v]}
                    <span className={cn('ml-2 tabular-nums', view === v ? 'text-white/80' : 'text-white/60')}>{viewCounts[v].toLocaleString('en-GB')}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <GlassButton
                  variant="ghost"
                  size="sm"
                  onClick={togglePrivateData}
                  aria-label={hidePrivateData ? 'Show private details' : 'Hide private details'}
                  title={hidePrivateData ? 'Show private details' : 'Hide private details (UTR, fees, NINO)'}
                  className={hidePrivateData ? 'text-divine border-divine/20 bg-divine/5' : ''}
                >
                  {hidePrivateData ? <EyeOff aria-hidden size={14} /> : <Eye aria-hidden size={14} />}
                </GlassButton>
                
                <div className="h-4 w-px bg-white/5 mx-1" />

                <GlassButton variant="secondary" size="sm" onClick={() => setShowImport(true)}>
                  <ClipboardPaste aria-hidden size={14} className="mr-2" /> Import
                </GlassButton>
                <GlassButton variant="secondary" size="sm" onClick={() => exportToCSV(filteredClients, licence?.licensedTo)}>
                  <FileDown aria-hidden size={14} className="mr-2" /> Export
                </GlassButton>
                
                <GlassButton variant="secondary" size="sm" onClick={() => setShowAddModal(true)}>
                  <Plus aria-hidden size={14} className="mr-2" /> Quick Add
                </GlassButton>
                
                <GlassButton variant="primary" size="sm" onClick={() => setShowOnboarding(true)} data-testid="clients-new">
                  <UserPlus aria-hidden size={14} className="mr-2" /> New client
                </GlassButton>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="relative flex-1 group">
                <Search aria-hidden size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40 group-focus-within:text-aether transition-colors" />
                <input
                  type="text" 
                  placeholder="Search by name, client code, trading or other name, email or company number"
                  aria-label="Search clients"
                  value={searchQuery} 
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full h-10 pl-10 pr-4 rounded-xl border border-white/5 bg-white/[0.02] text-xs text-white/80 focus:outline-none focus:border-aether/40 transition-colors"
                />
              </div>
              <select
                value={statusFilter} 
                onChange={e => setStatusFilter(e.target.value)}
                aria-label="Status"
                className="h-10 px-4 rounded-xl border border-white/10 bg-white/[0.02] text-xs text-white/75 focus:outline-none focus:border-aether/40 transition-colors"
                data-testid="clients-status-filter"
              >
                <option value="All">All statuses</option>
                {statusOptions.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
              {canAssign && (
                <select
                  value={whose}
                  onChange={e => setWhose(e.target.value)}
                  aria-label="Looked after by"
                  data-testid="clients-whose"
                  className="h-10 px-4 rounded-xl border border-white/5 bg-white/[0.02] text-xs text-white/60 focus:outline-none focus:border-aether/40 transition-colors"
                >
                  <option value="all">Looked after by anyone</option>
                  {me && <option value="me">My clients ({me.name})</option>}
                  <option value="nobody">Nobody yet</option>
                  {people.filter(p => !me || !sameName(p, me.name)).map(p => <option key={p} value={`p:${p}`}>{p}</option>)}
                  {whose.startsWith('p:') && !people.some(p => sameName(p, whose.slice(2))) && <option value={whose}>{whose.slice(2)}</option>}
                </select>
              )}
            </div>

            {/* Quick-filter pills */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
              {(['All', 'Active', 'Onboarding', 'Late-Paying', 'VIP', 'Dormant'] as QuickFilter[]).map(f => (
                <button
                  type="button"
                  key={f}
                  onClick={() => setQuickFilter(f)}
                  aria-pressed={quickFilter === f}
                  title={QUICK_FILTER_HINTS[f]}
                  className={cn(
                    'flex-shrink-0 h-8 px-4 rounded-full text-[10px] font-medium tracking-wider uppercase transition-all duration-300 border',
                    quickFilter === f
                      ? 'bg-aether border-aether text-black shadow-[0_0_15px_rgba(0,186,186,0.2)]'
                      : 'border-white/5 hover:border-white/20 bg-white/[0.02] text-white/60 hover:text-white/75'
                  )}
                >
                  {QUICK_FILTER_LABELS[f]}
                  {f === 'VIP' && <span aria-hidden className="ml-1 text-amber-400">★</span>}
                  {f === 'Late-Paying' && <span aria-hidden className="ml-1 text-danger">!</span>}
                </button>
              ))}
            </div>
            {elsewhere > 0 && (
              <p className="flex flex-wrap items-center gap-2 text-xs text-white/70" role="status" data-testid="clients-elsewhere">
                {elsewhere.toLocaleString('en-GB')} more {elsewhere === 1 ? 'client matches' : 'clients match'} among {view === 'current' ? 'clients the practice no longer acts for' : 'current clients'}.
                <button type="button" className="rounded-lg border border-white/15 px-2.5 py-1 text-white/85 hover:border-aether/40 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-aether" onClick={() => setView('all')}>
                  Show everyone
                </button>
              </p>
            )}
          </div>

          {/* Hide mode banner */}
          {hidePrivateData && (
            <motion.div 
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              className="px-6 py-2 bg-divine/5 border-b border-divine/10 flex items-center gap-3"
            >
              <EyeOff aria-hidden size={12} className="text-divine" />
              <p className="text-[10px] text-divine/80 uppercase tracking-widest font-light">
                Private details hidden (UTR, fees, NINO)
              </p>
              <button onClick={togglePrivateData} className="ml-auto text-[10px] text-divine hover:underline tracking-widest uppercase">Reveal</button>
            </motion.div>
          )}

        {canAssign && assignNote && (
          <div role="status" className="flex items-start gap-3 border-b border-emerald-400/20 bg-emerald-500/[0.06] px-6 py-2 text-xs text-emerald-100/90" data-testid="assign-note">
            <span className="flex-1">{assignNote}</span>
            <button type="button" onClick={() => setAssignNote(null)} className="underline-offset-2 opacity-70 hover:underline hover:opacity-100">Dismiss</button>
          </div>
        )}
        {canAssign && ticked.size > 0 && (
          <BulkAssignBar
            refs={[...ticked]}
            hidden={ticked.size - tickedShown}
            onClear={() => setTicked(new Set())}
            onDone={(message) => {
              setAssignNote(message)
              setTicked(new Set())
              loadClients()
              setSelectedClient(null)
            }}
          />
        )}

        {/* Table */}
        <div ref={parentRef} className="flex-1 overflow-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-background border-b border-border z-10">
              <tr>
                {canAssign && (
                  <th className="w-10 pl-6 py-2.5">
                    <TickAll checked={allTicked} some={tickedShown > 0} disabled={tickable.length === 0} onChange={tickAll} />
                  </th>
                )}
                <SortTh field="client_name" label="Client" sortField={sortField} sortDir={sortDir} onSort={(f) => { if (f === sortField) setSortDir(d => d === 'asc' ? 'desc' : 'asc'); else { setSortField(f); setSortDir('asc') } }} />
                <th className="px-4 py-2.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Ref</th>
                <th className="px-4 py-2.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider hidden 2xl:table-cell">Type</th>
                <SortTh field="status" label="Status" sortField={sortField} sortDir={sortDir} onSort={(f) => { if (f === sortField) setSortDir(d => d === 'asc' ? 'desc' : 'asc'); else { setSortField(f); setSortDir('asc') } }} />
                {canAssign && <th className="px-4 py-2.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">With</th>}
                <SortTh field="accounts_due" label="Accounts Due" sortField={sortField} sortDir={sortDir} onSort={(f) => { if (f === sortField) setSortDir(d => d === 'asc' ? 'desc' : 'asc'); else { setSortField(f); setSortDir('asc') } }} className="hidden xl:table-cell" />
                <SortTh field="ct_next_due" label="CT Due" sortField={sortField} sortDir={sortDir} onSort={(f) => { if (f === sortField) setSortDir(d => d === 'asc' ? 'desc' : 'asc'); else { setSortField(f); setSortDir('asc') } }} className="hidden xl:table-cell" />
                <SortTh field="outstanding" label="AR £" sortField={sortField} sortDir={sortDir} onSort={(f) => { if (f === sortField) setSortDir(d => d === 'asc' ? 'desc' : 'asc'); else { setSortField(f); setSortDir('asc') } }} className="hidden xl:table-cell" />
                <th className="px-4 py-2.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {paddingTop > 0 && <tr><td colSpan={columns} style={{ height: paddingTop }} /></tr>}
              {virtualItems.map(vRow => {
                const client = filteredClients[vRow.index]
                return (
                  <tr
                    key={client.id}
                    data-index={vRow.index}
                    ref={virtualizer.measureElement}
                    // A click anywhere on the row shows the details, as the name's own button does from the keyboard.
                    onClick={e => { if (!(e.target as HTMLElement).closest('button, a, input, select, label')) setSelectedClient(client) }}
                    className={cn(
                      'hover:bg-white/[0.03] group transition-all duration-300 cursor-pointer border-l-2',
                      selectedClient?.id === client.id ? 'bg-white/[0.05] border-aether' : 'border-transparent'
                    )}
                  >
                  {canAssign && (
                    <td className="w-10 pl-6 py-4">
                      <input
                        type="checkbox"
                        checked={!!client.ref && ticked.has(client.ref)}
                        disabled={!client.ref}
                        onChange={e => client.ref && tick(client.ref, e.target.checked)}
                        aria-label={client.ref ? `Tick ${client.client_name}` : `${client.client_name} has no client code, so it can’t be assigned from here`}
                        className="h-3.5 w-3.5 accent-[#00baba]"
                        data-testid={`tick-${client.ref ?? client.id}`}
                      />
                    </td>
                  )}
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-4">
                      <div className="w-9 h-9 rounded-xl bg-white/[0.03] border border-white/5 flex items-center justify-center text-lg text-white/60 flex-shrink-0 group-hover:bg-aether/10 group-hover:text-aether group-hover:border-aether/20 transition-all">
                        {CLIENT_CATEGORY_ICONS[client.client_category] || <Building2 aria-hidden size={14} />}
                      </div>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setSelectedClient(client)}
                          aria-expanded={selectedClient?.id === client.id}
                          aria-controls="client-details"
                          className="block max-w-full truncate rounded text-left text-sm font-medium text-white/90 group-hover:text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-aether"
                          data-testid={`client-row-${client.ref ?? client.id}`}
                        >
                          {client.client_name}
                        </button>
                        <p className="text-[10px] text-white/55 uppercase tracking-widest truncate font-light">
                          {client.business_name || client.email || '—'}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-xs text-white/60 font-mono tracking-tighter">{client.ref || '—'}</td>
                  <td className="px-6 py-4 text-xs text-white/60 hidden 2xl:table-cell uppercase tracking-wider font-light">
                    {CLIENT_CATEGORY_LABELS[client.client_category]}
                  </td>
                  <td className="px-6 py-4">
                     {noLongerLabel(client) ? (
                       <span title={noLongerLabel(client) === client.status?.trim() ? 'No longer a client: kept on file, left out of everyday work' : 'Companies House lists the company as dissolved'}>
                         <GlassBadge tone="muted">{noLongerLabel(client)}</GlassBadge>
                       </span>
                     ) : (
                       <GlassBadge tone={client.status === 'Active' ? 'aether' : client.status === 'Onboarding' ? 'divine' : 'muted'}>
                          {client.status || 'Active'}
                       </GlassBadge>
                     )}
                  </td>
                  {canAssign && (
                    <td className="px-4 py-4 text-xs text-white/55 hidden lg:table-cell" data-testid="client-with">
                      {client.assigned_to?.trim() || <span className="text-white/55">Nobody</span>}
                    </td>
                  )}
                  <td className="px-6 py-4 hidden xl:table-cell">
                    {client.accounts_due ? (
                      <DeadlineBadge date={client.accounts_due} quiet={isNoLongerClient(client)} />
                    ) : <span className="text-white/55">—</span>}
                  </td>
                  <td className="px-6 py-4 hidden xl:table-cell">
                    {client.ct_next_due ? (
                      <DeadlineBadge date={client.ct_next_due} quiet={isNoLongerClient(client)} />
                    ) : <span className="text-white/55">—</span>}
                  </td>
                  <td className="px-6 py-4 hidden xl:table-cell">
                    {client.ref && arMap.has(client.ref) ? (
                      <span className={cn(
                        'text-xs font-semibold tabular-nums tracking-tighter',
                        (arMap.get(client.ref) ?? 0) > 0 ? 'text-danger' : 'text-aether'
                      )}>
                        {formatPence(arMap.get(client.ref) ?? 0, { whole: true })}
                      </span>
                    ) : <span className="text-white/50">—</span>}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-all duration-500 transform translate-x-2 group-hover:translate-x-0 group-focus-within:translate-x-0">
                      {client.ref && (
                        <button
                          type="button"
                          onClick={() => openClient(client)}
                          aria-label={`Open the client file for ${client.client_name}`}
                          title="Open the client file"
                          className="p-2 hover:bg-white/10 rounded-lg text-white/60 hover:text-aether transition-all"
                        >
                          <FolderOpen aria-hidden size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingClient(client)}
                        aria-label={`Edit ${client.client_name}`}
                        title="Edit"
                        className="p-2 hover:bg-white/10 rounded-lg text-white/60 hover:text-aether transition-all"
                      >
                        <Edit2 aria-hidden size={14} />
                      </button>
                      {canDeleteClients && (
                        <button
                          type="button"
                          onClick={() => handleDeleteClient(client.id)}
                          aria-label={`Delete ${client.client_name}`}
                          className="p-2 hover:bg-danger/10 rounded-lg text-white/60 hover:text-danger transition-all"
                        >
                          <Trash2 aria-hidden size={14} />
                        </button>
                      )}
                      <ChevronRight aria-hidden size={14} className="text-white/40 ml-1" />
                    </div>
                  </td>
                  </tr>
                )
              })}
              {paddingBottom > 0 && <tr><td colSpan={columns} style={{ height: paddingBottom }} /></tr>}
              {filteredClients.length === 0 && !loading && (
                <tr>
                  <td colSpan={columns} className="px-6 py-16 text-center text-muted-foreground italic text-sm">
                    {viewApplies && view === 'no_longer' && !q
                      ? 'No clients are marked Former client, Ceased or Dissolved.'
                      : elsewhere > 0
                        ? `No ${view === 'current' ? 'current client' : 'client the practice no longer acts for'} matches.`
                        : 'No clients found.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </GlassCard>
    </div>

      {/* Detail panel */}
      <AnimatePresence>
        {selectedClient && (
          <motion.aside
            id="client-details"
            aria-label={`Details for ${selectedClient.client_name}`}
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 380, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="flex-shrink-0 border-l border-border bg-card h-full overflow-y-auto"
            data-testid="client-details"
          >
            <ClientDetailPanel
              client={selectedClient}
              onClose={() => setSelectedClient(null)}
              onEdit={() => setEditingClient(selectedClient)}
              onDelete={() => handleDeleteClient(selectedClient.id)}
              onAssigned={(assignedTo) => {
                setSelectedClient({ ...selectedClient, assigned_to: assignedTo })
                loadClients()
              }}
            />
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Onboarding wizard */}
      <AnimatePresence>
        {showOnboarding && (
          <ClientOnboarding
            onComplete={(created) => {
              setShowOnboarding(false)
              loadClients()
              setSelectedClient(created)
            }}
            onCancel={() => setShowOnboarding(false)}
          />
        )}
      </AnimatePresence>

      {/* Entity Modification Terminal */}
      <AnimatePresence>
        {editingClient && (
          <ClientEditModal
            client={editingClient}
            onClose={() => setEditingClient(null)}
            onSave={handleUpdateClient}
          />
        )}
      </AnimatePresence>

      {/* Rapid Ingestion Terminal */}
      <AnimatePresence>
        {showAddModal && (
          <ClientQuickAddModal
            onClose={() => setShowAddModal(false)}
            onSave={handleQuickAdd}
          />
        )}
      </AnimatePresence>

      {/* ── Paste-from-Excel Import Modal ──────────────────────────────────── */}
      <AnimatePresence>
        {showImport && (
          <ImportModal
            onClose={() => setShowImport(false)}
            onImported={() => { setShowImport(false); loadClients() }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

// ─── Paste-from-Excel Import Modal ───────────────────────────────────────────
function ImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [pasteText, setPasteText] = useState('')
  const [preview, setPreview] = useState<{ headers: string[]; rows: string[][] } | null>(null)
  const [colMap, setColMap] = useState<Record<string, string>>({})
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState<{ success: boolean; count?: number; skipped?: number; unassigned?: number; error?: string } | null>(null)

  // `also`: other headings that mean the same column, so they are matched automatically.
  const CLIENT_FIELDS: { key: keyof Client; label: string; also?: string[] }[] = [
    { key: 'client_name', label: 'Client name *' },
    { key: 'ref', label: 'Client code', also: ['Reference'] },
    { key: 'business_name', label: 'Trading name' },
    { key: 'client_category', label: 'Type of client', also: ['Company Type', 'Client type', 'Category'] },
    { key: 'status', label: 'Status' },
    { key: 'reg_no', label: 'Company number' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
    { key: 'contact_name', label: 'Contact name' },
    { key: 'director', label: 'Director' },
    { key: 'utr', label: 'UTR' },
    { key: 'vat_no', label: 'VAT number' },
    { key: 'paye_ref', label: 'PAYE reference' },
    { key: 'ct_ref', label: 'Corporation Tax reference' },
    { key: 'year_end_month', label: 'Year-end month' },
    { key: 'annual_fee_pence', label: 'Annual fee (£)' },
    { key: 'services', label: 'Services' },
    { key: 'assigned_to', label: 'Assigned to' },
    { key: 'remarks', label: 'Notes' },
  ]

  const handleParse = () => {
    const parsed = parsePastedCells(pasteText)
    if (parsed.rows.length === 0) {
      setResult({ success: false, error: parsed.headers.length ? 'Only the heading row was found. Copy the rows of clients as well as the headings.' : 'Nothing was found to read. Paste the cells first.' })
      return
    }
    setResult(null)
    setPreview(parsed)
    // Auto-map columns: try to match header names to field keys
    const autoMap: Record<string, string> = {}
    parsed.headers.forEach((h, i) => {
      const hl = h.toLowerCase().replace(/[\s_.-]/g, '')
      if (!hl) return // an empty heading matches nothing
      const match = CLIENT_FIELDS.find(f => {
        const fl = f.key.toLowerCase().replace(/_/g, '')
        const labels = [f.label, ...(f.also ?? [])].map(l => l.toLowerCase().replace(/[\s*_.-]/g, ''))
        return hl === fl || labels.includes(hl) || hl.includes(fl) || fl.includes(hl)
      })
      if (match) autoMap[String(i)] = match.key
    })
    // Always try to map common Excel column names
    parsed.headers.forEach((h, i) => {
      const hl = h.toLowerCase()
      if (!autoMap[String(i)]) {
        if (hl.includes('company name') || hl === 'name') autoMap[String(i)] = 'client_name'
        else if (hl.includes('company number') || /\breg(istration)?\.?\s*(no|num|number)\b/.test(hl) || hl === 'crn') autoMap[String(i)] = 'reg_no'
        else if (hl.includes('email')) autoMap[String(i)] = 'email'
        else if (hl.includes('phone') || hl.includes('tel')) autoMap[String(i)] = 'phone'
      }
    })
    setColMap(autoMap)
  }

  const handleImport = async () => {
    if (!preview) return
    setImporting(true)
    try {
      const problems: string[] = []
      const records: Partial<Client>[] = preview.rows
        .filter(row => row.some(c => c.trim()))
        .map((row, i) => {
          const rec: Partial<Client> = { status: 'Active' }
          Object.entries(colMap).forEach(([colIdx, field]) => {
            const val = row[parseInt(colIdx)]?.trim()
            if (!val || !field) return
            if (field === 'annual_fee_pence') {
              // Typed in pounds ("1,250.00", "£95"); held in whole pence.
              const fee = parsePounds(val, { label: `Row ${i + 1}: the annual fee` })
              if (fee.ok) rec.annual_fee_pence = fee.pence
              else problems.push(fee.error)
              return
            }
            (rec as Record<string, unknown>)[field] = val
          })
          return rec
        })
        .filter(r => r.client_name)

      if (problems.length) {
        setResult({ success: false, error: `${problems.slice(0, 3).join(' ')}${problems.length > 3 ? ` (and ${problems.length - 3} more)` : ''} Nothing was imported.` })
        return
      }
      const res = await window.api.importClients(records)
      setResult(res)
      if (res.success) setTimeout(onImported, 1500)
    } finally {
      setImporting(false)
    }
  }

  return (
    <Modal
      open
      onClose={importing ? undefined : onClose}
      labelledBy="paste-import-title"
      describedBy="paste-import-description"
      width="max-w-3xl"
      padded={false}
      className="flex max-h-[85vh] flex-col overflow-hidden"
    >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <ClipboardPaste aria-hidden size={18} className="text-primary" />
            <div>
              <h2 id="paste-import-title" className="font-bold text-base">Paste clients from a spreadsheet</h2>
              <p id="paste-import-description" className="text-xs text-muted-foreground">Copy the cells in Excel or Google Sheets and paste them below.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={importing} aria-label="Close" className="p-1.5 hover:bg-accent rounded text-muted-foreground">
            <X aria-hidden size={15} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Instructions */}
          <div className="bg-primary/5 border border-primary/20 rounded-xl p-4 text-xs space-y-1.5">
            <p className="font-semibold text-foreground">How to paste from Excel</p>
            <ol className="text-muted-foreground space-y-0.5 list-decimal list-inside">
              <li>In Excel, select the cells, including the heading row (Company Name, Company Number, Email…).</li>
              <li>Press <kbd className="bg-muted px-1 rounded font-mono">Ctrl+C</kbd> to copy them.</li>
              <li>Click in the box below and press <kbd className="bg-muted px-1 rounded font-mono">Ctrl+V</kbd> to paste.</li>
              <li>Press <strong>Read the cells</strong>, say which column is which, then press <strong>Import</strong>.</li>
            </ol>
            <p className="text-muted-foreground mt-1">Text separated by commas or tabs works too. The first row must be the headings. For the practice’s master workbook, use Settings → Import instead: it checks every row before anything is added.</p>
          </div>

          {/* Paste area */}
          <div>
            <label htmlFor="paste-import-text" className="text-xs font-semibold text-muted-foreground block mb-2">The cells</label>
            <textarea
              id="paste-import-text"
              rows={6}
              value={pasteText}
              onChange={e => { setPasteText(e.target.value); setPreview(null); setResult(null) }}
              placeholder={'Company Name\tCompany Number\tEmail\tPhone\nACME LTD\t12345678\tinfo@acme.co.uk\t020...\nSMITH & CO\t87654321\t...\t...'}
              className="w-full px-3 py-2 rounded-xl border border-input bg-background text-xs font-mono placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-ring resize-none"
              data-testid="paste-import-text"
            />
            <button
              type="button"
              onClick={handleParse}
              disabled={!pasteText.trim()}
              className="mt-2 h-8 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-40"
              data-testid="paste-import-read"
            >
              Read the cells
            </button>
          </div>

          {/* Preview + column mapping */}
          {preview && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-foreground">
                  {pluralRows(preview.rows.length)} found. Say what each column holds.
                </p>
                <span className="text-[10px] text-muted-foreground">
                  {Object.values(colMap).filter(Boolean).length} of {preview.headers.length} columns used
                </span>
              </div>

              {/* Column mapping */}
              <div className="grid grid-cols-2 gap-2">
                {preview.headers.map((h, i) => (
                  <div key={i} className="flex items-center gap-2 p-2 rounded-lg bg-muted/30 border border-border">
                    <div className="flex-1 min-w-0">
                      <p className="text-[10px] font-mono text-muted-foreground truncate">Column {i+1}: <strong>{h}</strong></p>
                      <p className="text-[10px] text-muted-foreground truncate">For example {preview.rows[0]?.[i] || '(empty)'}</p>
                    </div>
                    <select
                      value={colMap[String(i)] || ''}
                      onChange={e => setColMap(m => ({ ...m, [String(i)]: e.target.value }))}
                      aria-label={`What column ${i + 1} (${h || 'no heading'}) holds`}
                      className="h-7 px-2 text-[10px] rounded-md border border-input bg-background focus:outline-none min-w-[130px]"
                    >
                      <option value="">Leave it out</option>
                      {CLIENT_FIELDS.map(f => (
                        <option key={f.key} value={f.key}>{f.label}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {/* Data preview table */}
              <div className="border border-border rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-muted/30 border-b border-border">
                  <p className="text-[10px] font-bold text-muted-foreground">The first 5 rows</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/20">
                      <tr>
                        {preview.headers.map((h, i) => (
                          <th key={i} className="px-3 py-2 text-left font-semibold text-muted-foreground border-r border-border last:border-0 whitespace-nowrap">
                            {h}
                            {colMap[String(i)] && (
                              <span className="ml-1 text-primary">→ {CLIENT_FIELDS.find(f => f.key === colMap[String(i)])?.label.replace(' *', '') ?? colMap[String(i)]}</span>
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {preview.rows.slice(0, 5).map((row, ri) => (
                        <tr key={ri} className="hover:bg-accent/30">
                          {row.map((cell, ci) => (
                            <td key={ci} className="px-3 py-1.5 border-r border-border last:border-0 max-w-[180px] truncate text-foreground/80">
                              {cell || <span className="text-muted-foreground italic">empty</span>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {preview.rows.length > 5 && (
                  <p className="text-[10px] text-muted-foreground text-center py-2 border-t border-border">
                    and {pluralRows(preview.rows.length - 5, 'more row')}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Import result */}
          {result && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
              role={result.success ? 'status' : 'alert'}
              data-testid="paste-import-result"
              className={cn('flex items-center gap-2 p-3 rounded-xl border text-sm',
                result.success
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                  : 'border-red-500/30 bg-red-500/10 text-rose-100'
              )}>
              {result.success
                ? <CheckCircle aria-hidden size={16} className="flex-shrink-0" />
                : <AlertCircle aria-hidden size={16} className="flex-shrink-0" />}
              {result.success
                ? `Imported ${pluralClients(result.count ?? 0)}.${result.skipped ? ` ${result.skipped} skipped: their client code is already in use.` : ''}${result.unassigned ? ` ${result.unassigned} left unassigned: the “assigned to” name has no account here.` : ''}`
                : result.error || 'Nothing was imported. Check the cells and try again.'}
            </motion.div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border flex items-center justify-between flex-shrink-0 bg-muted/20">
          <p className="text-xs text-muted-foreground">
            {preview
              ? Object.values(colMap).includes('client_name')
                ? `${pluralRows(preview.rows.filter(r => r.some(c => c.trim())).length)} ready to import`
                : 'Choose which column holds the client name.'
              : 'Paste the cells above, then press Read the cells.'}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={importing} className="h-9 px-4 rounded-lg border border-input text-sm hover:bg-accent disabled:opacity-40">Cancel</button>
            <button
              type="button"
              onClick={handleImport}
              disabled={!preview || importing || !Object.values(colMap).includes('client_name')}
              className="h-9 px-5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 disabled:opacity-40 flex items-center gap-2"
              data-testid="paste-import-go"
            >
              {importing && <div aria-hidden className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />}
              {importing ? 'Importing…' : preview ? `Import ${pluralClients(preview.rows.filter(r => r.some(c => c.trim())).length)}` : 'Import'}
            </button>
          </div>
        </div>
    </Modal>
  )
}

// ─── Client Detail Panel ──────────────────────────────────────────────────────
type PanelTab = 'summary' | 'tax' | 'deadlines' | 'services' | 'people' | 'documents' | 'activity' | 'checklist' | 'emails' | 'onboarding' | 'ar'

function ClientDetailPanel({ client, onClose, onEdit, onDelete, onAssigned }: {
  client: Client
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
  onAssigned: (assignedTo: string | null) => void
}) {
  const [tab, setTab] = useState<PanelTab>('summary')
  const [ar, setAr] = useState<ClientAR | null>(null)
  const [receipts, setReceipts] = useState<PaymentReceipt[]>([])
  const [openInvoices, setOpenInvoices] = useState<Payment[]>([])
  const [addingReceipt, setAddingReceipt] = useState(false)
  const [receiptError, setReceiptError] = useState<string | null>(null)
  const [newReceipt, setNewReceipt] = useState({ receipt_date: localToday(), amount: '', method: 'BACS', reference: '', notes: '', invoice: '' })
  const { hidePrivateData } = useUiStore()
  const role = useAuthStore((s) => s.user?.role)

  const MASK = '••••••••'
  const cat = client.client_category

  const isCompanyLike = cat === 'company' || cat === 'llp' || cat === 'limited_partnership' || cat === 'non_profit'
  const isPersonLike  = cat === 'individual' || cat === 'sole_trader'
  const isTrustLike   = cat === 'trust' || cat === 'estate'
  const isCharity     = cat === 'charity'
  const isPartnership = cat === 'partnership' || cat === 'llp' || cat === 'limited_partnership'
  const membersKind = isPartnership ? 'partnership' : isTrustLike ? 'trust' : null

  useEffect(() => {
    if (tab === 'ar' && client.ref) {
      window.api.getClientAR(client.ref).then(setAr).catch(() => {})
      window.api.getPaymentReceipts(client.ref).then(setReceipts).catch(() => {})
      window.api.getPayments({ clientRef: client.ref })
        .then((list) => setOpenInvoices(list.filter((p) => (p.owed_pence ?? 0) > 0)))
        .catch(() => setOpenInvoices([]))
    }
  }, [tab, client.ref])

  const handleAddReceipt = async () => {
    if (!client.ref || !newReceipt.amount) return
    setReceiptError(null)
    // Typed in pounds; recorded in whole pence.
    const amount = parsePounds(newReceipt.amount, { label: 'The amount received' })
    if (!amount.ok) return setReceiptError(amount.error)
    if (!amount.pence) return setReceiptError('Enter the amount received.')
    const res = await window.api.addPaymentReceipt({
      client_ref: client.ref,
      receipt_date: newReceipt.receipt_date,
      amount_pence: amount.pence,
      method: newReceipt.method,
      reference: newReceipt.reference || null,
      notes: newReceipt.notes || null,
      payment_id: newReceipt.invoice ? Number(newReceipt.invoice) : null,
    })
    if (res.success) {
      setAddingReceipt(false)
      setNewReceipt({ receipt_date: localToday(), amount: '', method: 'BACS', reference: '', notes: '', invoice: '' })
      window.api.getClientAR(client.ref!).then(setAr)
      window.api.getPayments({ clientRef: client.ref! }).then((list) => setOpenInvoices(list.filter((p) => (p.owed_pence ?? 0) > 0)))
      window.api.getPaymentReceipts(client.ref!).then(setReceipts)
    } else {
      setReceiptError(res.error || 'The receipt couldn’t be saved.')
    }
  }

  const handleDeleteReceipt = async (id: number) => {
    if (!(await confirmAction({ title: 'Delete this receipt?', body: 'The practice must normally keep payment records for six years.', confirm: 'Delete receipt', tone: 'danger' }))) return
    const res = await window.api.deletePaymentReceipt(id)
    if (!res.success) await showNotice({ title: 'The receipt couldn’t be deleted', body: res.error || 'Try again in a moment.' })
    window.api.getClientAR(client.ref!).then(setAr)
    window.api.getPaymentReceipts(client.ref!).then(setReceipts)
  }

  const Field = ({ label, value, sensitive }: { label: string; value?: string | number | null; sensitive?: boolean }) => {
    if (value == null || value === '') return null
    const display = sensitive && hidePrivateData ? MASK : String(value)
    return (
      <div className="space-y-0.5">
        <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">{label}</p>
        <p className={cn('text-sm text-foreground', sensitive && hidePrivateData && 'tracking-widest text-muted-foreground')}>{display}</p>
      </div>
    )
  }

  const panelTabs: Array<{ key: PanelTab; label: string }> = [
    { key: 'summary', label: 'Summary' },
    { key: 'checklist', label: '✓ Compliance' },
    { key: 'tax', label: 'Tax' },
    { key: 'deadlines', label: 'Deadlines' },
    { key: 'services', label: 'Services' },
    ...(membersKind ? [{ key: 'people' as const, label: membersKind === 'trust' ? 'Trustees' : cat === 'llp' ? 'Members' : 'Partners' }] : []),
    { key: 'ar', label: '£ AR' },
    { key: 'onboarding', label: '⬛ Gaps' },
    { key: 'documents', label: 'Docs' },
    { key: 'activity', label: 'Activity' },
    { key: 'emails', label: '✉ Templates' }
  ]

  const Badge = ({ val, label }: { val: number | null; label: string }) =>
    val === 1 ? (
      <span className="text-[9px] bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 rounded-full px-2 py-0.5 font-bold">✓ {label}</span>
    ) : null

  return (
    <div className="flex flex-col h-full">
      {/* Panel header */}
      <div className="p-4 border-b border-border flex-shrink-0">
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-2xl">
              {CLIENT_CATEGORY_ICONS[cat] || '🏢'}
            </div>
            <div>
              <h3 className="font-bold text-sm leading-tight">{client.client_name}</h3>
              <p className="text-[10px] text-muted-foreground">
                {client.ref ? `${client.ref} · ` : ''}{CLIENT_CATEGORY_LABELS[cat] || cat}
                {client.client_sub_type ? ` (${client.client_sub_type})` : ''}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close the details" className="p-1.5 hover:bg-accent rounded text-muted-foreground hover:text-foreground" data-testid="client-details-close">
            <X aria-hidden size={14} />
          </button>
        </div>

        <div className="flex items-center flex-wrap gap-1.5">
          <span className={cn('px-2 py-0.5 rounded-full text-[9px] font-bold uppercase', {
            'bg-emerald-500/10 text-emerald-600': client.status === 'Active',
            'bg-amber-500/10 text-amber-600': client.status === 'Onboarding',
            'bg-blue-500/10 text-blue-300': client.status === 'Dormant',
            'bg-muted text-muted-foreground': !client.status || client.status === 'Inactive' || isNoLongerClient(client)
          })}>
            {client.status || 'Unknown'}
          </span>
          {isNoLongerClient(client) && (
            <span className="text-[10px] text-muted-foreground" data-testid="client-details-no-longer">
              {noLongerLabel(client) === 'Dissolved' && noLongerLabel(client) !== client.status?.trim() ? 'Dissolved at Companies House: ' : ''}
              No longer a client. Everything is kept; deadlines and risk leave them out.
            </span>
          )}
          {client.risk_rating && (
            <span className={cn('px-2 py-0.5 rounded-full text-[9px] font-bold uppercase', {
              'bg-emerald-500/10 text-emerald-600': client.risk_rating === 'Low',
              'bg-amber-500/10 text-amber-600': client.risk_rating === 'Medium',
              'bg-red-500/10 text-red-400': client.risk_rating === 'High'
            })}>
              {client.risk_rating} Risk
            </span>
          )}
          {client.dormant === 1 && <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-slate-500/10 text-slate-300">Dormant</span>}
          {client.audit_required === 1 && <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-purple-500/10 text-purple-600">Audit Req.</span>}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mt-3 flex-wrap">
          {panelTabs.map(t => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={cn('px-2.5 py-1 rounded-md text-[10px] font-semibold transition-all',
                tab === t.key ? 'bg-primary text-primary-foreground' : 'hover:bg-accent text-muted-foreground'
              )}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {tab === 'summary' && (
          <>
            <div className="space-y-2">
              {client.contact_name && (
                <div className="flex items-center gap-2 text-sm">
                  <div className="w-7 h-7 rounded-lg bg-muted flex items-center justify-center">
                    <FileText aria-hidden size={13} className="text-muted-foreground" />
                  </div>
                  <span>{(client.title ? client.title + ' ' : '') + client.contact_name}</span>
                </div>
              )}
              {client.email && (
                <a href={`mailto:${client.email}`} className="flex items-center gap-2 text-sm text-primary hover:underline">
                  <div className="w-7 h-7 rounded-lg bg-muted flex items-center justify-center">
                    <Mail aria-hidden size={13} className="text-muted-foreground" />
                  </div>
                  {client.email}
                </a>
              )}
              {client.phone && (
                <div className="flex items-center gap-2 text-sm">
                  <div className="w-7 h-7 rounded-lg bg-muted flex items-center justify-center">
                    <Phone aria-hidden size={13} className="text-muted-foreground" />
                  </div>
                  {client.phone}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 pt-1">
              {(isCompanyLike || isPartnership) && <Field label="Primary Director" value={client.director} />}
              {isPersonLike && <Field label="Individual" value={client.director || client.contact_name} />}
              {isTrustLike && <Field label="Lead Trustee" value={client.director} />}
              {isCompanyLike && <Field label="Inc. Date" value={client.inc_date ? formatDeadline(client.inc_date) : null} />}
              {isTrustLike && <Field label="Trust Deed Date" value={client.trust_deed_date ? formatDeadline(client.trust_deed_date) : null} />}
              {isCompanyLike && <Field label="Year End" value={client.year_end_month} />}
              {isCompanyLike && <Field label="Reg. No." value={client.reg_no} />}
              {isCharity && <Field label="Charity No." value={client.charity_number} />}
              {client.industry_sector && <Field label="Sector" value={client.industry_sector} />}
              {client.frs_standard && <Field label="Accounting Std" value={client.frs_standard} />}
              <AssignControl client={client} canAssign={role === 'partner' || role === 'manager'} onAssigned={onAssigned} />
              <Field label="Prev. Accountant" value={client.prev_accountant} />
              {client.net_assets && <Field label="Turnover / Assets" value={client.net_assets} />}
            </div>
            <div className="flex flex-wrap gap-1.5 mt-1">
              <Badge val={client.engagement_letter} label="Engagement Letter" />
              <Badge val={client.signed_64_8} label="64-8 Signed" />
              <Badge val={client.gift_aid_registered} label="Gift Aid" />
              {client.iht_applicable === 1 && <span className="text-[9px] bg-purple-500/10 text-purple-600 border border-purple-500/20 rounded-full px-2 py-0.5 font-bold">IHT Applicable</span>}
            </div>
            {client.remarks && (
              <div className="bg-muted/30 rounded-lg p-3 mt-2">
                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-1">Remarks</p>
                <p className="text-xs text-foreground/80 leading-relaxed">{client.remarks}</p>
              </div>
            )}
          </>
        )}

        {tab === 'tax' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="UTR" value={client.utr} sensitive />
              <Field label="NINO" value={client.nino} sensitive />
              <Field label="VAT No." value={client.vat_no} sensitive />
              {client.vat_registration_date && <Field label="VAT Reg. Date" value={formatDeadline(client.vat_registration_date)} />}
              <Field label="PAYE Ref" value={client.paye_ref} sensitive />
              <Field label="PAYE Scheme" value={client.paye_scheme} sensitive />
              <Field label="CT Ref" value={client.ct_ref} sensitive />
              <Field label="Auth Code" value={client.auth_code} sensitive />
              {client.partnership_utr && <Field label="Partnership UTR" value={client.partnership_utr} sensitive />}
            </div>
            {/* Returns and schemes: what kind of returns are made and how. */}
            <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
              {client.sa_class && <Field label="SA Return Type" value={client.sa_class} />}
              {client.sa_status && <Field label="SA Status" value={client.sa_status} />}
              {client.sa_note && <Field label="SA Note" value={client.sa_note} />}
              {client.mtd_vat_status && <Field label="MTD VAT" value={client.mtd_vat_status.replace(/_/g, ' ')} />}
              {client.mtd_itsa_status && <Field label="MTD ITSA" value={client.mtd_itsa_status.replace(/_/g, ' ')} />}
              {client.vat_scheme && <Field label="VAT Scheme" value={client.vat_scheme.replace(/_/g, ' ')} />}
              {client.payroll_frequency && client.payroll_frequency !== 'none' && <Field label="Payroll" value={client.payroll_frequency} />}
              {client.no_employees != null && client.no_employees > 0 && <Field label="Employees" value={String(client.no_employees)} />}
              {client.pension_provider && <Field label="Pension Provider" value={client.pension_provider} />}
              {isTrustLike && <Field label="Trust Type" value={client.trust_type} />}
            </div>
          </div>
        )}

        {tab === 'deadlines' && (
          <div className="space-y-2">
            {[
              { label: 'Accounts Due', date: client.accounts_due },
              { label: 'CT / SA Due', date: client.ct_next_due },
              { label: 'VAT Due', date: client.vat_due },
              { label: 'Conf. Statement Due', date: client.conf_stmt_due },
              { label: 'Next SA Due', date: client.next_sa_due },
            ].filter(d => d.date).map(({ label, date }) => (
              <div key={label} className="flex items-center justify-between p-3 rounded-xl border border-border bg-card">
                <div className="flex items-center gap-2">
                  <Calendar aria-hidden size={14} className="text-muted-foreground" />
                  <span className="text-sm">{label}</span>
                </div>
                {date ? <DeadlineBadge date={date} /> : null}
              </div>
            ))}
            {client.last_accounts && (
              <div className="flex items-center justify-between p-2.5 rounded-xl border border-border bg-muted/20">
                <span className="text-xs text-muted-foreground">Last Accounts</span>
                <span className="text-xs">{formatDeadline(client.last_accounts)}</span>
              </div>
            )}
            {client.last_conf_stmt && (
              <div className="flex items-center justify-between p-2.5 rounded-xl border border-border bg-muted/20">
                <span className="text-xs text-muted-foreground">Last Conf. Statement</span>
                <span className="text-xs">{formatDeadline(client.last_conf_stmt)}</span>
              </div>
            )}
          </div>
        )}

        {tab === 'services' && (
          <div className="space-y-3">
            <ServicesEditor client={client} />

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
              <Field label="Annual Fee" value={client.annual_fee_pence != null ? formatPence(client.annual_fee_pence) : null} sensitive />
              <Field label="Payment Status" value={client.payment_status} />
              <Field label="Last Invoice" value={client.last_invoice ? formatDeadline(client.last_invoice) : null} />
              <Field label="Last Fee Review" value={client.last_fee_review ? formatDeadline(client.last_fee_review) : null} />
              <Field label="Last Contacted" value={client.last_contacted ? formatDeadline(client.last_contacted) : null} />
            </div>
          </div>
        )}

        {tab === 'people' && membersKind && (
          <MembersEditor client={client} kind={membersKind} />
        )}

        {tab === 'documents' && client.ref && (
          <DocumentManager clientRef={client.ref} />
        )}

        {tab === 'activity' && client.ref && (
          <ClientTimeline clientRef={client.ref} />
        )}

        {tab === 'checklist' && (
          <ComplianceChecklist client={client} />
        )}

        {tab === 'emails' && (
          <EmailTemplates client={client} />
        )}

        {/* Onboarding Gaps tab */}
        {tab === 'onboarding' && client.ref && (
          <OnboardingGapsPanel clientRef={client.ref} />
        )}

        {/* AR / Payments tab */}
        {tab === 'ar' && client.ref && (
          <div className="space-y-4">
            {/* AR summary */}
            {ar && (
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: 'Invoiced', val: ar.invoiced_pence, color: 'text-foreground' },
                  { label: 'Received', val: ar.received_pence, color: 'text-emerald-500' },
                  { label: 'Owed', val: ar.outstanding_pence, color: ar.outstanding_pence > 0 ? 'text-red-500' : 'text-emerald-500' },
                  ...(ar.credit_pence > 0 ? [{ label: 'In credit', val: ar.credit_pence, color: 'text-emerald-500' }] : []),
                ].map(({ label, val, color }) => (
                  <div key={label} className="rounded-xl border border-border p-3 bg-card">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
                    <p className={cn('text-lg font-bold tabular-nums', color)}>{hidePrivateData ? '••••' : formatPence(val)}</p>
                  </div>
                ))}
                <div className="rounded-xl border border-border p-3 bg-card col-span-2">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-2">Aging — days past due</p>
                  <div className="grid grid-cols-5 gap-1 text-center">
                    {[
                      { label: 'Not due', val: ar.bucket_current_pence },
                      { label: '1–30', val: ar.bucket_1_30_pence },
                      { label: '31–60', val: ar.bucket_31_60_pence },
                      { label: '61–90', val: ar.bucket_61_90_pence },
                      { label: '90+', val: ar.bucket_over_90_pence },
                    ].map(({ label, val }) => (
                      <div key={label}>
                        <p className="text-[9px] text-muted-foreground">{label}</p>
                        <p className={cn('text-xs font-bold tabular-nums', val > 0 ? 'text-amber-500' : 'text-muted-foreground')}>{hidePrivateData ? '••' : formatPence(val, { whole: true })}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Add receipt button */}
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Cash / Bank Receipts</p>
              <button
                onClick={() => setAddingReceipt(v => !v)}
                className="h-6 px-2.5 rounded-lg text-[10px] font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
              >
                + Add Receipt
              </button>
            </div>

            {addingReceipt && (
              <div className="rounded-xl border border-border p-3 bg-card space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="receipt-date" className="text-[9px] text-muted-foreground">Date</label>
                    <input id="receipt-date" type="date" value={newReceipt.receipt_date}
                      onChange={e => setNewReceipt(p => ({ ...p, receipt_date: e.target.value }))}
                      className="w-full h-7 px-2 rounded-lg border border-input bg-background text-xs focus:outline-none" />
                  </div>
                  <div>
                    <label htmlFor="receipt-amount" className="text-[9px] text-muted-foreground">Amount £</label>
                    <input id="receipt-amount" inputMode="decimal" value={newReceipt.amount}
                      onChange={e => setNewReceipt(p => ({ ...p, amount: e.target.value }))}
                      placeholder="0.00"
                      className="w-full h-7 px-2 rounded-lg border border-input bg-background text-xs focus:outline-none" />
                  </div>
                  <div>
                    <label htmlFor="receipt-method" className="text-[9px] text-muted-foreground">Method</label>
                    <select id="receipt-method" value={newReceipt.method} onChange={e => setNewReceipt(p => ({ ...p, method: e.target.value }))}
                      className="w-full h-7 px-2 rounded-lg border border-input bg-background text-xs focus:outline-none">
                      {['BACS', 'Cheque', 'Cash', 'Card', 'Standing Order'].map(m => <option key={m}>{m}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="receipt-reference" className="text-[9px] text-muted-foreground">Reference</label>
                    <input id="receipt-reference" value={newReceipt.reference}
                      onChange={e => setNewReceipt(p => ({ ...p, reference: e.target.value }))}
                      className="w-full h-7 px-2 rounded-lg border border-input bg-background text-xs focus:outline-none" />
                  </div>
                  {openInvoices.length > 0 && (
                    <div className="col-span-2">
                      <label className="text-[9px] text-muted-foreground" htmlFor={`receipt-invoice-${client.id}`}>For invoice</label>
                      <select id={`receipt-invoice-${client.id}`} value={newReceipt.invoice}
                        onChange={e => setNewReceipt(p => ({ ...p, invoice: e.target.value }))}
                        className="w-full h-7 px-2 rounded-lg border border-input bg-background text-xs focus:outline-none">
                        <option value="">Oldest invoices first</option>
                        {openInvoices.map(inv => (
                          <option key={inv.id} value={inv.id}>
                            {(inv.invoice_no || `Invoice ${inv.id}`)} — {formatPence(inv.owed_pence ?? 0)} owed{inv.due_date ? `, due ${inv.due_date}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                {receiptError && <p role="alert" className="text-[10px] text-red-500">{receiptError}</p>}
                <div className="flex gap-1.5 justify-end">
                  <button onClick={() => { setAddingReceipt(false); setReceiptError(null) }} className="h-7 px-3 rounded-lg text-[10px] border border-input hover:bg-accent">Cancel</button>
                  <button onClick={handleAddReceipt} disabled={!newReceipt.amount} className="h-7 px-3 rounded-lg text-[10px] bg-primary text-primary-foreground disabled:opacity-40">Save</button>
                </div>
              </div>
            )}

            {/* Receipts list */}
            <div className="space-y-1">
              {receipts.length === 0 ? (
                <p className="text-xs text-muted-foreground italic text-center py-4">No receipts recorded.</p>
              ) : receipts.map(r => (
                <div key={r.id} className="flex items-center justify-between px-3 py-2 rounded-lg bg-card border border-border group">
                  <div>
                    <p className="text-xs font-medium">{hidePrivateData ? '••••' : formatPence(r.amount_pence)} — {r.method || 'Payment'}</p>
                    <p className="text-[10px] text-muted-foreground">{r.receipt_date}{r.reference ? ` · ${r.reference}` : ''}{r.recorded_by ? ` · recorded by ${r.recorded_by}` : ''}</p>
                  </div>
                  {role === 'partner' && (
                    <button onClick={() => handleDeleteReceipt(r.id)} aria-label="Delete receipt" title="Delete receipt (partners only)"
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-destructive/10 text-destructive transition-all">
                      <Trash2 aria-hidden size={11} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Panel actions */}
      <div className="p-3 border-t border-border flex-shrink-0 flex gap-2">
        {client.ref && (
          <button onClick={() => openClient(client)} className="flex-1 h-8 rounded-lg border border-input text-xs font-medium hover:bg-accent flex items-center justify-center gap-1.5" data-testid="client-open-file">
            <FolderOpen aria-hidden size={12} /> Client file
          </button>
        )}
        <button onClick={onEdit} className="flex-1 h-8 rounded-lg border border-input text-xs font-medium hover:bg-accent flex items-center justify-center gap-1.5">
          <Edit2 aria-hidden size={12} /> Edit
        </button>
        {(role === 'partner' || role === 'manager') && (
          <button onClick={onDelete} aria-label="Delete client" className="h-8 px-3 rounded-lg border border-destructive/30 text-destructive text-xs hover:bg-destructive/10 flex items-center gap-1.5">
            <Trash2 aria-hidden size={12} />
          </button>
        )}
      </div>
    </div>
  )
}

/** Today's date on this PC, YYYY-MM-DD. */
function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ─── Assignment ───────────────────────────────────────────────────────────────
/**
 * Who looks after the client. Partners and managers change it; the client's
 * services and open deadlines that were with the previous person (or with
 * nobody) move too, unless unticked. Staff see it read-only.
 */
function AssignControl({ client, canAssign, onAssigned }: {
  client: Client
  canAssign: boolean
  onAssigned: (assignedTo: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [people, setPeople] = useState<AssignableUser[]>([])
  const [choice, setChoice] = useState('')
  const [moveServices, setMoveServices] = useState(true)
  const [moveDeadlines, setMoveDeadlines] = useState(true)
  const [moveWork, setMoveWork] = useState(true)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  const start = async () => {
    setNote(null)
    setOpen(true)
    const list = await window.api.getAssignableUsers().catch((): AssignableUser[] => [])
    setPeople(list)
    setChoice(String(list.find(p => p.name === client.assigned_to)?.id ?? ''))
  }

  const save = async () => {
    if (!client.ref) return
    setBusy(true)
    const res = await window.api.assignClients({
      clientRefs: [client.ref], userId: choice ? Number(choice) : null, moveServices, moveDeadlines, moveWork
    })
    setBusy(false)
    if (!res.ok) return setNote({ ok: false, text: res.error })
    const r = res.data
    setNote({ ok: true, text: assignmentSummary(r) })
    setOpen(false)
    onAssigned(r.assignedTo)
  }

  const known = !client.assigned_to || people.length === 0 || people.some(p => p.name === client.assigned_to)
  return (
    <div className="space-y-1 col-span-2">
      <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Assigned To</p>
      {!open ? (
        <div className="flex items-center gap-2">
          <p className="text-sm text-foreground">{client.assigned_to || 'Nobody'}</p>
          {canAssign && client.ref && (
            <button type="button" onClick={start} className="h-6 px-2 rounded-md text-[10px] font-medium bg-primary/10 text-primary hover:bg-primary/20">
              Change
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-border p-2 space-y-2 bg-card">
          <label className="sr-only" htmlFor={`assign-${client.id}`}>Assign to</label>
          <select id={`assign-${client.id}`} value={choice} onChange={e => setChoice(e.target.value)}
            className="w-full h-7 px-2 rounded-lg border border-input bg-background text-xs focus:outline-none">
            <option value="">Nobody</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.name} ({p.role})</option>)}
          </select>
          {!known && <p className="text-[10px] text-amber-500">“{client.assigned_to}” has no account here, so no member of staff can see this client yet.</p>}
          <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <input type="checkbox" checked={moveServices} onChange={e => setMoveServices(e.target.checked)} /> Move their services too
          </label>
          <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <input type="checkbox" checked={moveDeadlines} onChange={e => setMoveDeadlines(e.target.checked)} /> Move their open deadlines too
          </label>
          <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <input type="checkbox" checked={moveWork} onChange={e => setMoveWork(e.target.checked)} /> Move their open tasks and work in progress too
          </label>
          <div className="flex gap-1.5 justify-end">
            <button type="button" onClick={() => setOpen(false)} className="h-6 px-2.5 rounded-md text-[10px] border border-input hover:bg-accent">Cancel</button>
            <button type="button" onClick={save} disabled={busy} className="h-6 px-2.5 rounded-md text-[10px] bg-primary text-primary-foreground disabled:opacity-40">
              {busy ? 'Saving…' : 'Assign'}
            </button>
          </div>
        </div>
      )}
      {note && <p role="status" className={cn('text-[10px]', note.ok ? 'text-emerald-500' : 'text-red-500')}>{note.text}</p>}
    </div>
  )
}

// ─── Edit Form Helpers ────────────────────────────────────────────────────────
const v = (val: string | number | null | undefined): string => val == null ? '' : String(val)

function SortTh({ field, label, sortField, sortDir, onSort, className }: {
  field: SortField; label: string; sortField: SortField; sortDir: 'asc' | 'desc'
  onSort: (f: SortField) => void; className?: string
}) {
  const active = sortField === field
  return (
    <th
      aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={cn('px-4 py-2.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider', className)}
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className="flex items-center gap-1 rounded uppercase tracking-wider select-none hover:text-foreground transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-aether"
        aria-label={`${label}: sort ${active && sortDir === 'asc' ? 'from last to first' : 'from first to last'}`}
      >
        {label}
        <span aria-hidden className={cn('text-[9px]', active ? 'text-primary' : 'text-white/60')}>
          {active ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  )
}

const sameName = (a: string | null | undefined, b: string): boolean => (a ?? '').trim().toLowerCase() === b.trim().toLowerCase()

/** The tick box in the list's header: ticks every client shown, or clears them; part-ticked shows as such. */
function TickAll({ checked, some, disabled, onChange }: { checked: boolean; some: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some && !checked
  }, [some, checked])
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      aria-label="Tick every client shown"
      className="h-3.5 w-3.5 accent-[#00baba]"
      data-testid="tick-all"
    />
  )
}

function DeadlineBadge({ date, quiet = false }: { date: string; quiet?: boolean }) {
  // A client the practice no longer acts for has nothing due: the date is shown as it stands on the record.
  if (quiet) return <span className="whitespace-nowrap text-[11px] text-white/60" title="No longer a client: nothing is due">{dayText(date)}</span>
  const days = Math.ceil((new Date(date).getTime() - Date.now()) / 86400000)
  const cls = days < 0 ? 'bg-red-500/10 text-red-400' :
              days <= 7 ? 'bg-red-500/10 text-red-400' :
              days <= 30 ? 'bg-amber-500/10 text-amber-600' :
              'bg-emerald-500/10 text-emerald-600'
  return (
    <span className={cn('whitespace-nowrap text-[10px] px-1.5 py-0.5 rounded-full font-bold', cls)}>
      {days < 0 ? `${Math.abs(days)}d overdue` : `${days}d`}
    </span>
  )
}
