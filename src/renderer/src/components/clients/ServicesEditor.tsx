import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import type { Client, ClientService, ServiceType } from '@shared/types'
import { SERVICE_LABELS } from '@shared/types'
import { formatPence, parsePounds, penceToPounds } from '@shared/money'
import { useUiStore } from '@renderer/stores/ui'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { dayText } from '@renderer/lib/dates'
import { FormDialog } from '@renderer/components/forms/FormDialog'
import { PersonSelect, usePeople } from '@renderer/components/forms/people'
import { Field, inputClass } from '@renderer/screens/crm/references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

const FREQUENCIES = ['Monthly', 'Quarterly', 'Annually', 'One-off', 'As needed']
const serviceLabel = (type: string): string => (SERVICE_LABELS as Record<string, string>)[type] ?? type.replace(/_/g, ' ')

interface Draft {
  existing: boolean
  service_type: string
  active: boolean
  fee: string
  frequency: string
  next_due: string
  last_completed: string
  assigned_to: string | null
  notes: string
}

const draftFrom = (s: ClientService): Draft => ({
  existing: true, service_type: s.service_type, active: s.active === 1, fee: penceToPounds(s.fee_pence), frequency: s.frequency ?? '', next_due: s.next_due?.slice(0, 10) ?? '',
  last_completed: s.last_completed?.slice(0, 10) ?? '', assigned_to: s.assigned_to, notes: s.notes ?? ''
})

