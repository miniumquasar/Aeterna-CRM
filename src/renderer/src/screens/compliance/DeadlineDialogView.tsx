/**
 * One deadline, drawn: why it is due when it is, who has it, and how it was
 * closed; with Mark filed (the date, a reference, optionally logging the
 * HMRC submission; a confirmation statement's Made up to), Not needed (with
 * a reason), Reopen, and, for managers and partners, who it is with and
 * Treat as history or Treat as live work. The actions by hand (07 §36.6):
 * Edit, Change the due date, Undo the override and Remove, as the row
 * offers them; Edit and Change the due date draw the deadline editor
 * (DeadlineEditorView) in the dialog's place while it is open.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useDeadlineDialog(). Owned by the compliance
 * domain.
 */
import type { ReactNode } from 'react'
import { ArrowLeft, Ban, CalendarClock, Check, FolderOpen, History, ListTodo, Pencil, RotateCcw, Trash2, TriangleAlert, Undo2 } from 'lucide-react'
import { SUBMISSION_OUTCOMES, SUBMISSION_OUTCOME_LABELS, type DeadlineRow } from '@shared/contracts/compliance'
import { DEADLINE_KIND_INFO, dueInWords } from '@shared/domain/deadlines'
import { Checkbox, DateInput, Field, GlassButton, GlassModal, MoneyInput, Reference, Segmented, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatAmountText, formatDate, formatDateTime } from '@renderer/lib/format'
import { DeadlineStatusBadge } from './kit'
import { DeadlineEditorView } from './manual/DeadlineEditorView'
import type { DeadlineDialogState } from './useDeadlineDialog'

export interface DeadlineDialogViewProps extends DeadlineDialogState {
  /** Offer a way to the client's file (not on the client file itself). */
  showClientLink: boolean
}

const AUTHORITY_REFERENCE: Record<string, string> = {
  HMRC: 'HMRC’s receipt or reference',
  'Companies House': 'Barcode or submission number',
  'The Pensions Regulator': 'The Regulator’s confirmation',
  'Charity Commission': 'Submission reference',
  Other: 'A reference, if there is one'
}

const OUTCOME_OPTIONS = SUBMISSION_OUTCOMES.map((o) => ({ value: o, label: SUBMISSION_OUTCOME_LABELS[o] }))

const description = (d: DeadlineRow): string => `${d.period} · ${d.client.name} (${d.client.code})`

export function DeadlineDialogView(props: DeadlineDialogViewProps): JSX.Element {
  if (props.editor.open) return <DeadlineEditorView {...props.editor} />
  if (props.view === 'file') return <MarkFiledView {...props} />
  if (props.view === 'notNeeded') return <NotNeededView {...props} />
  return <DetailsView {...props} />
}

// ── The details ─────────────────────────────────────────────────────────────

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }): JSX.Element {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 text-sm leading-6 text-fg">{children}</dd>
    </div>
  )
}

function DetailsView({ deadline: d, details, today, word, onClose, showClientLink }: DeadlineDialogViewProps): JSX.Element {
  const { open, historic, assign } = details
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
            <GlassButton variant="ghost" icon={FolderOpen} className="mr-auto" onClick={details.openClientFile}>
              Open the client file
            </GlassButton>
          )}
          {open ? (
            <>
              {d.can.assign && (
                <WriteButton variant="ghost" icon={historic ? ListTodo : History} loading={details.historicPending} onClick={details.toggleHistoric}>
                  {historic ? 'Treat as live work' : 'Treat as history'}
                </WriteButton>
              )}
              <WriteButton icon={Ban} onClick={details.showNotNeeded}>
                Not needed…
              </WriteButton>
              <WriteButton variant="primary" icon={Check} onClick={details.showFile} data-testid="deadline-mark-filed">
                Mark {word}…
              </WriteButton>
            </>
          ) : (
            <WriteButton icon={RotateCcw} loading={details.reopening} onClick={details.reopen}>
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
          <Fact label="Looked after by">
            {assign ? (
              <Select size="sm" aria-label="Who looks after this deadline" value={assign.value} options={assign.options} disabled={assign.disabled} onChange={assign.onChange} className="max-w-[16rem]" />
            ) : (
              (d.assignee?.name ?? <span className="text-fg-subtle">Nobody yet</span>)
            )}
          </Fact>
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
        <ByHand details={details} />
      </div>
    </GlassModal>
  )
}

/** Edit, Change the due date, Undo the override and Remove (07 §36.6), each only as the row offers it. */
function ByHand({ details }: Pick<DeadlineDialogViewProps, 'details'>): JSX.Element | null {
  const { edit, changeDate, revert, remove } = details
  if (!edit && !changeDate && !revert && !remove) return null
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line/15 pt-4" role="group" aria-label="Change by hand">
      {edit && (
        <WriteButton size="sm" variant="ghost" icon={Pencil} onClick={edit}>
          Edit…
        </WriteButton>
      )}
      {changeDate && (
        <WriteButton size="sm" variant="ghost" icon={CalendarClock} onClick={changeDate}>
          Change the due date…
        </WriteButton>
      )}
      {revert && (
        <WriteButton size="sm" variant="ghost" icon={Undo2} loading={details.reverting} onClick={revert}>
          Undo the override
        </WriteButton>
      )}
      {remove && (
        <WriteButton size="sm" variant="ghost" icon={Trash2} loading={details.removing} onClick={remove} className="ml-auto text-danger">
          Remove…
        </WriteButton>
      )}
    </div>
  )
}

