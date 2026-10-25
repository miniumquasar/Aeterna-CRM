import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pencil, Plus, Search } from 'lucide-react'
import type { HmrcSubmission, ObligationType, OpenDeadline } from '@shared/types'
import { OBLIGATION_LABELS } from '@shared/types'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { dayText, todayIso } from '@renderer/lib/dates'
import { openClient } from '@renderer/lib/open-client'
import { ClientCombobox } from '@renderer/components/forms/ClientCombobox'
import { FormDialog, primaryButton } from '@renderer/components/forms/FormDialog'
import { PersonSelect, useClientOptions, usePeople } from '@renderer/components/forms/people'
import { call, dangerButton, Field, inputClass, Notice, smallButton } from './references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

/** What can be submitted, the code kept on the record, and the deadline it files. */
export const SUBMISSION_TYPES: ReadonlyArray<{ code: string; label: string; files?: ObligationType }> = [
  { code: 'VAT', label: 'VAT return', files: 'vat_return' },
  { code: 'CT600', label: 'Corporation tax return (CT600)', files: 'ct600' },
  { code: 'SA100', label: 'Self assessment (SA100)', files: 'self_assessment' },
  { code: 'SA800', label: 'Partnership return (SA800)', files: 'self_assessment' },
  { code: 'SA900', label: 'Trust and estate return (SA900)', files: 'self_assessment' },
  { code: 'PAYE', label: 'Payroll (RTI)', files: 'payroll_rti' },
  { code: 'P11D', label: 'P11D', files: 'p11d' },
  { code: 'CIS', label: 'CIS return', files: 'cis_return' },
  { code: 'Other', label: 'Something else' }
]
const typeLabel = (code: string): string => SUBMISSION_TYPES.find((t) => t.code === code)?.label ?? code
const OUTCOMES = ['Pending', 'Accepted', 'Rejected', 'Error'] as const
const METHODS = ['Agent software', 'HMRC online services', 'By the client', 'Paper']

interface Draft {
  id: number | null
  client_ref: string | null
  submission_type: string
  tax_year: string
  filed_period: string
  date_submitted: string
  submitted_by: string | null
  method: string
  reference_no: string
  submission_ref: string
  acknowledgement: string
  outcome: string
  hmrc_response: string
  notes: string
}

const newDraft = (me: string | null): Draft => ({
  id: null, client_ref: null, submission_type: 'VAT', tax_year: '', filed_period: '', date_submitted: todayIso(), submitted_by: me, method: '',
  reference_no: '', submission_ref: '', acknowledgement: '', outcome: 'Pending', hmrc_response: '', notes: ''
})

const draftFrom = (s: HmrcSubmission): Draft => ({
  id: s.id, client_ref: s.client_ref, submission_type: s.submission_type, tax_year: s.tax_year ?? '', filed_period: s.filed_period ?? '',
  date_submitted: (s.date_submitted ?? '').slice(0, 10), submitted_by: s.submitted_by, method: s.method ?? '', reference_no: s.reference_no ?? '',
  submission_ref: s.submission_ref ?? '', acknowledgement: s.acknowledgement ?? '', outcome: s.outcome ?? '', hmrc_response: s.hmrc_response ?? '',
  notes: s.notes ?? ''
})

/** "VAT return · period to 30 Jun 2026, due 7 Aug 2026". */
const deadlineText = (d: OpenDeadline): string =>
  `${OBLIGATION_LABELS[d.obligation]}${d.period_end ? ` · period to ${dayText(d.period_end.slice(0, 10))}` : d.tax_year ? ` · ${d.tax_year}` : ''}, due ${dayText(d.due_date)}`

