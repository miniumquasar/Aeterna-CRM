import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pencil, Plus, ShieldAlert } from 'lucide-react'
import type { AmlRecord, Client } from '@shared/types'
import { dayText, todayIso } from '@renderer/lib/dates'
import { openClient } from '@renderer/lib/open-client'
import { ClientCombobox } from '@renderer/components/forms/ClientCombobox'
import { FormDialog, primaryButton } from '@renderer/components/forms/FormDialog'
import { useClientOptions } from '@renderer/components/forms/people'
import { Field, inputClass, Notice, smallButton } from './references/ui'
import { useAmlTarget } from './data/target'
import { isNoLongerClient } from '@shared/client-status'

type Risk = 'low' | 'medium' | 'high'

/**
 * How long until the next review, by risk — the practice's usual cycle under the
 * Money Laundering Regulations 2017 (ongoing monitoring, regulation 28(11)):
 * high-risk clients every year, medium every two, low every three.
 */
export const REVIEW_YEARS: Record<Risk, number> = { high: 1, medium: 2, low: 3 }

export const nextReview = (risk: Risk, from: string): string => {
  const d = new Date(`${from}T12:00:00`)
  d.setFullYear(d.getFullYear() + REVIEW_YEARS[risk])
  return todayIso(d)
}

/** Live clients the practice still acts for: the ones that need a check (src/shared/client-status.ts). */
const isLive = (c: Client): boolean => !isNoLongerClient(c)

interface Draft {
  client_ref: string | null
  type: string
  risk_level: Risk | ''
  edd_required: boolean
  cdd_completed: boolean
  cdd_date: string
  id_type_1: string
  id_doc_1_verified: boolean
  id_type_2: string
  id_doc_2_verified: boolean
  proof_of_address: string
  poa_verified: boolean
  pep_check: boolean
  sanctions_check: boolean
  source_of_funds: string
  review_due_date: string
  notes: string
}

const draftFor = (clientRef: string | null, r?: AmlRecord): Draft => ({
  client_ref: clientRef,
  type: r?.type ?? '',
  risk_level: r?.risk_level ?? '',
  edd_required: r?.edd_required === 1,
  cdd_completed: r?.cdd_completed === 1,
  cdd_date: r?.cdd_date?.slice(0, 10) ?? '',
  id_type_1: r?.id_type_1 ?? '',
  id_doc_1_verified: r?.id_doc_1_verified === 1,
  id_type_2: r?.id_type_2 ?? '',
  id_doc_2_verified: r?.id_doc_2_verified === 1,
  proof_of_address: r?.proof_of_address ?? '',
  poa_verified: r?.poa_verified === 1,
  pep_check: r?.pep_check === 1,
  sanctions_check: r?.sanctions_check === 1,
  source_of_funds: r?.source_of_funds ?? '',
  review_due_date: r?.review_due_date?.slice(0, 10) ?? '',
  notes: r?.notes ?? ''
})

const ID_DOCUMENTS = ['Passport', 'Driving licence', 'National identity card', 'Biometric residence permit', 'Electronic identity check']
const ADDRESS_PROOFS = ['Utility bill', 'Bank statement', 'Council tax bill', 'HMRC letter', 'Electronic address check']

function Tick({ label, checked, onChange, testid }: { label: string; checked: boolean; onChange: (v: boolean) => void; testid?: string }): JSX.Element {
  return (
    <label className="flex items-center gap-2 text-sm text-white/75">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />
      {label}
    </label>
  )
}

