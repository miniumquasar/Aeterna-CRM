import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Clock, Pencil, Plus, PoundSterling, Search } from 'lucide-react'
import type { ARSummary, Payment } from '@shared/types'
import { formatPence, parsePounds, penceToPounds, vatOn } from '@shared/money'
import { useUiStore } from '@renderer/stores/ui'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { dayText, todayIso } from '@renderer/lib/dates'
import { openClient } from '@renderer/lib/open-client'
import { ClientCombobox } from '@renderer/components/forms/ClientCombobox'
import { FormDialog, primaryButton } from '@renderer/components/forms/FormDialog'
import { useClientOptions } from '@renderer/components/forms/people'
import { dangerButton, Field, inputClass, Notice, smallButton } from './references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

const inDays = (n: number): string => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return todayIso(d)
}

type Shown = 'pending' | 'part paid' | 'overdue' | 'paid' | 'cancelled'

/**
 * What an invoice's state is, from what is still owed on it after receipts (the
 * same working as every balance): settled, part paid, overdue or not yet due.
 */
export const shownStatus = (p: Payment, today = todayIso()): Shown => {
  if (p.status === 'cancelled') return 'cancelled'
  const gross = (p.amount_pence ?? 0) + (p.vat_pence ?? 0)
  const owed = p.owed_pence ?? gross
  if (p.status === 'paid' || owed <= 0) return 'paid'
  if (p.due_date && p.due_date < today) return 'overdue'
  return owed < gross ? 'part paid' : 'pending'
}

const STATUS_TEXT: Record<Shown, string> = { pending: 'Open', 'part paid': 'Part paid', overdue: 'Overdue', paid: 'Paid', cancelled: 'Cancelled' }
const STATUS_TONE: Record<Shown, string> = {
  pending: 'border-white/15 text-white/70',
  'part paid': 'border-amber-300/30 text-amber-100/90',
  overdue: 'border-rose-400/40 text-rose-200',
  paid: 'border-emerald-400/30 text-emerald-200/90',
  cancelled: 'border-white/10 text-white/60'
}

type Filter = 'all' | 'open' | 'overdue' | 'paid' | 'cancelled'
const FILTERS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' }
]
const inFilter = (s: Shown, f: Filter): boolean =>
  f === 'all' || (f === 'open' ? s === 'pending' || s === 'part paid' || s === 'overdue' : f === 'overdue' ? s === 'overdue' : s === f)

/** What the invoice form holds: amounts as typed, in pounds. */
interface Draft {
  id: number | null
  client_ref: string | null
  invoice_no: string
  net: string
  vat: string
  addVat: boolean
  invoice_date: string
  due_date: string
  notes: string
  /** Open, paid or cancelled; an older "overdue" invoice is open. */
  status: 'pending' | 'paid' | 'cancelled'
  paid_date: string
  payment_method: string
}

const newDraft = (): Draft => ({
  id: null, client_ref: null, invoice_no: '', net: '', vat: '', addVat: true, invoice_date: todayIso(), due_date: inDays(14), notes: '',
  status: 'pending', paid_date: '', payment_method: ''
})

const draftFrom = (p: Payment): Draft => {
  const net = p.amount_pence ?? 0
  const vat = p.vat_pence ?? 0
  return {
    id: p.id,
    client_ref: p.client_ref,
    invoice_no: p.invoice_no ?? '',
    net: penceToPounds(net),
    vat: penceToPounds(vat),
    addVat: vat > 0 && vat === vatOn(net, 20),
    invoice_date: p.invoice_date ?? '',
    due_date: p.due_date ?? '',
    notes: p.notes ?? '',
    status: p.status === 'paid' ? 'paid' : p.status === 'cancelled' ? 'cancelled' : 'pending',
    paid_date: p.paid_date ?? '',
    payment_method: p.payment_method ?? ''
  }
}

const METHODS = ['BACS', 'Card', 'Cheque', 'Cash', 'Standing order', 'Direct debit'] as const

