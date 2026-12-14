/**
 * Import corrections, **Sweep…** (07 §6.4, OD-52): the old open periods the
 * workbook brought, settled one kind of deadline at a time. Each kind with
 * something past due is a row: "older than" (days, 365 to start with), what
 * to do (RadioCards: **Mark filed on the due date** · **Treat as history** ·
 * **Leave open**; for VAT returns and MTD updates only Treat as history and
 * Leave open, since HMRC fills in the real filing dates once it is
 * connected) and the live count. **Apply** asks first with the totals and
 * then sweeps each kind chosen; it is a WriteButton, since a sweep is
 * refused while AETERNA CRM is read-only (P5.23). Visual only: the calls
 * and all state are in useSweep.ts. Owned by the import domain.
 *
 *   {sweeping && <SweepDialog onClose={closeSweep} />}
 */
import { useId } from 'react'
import { CircleCheck, ListChecks } from 'lucide-react'
import { EmptyState, Field, FormProblem, GlassButton, GlassModal, Loading, LoadProblem, RadioCards, TextInput, type RadioCardOption } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { plural } from '@renderer/lib/format'
import { useSweep, type SweepBody, type SweepChoice, type SweepKindRow } from './useSweep'

export interface SweepDialogProps {
  onClose: () => void
}

export function SweepDialog({ onClose }: SweepDialogProps): JSX.Element {
  const s = useSweep(onClose)
  const problemId = useId()
  return (
    <GlassModal
      open
      onClose={s.close}
      title="Sweep the old open periods"
      description="The workbook listed these periods with no outcome, long after their due date. For each kind, choose what to do with those older than the days you set; the count follows your choices."
      size="lg"
      closeOnBackdrop={false}
      footer={
        <>
          <p className="mr-auto text-[13px] leading-5 text-fg-muted" aria-live="polite" data-testid="sweep-total">
            {s.body.state === 'ready' ? s.totalLine : ''}
          </p>
          <GlassButton variant="ghost" onClick={s.close} disabled={s.applying}>
            Cancel
          </GlassButton>
          <WriteButton
            variant="primary"
            icon={ListChecks}
            onClick={s.apply}
            loading={s.applying}
            disabled={s.body.state !== 'ready'}
            aria-describedby={s.problem ? problemId : undefined}
            data-testid="sweep-apply"
          >
            Apply
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="sweep the old open periods" />
        <Body body={s.body} />
      </div>
      <FormProblem id={problemId}>{s.problem}</FormProblem>
    </GlassModal>
  )
}

function Body({ body }: { body: SweepBody }): JSX.Element {
  if (body.state === 'loading') return <Loading label="Counting the old open periods…" />
  if (body.state === 'error') return <LoadProblem size="sm" title="The old open periods couldn’t be counted" error={body.error} onRetry={body.retry} retrying={body.retrying} />
  if (body.state === 'none')
    return <EmptyState size="sm" icon={CircleCheck} tone="success" title="Nothing to sweep" body="No open period from the workbook, and none kept as history, is past its due date." />
  return (
    <div className="flex flex-col gap-4">
      {body.rows.map((r) => (
        <KindRow key={r.kind} row={r} />
      ))}
      {body.quiet > 0 && <p className="hairline border-t pt-4 text-[13px] leading-5 text-fg-muted">{`${plural(body.quiet, 'other kind')} of deadline ${body.quiet === 1 ? 'has' : 'have'} nothing past due.`}</p>}
    </div>
  )
}

/** The choices a kind offers: VAT returns and MTD updates are never marked filed by a sweep (OD-52). */
function choicesFor(r: SweepKindRow): RadioCardOption<SweepChoice>[] {
  const historic: RadioCardOption<SweepChoice> = { value: 'historic', label: 'Treat as history', description: 'Each stays on the client’s file as history, off the worklist.' }
  const leave: RadioCardOption<SweepChoice> = { value: 'leave', label: 'Leave open', description: 'Nothing changes.' }
  if (r.hmrcCloses) return [historic, leave]
  return [{ value: 'file_on_due_date', label: `Mark ${r.done} on the due date`, description: `Each is marked ${r.done}, done on its due date, with no reference.` }, historic, leave]
}

/** One kind: how far back, what to do, and the count. */
function KindRow({ row: r }: { row: SweepKindRow }): JSX.Element {
  const headingId = useId()
  return (
    <div role="group" aria-labelledby={headingId} className="hairline flex flex-col gap-3 border-t pt-4 first:border-t-0 first:pt-0" data-testid={`sweep-${r.kind}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={headingId} className="text-sm font-semibold leading-6 text-fg">
          {r.label}
        </h3>
        <span className="text-[13px] leading-5 text-fg-muted">{`${plural(r.pastDue, 'period')} past due with no outcome`}</span>
      </div>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <Field label="Older than" error={r.daysError} className="w-40">
          <TextInput value={r.days} onChange={(e) => r.setDays(e.target.value)} inputMode="numeric" maxLength={5} size="sm" className="tabular" trailing="days" autoComplete="off" />
        </Field>
        <div className="min-w-0 flex-1 pt-7">
          {r.problem ? (
            <LoadProblem size="sm" title={`The ${r.label} couldn’t be counted`} message={r.problem.message} onRetry={r.problem.retry} retrying={r.problem.retrying} />
          ) : (
            <p className="tabular text-[13px] leading-5 text-fg" aria-live="polite" data-testid={`sweep-count-${r.kind}`}>
              {r.countLine}
            </p>
          )}
        </div>
      </div>
      <RadioCards label={`What to do with the old ${r.label} periods`} value={r.action} onChange={r.setAction} options={choicesFor(r)} columns={r.hmrcCloses ? 2 : 3} choiceAttribute="data-sweep-choice" />
      {r.hmrcCloses && <p className="text-xs leading-5 text-fg-muted">HMRC fills in the real filing dates once it is connected, so a sweep never marks these filed.</p>}
    </div>
  )
}
