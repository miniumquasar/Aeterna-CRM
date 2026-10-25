import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import type { CompliancePeriod, FilingStatus, ObligationType, OpenDeadline, PeriodInput } from '@shared/types'
import { OBLIGATION_LABELS, obligationPhrase } from '@shared/types'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { dayText } from '@renderer/lib/dates'
import { FormDialog } from '@renderer/components/forms/FormDialog'
import { PersonSelect, usePeople } from '@renderer/components/forms/people'
import { call, Field, inputClass, Notice, Section, smallButton } from '../references/ui'
import { dueText, STATUS_LABELS, whatText } from '../deadlines/worklist'
import { MarkFiledDialog } from '../deadlines/MarkFiledDialog'
import { confirmAction } from '@renderer/components/ui/Confirm'

const OPEN_STATUSES: readonly FilingStatus[] = ['not_started', 'information_requested', 'records_received', 'in_progress', 'awaiting_approval', 'unknown']
const isOpen = (p: CompliancePeriod): boolean => !p.filed_date && p.status !== 'filed' && p.status !== 'not_applicable'
const TONE = { late: 'text-rose-300', soon: 'text-amber-200/90', quiet: 'text-white/60' } as const

/** "Annual accounts · period to 31 Mar 2026". */
const periodText = (p: Pick<CompliancePeriod, 'obligation' | 'period_end' | 'tax_year'>): string =>
  whatText({ obligation: p.obligation, period_end: p.period_end, tax_year: p.tax_year } as OpenDeadline, dayText)

interface Draft {
  id: number | null
  obligation: ObligationType
  period_end: string
  tax_year: string
  due_date: string
  status: FilingStatus
  filed_date: string
  reference: string
  assigned_to: string | null
  notes: string
}

const draftFrom = (p: CompliancePeriod): Draft => ({
  id: p.id, obligation: p.obligation, period_end: p.period_end?.slice(0, 10) ?? '', tax_year: p.tax_year ?? '', due_date: p.due_date?.slice(0, 10) ?? '',
  status: p.status, filed_date: p.filed_date?.slice(0, 10) ?? '', reference: p.reference ?? '', assigned_to: p.assigned_to, notes: p.notes ?? ''
})
const newDraft = (): Draft => ({
  id: null, obligation: 'vat_return', period_end: '', tax_year: '', due_date: '', status: 'not_started', filed_date: '', reference: '', assigned_to: null, notes: ''
})

