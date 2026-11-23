/**
 * One deadline: why it is due when it is, who has it, and how it was
 * closed; with Mark filed (the date, a reference, optionally logging the
 * HMRC submission), Not needed (with a reason), Reopen, and, for managers
 * and partners, who it is with and Treat as history or Treat as live work
 * (07 §6: an open period kept off the worklist, or put back on it).
 * Owned by the compliance domain.
 */
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, Ban, Check, FolderOpen, History, ListTodo, RotateCcw, TriangleAlert } from 'lucide-react'
import { DEADLINE_KIND_INFO, SUBMISSION_OUTCOMES, SUBMISSION_OUTCOME_LABELS, doneWord, dueInWords, type DeadlineRow, type SubmissionOutcome } from '@shared/contracts/compliance'
import { Checkbox, DateInput, Field, GlassButton, GlassModal, MoneyInput, Reference, Segmented, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatDate, formatDateTime } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES, DeadlineStatusBadge, useDeadlineActions, useToday } from './kit'

export type DeadlineDialogMode = 'details' | 'file' | 'notNeeded'

export interface DeadlineDialogProps {
  deadline: DeadlineRow
  /** Opened straight onto a form (the row's Mark filed button), or onto the details. */
  mode?: DeadlineDialogMode
  onClose: () => void
  /** Offer a way to the client's file (not on the client file itself). */
  showClientLink?: boolean
}

const AUTHORITY_REFERENCE: Record<string, string> = {
  HMRC: 'HMRC’s receipt or reference',
  'Companies House': 'Barcode or submission number',
  'The Pensions Regulator': 'The Regulator’s confirmation',
  'Charity Commission': 'Submission reference',
  Other: 'A reference, if there is one'
}

export function DeadlineDialog({ deadline: initial, mode: startMode = 'details', onClose, showClientLink = false }: DeadlineDialogProps): JSX.Element {
  const [mode, setMode] = useState<DeadlineDialogMode>(startMode)
  const fresh = useApiQuery('deadlines.get', { id: initial.id }, { initialData: initial })
  const d = fresh.data ?? initial
  const opened = startMode
  const back = (): void => (opened === 'details' ? setMode('details') : onClose())

  if (mode === 'file' && d.status === 'open') return <MarkFiledForm deadline={d} onBack={back} backLabel={opened === 'details' ? 'Back' : 'Cancel'} onDone={onClose} />
  if (mode === 'notNeeded' && d.status === 'open') return <NotNeededForm deadline={d} onBack={back} backLabel={opened === 'details' ? 'Back' : 'Cancel'} onDone={onClose} />
  return <Details deadline={d} onClose={onClose} onFile={() => setMode('file')} onNotNeeded={() => setMode('notNeeded')} showClientLink={showClientLink} />
}

const description = (d: DeadlineRow): string => `${d.period} · ${d.client.name} (${d.client.code})`

// ── The details ─────────────────────────────────────────────────────────────

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }): JSX.Element {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 text-sm leading-6 text-fg">{children}</dd>
    </div>
  )
}

/**
 * Treat an open period as history (off the worklist) or as live work again,
 * after asking; managers and partners only (`can.assign`, which main checks too).
 */
function useSetHistoric(d: DeadlineRow): { pending: boolean; run: (historic: boolean) => Promise<void> } {
  const confirm = useConfirm()
  const save = useApiMutation('deadlines.setHistoric', { invalidates: COMPLIANCE_QUERIES })
  const what = `${d.kindLabel}, ${d.period}`
  const run = async (historic: boolean): Promise<void> => {
    const yes = await confirm(
      historic
        ? { title: 'Treat it as history?', body: `${what} leaves the worklist and the overdue count, and stays on ${d.client.name}’s file as history. It can be treated as live work again at any time.`, confirmLabel: 'Treat as history' }
        : { title: 'Treat it as live work?', body: `${what} goes back on the worklist${d.daysLeft < 0 ? ', as overdue' : ''}, so it can be marked filed or not needed there.`, confirmLabel: 'Treat as live work' }
    )
    if (!yes) return
    save.mutate(
      { id: d.id, historic },
      {
        onSuccess: () => toast.success(historic ? `${d.kindLabel} treated as history` : `${d.kindLabel} back on the worklist`, { description: `${d.client.name} · ${d.period}.` }),
        onError: (e) => toast.error(historic ? 'It wasn’t treated as history' : 'It wasn’t put back on the worklist', { description: errorMessage(e) })
      }
    )
  }
  return { pending: save.isPending, run }
}