function ServiceDialog({ client, taken, draft, onChange, onClose, onSaved }: {
  client: Client
  taken: ReadonlySet<string>
  draft: Draft
  onChange: (d: Draft) => void
  onClose: () => void
  onSaved: () => void
}): JSX.Element {
  const canAssign = useAuthStore((s) => s.user?.role === 'partner' || s.user?.role === 'manager')
  const people = usePeople()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]): void => onChange({ ...draft, [key]: value })
  const choices = (Object.keys(SERVICE_LABELS) as ServiceType[]).filter((t) => !taken.has(t) || t === draft.service_type)

  const save = async (): Promise<void> => {
    setError(null)
    if (!draft.service_type) return setError('Choose the service.')
    const fee = parsePounds(draft.fee, { label: 'The fee' })
    if (!fee.ok) return setError(fee.error)
    setBusy(true)
    const res = await window.api.upsertClientService({
      client_ref: client.ref ?? undefined,
      service_type: draft.service_type as ServiceType,
      active: draft.active ? 1 : 0,
      fee_pence: fee.pence,
      frequency: draft.frequency || null,
      next_due: draft.next_due || null,
      last_completed: draft.last_completed || null,
      notes: draft.notes.trim() || null,
      ...(canAssign ? { assigned_to: draft.assigned_to } : {})
    })
    setBusy(false)
    if (!res.success) return setError(res.error || 'The service couldn’t be saved.')
    onSaved()
  }

  return (
    <FormDialog
      open
      title={draft.existing ? serviceLabel(draft.service_type) : 'Add a service'}
      description={client.client_name}
      onClose={onClose}
      onSubmit={save}
      submitLabel={draft.existing ? 'Save' : 'Add service'}
      busy={busy}
      error={error}
      testid="service-dialog"
    >
      {!draft.existing && (
        <Field label="Service">
          <select className={inputClass} value={draft.service_type} onChange={(e) => set('service_type', e.target.value)} data-testid="service-type">
            <option value="">Choose…</option>
            {choices.map((t) => (
              <option key={t} value={t}>
                {SERVICE_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
      )}
      <label className="flex items-center gap-2 text-sm text-white/75">
        <input type="checkbox" checked={draft.active} onChange={(e) => set('active', e.target.checked)} />
        The practice provides this now
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Fee (£)" hint="Before VAT.">
          <input className={inputClass} inputMode="decimal" placeholder="0.00" value={draft.fee} onChange={(e) => set('fee', e.target.value)} data-testid="service-fee" />
        </Field>
        <Field label="How often">
          <select className={inputClass} value={draft.frequency} onChange={(e) => set('frequency', e.target.value)}>
            <option value="">Not recorded</option>
            {FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
            {draft.frequency && !FREQUENCIES.includes(draft.frequency) && <option value={draft.frequency}>{draft.frequency}</option>}
          </select>
        </Field>
        <Field label="Next due">
          <input type="date" className={inputClass} value={draft.next_due} onChange={(e) => set('next_due', e.target.value)} />
        </Field>
        <Field label="Last done">
          <input type="date" className={inputClass} value={draft.last_completed} onChange={(e) => set('last_completed', e.target.value)} />
        </Field>
      </div>
      {canAssign ? (
        <PersonSelect label="Who does it" value={draft.assigned_to} onChange={(v) => set('assigned_to', v)} people={people} />
      ) : (
        <Field label="Who does it" hint="Partners and managers choose who does the work.">
          <input className={inputClass} disabled value={draft.assigned_to ?? 'Nobody yet'} />
        </Field>
      )}
      <Field label="Notes">
        <textarea className={`${inputClass} min-h-[4rem]`} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </FormDialog>
  )
}

/**
 * The services the practice provides to a client: fee, how often, when next
 * due and who does it — added, changed and removed here.
 */
export function ServicesEditor({ client }: { client: Client }): JSX.Element {
  const hide = useUiStore((s) => s.hidePrivateData)
  const [services, setServices] = useState<ClientService[] | null>(null)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!client.ref) return
    try {
      setServices(await window.api.getClientServices(client.ref))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [client.ref])
  useEffect(() => {
    void load()
  }, [load])

  const remove = async (s: ClientService): Promise<void> => {
    if (!(await confirmAction({ title: `Remove ${serviceLabel(s.service_type)} from ${client.client_name}’s services?`, body: 'To keep it on record, mark it as no longer provided instead.', confirm: 'Remove service', tone: 'danger' }))) return
    setError(null)
    const res = await window.api.deleteClientService(s.id)
    if (!res.success) setError(res.error || 'The service couldn’t be removed.')
    await load()
  }

  if (!client.ref) return <p className="text-sm text-muted-foreground italic">Give the client a code to record its services.</p>
  const taken = new Set((services ?? []).map((s) => s.service_type))
  const sorted = [...(services ?? [])].sort((a, b) => b.active - a.active || serviceLabel(a.service_type).localeCompare(serviceLabel(b.service_type)))

  return (
    <div className="space-y-2" data-testid="services-editor">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Services</p>
        <button
          type="button"
          onClick={() =>
            setEditing({ existing: false, service_type: '', active: true, fee: '', frequency: '', next_due: '', last_completed: '', assigned_to: client.assigned_to, notes: '' })
          }
          className="flex h-6 items-center gap-1 rounded-lg bg-primary/10 px-2.5 text-[10px] font-medium text-primary hover:bg-primary/20"
          data-testid="service-new"
        >
          <Plus size={11} aria-hidden /> Add a service
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {services === null ? (
        <p className="text-xs text-muted-foreground" aria-busy="true">
          Loading…
        </p>
      ) : sorted.length === 0 ? (
        client.services ? (
          <div>
            <p className="mb-1.5 text-xs text-muted-foreground">From the older services list — add them here to record fees and dates:</p>
            <div className="flex flex-wrap gap-1.5">
              {client.services
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .map((s) => (
                  <span key={s} className="rounded-lg bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                    {s}
                  </span>
                ))}
            </div>
          </div>
        ) : (
          <p className="text-sm italic text-muted-foreground">No services recorded.</p>
        )
      ) : (
        <ul className="space-y-1.5">
          {sorted.map((s) => (
            <li key={s.id} className={`flex items-start justify-between gap-2 rounded-lg border border-border p-2.5 ${s.active ? '' : 'opacity-60'}`}>
              <div className="min-w-0">
                <p className="text-xs font-medium">
                  {serviceLabel(s.service_type)}
                  {!s.active && <span className="ml-1.5 text-[9px] text-muted-foreground">no longer provided</span>}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {[
                    s.frequency,
                    s.fee_pence != null ? (hide ? '••••' : formatPence(s.fee_pence)) : null,
                    s.next_due ? `next due ${dayText(s.next_due.slice(0, 10))}` : null,
                    s.assigned_to ? `with ${s.assigned_to}` : null
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No details yet'}
                </p>
              </div>
              <div className="flex shrink-0 gap-0.5">
                <button type="button" onClick={() => setEditing(draftFrom(s))} aria-label={`Change ${serviceLabel(s.service_type)}`} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                  <Pencil aria-hidden size={11} />
                </button>
                <button type="button" onClick={() => void remove(s)} aria-label={`Remove ${serviceLabel(s.service_type)}`} className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive">
                  <Trash2 aria-hidden size={11} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <ServiceDialog
          client={client}
          taken={taken}
          draft={editing}
          onChange={setEditing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void load()
          }}
        />
      )}
    </div>
  )
}