/** Adds or updates a client's AML check: the risk, due diligence, identity and the screening done. */
function AmlDialog({ draft, existing, records, onChange, onOpenExisting, onClose, onSaved }: {
  draft: Draft
  existing: AmlRecord | null
  /** Every check, so choosing a client that has one opens it instead of starting over. */
  records: readonly AmlRecord[]
  onChange: (d: Draft) => void
  onOpenExisting: (r: AmlRecord) => void
  onClose: () => void
  onSaved: (message: string) => void
}): JSX.Element {
  const { clients } = useClientOptions()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]): void => onChange({ ...draft, [key]: value })
  const suggested = draft.risk_level ? nextReview(draft.risk_level, draft.cdd_date || todayIso()) : null

  const save = async (): Promise<void> => {
    setError(null)
    if (!draft.client_ref) return setError('Choose the client.')
    setBusy(true)
    const res = await window.api.upsertAmlRecord({
      client_ref: draft.client_ref,
      type: draft.type || null,
      risk_level: draft.risk_level || null,
      edd_required: draft.edd_required ? 1 : 0,
      cdd_completed: draft.cdd_completed ? 1 : 0,
      cdd_date: draft.cdd_date || null,
      id_type_1: draft.id_type_1.trim() || null,
      id_doc_1_verified: draft.id_doc_1_verified ? 1 : 0,
      id_type_2: draft.id_type_2.trim() || null,
      id_doc_2_verified: draft.id_doc_2_verified ? 1 : 0,
      proof_of_address: draft.proof_of_address.trim() || null,
      poa_verified: draft.poa_verified ? 1 : 0,
      pep_check: draft.pep_check ? 1 : 0,
      sanctions_check: draft.sanctions_check ? 1 : 0,
      source_of_funds: draft.source_of_funds.trim() || null,
      review_due_date: draft.review_due_date || null,
      notes: draft.notes.trim() || null
    })
    setBusy(false)
    if (!res.success) return setError(res.error || 'The check couldn’t be saved.')
    onSaved(existing ? 'AML check saved.' : 'AML check added.')
  }

  return (
    <FormDialog
      open
      title={existing ? 'AML check' : 'New AML check'}
      description={existing?.client_name ?? 'Customer due diligence under the Money Laundering Regulations 2017.'}
      onClose={onClose}
      onSubmit={save}
      submitLabel={existing ? 'Save' : 'Add check'}
      busy={busy}
      error={error}
      width="max-w-2xl"
      testid="aml-dialog"
    >
      {!existing && (
        <ClientCombobox
          clients={clients}
          value={draft.client_ref}
          onChange={(ref) => {
            const has = records.find((r) => r.client_ref === ref)
            if (has) onOpenExisting(has)
            else set('client_ref', ref)
          }}
          hint="A client with a check already opens it."
          testid="aml-client"
        />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Checked as">
          <select className={inputClass} value={draft.type} onChange={(e) => set('type', e.target.value)}>
            <option value="">Not recorded</option>
            <option value="individual">An individual</option>
            <option value="business">A business or trust</option>
            {draft.type && !['individual', 'business'].includes(draft.type) && <option value={draft.type}>{draft.type}</option>}
          </select>
        </Field>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-xs text-white/55">Risk</legend>
          <div className="flex gap-1" role="radiogroup" aria-label="Risk">
            {(['low', 'medium', 'high'] as const).map((r) => (
              <label
                key={r}
                className={`flex-1 cursor-pointer rounded-lg border px-3 py-2 text-center text-sm capitalize ${
                  draft.risk_level === r ? (r === 'high' ? 'border-rose-400/50 bg-rose-500/10 text-rose-100' : 'border-aether/50 bg-aether/[0.1] text-white') : 'border-white/10 text-white/60 hover:border-white/20'
                }`}
              >
                <input
                  type="radio"
                  className="sr-only"
                  name="aml-risk"
                  value={r}
                  checked={draft.risk_level === r}
                  onChange={() =>
                    onChange({
                      ...draft,
                      risk_level: r,
                      edd_required: r === 'high' ? true : draft.edd_required,
                      // A check with no review date gets the usual one for its risk.
                      review_due_date: draft.review_due_date || nextReview(r, draft.cdd_date || todayIso())
                    })
                  }
                  data-testid={`aml-risk-${r}`}
                />
                {r}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="space-y-2 rounded-xl border border-white/10 p-3">
        <Tick
          label="Customer due diligence complete"
          checked={draft.cdd_completed}
          onChange={(v) => onChange({ ...draft, cdd_completed: v, cdd_date: v && !draft.cdd_date ? todayIso() : draft.cdd_date })}
          testid="aml-cdd"
        />
        {draft.cdd_completed && (
          <Field label="Completed on">
            <input type="date" className={inputClass} max={todayIso()} value={draft.cdd_date} onChange={(e) => set('cdd_date', e.target.value)} />
          </Field>
        )}
        <Tick label="Enhanced due diligence needed" checked={draft.edd_required} onChange={(v) => set('edd_required', v)} testid="aml-edd" />
        {draft.risk_level === 'high' && <p className="text-xs text-white/60">A high-risk client needs enhanced due diligence (regulation 33).</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First identity document">
          <input className={inputClass} list="aml-ids" value={draft.id_type_1} onChange={(e) => set('id_type_1', e.target.value)} />
        </Field>
        <div className="flex items-end pb-2">
          <Tick label="Seen and checked" checked={draft.id_doc_1_verified} onChange={(v) => set('id_doc_1_verified', v)} />
        </div>
        <Field label="Second identity document">
          <input className={inputClass} list="aml-ids" value={draft.id_type_2} onChange={(e) => set('id_type_2', e.target.value)} />
        </Field>
        <div className="flex items-end pb-2">
          <Tick label="Seen and checked" checked={draft.id_doc_2_verified} onChange={(v) => set('id_doc_2_verified', v)} />
        </div>
        <Field label="Proof of address">
          <input className={inputClass} list="aml-address" value={draft.proof_of_address} onChange={(e) => set('proof_of_address', e.target.value)} />
        </Field>
        <div className="flex items-end pb-2">
          <Tick label="Seen and checked" checked={draft.poa_verified} onChange={(v) => set('poa_verified', v)} />
        </div>
      </div>
      <datalist id="aml-ids">
        {ID_DOCUMENTS.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
      <datalist id="aml-address">
        {ADDRESS_PROOFS.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Tick label="Politically exposed person check done" checked={draft.pep_check} onChange={(v) => set('pep_check', v)} />
        <Tick label="Sanctions check done" checked={draft.sanctions_check} onChange={(v) => set('sanctions_check', v)} />
      </div>
      <Field label="Source of funds and wealth">
        <textarea className={`${inputClass} min-h-[4rem]`} value={draft.source_of_funds} onChange={(e) => set('source_of_funds', e.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Next review" hint={suggested ? `Usual for ${draft.risk_level} risk: ${dayText(suggested)}.` : 'Choose the risk to see the usual date.'}>
          <input type="date" className={inputClass} value={draft.review_due_date} onChange={(e) => set('review_due_date', e.target.value)} data-testid="aml-review" />
        </Field>
        {suggested && draft.review_due_date !== suggested && (
          <div className="flex items-end pb-2">
            <button type="button" className={smallButton} onClick={() => set('review_due_date', suggested)}>
              Use {dayText(suggested)}
            </button>
          </div>
        )}
      </div>
      <Field label="Notes">
        <textarea className={`${inputClass} min-h-[4rem]`} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </FormDialog>
  )
}

const RISK_TONE: Record<string, string> = {
  low: 'border-emerald-400/30 text-emerald-200/90',
  medium: 'border-amber-300/30 text-amber-100/90',
  high: 'border-rose-400/40 text-rose-200'
}

function Checks({ r }: { r: AmlRecord }): JSX.Element {
  const items: Array<[string, boolean]> = [
    ['ID 1', r.id_doc_1_verified === 1],
    ['ID 2', r.id_doc_2_verified === 1],
    ['Address', r.poa_verified === 1],
    ['PEP', r.pep_check === 1],
    ['Sanctions', r.sanctions_check === 1]
  ]
  return (
    <span className="flex flex-wrap gap-1">
      {items.map(([label, done]) => (
        <span key={label} className={`rounded border px-1.5 py-0.5 text-[10px] ${done ? 'border-emerald-400/30 text-emerald-200/90' : 'border-white/10 text-white/60'}`}>
          <span className="sr-only">{done ? 'Done: ' : 'Not done: '}</span>
          {label}
        </span>
      ))}
    </span>
  )
}

/**
 * Compliance → HMRC and AML: each client's anti-money-laundering check, and
 * the clients the practice acts for that don't have one yet. Reviews past
 * their date are marked.
 */
export function AML(): JSX.Element {
  const [records, setRecords] = useState<AmlRecord[] | null>(null)
  const { all: clients } = useClientOptions()
  const [editing, setEditing] = useState<{ draft: Draft; existing: AmlRecord | null } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showAllMissing, setShowAllMissing] = useState(false)

  const load = useCallback(async () => {
    try {
      setRecords(await window.api.getAmlRecords())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  // Arriving from Risk: open that client's check, or start one.
  const target = useAmlTarget()
  useEffect(() => {
    if (!target.clientRef || records === null) return
    const ref = target.clientRef
    target.open(null)
    const existing = records.find((r) => r.client_ref === ref) ?? null
    setEditing({ draft: draftFor(ref, existing ?? undefined), existing })
  }, [target, records])

  const today = todayIso()
  const missing = useMemo(() => {
    const have = new Set((records ?? []).map((r) => r.client_ref))
    return clients.filter((c) => c.ref && isLive(c) && !have.has(c.ref)).sort((a, b) => a.client_name.localeCompare(b.client_name, 'en-GB'))
  }, [records, clients])
  const overdue = (records ?? []).filter((r) => r.review_due_date && r.review_due_date.slice(0, 10) < today).length

  if (error) return <Notice tone="error">{error}</Notice>

  return (
    <section aria-labelledby="aml-title" className="max-w-6xl space-y-4" data-testid="aml-screen">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="aml-title" className="text-base font-medium text-white/90">
            Anti-money-laundering checks
          </h2>
          <p className="mt-1 text-sm text-white/50">
            Risk, due diligence and screening for each client.
            {overdue > 0 && <span className="ml-1 text-rose-300">{overdue} review{overdue === 1 ? ' is' : 's are'} past their date.</span>}
          </p>
        </div>
        <button
          type="button"
          className={`${primaryButton} flex items-center gap-1.5`}
          onClick={() => {
            setNote(null)
            setEditing({ draft: draftFor(null), existing: null })
          }}
          data-testid="aml-new"
        >
          <Plus size={14} aria-hidden /> New check
        </button>
      </div>
      {note && (
        <p role="status" className="text-sm text-emerald-200/90">
          {note}
        </p>
      )}

      {records === null ? (
        <p className="text-sm text-white/50" aria-busy="true">
          Loading checks…
        </p>
      ) : records.length === 0 ? (
        <Notice>No AML checks recorded yet.</Notice>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-white/60">
                <th scope="col" className="px-4 py-2.5 font-normal">Client</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Risk</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Due diligence</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Checks</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Next review</th>
                <th scope="col" className="px-4 py-2.5 font-normal">
                  <span className="sr-only">Change</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {records.map((r) => {
                const review = r.review_due_date?.slice(0, 10) ?? null
                const late = review !== null && review < today
                return (
                  <tr key={r.id} className="border-b border-white/5 last:border-0" data-testid="aml-row">
                    <td className="px-4 py-2.5">
                      <button type="button" className="text-left text-white/85 underline-offset-2 hover:text-aether hover:underline" onClick={() => openClient({ id: 0, ref: r.client_ref })}>
                        {r.client_name}
                      </button>
                      <span className="ml-2 font-mono text-[11px] text-white/60">{r.client_ref}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      {r.risk_level ? <span className={`rounded-full border px-2 py-0.5 text-[11px] capitalize ${RISK_TONE[r.risk_level]}`}>{r.risk_level}</span> : <span className="text-xs text-white/60">Not rated</span>}
                      {r.edd_required === 1 && <span className="ml-1 text-[11px] text-rose-200/80">EDD</span>}
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {r.cdd_completed === 1 ? <span className="text-emerald-200/90">Done{r.cdd_date ? ` ${dayText(r.cdd_date.slice(0, 10))}` : ''}</span> : <span className="text-amber-100/80">Not done</span>}
                    </td>
                    <td className="px-4 py-2.5">
                      <Checks r={r} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs">
                      {review ? <span className={late ? 'text-rose-300' : 'text-white/65'}>{dayText(review)}{late ? ' — past' : ''}</span> : <span className="text-white/60">No date</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        className={`${smallButton} inline-flex items-center gap-1`}
                        onClick={() => {
                          setNote(null)
                          setEditing({ draft: draftFor(r.client_ref, r), existing: r })
                        }}
                        aria-label={`Change the AML check for ${r.client_name ?? r.client_ref}`}
                        data-testid="aml-edit"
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

      {records !== null && missing.length > 0 && (
        <div className="rounded-2xl border border-amber-300/20 bg-amber-400/[0.04] p-4" data-testid="aml-missing">
          <p className="flex items-center gap-2 text-sm text-amber-100/90">
            <ShieldAlert size={14} aria-hidden />
            {missing.length} client{missing.length === 1 ? ' has' : 's have'} no AML check yet
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {(showAllMissing ? missing : missing.slice(0, 24)).map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={smallButton}
                  onClick={() => {
                    setNote(null)
                    setEditing({ draft: draftFor(c.ref), existing: null })
                  }}
                >
                  {c.client_name}
                </button>
              </li>
            ))}
          </ul>
          {missing.length > 24 && !showAllMissing && (
            <button type="button" className="mt-2 text-xs text-aether/90 underline-offset-2 hover:underline" onClick={() => setShowAllMissing(true)}>
              Show all {missing.length}
            </button>
          )}
        </div>
      )}

      {editing && (
        <AmlDialog
          draft={editing.draft}
          existing={editing.existing}
          records={records ?? []}
          onChange={(draft) => setEditing({ ...editing, draft })}
          onOpenExisting={(r) => setEditing({ draft: draftFor(r.client_ref, r), existing: r })}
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