function Details({ deadline: d, onClose, onFile, onNotNeeded, showClientLink }: { deadline: DeadlineRow; onClose: () => void; onFile: () => void; onNotNeeded: () => void; showClientLink: boolean }): JSX.Element {
  const today = useToday()
  const actions = useDeadlineActions()
  const setHistoric = useSetHistoric(d)
  const open = d.status === 'open'
  const historic = open && d.historic
  const word = doneWord(d.kind)
  return (
    <GlassModal
      open
      onClose={onClose}
      title={d.kindLabel}
      description={description(d)}
      size="lg"
      footer={
        <>
          {showClientLink && (
            <GlassButton
              variant="ghost"
              icon={FolderOpen}
              className="mr-auto"
              onClick={() => {
                onClose()
                navigate('clientFile', { clientId: d.client.id, tab: 'deadlines' })
              }}
            >
              Open the client file
            </GlassButton>
          )}
          {open ? (
            <>
              {d.can.assign && (
                <WriteButton
                  variant="ghost"
                  icon={historic ? ListTodo : History}
                  loading={setHistoric.pending}
                  onClick={() => {
                    void setHistoric.run(!historic)
                  }}
                >
                  {historic ? 'Treat as live work' : 'Treat as history'}
                </WriteButton>
              )}
              <WriteButton icon={Ban} onClick={onNotNeeded}>
                Not needed…
              </WriteButton>
              <WriteButton variant="primary" icon={Check} onClick={onFile} data-testid="deadline-mark-filed">
                Mark {word}…
              </WriteButton>
            </>
          ) : (
            <WriteButton
              icon={RotateCcw}
              loading={actions.reopening}
              onClick={() => {
                actions.reopen(d)
              }}
            >
              Reopen
            </WriteButton>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <DeadlineStatusBadge deadline={d} size="md" />
          <span className="tabular text-sm text-fg-muted">
            Due {formatDate(d.dueDate, 'weekday')}
            {open && !historic ? ` · ${dueInWords(d.dueDate, today)}` : ''}
          </span>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          <Fact label="Why it’s due then" wide>
            {d.basis}
          </Fact>
          <Fact label="Looked after by">{d.can.assign ? <AssignSelect deadline={d} /> : (d.assignee?.name ?? <span className="text-fg-subtle">Nobody yet</span>)}</Fact>
          <Fact label="Filed with">{DEADLINE_KIND_INFO[d.kind].authority}</Fact>
          {d.status === 'filed' && (
            <>
              <Fact label={word === 'paid' ? 'Paid on' : 'Filed on'}>{formatDate(d.doneOn, 'long')}</Fact>
              <Fact label="Reference">{d.reference ? <Reference>{d.reference}</Reference> : <span className="text-fg-subtle">None given</span>}</Fact>
            </>
          )}
          {d.status === 'not_needed' && (
            <Fact label="Why it isn’t needed" wide>
              {d.notNeededReason}
            </Fact>
          )}
          {!open && (
            <Fact label="Marked by">
              {d.doneBy ? `${d.doneBy.name}, ${formatDateTime(d.doneAt)}` : d.note?.startsWith('Recorded on') ? 'The workplace pension register' : formatDateTime(d.doneAt)}
            </Fact>
          )}
          {d.submission && (
            <Fact label="HMRC submission">
              Logged {formatDate(d.submission.submittedOn)}
              {d.submission.reference ? (
                <>
                  {' · '}
                  <Reference>{d.submission.reference}</Reference>
                </>
              ) : null}
            </Fact>
          )}
          {d.note && (
            <Fact label="Note" wide>
              <span className="whitespace-pre-line">{d.note}</span>
            </Fact>
          )}
        </dl>
      </div>
    </GlassModal>
  )
}

function AssignSelect({ deadline: d }: { deadline: DeadlineRow }): JSX.Element {
  const people = useApiQuery('people.directory', undefined)
  const assign = useApiMutation('deadlines.assign', { invalidates: COMPLIANCE_QUERIES })
  const options = [{ value: 'none', label: 'Nobody' }, ...(people.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))]
  if (d.assignee && !options.some((o) => o.value === String(d.assignee?.id))) options.push({ value: String(d.assignee.id), label: d.assignee.name })
  return (
    <Select
      size="sm"
      aria-label="Who looks after this deadline"
      value={d.assignee ? String(d.assignee.id) : 'none'}
      options={options}
      disabled={assign.isPending || people.isPending}
      onChange={(v) => {
        const userId = v === 'none' ? null : Number(v)
        assign.mutate(
          { ids: [d.id], userId },
          {
            onSuccess: () => toast.success(userId === null ? 'Now with nobody' : `Given to ${options.find((o) => o.value === v)?.label ?? 'them'}`),
            onError: (e) => toast.error('It wasn’t given to them', { description: e.message })
          }
        )
      }}
      className="max-w-[16rem]"
    />
  )
}

// ── Mark filed ──────────────────────────────────────────────────────────────

const OUTCOME_OPTIONS = SUBMISSION_OUTCOMES.map((o) => ({ value: o, label: SUBMISSION_OUTCOME_LABELS[o] }))

function Problem({ id, children }: { id: string; children: ReactNode }): JSX.Element {
  return (
    <p id={id} role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
      <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
      {children}
    </p>
  )
}

function MarkFiledForm({ deadline: d, onBack, backLabel, onDone }: { deadline: DeadlineRow; onBack: () => void; backLabel: string; onDone: () => void }): JSX.Element {
  const today = useToday()
  const word = doneWord(d.kind)
  const info = DEADLINE_KIND_INFO[d.kind]
  const [doneOn, setDoneOn] = useState<string | null>(today)
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [log, setLog] = useState(d.submissionKind !== null)
  const [outcome, setOutcome] = useState<SubmissionOutcome>('accepted')
  const [amount, setAmount] = useState<number | null>(null)
  const [amountError, setAmountError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const actions = useDeadlineActions()
  const save = useApiMutation('deadlines.markFiled', { invalidates: COMPLIANCE_QUERIES })

  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (!doneOn) {
      setErrors({ doneOn: `Enter the date it was ${word}.` })
      return
    }
    if (amountError) return
    save.mutate(
      { id: d.id, doneOn, reference: reference.trim() || null, note: note.trim() || null, submission: log && d.submissionKind ? { outcome, amountPence: amount } : null },
      {
        onSuccess: (r) => {
          actions.closed(r.deadline, r.note)
          onDone()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field && ['doneOn', 'reference', 'note', 'amountPence'].includes(f.field)) setErrors({ [f.field]: f.message })
          else setProblem(f.message)
        }
      }
    )
  }

  return (
    <GlassModal
      open
      onClose={save.isPending ? () => undefined : onDone}
      title={`Mark ${word}: ${d.kindLabel}`}
      description={description(d)}
      size="md"
      closeOnBackdrop={false}
      onSubmit={submit}
      footer={
        <>
          <GlassButton variant="ghost" icon={backLabel === 'Back' ? ArrowLeft : undefined} onClick={onBack} disabled={save.isPending}>
            {backLabel}
          </GlassButton>
          <WriteButton variant="primary" type="submit" icon={Check} loading={save.isPending} aria-describedby={problem ? problemId : undefined} data-testid="deadline-save-filed">
            Mark {word}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what={`mark deadlines ${word}`} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={word === 'paid' ? 'Paid on' : 'Filed on'} required error={errors.doneOn ?? null}>
            <DateInput
              value={doneOn}
              onChange={(v) => {
                setDoneOn(v)
                setErrors({})
              }}
              max={today}
              autoFocus
            />
          </Field>
          <Field label="Reference" optional error={errors.reference ?? null}>
            <TextInput value={reference} onChange={(e) => setReference(e.target.value)} className="ref-figures" placeholder={AUTHORITY_REFERENCE[info.authority]} autoComplete="off" spellCheck={false} maxLength={100} />
          </Field>
        </div>
        {d.submissionKind && (
          <div className="flex flex-col gap-3 rounded-xl border border-line/15 bg-fg/[0.03] px-4 py-3">
            <Checkbox checked={log} onChange={setLog} label="Log it in the HMRC submissions log" description="With the same date and reference, so the log shows every return filed." />
            {log && (
              <div className="grid grid-cols-1 gap-4 pl-7 sm:grid-cols-2">
                <Field label="What HMRC said">
                  <Segmented size="sm" label="What HMRC said" value={outcome} onChange={setOutcome} options={OUTCOME_OPTIONS} />
                </Field>
                <Field label="Amount" optional hint={amount !== null && amount < 0 ? `A repayment of ${formatAmountText(-amount)}` : 'Tax due on the return; below zero for a repayment'} error={amountError ?? errors.amountPence ?? null}>
                  <MoneyInput value={amount} onChange={setAmount} allowNegative label="The amount" onValidityChange={setAmountError} />
                </Field>
              </div>
            )}
          </div>
        )}
        <Field label="Note" optional error={errors.note ?? null}>
          <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} />
        </Field>
      </div>
      {problem && <Problem id={problemId}>{problem}</Problem>}
    </GlassModal>
  )
}

// ── Not needed ──────────────────────────────────────────────────────────────

function NotNeededForm({ deadline: d, onBack, backLabel, onDone }: { deadline: DeadlineRow; onBack: () => void; backLabel: string; onDone: () => void }): JSX.Element {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const actions = useDeadlineActions()
  const save = useApiMutation('deadlines.markNotNeeded', { invalidates: COMPLIANCE_QUERIES })
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (!reason.trim()) {
      setError('Say why it isn’t needed, so the rest of the practice knows.')
      return
    }
    save.mutate(
      { id: d.id, reason: reason.trim() },
      {
        onSuccess: (r) => {
          actions.closed(r.deadline, r.note)
          onDone()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field === 'reason') setError(f.message)
          else setProblem(f.message)
        }
      }
    )
  }
  return (
    <GlassModal
      open
      onClose={save.isPending ? () => undefined : onDone}
      title={`Not needed: ${d.kindLabel}`}
      description={description(d)}
      size="md"
      closeOnBackdrop={false}
      onSubmit={submit}
      footer={
        <>
          <GlassButton variant="ghost" icon={backLabel === 'Back' ? ArrowLeft : undefined} onClick={onBack} disabled={save.isPending}>
            {backLabel}
          </GlassButton>
          <WriteButton variant="primary" type="submit" icon={Ban} loading={save.isPending} aria-describedby={problem ? problemId : undefined}>
            Mark not needed
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="mark deadlines not needed" />
        <Field label="Why it isn’t needed" required hint="For example: dormant this year, deregistered, filed by another agent." error={error}>
          <TextArea
            value={reason}
            onChange={(e) => {
              setReason(e.target.value)
              setError(null)
            }}
            rows={3}
            maxLength={500}
            autoFocus
          />
        </Field>
        <p className="text-[13px] leading-5 text-fg-muted">It leaves the open list, and can be reopened at any time.</p>
      </div>
      {problem && <Problem id={problemId}>{problem}</Problem>}
    </GlassModal>
  )
}
