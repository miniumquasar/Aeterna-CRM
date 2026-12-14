/**
 * Stop deadlines…, drawn (07 §36.5; 02_AppFlow §13.9; 03_UI_Spec §9a.2):
 * the button on the client file's Deadlines tab (managers and partners),
 * the banner "Deadlines stopped from {date}" with Undo, and the dialog. Its
 * first step asks which fact is recorded (the business ceased, trading
 * stopped, or both, with the two dates side by side); its second shows the
 * preview, lets a person keep or mark not needed each imported and manual
 * row it lists, and offers the status change only when the date is today
 * or earlier. Companies House's cessation date, once a preview gives it,
 * is offered on both steps with *Use Companies House's date*, which fills
 * in the date the business ceased for a person to check and preview again;
 * it is never applied by itself (C15.32d). After an undo, the rows the
 * stop marked not needed are offered for reopening. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useStopDeadlines(). Owned by the compliance domain.
 */
import { ArrowLeft, ArrowRight, Ban, CalendarCheck, Landmark, OctagonX, RotateCcw, Undo2 } from 'lucide-react'
import type { StopFact, StopRow } from '@shared/contracts/compliance'
import { DateInput, Field, FieldPair, FormProblem, GlassBadge, GlassButton, GlassCard, GlassModal, RadioCards, Segmented, Select } from '@renderer/components/ui'
import { Banner } from '@renderer/components/system/Banner'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import { STATUS_UNCHANGED, type StopDeadlinesState, type StopStatusChoice } from './useStopDeadlines'

const FACT_OPTIONS: { value: StopFact; label: string; description: string }[] = [
  { value: 'ceased', label: 'The business ceased', description: 'Struck off or dissolved, or an unincorporated business’s final cessation: no further returns are expected.' },
  { value: 'trading', label: 'Trading stopped', description: 'The company is still on the register: accounts and confirmation statements stay due until it is dissolved.' },
  { value: 'both', label: 'Both', description: 'Trading stopped on one date, and the business ceased on another.' }
]

const STATUS_OPTIONS: { value: StopStatusChoice; label: string }[] = [
  { value: STATUS_UNCHANGED, label: 'Leave the status as it is' },
  { value: 'ceased', label: 'Ceased' },
  { value: 'dissolved', label: 'Dissolved' }
]

const CHOICE_OPTIONS = [
  { value: 'keep', label: 'Keep' },
  { value: 'not_needed', label: 'Not needed' }
] as const

export function StopDeadlinesView(s: StopDeadlinesState): JSX.Element | null {
  if (!s.available && !s.stopped && !s.open && s.reopenRows.length === 0) return null
  return (
    <>
      {s.stopped && (
        <Banner
          tone="warning"
          icon={OctagonX}
          label="Deadlines stopped"
          testId="deadlines-stopped"
          title={`Deadlines stopped from ${formatDate(s.stopped.from, 'long')}`}
          body={[
            s.stopped.ceasedOn ? `The business ceased on ${formatDate(s.stopped.ceasedOn, 'long')}.` : null,
            s.stopped.tradingStoppedOn ? `Trading stopped on ${formatDate(s.stopped.tradingStoppedOn, 'long')}.` : null
          ]
            .filter(Boolean)
            .join(' ')}
          actions={
            s.canUndo ? (
              <WriteButton size="sm" icon={Undo2} onClick={s.undo} loading={s.undoing} data-testid="stop-undo">
                Undo
              </WriteButton>
            ) : undefined
          }
        />
      )}
      {s.reopenRows.length > 0 && (
        <GlassCard
          title="Marked not needed by the stop"
          subtitle="The stop is undone. Reopen any of these that still apply."
          actions={
            <GlassButton size="sm" variant="ghost" onClick={s.dismissReopen}>
              Done
            </GlassButton>
          }
        >
          <ul className="flex flex-col gap-2" data-testid="stop-reopen">
            {s.reopenRows.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3">
                <RowLabel row={r} />
                <WriteButton size="sm" icon={RotateCcw} onClick={() => s.reopen(r)} disabled={s.reopening}>
                  Reopen
                </WriteButton>
              </li>
            ))}
          </ul>
        </GlassCard>
      )}
      {s.available && (
        <div className="flex justify-end" data-print="hide">
          <WriteButton size="sm" icon={Ban} onClick={s.start} data-testid="deadlines-stop">
            Stop deadlines…
          </WriteButton>
        </div>
      )}
      {s.open && <StopModal {...s} />}
    </>
  )
}