// ── Mark filed ──────────────────────────────────────────────────────────────

function Problem({ id, children }: { id: string; children: ReactNode }): JSX.Element {
  return (
    <p id={id} role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
      <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
      {children}
    </p>
  )
}

function MarkFiledView({ deadline: d, file: f, today, word, back, backLabel }: DeadlineDialogViewProps): JSX.Element {
  const info = DEADLINE_KIND_INFO[d.kind]
  return (
    <GlassModal
      open
      onClose={f.dismiss}
      title={`Mark ${word}: ${d.kindLabel}`}
      description={description(d)}
      size="md"
      closeOnBackdrop={false}
      onSubmit={f.submit}
      footer={
        <>
          <GlassButton variant="ghost" icon={backLabel === 'Back' ? ArrowLeft : undefined} onClick={back} disabled={f.saving}>
            {backLabel}
          </GlassButton>
          <WriteButton variant="primary" type="submit" icon={Check} loading={f.saving} aria-describedby={f.problem ? f.problemId : undefined} data-testid="deadline-save-filed">
            Mark {word}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what={`mark deadlines ${word}`} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={word === 'paid' ? 'Paid on' : 'Filed on'} required error={f.errors.doneOn ?? null}>
            <DateInput value={f.doneOn} onChange={f.setDoneOn} max={today} data-autofocus />
          </Field>
          {f.madeUpTo && (
            <Field label="Made up to" required hint="The confirmation date used; the next statement runs a year from it." error={f.errors.madeUpTo ?? null}>
              <DateInput value={f.madeUpTo.value} onChange={f.madeUpTo.onChange} max={f.madeUpTo.max ?? undefined} />
            </Field>
          )}
          <Field label="Reference" optional error={f.errors.reference ?? null}>
            <TextInput value={f.reference} onChange={(e) => f.setReference(e.target.value)} className="ref-figures" placeholder={AUTHORITY_REFERENCE[info.authority]} autoComplete="off" spellCheck={false} maxLength={100} />
          </Field>
        </div>
        {d.submissionKind && (
          <div className="flex flex-col gap-3 rounded-xl border border-line/15 bg-fg/[0.03] px-4 py-3">
            <Checkbox checked={f.log} onChange={f.setLog} label="Log it in the HMRC submissions log" description="With the same date and reference, so the log shows every return filed." />
            {f.log && (
              <div className="grid grid-cols-1 gap-4 pl-7 sm:grid-cols-2">
                <Field label="What HMRC said">
                  <Segmented size="sm" label="What HMRC said" value={f.outcome} onChange={f.setOutcome} options={OUTCOME_OPTIONS} />
                </Field>
                <Field label="Amount" optional hint={f.amount !== null && f.amount < 0 ? `A repayment of ${formatAmountText(-f.amount)}` : 'Tax due on the return; below zero for a repayment'} error={f.amountError ?? f.errors.amountPence ?? null}>
                  <MoneyInput value={f.amount} onChange={f.setAmount} allowNegative label="The amount" onValidityChange={f.setAmountError} />
                </Field>
              </div>
            )}
          </div>
        )}
        <Field label="Note" optional error={f.errors.note ?? null}>
          <TextArea value={f.note} onChange={(e) => f.setNote(e.target.value)} rows={2} maxLength={2000} />
        </Field>
      </div>
      {f.problem && <Problem id={f.problemId}>{f.problem}</Problem>}
    </GlassModal>
  )
}

// ── Not needed ──────────────────────────────────────────────────────────────

function NotNeededView({ deadline: d, notNeeded: n, back, backLabel }: DeadlineDialogViewProps): JSX.Element {
  return (
    <GlassModal
      open
      onClose={n.dismiss}
      title={`Not needed: ${d.kindLabel}`}
      description={description(d)}
      size="md"
      closeOnBackdrop={false}
      onSubmit={n.submit}
      footer={
        <>
          <GlassButton variant="ghost" icon={backLabel === 'Back' ? ArrowLeft : undefined} onClick={back} disabled={n.saving}>
            {backLabel}
          </GlassButton>
          <WriteButton variant="primary" type="submit" icon={Ban} loading={n.saving} aria-describedby={n.problem ? n.problemId : undefined}>
            Mark not needed
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="mark deadlines not needed" />
        <Field label="Why it isn’t needed" required hint="For example: dormant this year, deregistered, filed by another agent." error={n.error}>
          <TextArea value={n.reason} onChange={(e) => n.setReason(e.target.value)} rows={3} maxLength={500} data-autofocus />
        </Field>
        <p className="text-[13px] leading-5 text-fg-muted">It leaves the open list, and can be reopened at any time.</p>
      </div>
      {n.problem && <Problem id={n.problemId}>{n.problem}</Problem>}
    </GlassModal>
  )
}