function SubmissionDialog({ draft, original, onChange, onClose, onSaved }: {
  draft: Draft
  original: HmrcSubmission | null
  onChange: (d: Draft) => void
  onClose: () => void
  onSaved: (message: string) => void
}): JSX.Element {
  const isPartner = useAuthStore((s) => s.user?.role === 'partner')
  const { clients } = useClientOptions()
  const people = usePeople()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<OpenDeadline[]>([])
  const set = <K extends keyof Draft>(key: K, value: Draft[K]): void => onChange({ ...draft, [key]: value })

  // A new submission can close the deadline it files: the client's open ones, the likeliest first.
  const files = SUBMISSION_TYPES.find((t) => t.code === draft.submission_type)?.files
  useEffect(() => {
    if (draft.id !== null || !draft.client_ref) {
      setOpen([])
      return
    }
    let live = true
    void call(window.api.deadlines.list({ withinDays: 365 }), () => undefined).then((list) => {
      if (live) setOpen((list ?? []).filter((d) => d.client_ref === draft.client_ref))
    })
    return () => {
      live = false
    }
  }, [draft.id, draft.client_ref])
  const choices = useMemo(() => [...open].sort((a, b) => Number(b.obligation === files) - Number(a.obligation === files) || a.due_date.localeCompare(b.due_date)), [open, files])
  // The likeliest deadline is chosen until the person chooses another (or none).
  const [closesChoice, setClosesChoice] = useState<string | null>(null)
  const closes = closesChoice ?? choices.find((d) => d.obligation === files)?.key ?? ''

  const save = async (): Promise<void> => {
    setError(null)
    if (!draft.client_ref) return setError('Choose the client.')
    // The deadline it files says which period and tax year, when they aren't typed.
    const filed = draft.id === null ? choices.find((d) => d.key === closes) : undefined
    const values: Partial<HmrcSubmission> = {
      client_ref: draft.client_ref,
      submission_type: draft.submission_type,
      tax_year: draft.tax_year.trim() || filed?.tax_year || null,
      filed_period: draft.filed_period.trim() || (filed?.period_end ? `Period to ${dayText(filed.period_end.slice(0, 10))}` : null),
      date_submitted: draft.date_submitted || null,
      submitted_by: draft.submitted_by,
      method: draft.method.trim() || null,
      reference_no: draft.reference_no.trim() || null,
      submission_ref: draft.submission_ref.trim() || null,
      acknowledgement: draft.acknowledgement.trim() || null,
      outcome: draft.outcome || null,
      hmrc_response: draft.hmrc_response.trim() || null,
      notes: draft.notes.trim() || null
    }
    setBusy(true)
    const res = draft.id === null ? await window.api.createHmrcSubmission(values) : await window.api.updateHmrcSubmission(draft.id, values)
    if (!res.success) {
      setBusy(false)
      return setError(res.error || 'The submission couldn’t be saved.')
    }
    let message = draft.id === null ? 'Submission logged.' : 'Submission saved.'
    if (draft.id === null && closes) {
      const closed = await window.api.deadlines.complete({ key: closes, outcome: 'filed', filedDate: draft.date_submitted || null, reference: values.reference_no ?? null })
      message = closed.ok ? 'Submission logged, and the deadline it files is closed.' : `Submission logged. The deadline couldn’t be closed: ${closed.error}`
    }
    setBusy(false)
    onSaved(message)
  }

  const remove = async (): Promise<void> => {
    if (draft.id === null) return
    if (!(await confirmAction({ title: 'Delete this submission record?', body: 'The practice must normally keep it for six years.', confirm: 'Delete record', tone: 'danger' }))) return
    setBusy(true)
    const res = await window.api.deleteHmrcSubmission(draft.id)
    setBusy(false)
    if (!res.success) return setError(res.error || 'It couldn’t be deleted.')
    onSaved('Submission deleted.')
  }

  return (
    <FormDialog
      open
      title={draft.id === null ? 'Log a submission to HMRC' : 'Submission to HMRC'}
      description={original?.client_name ?? undefined}
      onClose={onClose}
      onSubmit={save}
      submitLabel={draft.id === null ? 'Log submission' : 'Save'}
      busy={busy}
      error={error}
      width="max-w-2xl"
      testid="hmrc-dialog"
      actions={
        draft.id !== null && isPartner ? (
          <button type="button" className={dangerButton} onClick={() => void remove()} disabled={busy}>
            Delete
          </button>
        ) : undefined
      }
    >
      <ClientCombobox clients={clients} value={draft.client_ref} onChange={(ref) => set('client_ref', ref)} testid="hmrc-client" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="What was submitted">
          <select className={inputClass} value={draft.submission_type} onChange={(e) => set('submission_type', e.target.value)} data-testid="hmrc-type">
            {SUBMISSION_TYPES.map((t) => (
              <option key={t.code} value={t.code}>
                {t.label}
              </option>
            ))}
            {!SUBMISSION_TYPES.some((t) => t.code === draft.submission_type) && <option value={draft.submission_type}>{draft.submission_type}</option>}
          </select>
        </Field>
        <Field label="Date submitted">
          <input type="date" className={inputClass} max={todayIso()} value={draft.date_submitted} onChange={(e) => set('date_submitted', e.target.value)} />
        </Field>
      </div>
      {draft.id === null && draft.client_ref && (
        <Field label="The deadline this files" hint={choices.length ? 'It is closed as filed on the date submitted, with the reference.' : 'This client has no open deadlines.'}>
          <select className={inputClass} value={closes} onChange={(e) => setClosesChoice(e.target.value)} disabled={!choices.length} data-testid="hmrc-closes">
            <option value="">None of these</option>
            {choices.map((d) => (
              <option key={d.key} value={d.key}>
                {deadlineText(d)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tax year" hint="Like 2025-26">
          <input className={inputClass} value={draft.tax_year} onChange={(e) => set('tax_year', e.target.value)} />
        </Field>
        <Field label="Period" hint="Like Q2 2026, or the period end">
          <input className={inputClass} value={draft.filed_period} onChange={(e) => set('filed_period', e.target.value)} />
        </Field>
        <PersonSelect label="Submitted by" nobody="Not recorded" value={draft.submitted_by} onChange={(v) => set('submitted_by', v)} people={people} />
        <Field label="How">
          <input className={inputClass} list="hmrc-methods" value={draft.method} onChange={(e) => set('method', e.target.value)} />
          <datalist id="hmrc-methods">
            {METHODS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        <Field label="HMRC receipt reference">
          <input className={`${inputClass} font-mono`} value={draft.reference_no} onChange={(e) => set('reference_no', e.target.value)} data-testid="hmrc-reference" />
        </Field>
        <Field label="Submission or correlation ID">
          <input className={`${inputClass} font-mono`} value={draft.submission_ref} onChange={(e) => set('submission_ref', e.target.value)} />
        </Field>
        <Field label="Acknowledgement (IRmark)">
          <input className={`${inputClass} font-mono`} value={draft.acknowledgement} onChange={(e) => set('acknowledgement', e.target.value)} />
        </Field>
        <Field label="Outcome">
          <select className={inputClass} value={draft.outcome} onChange={(e) => set('outcome', e.target.value)}>
            <option value="">Not recorded</option>
            {OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
            {draft.outcome && !(OUTCOMES as readonly string[]).includes(draft.outcome) && <option value={draft.outcome}>{draft.outcome}</option>}
          </select>
        </Field>
      </div>
      <Field label="HMRC’s response">
        <textarea className={`${inputClass} min-h-[4rem]`} value={draft.hmrc_response} onChange={(e) => set('hmrc_response', e.target.value)} />
      </Field>
      <Field label="Notes">
        <textarea className={`${inputClass} min-h-[4rem]`} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </FormDialog>
  )
}

const OUTCOME_TONE: Record<string, string> = {
  accepted: 'border-emerald-400/30 text-emerald-200/90',
  success: 'border-emerald-400/30 text-emerald-200/90',
  pending: 'border-amber-300/30 text-amber-100/90',
  processing: 'border-amber-300/30 text-amber-100/90',
  rejected: 'border-rose-400/40 text-rose-200',
  error: 'border-rose-400/40 text-rose-200'
}

/**
 * Compliance → HMRC and AML: the returns sent to HMRC, with their references
 * and outcomes. Logging one can close the deadline it files. Only partners
 * delete a submission record, since the practice must keep it.
 */
export function HMRC(): JSX.Element {
  const me = useAuthStore((s) => s.user)
  const [items, setItems] = useState<HmrcSubmission[] | null>(null)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [editing, setEditing] = useState<{ draft: Draft; original: HmrcSubmission | null } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setItems(await window.api.getHmrcSubmissions())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const kinds = useMemo(() => [...new Set((items ?? []).map((s) => s.submission_type))].sort(), [items])
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (items ?? []).filter(
      (s) => (kind === 'all' || s.submission_type === kind) && (!q || [s.client_name, s.client_ref, s.reference_no, s.acknowledgement, s.filed_period, s.tax_year].some((v) => v?.toLowerCase().includes(q)))
    )
  }, [items, query, kind])

  if (error) return <Notice tone="error">{error}</Notice>

  return (
    <section aria-labelledby="hmrc-title" className="max-w-6xl space-y-4" data-testid="hmrc-screen">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="hmrc-title" className="text-base font-medium text-white/90">
            Submissions to HMRC
          </h2>
          <p className="mt-1 text-sm text-white/50">Returns sent, with HMRC’s references and what came back.</p>
        </div>
        <button
          type="button"
          className={`${primaryButton} flex items-center gap-1.5`}
          onClick={() => {
            setNote(null)
            setEditing({ draft: newDraft(me?.name ?? null), original: null })
          }}
          data-testid="hmrc-new"
        >
          <Plus size={14} aria-hidden /> Log a submission
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="relative flex min-w-[16rem] flex-1 flex-col gap-1">
          <span className="text-xs text-white/55">Find</span>
          <Search size={14} className="pointer-events-none absolute bottom-3 left-3 text-white/45" aria-hidden />
          <input className={`${inputClass} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Client, reference or period" />
        </label>
        <label className="flex w-64 flex-col gap-1">
          <span className="text-xs text-white/55">What</span>
          <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="all">Everything</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {typeLabel(k)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {note && (
        <p role="status" className="text-sm text-emerald-200/90">
          {note}
        </p>
      )}
      {items === null ? (
        <p className="text-sm text-white/50" aria-busy="true">
          Loading submissions…
        </p>
      ) : rows.length === 0 ? (
        <Notice>{items.length === 0 ? 'No submissions logged yet.' : 'No submission matches these choices.'}</Notice>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-white/60">
                <th scope="col" className="px-4 py-2.5 font-normal">Submitted</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Client</th>
                <th scope="col" className="px-4 py-2.5 font-normal">What</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Period</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Reference</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Outcome</th>
                <th scope="col" className="px-4 py-2.5 font-normal">
                  <span className="sr-only">Change</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="border-b border-white/5 last:border-0" data-testid="hmrc-row">
                  <td className="whitespace-nowrap px-4 py-2.5 text-white/75">{s.date_submitted ? dayText(s.date_submitted.slice(0, 10)) : '—'}</td>
                  <td className="px-4 py-2.5">
                    {s.client_ref ? (
                      <button type="button" className="text-left text-white/85 underline-offset-2 hover:text-aether hover:underline" onClick={() => s.client_ref && openClient({ id: 0, ref: s.client_ref })}>
                        {s.client_name}
                      </button>
                    ) : (
                      <span className="text-white/60">{s.client_name}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-white/75">{typeLabel(s.submission_type)}</td>
                  <td className="px-4 py-2.5 text-white/60">{s.filed_period || s.tax_year || '—'}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-white/60">{s.reference_no || <span className="font-sans text-white/60">None yet</span>}</td>
                  <td className="px-4 py-2.5">
                    {s.outcome ? <span className={`rounded-full border px-2 py-0.5 text-[11px] ${OUTCOME_TONE[s.outcome.toLowerCase()] ?? 'border-white/15 text-white/65'}`}>{s.outcome}</span> : <span className="text-xs text-white/60">Not recorded</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      className={`${smallButton} inline-flex items-center gap-1`}
                      onClick={() => {
                        setNote(null)
                        setEditing({ draft: draftFrom(s), original: s })
                      }}
                      aria-label={`Change the ${typeLabel(s.submission_type)} submission for ${s.client_name ?? 'this client'}`}
                      data-testid="hmrc-edit"
                    >
                      <Pencil size={11} aria-hidden /> Change
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <SubmissionDialog
          draft={editing.draft}
          original={editing.original}
          onChange={(draft) => setEditing({ ...editing, draft })}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null)
            setNote(message)
            void load()
          }}
        />
      )}
    </section>
  )
}