function StopModal(s: StopDeadlinesState): JSX.Element {
  const p = s.step === 'preview' ? s.preview : null
  return (
    <GlassModal
      open
      onClose={s.dismiss}
      title="Stop deadlines"
      description={
        p
          ? `What stopping ${p.client}’s deadlines from ${formatDate(p.from, 'long')} does. Nothing has changed yet.`
          : 'Record the date the business ceased, the date trading stopped, or both. You see what changes before anything does.'
      }
      size="lg"
      closeOnBackdrop={false}
      onSubmit={s.submit}
      footer={
        <>
          {p ? (
            <GlassButton variant="ghost" icon={ArrowLeft} onClick={s.back} disabled={s.stopping}>
              Back
            </GlassButton>
          ) : (
            <GlassButton variant="ghost" onClick={s.dismiss} disabled={s.previewing}>
              Cancel
            </GlassButton>
          )}
          {p ? (
            <WriteButton variant="primary" type="submit" icon={Ban} loading={s.stopping} aria-describedby={s.problem ? s.problemId : undefined} data-testid="stop-confirm">
              Stop deadlines
            </WriteButton>
          ) : (
            <GlassButton variant="primary" type="submit" icon={ArrowRight} loading={s.previewing} aria-describedby={s.problem ? s.problemId : undefined} data-testid="stop-preview">
              Preview
            </GlassButton>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="stop deadlines" />
        {p ? <PreviewStep {...s} /> : <FactsStep {...s} />}
      </div>
      <FormProblem id={s.problemId} message={s.problem} spaced />
    </GlassModal>
  )
}

function FactsStep(s: StopDeadlinesState): JSX.Element {
  const ceased = (
    <Field
      label="The business ceased on"
      required
      error={s.errors.ceasedOn ?? null}
      hint={s.suggestion?.filledIn ? 'Companies House’s date: check it before you preview.' : 'No further returns are expected after it.'}
    >
      <DateInput value={s.ceasedOn} onChange={s.setCeasedOn} />
    </Field>
  )
  const trading = (
    <Field label="Trading stopped on" required error={s.errors.tradingCeasedOn ?? null} hint="The company may still be on the register.">
      <DateInput value={s.tradingCeasedOn} onChange={s.setTradingCeasedOn} />
    </Field>
  )
  return (
    <>
      <section className="flex flex-col gap-2">
        <h3 id={`${s.problemId}-fact`} className="text-[13px] font-medium text-fg">
          What is recorded
        </h3>
        <RadioCards value={s.fact} onChange={s.setFact} options={FACT_OPTIONS} columns={3} labelledBy={`${s.problemId}-fact`} choiceAttribute="data-stop-fact" />
        {s.errors.fact && <FormProblem message={s.errors.fact} />}
      </section>
      {s.fact === 'both' ? (
        <FieldPair>
          {trading}
          {ceased}
        </FieldPair>
      ) : s.fact === 'ceased' ? (
        ceased
      ) : (
        trading
      )}
      <Suggestion {...s} />
    </>
  )
}

/** Companies House's cessation date, offered while it isn't the date the business ceased in the form. */
function Suggestion(s: StopDeadlinesState): JSX.Element | null {
  if (!s.suggestion || s.suggestion.filledIn) return null
  return (
    <div role="note" data-testid="stop-ch-suggestion" className="flex flex-wrap items-center gap-3 rounded-xl border border-info/25 bg-info-soft px-3 py-2">
      <Landmark size={15} className="shrink-0 text-info" aria-hidden />
      <p className="min-w-0 flex-1 text-[13px] leading-5 text-fg">
        Companies House has {formatDate(s.suggestion.ceasedOn, 'long')} as the date this business ceased. Use it to fill in the date, check it, then preview again.
      </p>
      <GlassButton size="sm" variant="secondary" icon={CalendarCheck} onClick={s.takeSuggestion} disabled={s.previewing || s.stopping} data-testid="stop-use-ch-date">
        Use Companies House’s date
      </GlassButton>
    </div>
  )
}

function PreviewStep(s: StopDeadlinesState): JSX.Element | null {
  const p = s.preview
  if (!p) return null
  const nothing = p.removed.length + p.retired.length + p.finalCycle.length + p.choose.length + p.offered.length === 0
  return (
    <div className="flex flex-col gap-4" data-testid="stop-preview-rows">
      <Suggestion {...s} />
      {nothing && <p className="text-[13px] text-fg-muted">No open deadline changes: the dates are recorded, and nothing opening after them is worked out.</p>}
      <RowGroup title="Removed" note="Not started, and opening after the date: taken off the list." rows={p.removed} />
      <RowGroup title="No longer apply" note="Worked on or overdue, so kept as not needed; Undo brings them back." rows={p.retired} />
      <RowGroup title="Kept: the final ones" note="The cycle the date falls in: check whether each is needed." rows={p.finalCycle} />
      <RowGroup title="Offered by the trading stop" note="VAT, PAYE, CIS and MTD rows opening after trading stopped. They stay on the list for now." rows={p.offered} />
      {p.choose.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="From the workbook or added by hand">
          <h3 className="text-[13px] font-medium text-fg">From the workbook or added by hand</h3>
          <p className="text-[12px] text-fg-muted">Keep each one, or mark it not needed.</p>
          {s.errors.notNeeded && <FormProblem message={s.errors.notNeeded} />}
          <ul className="flex flex-col gap-2">
            {p.choose.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3">
                <RowLabel row={r} />
                <Segmented
                  size="sm"
                  label={`${r.label}: keep or mark not needed`}
                  value={s.notNeeded.has(r.id) ? 'not_needed' : 'keep'}
                  onChange={(v) => s.setNotNeeded(r.id, v === 'not_needed')}
                  options={CHOICE_OPTIONS}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      {p.statusOffered && (
        <Field label="The client’s status" hint="The date has come, so the status can change now. Undo puts it back." error={s.errors.status ?? null}>
          <Select value={s.status} onChange={s.setStatus} options={STATUS_OPTIONS} />
        </Field>
      )}
      {p.breakerCount > 0 && (
        <p className="text-[13px] text-fg-muted">
          HMRC: {p.breakerCount} step{p.breakerCount === 1 ? '' : 's'} for this connected client would need a partner to confirm.
        </p>
      )}
    </div>
  )
}

function RowGroup({ title, note, rows }: { title: string; note: string; rows: StopRow[] }): JSX.Element | null {
  if (rows.length === 0) return null
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-[13px] font-medium text-fg">
        {title} ({rows.length})
      </h3>
      <p className="text-[12px] text-fg-muted">{note}</p>
      <ul className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={r.id}>
            <RowLabel row={r} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function RowLabel({ row }: { row: StopRow }): JSX.Element {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex items-center gap-2 text-[13px] text-fg">
        {row.label}
        {row.overdue && (
          <GlassBadge size="sm" tone="danger" dot>
            Overdue
          </GlassBadge>
        )}
      </span>
      <span className="text-[12px] text-fg-muted">Due {formatDate(row.dueDate)}</span>
    </span>
  )
}