/** Creates an invoice, or changes one: its details, and whether it is open, paid or cancelled. */
function InvoiceDialog({
  draft,
  original,
  onChange,
  onClose,
  onSaved
}: {
  draft: Draft
  original: Payment | null
  onChange: (d: Draft) => void
  onClose: () => void
  onSaved: (message: string) => void
}): JSX.Element {
  const isPartner = useAuthStore((s) => s.user?.role === 'partner')
  const { clients } = useClientOptions()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]): void => onChange({ ...draft, [key]: value })

  // Net and VAT are typed in pounds and saved in whole pence.
  const net = parsePounds(draft.net, { label: 'The amount' })
  const vatTyped = parsePounds(draft.vat, { label: 'The VAT' })
  const netPence = net.ok ? net.pence : null
  const vatPence = draft.addVat ? (netPence !== null ? vatOn(netPence, 20) : null) : vatTyped.ok ? vatTyped.pence : null
  const grossPence = netPence !== null ? netPence + (vatPence ?? 0) : null
  const received = original && original.owed_pence !== undefined ? (original.amount_pence ?? 0) + (original.vat_pence ?? 0) - original.owed_pence : 0
  const originalStatus = original ? draftFrom(original).status : 'pending'

  const save = async (): Promise<void> => {
    setError(null)
    if (!draft.client_ref) return setError('Choose the client the invoice is for.')
    if (!net.ok) return setError(net.error)
    if (netPence === null || netPence === 0) return setError('Enter the amount, before VAT.')
    if (!draft.addVat && !vatTyped.ok) return setError(vatTyped.error)
    const values: Partial<Payment> = {
      client_ref: draft.client_ref,
      invoice_no: draft.invoice_no.trim() || null,
      amount_pence: netPence,
      vat_pence: vatPence ?? 0,
      invoice_date: draft.invoice_date || null,
      due_date: draft.due_date || null,
      notes: draft.notes.trim() || null
    }
    if (draft.id === null || draft.status !== originalStatus) values.status = draft.status
    if (draft.status === 'paid') {
      values.paid_date = draft.paid_date || null
      values.payment_method = draft.payment_method || null
    }
    setBusy(true)
    const res = draft.id === null ? await window.api.createPayment(values) : await window.api.updatePayment(draft.id, values)
    setBusy(false)
    if (!res.success) return setError(res.error || 'The invoice couldn’t be saved.')
    onSaved(draft.id === null ? 'Invoice added.' : 'Invoice saved.')
  }

  const remove = async (): Promise<void> => {
    if (draft.id === null || !original) return
    if (!(await confirmAction({ title: `Delete invoice ${original.invoice_no || original.id}?`, body: 'The practice must normally keep invoices for six years. Cancelling it keeps the record.', confirm: 'Delete invoice', tone: 'danger' }))) return
    setBusy(true)
    const res = await window.api.deletePayment(draft.id)
    setBusy(false)
    if (!res.success) return setError(res.error || 'The invoice couldn’t be deleted.')
    onSaved('Invoice deleted.')
  }

  return (
    <FormDialog
      open
      title={draft.id === null ? 'New invoice' : `Invoice ${original?.invoice_no || draft.id}`}
      description={
        original ? (
          <>
            {original.client_name}
            {received > 0 && ` · ${formatPence(received)} received against it`}
          </>
        ) : undefined
      }
      onClose={onClose}
      onSubmit={save}
      submitLabel={draft.id === null ? 'Add invoice' : 'Save'}
      busy={busy}
      error={error}
      testid="invoice-dialog"
      actions={
        draft.id !== null && isPartner ? (
          <button type="button" className={dangerButton} onClick={() => void remove()} disabled={busy}>
            Delete
          </button>
        ) : undefined
      }
    >
      <ClientCombobox clients={clients} value={draft.client_ref} onChange={(ref) => set('client_ref', ref)} testid="invoice-client" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Invoice number" hint={draft.id === null ? 'Leave blank to number it after the last invoice.' : undefined}>
          <input className={inputClass} value={draft.invoice_no} onChange={(e) => set('invoice_no', e.target.value)} data-testid="invoice-number" />
        </Field>
        <Field label="Amount before VAT (£)">
          <input className={inputClass} inputMode="decimal" placeholder="0.00" value={draft.net} onChange={(e) => set('net', e.target.value)} data-testid="invoice-net" />
        </Field>
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 pb-2 text-sm text-white/70">
          <input type="checkbox" checked={draft.addVat} onChange={(e) => set('addVat', e.target.checked)} />
          Add VAT at 20%
        </label>
        <Field label="VAT (£)">
          <input
            className={inputClass}
            inputMode="decimal"
            placeholder="0.00"
            disabled={draft.addVat}
            value={draft.addVat ? (vatPence !== null ? penceToPounds(vatPence) : '') : draft.vat}
            onChange={(e) => set('vat', e.target.value)}
          />
        </Field>
      </div>
      <p className="text-sm text-white/55" aria-live="polite">
        Total <span className="font-medium tabular-nums text-white/90">{grossPence !== null ? formatPence(grossPence) : '—'}</span>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Invoice date">
          <input type="date" className={inputClass} value={draft.invoice_date} onChange={(e) => set('invoice_date', e.target.value)} />
        </Field>
        <Field label="Due date">
          <input type="date" className={inputClass} value={draft.due_date} onChange={(e) => set('due_date', e.target.value)} />
        </Field>
      </div>
      <Field label="What it is for">
        <input className={inputClass} value={draft.notes} placeholder="Annual accounts fee 2025" onChange={(e) => set('notes', e.target.value)} />
      </Field>
      {draft.id !== null && (
        <fieldset className="space-y-3 rounded-xl border border-white/10 p-3">
          <legend className="px-1 text-xs text-white/55">Where it stands</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Where the invoice stands">
            {(
              [
                ['pending', 'Open'],
                ['paid', 'Paid'],
                ['cancelled', 'Cancelled']
              ] as const
            ).map(([value, label]) => (
              <label key={value} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-sm ${draft.status === value ? 'border-aether/50 bg-aether/[0.1] text-white' : 'border-white/10 text-white/60 hover:border-white/20'}`}>
                <input type="radio" className="sr-only" name="invoice-status" value={value} checked={draft.status === value} onChange={() => set('status', value)} />
                {label}
              </label>
            ))}
          </div>
          {draft.status === 'paid' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Date paid" hint="Today if left blank.">
                <input type="date" className={inputClass} value={draft.paid_date} max={todayIso()} onChange={(e) => set('paid_date', e.target.value)} />
              </Field>
              <Field label="How it was paid">
                <select className={inputClass} value={draft.payment_method} onChange={(e) => set('payment_method', e.target.value)}>
                  <option value="">Not recorded</option>
                  {METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                  {draft.payment_method && !(METHODS as readonly string[]).includes(draft.payment_method) && <option value={draft.payment_method}>{draft.payment_method}</option>}
                </select>
              </Field>
            </div>
          )}
          {draft.status === 'paid' && (
            <p className="text-xs text-white/60">Marked paid, it is settled whether or not a receipt covers it. To record money as it arrives, add a receipt on the client’s record instead.</p>
          )}
          {draft.status === 'cancelled' && originalStatus !== 'cancelled' && (
            <p className="text-xs text-amber-100/80">
              A cancelled invoice no longer counts as owed.{received > 0 ? ' The money received against it becomes a credit for the client.' : ''}
            </p>
          )}
        </fieldset>
      )}
    </FormDialog>
  )
}

function Figure({ title, pence, icon, note, tone }: { title: string; pence: number; icon: JSX.Element; note?: string; tone: string }): JSX.Element {
  const hide = useUiStore((s) => s.hidePrivateData)
  return (
    <div className="min-w-[12rem] flex-1 rounded-2xl border border-white/10 bg-white/[0.02] px-5 py-4">
      <p className="flex items-center gap-2 text-xs text-white/50">
        <span className={tone} aria-hidden>
          {icon}
        </span>
        {title}
      </p>
      <p className="mt-1 text-2xl font-light tabular-nums text-white/90">{hide ? '••••••' : formatPence(pence)}</p>
      {note && !hide && <p className="mt-0.5 text-xs text-rose-300">{note}</p>}
    </div>
  )
}

/**
 * Billing → Invoices and payments: every invoice with what is still owed on it,
 * the practice's figures, and adding or changing an invoice — its details, and
 * whether it is open, paid or cancelled. Only partners delete an invoice.
 */
export function Payments(): JSX.Element {
  const hide = useUiStore((s) => s.hidePrivateData)
  const [payments, setPayments] = useState<Payment[] | null>(null)
  const [summary, setSummary] = useState<ARSummary | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('open')
  const [editing, setEditing] = useState<{ draft: Draft; original: Payment | null } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([window.api.getPayments(), window.api.getARSummary()])
      setPayments(p)
      setSummary(s)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const today = todayIso()
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (payments ?? [])
      .map((p) => ({ p, status: shownStatus(p, today) }))
      .filter(({ p, status }) => inFilter(status, filter) && (!q || [p.client_name, p.client_ref, p.invoice_no, p.notes].some((v) => v?.toLowerCase().includes(q))))
  }, [payments, query, filter, today])

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: 0, open: 0, overdue: 0, paid: 0, cancelled: 0 }
    for (const p of payments ?? []) {
      const s = shownStatus(p, today)
      for (const f of FILTERS) if (inFilter(s, f.value)) c[f.value] += 1
    }
    return c
  }, [payments, today])

  const saved = (message: string): void => {
    setEditing(null)
    setNote(message)
    void load()
  }

  if (error) return <Notice tone="error">{error}</Notice>

  return (
    <div className="max-w-6xl space-y-6" data-testid="payments-screen">
      <div className="flex flex-wrap items-stretch gap-3">
        <Figure title="Invoiced, with VAT" pence={summary?.invoiced_pence ?? 0} icon={<PoundSterling aria-hidden size={13} />} tone="text-aether" />
        <Figure title="Received" pence={summary?.received_pence ?? 0} icon={<CheckCircle2 aria-hidden size={13} />} tone="text-emerald-300" />
        <Figure
          title="Owed"
          pence={summary?.outstanding_pence ?? 0}
          icon={<Clock aria-hidden size={13} />}
          tone="text-amber-200"
          note={summary && summary.overdue_pence > 0 ? `${formatPence(summary.overdue_pence)} overdue on ${summary.overdue_count} invoice${summary.overdue_count === 1 ? '' : 's'}` : undefined}
        />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="relative flex min-w-[16rem] flex-1 flex-col gap-1">
          <span className="text-xs text-white/55">Find</span>
          <Search size={14} className="pointer-events-none absolute bottom-3 left-3 text-white/45" aria-hidden />
          <input className={`${inputClass} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Client, invoice number or what it was for" />
        </label>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Which invoices">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={`rounded-lg border px-3 py-2 text-xs ${filter === f.value ? 'border-aether/50 bg-aether/[0.1] text-white' : 'border-white/10 text-white/60 hover:border-white/20'}`}
            >
              {f.label} <span className="tabular-nums text-white/60">{counts[f.value]}</span>
            </button>
          ))}
        </div>
        <button type="button" className={`${primaryButton} flex items-center gap-1.5`} onClick={() => setEditing({ draft: newDraft(), original: null })} data-testid="invoice-new">
          <Plus size={14} aria-hidden /> New invoice
        </button>
      </div>

      {note && (
        <p role="status" className="text-sm text-emerald-200/90">
          {note}
        </p>
      )}

      {payments === null ? (
        <p className="text-sm text-white/50" aria-busy="true">
          Loading invoices…
        </p>
      ) : rows.length === 0 ? (
        <Notice>{payments.length === 0 ? 'No invoices yet. Add one with New invoice.' : 'No invoice matches these choices.'}</Notice>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-white/60">
                <th scope="col" className="px-4 py-2.5 font-normal">Invoice</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Client</th>
                <th scope="col" className="px-4 py-2.5 text-right font-normal">Total</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Dated</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Due</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Status</th>
                <th scope="col" className="px-4 py-2.5 font-normal">
                  <span className="sr-only">Change</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, status }) => {
                const total = (p.amount_pence ?? 0) + (p.vat_pence ?? 0)
                const owed = p.owed_pence ?? total
                return (
                  <tr key={p.id} className="border-b border-white/5 last:border-0" data-testid="invoice-row">
                    <td className="px-4 py-2.5 font-mono text-xs text-white/75">{p.invoice_no || '—'}</td>
                    <td className="px-4 py-2.5">
                      {p.client_ref ? (
                        <button type="button" className="text-left text-white/85 underline-offset-2 hover:text-aether hover:underline" onClick={() => p.client_ref && openClient({ id: 0, ref: p.client_ref })}>
                          {p.client_name}
                        </button>
                      ) : (
                        <span className="text-white/60">{p.client_name || 'No client'}</span>
                      )}
                      {p.notes && <span className="block max-w-[22rem] truncate text-xs text-white/60">{p.notes}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      <span className="text-white/90">{hide ? '••••' : formatPence(total)}</span>
                      {!hide && (status === 'part paid' || (status === 'overdue' && owed < total)) && <span className="block text-xs text-amber-200/80">{formatPence(owed)} owed</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-white/60">{p.invoice_date ? dayText(p.invoice_date) : '—'}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-white/60">{p.due_date ? dayText(p.due_date) : '—'}</td>
                    <td className="px-4 py-2.5">
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] ${STATUS_TONE[status]}`}>{STATUS_TEXT[status]}</span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        className={`${smallButton} inline-flex items-center gap-1`}
                        onClick={() => {
                          setNote(null)
                          setEditing({ draft: draftFrom(p), original: p })
                        }}
                        aria-label={`Change invoice ${p.invoice_no || p.id}`}
                        data-testid="invoice-edit"
                      >
                        <Pencil size={11} aria-hidden /> Change
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <InvoiceDialog
          draft={editing.draft}
          original={editing.original}
          onChange={(draft) => setEditing({ ...editing, draft })}
          onClose={() => setEditing(null)}
          onSaved={saved}
        />
      )}
    </div>
  )
}