function PeriodDialog({ clientRef, draft, original, onChange, onClose, onSaved }: {
  clientRef: string
  draft: Draft
  original: CompliancePeriod | null
  onChange: (d: Draft) => void
  onClose: () => void
  onSaved: (message: string) => void
}): JSX.Element {
  const canAssign = useAuthStore((s) => s.user?.role === 'partner' || s.user?.role === 'manager')
  const people = usePeople()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]): void => onChange({ ...draft, [key]: value })
  const usesTaxYear = draft.obligation === 'self_assessment' || draft.obligation === 'p11d'

  const save = async (): Promise<void> => {
    setError(null)
    if (!draft.due_date) return setError('Choose the due date.')
    const input: PeriodInput =
      draft.id === null
        ? { client_ref: clientRef, obligation: draft.obligation }
        : { id: draft.id }
    Object.assign(input, {
      due_date: draft.due_date,
      period_end: draft.period_end || null,
      tax_year: draft.tax_year.trim() || null,
      status: draft.status,
      reference: draft.reference.trim() || null,
      notes: draft.notes.trim() || null,
      ...(draft.status === 'filed' ? { filed_date: draft.filed_date || null } : {}),
      ...(canAssign ? { assigned_to: draft.assigned_to } : {})
    })
    setBusy(true)
    const r = await window.api.registers.savePeriod(input)
    setBusy(false)
    if (!r.ok) return setError(r.error)
    onSaved(draft.id === null ? 'Deadline added.' : 'Deadline saved.')
  }

  return (
    <FormDialog
      open
      title={draft.id === null ? 'Add a deadline' : `${OBLIGATION_LABELS[draft.obligation]}`}
      description={original ? periodText(original) : 'For a return or payment the workbook didn’t bring in.'}
      onClose={onClose}
      onSubmit={save}
      submitLabel={draft.id === null ? 'Add deadline' : 'Save'}
      busy={busy}
      error={error}
      testid="period-dialog"
    >
      {draft.id === null && (
        <Field label="Kind">
          <select className={inputClass} value={draft.obligation} onChange={(e) => set('obligation', e.target.value as ObligationType)} data-testid="period-kind">
            {(Object.keys(OBLIGATION_LABELS) as ObligationType[]).map((o) => (
              <option key={o} value={o}>
                {OBLIGATION_LABELS[o]}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {usesTaxYear ? (
          <Field label="Tax year" hint="Like 2025-26">
            <input className={inputClass} value={draft.tax_year} onChange={(e) => set('tax_year', e.target.value)} />
          </Field>
        ) : (
          <Field label="Period ends">
            <input type="date" className={inputClass} value={draft.period_end} onChange={(e) => set('period_end', e.target.value)} />
          </Field>
        )}
        <Field label="Due">
          <input type="date" className={inputClass} value={draft.due_date} onChange={(e) => set('due_date', e.target.value)} data-testid="period-due" />
        </Field>
        <Field label="Where it stands">
          <select className={inputClass} value={draft.status} onChange={(e) => set('status', e.target.value as FilingStatus)}>
            {[...OPEN_STATUSES, 'filed' as const, 'not_applicable' as const].map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        {draft.status === 'filed' && (
          <Field label="Filed on" hint="Today if left blank.">
            <input type="date" className={inputClass} value={draft.filed_date} onChange={(e) => set('filed_date', e.target.value)} />
          </Field>
        )}
        <Field label="Reference">
          <input className={`${inputClass} font-mono`} value={draft.reference} onChange={(e) => set('reference', e.target.value)} />
        </Field>
        {canAssign ? (
          <PersonSelect label="With" nobody="The client’s person" value={draft.assigned_to} onChange={(v) => set('assigned_to', v)} people={people} />
        ) : (
          <Field label="With">
            <input className={inputClass} disabled value={draft.assigned_to ?? 'The client’s person'} />
          </Field>
        )}
      </div>
      <Field label="Notes">
        <textarea className={`${inputClass} min-h-[4rem]`} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </FormDialog>
  )
}

/**
 * The client's deadlines on its Client file: the open ones — from the register
 * and from the due dates on the client record — each of which can be marked
 * filed or not needed; the register's deadlines can be changed or added to;
 * and the ones already filed or closed, which can be opened again.
 */
export function DeadlinesPanel({ clientRef, onChanged }: { clientRef: string; onChanged?: () => void }): JSX.Element {
  const [open, setOpen] = useState<OpenDeadline[] | null>(null)
  const [periods, setPeriods] = useState<CompliancePeriod[]>([])
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [showClosed, setShowClosed] = useState(false)
  const [editing, setEditing] = useState<{ draft: Draft; original: CompliancePeriod | null } | null>(null)
  const [filing, setFiling] = useState<OpenDeadline | null>(null)

  const load = useCallback(async () => {
    setError(null)
    const [o, p] = await Promise.all([
      call(window.api.deadlines.list({ withinDays: 3650, clientRef }), setError),
      call(window.api.registers.getPeriods(clientRef), setError)
    ])
    if (o) setOpen(o)
    if (p) setPeriods(p)
  }, [clientRef])
  useEffect(() => {
    void load()
  }, [load])

  const byId = useMemo(() => new Map(periods.map((p) => [p.id, p])), [periods])
  const undated = periods.filter((p) => isOpen(p) && !p.due_date)
  const closed = periods.filter((p) => !isOpen(p))

  const changed = async (message: string): Promise<void> => {
    setEditing(null)
    setFiling(null)
    setNote(message)
    await load()
    onChanged?.()
  }

  const close = async (d: OpenDeadline, outcome: 'filed' | 'not_applicable', filedDate?: string, reference?: string | null): Promise<string | null> => {
    const r = await window.api.deadlines.complete({ key: d.key, outcome, filedDate: filedDate ?? null, reference: reference ?? null })
    if (!r.ok) return r.error
    await changed(`${OBLIGATION_LABELS[d.obligation]} ${outcome === 'filed' ? 'marked filed' : 'marked as not needed'}.`)
    return null
  }

  const reopen = async (p: CompliancePeriod): Promise<void> => {
    const r = await window.api.registers.savePeriod({ id: p.id, status: 'not_started' })
    if (!r.ok) setError(r.error)
    else await changed(`${OBLIGATION_LABELS[p.obligation]} opened again.`)
  }

  return (
    <Section
      title="Deadlines"
      description="What is due for this client, and what has been filed."
      actions={
        <button type="button" className={`${smallButton} inline-flex items-center gap-1`} onClick={() => setEditing({ draft: newDraft(), original: null })} data-testid="period-new">
          <Plus size={12} aria-hidden /> Add a deadline
        </button>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {note && (
        <p role="status" className="mb-2 text-sm text-emerald-200/90">
          {note}
        </p>
      )}
      {open === null ? (
        <p className="text-sm text-white/50" aria-busy="true">
          Loading deadlines…
        </p>
      ) : open.length === 0 && undated.length === 0 ? (
        <p className="text-sm text-white/50">Nothing open.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="client-deadlines">
            <thead>
              <tr className="border-b border-white/10 text-xs text-white/60">
                <th scope="col" className="py-1.5 pr-4 font-normal">Due</th>
                <th scope="col" className="py-1.5 pr-4 font-normal">Deadline</th>
                <th scope="col" className="py-1.5 pr-4 font-normal">Status</th>
                <th scope="col" className="py-1.5 pr-4 font-normal">With</th>
                <th scope="col" className="py-1.5 font-normal">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {open.map((d) => {
                const due = dueText(d.days)
                const period = d.source === 'register' ? byId.get(Number(d.key.slice(1))) : undefined
                return (
                  <tr key={d.key} className="border-b border-white/5">
                    <td className="whitespace-nowrap py-2 pr-4">
                      <span className="text-white/80">{dayText(d.due_date)}</span>
                      <span className={`ml-2 text-xs ${TONE[due.tone]}`}>{due.text}</span>
                    </td>
                    <td className="py-2 pr-4 text-white/75">{whatText(d, dayText)}</td>
                    <td className="py-2 pr-4 text-xs text-white/55">{d.status ? STATUS_LABELS[d.status] : <span className="text-white/60">Date from the client record</span>}</td>
                    <td className="py-2 pr-4 text-xs text-white/55">{d.person ?? 'Nobody yet'}</td>
                    <td className="whitespace-nowrap py-2 text-right">
                      <button type="button" className={smallButton} onClick={() => setFiling(d)} data-testid="period-file">
                        Mark filed
                      </button>
                      <button
                        type="button"
                        className={`${smallButton} ml-1`}
                        onClick={() =>
                          void (async () => {
                            if (!(await confirmAction({ title: `Mark the ${obligationPhrase(d.obligation)} due ${dayText(d.due_date)} as not needed?`, body: 'It leaves the deadline lists. It can be opened again here.', confirm: 'Mark as not needed' }))) return
                            const failed = await close(d, 'not_applicable')
                            if (failed) setError(failed)
                          })()
                        }
                      >
                        Not needed
                      </button>
                      {period && (
                        <button type="button" className={`${smallButton} ml-1`} onClick={() => setEditing({ draft: draftFrom(period), original: period })}>
                          Change
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
              {undated.map((p) => (
                <tr key={`u${p.id}`} className="border-b border-white/5">
                  <td className="py-2 pr-4 text-white/60">No due date</td>
                  <td className="py-2 pr-4 text-white/75">{periodText(p)}</td>
                  <td className="py-2 pr-4 text-xs text-white/55">{STATUS_LABELS[p.status]}</td>
                  <td className="py-2 pr-4 text-xs text-white/55">{p.assigned_to ?? 'The client’s person'}</td>
                  <td className="py-2 text-right">
                    <button type="button" className={smallButton} onClick={() => setEditing({ draft: draftFrom(p), original: p })}>
                      Change
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {closed.length > 0 && (
        <div className="mt-4">
          <button type="button" className="text-xs text-aether/90 underline-offset-2 hover:underline" aria-expanded={showClosed} onClick={() => setShowClosed((v) => !v)}>
            {showClosed ? 'Hide' : 'Show'} filed and closed ({closed.length})
          </button>
          {showClosed && (
            <ul className="mt-2 divide-y divide-white/5 rounded-xl border border-white/10" data-testid="client-deadlines-closed">
              {closed.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="text-white/70">
                    {periodText(p)}
                    <span className="ml-2 text-xs text-white/60">
                      {p.status === 'not_applicable' ? 'Not needed' : `Filed ${p.filed_date ? dayText(p.filed_date.slice(0, 10)) : ''}`}
                      {p.reference && <span className="ml-1 font-mono">· {p.reference}</span>}
                    </span>
                  </span>
                  <span className="flex gap-1">
                    <button type="button" className={smallButton} onClick={() => setEditing({ draft: draftFrom(p), original: p })}>
                      Change
                    </button>
                    <button type="button" className={smallButton} onClick={() => void reopen(p)}>
                      Open again
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {editing && (
        <PeriodDialog
          clientRef={clientRef}
          draft={editing.draft}
          original={editing.original}
          onChange={(draft) => setEditing({ ...editing, draft })}
          onClose={() => setEditing(null)}
          onSaved={(m) => void changed(m)}
        />
      )}
      {filing && (
        <MarkFiledDialog
          title={`Mark filed: ${OBLIGATION_LABELS[filing.obligation]}`}
          description={`${whatText(filing, dayText)} · due ${dayText(filing.due_date)}`}
          onClose={() => setFiling(null)}
          save={(date, reference) => close(filing, 'filed', date, reference)}
        />
      )}
    </Section>
  )
}
