/**
 * Change the accounting period…, drawn (07 §36.7; 02_AppFlow §13.10;
 * 03_UI_Spec §9a.2): a dialog in two steps, under that one name however it
 * is opened, for a new period or a recorded one (P7.52g). The details: the
 * mode (this period only; change the year end from now on; the year end was
 * recorded wrongly), a period of account or a Corporation Tax period only (this
 * period only), the first and last day, how it changed, the AA01 notice
 * date (required for a person's shortened or extended change), the 7-day
 * option with the accounting reference date (CA 2006 s390(3)), the day
 * HMRC's notice to file was served (optional, P7.46b; on either kind of
 * period, as the schema allows), and for a partner an exception to a limit
 * of s392 with why. The preview: checkAccountingPeriod()'s errors (nothing
 * can be saved while there is one) and warnings (the annual VAT warning
 * among them), the year end before and after, the rows moved, given a new
 * due date, added, brought back, retired, removed and to check, the HMRC
 * breaker count, then the reason and evidence and Save. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useAccountingPeriods(). Owned by the compliance domain.
 */
import type { ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Check, TriangleAlert } from 'lucide-react'
import {
  PERIOD_LIMITS,
  type AccountingPeriodChange,
  type AccountingPeriodLimitException,
  type AccountingPeriodScope,
  type MovedDeadline,
  type NotedDeadline,
  type PeriodDeadline,
  type RedatedDeadline
} from '@shared/contracts/compliance'
import type { PeriodIssue } from '@shared/domain/accounting-periods'
import { formatYearEnd } from '@shared/domain/clients'
import { Checkbox, DateInput, Field, FieldPair, FormProblem, GlassBadge, GlassButton, GlassModal, RadioCards, Segmented, Select, TextArea } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import type { ChangeMode, ChangePeriodState } from './useAccountingPeriods'

const CHANGE_LABELS: Record<AccountingPeriodChange, string> = {
  one_off: 'A one-off period',
  shortened: 'Shortened (AA01)',
  extended: 'Extended (AA01)',
  first: 'The first period',
  final: 'The final period',
  correction: 'A correction'
}

const SCOPE_OPTIONS: { value: AccountingPeriodScope; label: string }[] = [
  { value: 'accounts', label: 'Period of account' },
  { value: 'ct', label: 'Corporation Tax period only' }
]

/** The limit exception choice that records none. */
const NO_EXCEPTION = 'none'
type ExceptionChoice = AccountingPeriodLimitException | typeof NO_EXCEPTION

const EXCEPTION_OPTIONS: { value: ExceptionChoice; label: string }[] = [
  { value: NO_EXCEPTION, label: 'No exception' },
  { value: 'over_18_months', label: 'Longer than 18 months is allowed (CA 2006 s392(5))' },
  { value: 'administration', label: 'The company is in administration' },
  { value: 'align_group', label: 'Aligning with a subsidiary or parent undertaking' },
  { value: 'secretary_of_state', label: 'The Secretary of State approved it' }
]

function modeOptions(yearEnd: ChangePeriodState['yearEnd']): { value: ChangeMode; label: string; description: string }[] {
  return [
    {
      value: 'this_period',
      label: 'This period only',
      description: yearEnd ? `The year end stays ${formatYearEnd(yearEnd, true)}: one period is recorded as it really ran.` : 'The year end stays as it is: one period is recorded as it really ran.'
    },
    { value: 'year_end', label: 'Change the year end from now on', description: 'An AA01 notice moved the accounting reference date: this period runs to the new year end, and later ones follow it.' },
    { value: 'correction', label: 'The year end was recorded wrongly', description: 'The record had the wrong year end: every period not filed yet is worked out again from the right one.' }
  ]
}

export function ChangePeriodView(s: ChangePeriodState): JSX.Element {
  const p = s.step === 'preview' ? s.preview : null
  const working = s.previewing || s.saving
  return (
    <GlassModal
      open
      onClose={s.dismiss}
      title="Change the accounting period"
      description={
        p
          ? `What the change does to ${p.client}’s deadlines. Nothing has changed yet.`
          : 'Record how the period really ran. You see what changes in the deadlines before anything does.'
      }
      size="lg"
      closeOnBackdrop={false}
      onSubmit={s.submit}
      footer={
        <>
          {p ? (
            <GlassButton variant="ghost" icon={ArrowLeft} onClick={s.back} disabled={s.saving}>
              Back
            </GlassButton>
          ) : (
            <GlassButton variant="ghost" onClick={s.dismiss} disabled={working}>
              Cancel
            </GlassButton>
          )}
          {p ? (
            <WriteButton
              variant="primary"
              type="submit"
              icon={Check}
              loading={s.saving}
              disabled={!s.canSave}
              aria-describedby={s.problem ? s.problemId : undefined}
              data-testid="period-save"
            >
              Save the change
            </WriteButton>
          ) : (
            <GlassButton variant="primary" type="submit" icon={ArrowRight} loading={s.previewing} aria-describedby={s.problem ? s.problemId : undefined} data-testid="period-preview">
              Preview
            </GlassButton>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="change accounting periods" />
        {p ? <PreviewStep {...s} /> : <DetailsStep {...s} />}
      </div>
      <FormProblem id={s.problemId} message={s.problem} spaced />
    </GlassModal>
  )
}

function DetailsStep(s: ChangePeriodState): JSX.Element {
  const yearEndMode = s.mode !== 'this_period'
  return (
    <>
      <section className="flex flex-col gap-2">
        <h3 id={`${s.problemId}-mode`} className="text-[13px] font-medium text-fg">
          What happened
        </h3>
        <RadioCards value={s.mode} onChange={s.setMode} options={modeOptions(s.yearEnd)} columns={3} labelledBy={`${s.problemId}-mode`} choiceAttribute="data-period-mode" />
      </section>

      {s.scopeChoice && (
        <Field label="Kind of period" hint="A Corporation Tax period only changes the Corporation Tax return and payment, not the accounts." error={s.errors.scope ?? null}>
          <Segmented size="sm" label="Kind of period" value={s.scope} onChange={s.setScope} options={SCOPE_OPTIONS} />
        </Field>
      )}

      <FieldPair>
        <Field label="First day" required error={s.errors.startsOn ?? null}>
          <DateInput value={s.startsOn} onChange={s.setStartsOn} max={s.endsOn ?? undefined} />
        </Field>
        <Field label="Last day" required hint={yearEndMode ? 'On the new year end, unless the 7-day option below is used.' : undefined} error={s.errors.endsOn ?? null}>
          <DateInput value={s.endsOn} onChange={s.setEndsOn} min={s.startsOn ?? undefined} />
        </Field>
      </FieldPair>
      {yearEndMode && (
        <p className="text-[13px] text-fg-muted" data-testid="period-new-year-end">
          {!s.newYearEnd
            ? 'The year end becomes the day and month the period ends on.'
            : s.yearEnd && s.yearEnd.month === s.newYearEnd.month && s.yearEnd.day === s.newYearEnd.day
              ? `The year end stays ${formatYearEnd(s.newYearEnd, true)}: the record already has it.`
              : `The year end becomes ${formatYearEnd(s.newYearEnd, true)}${s.yearEnd ? ` (now ${formatYearEnd(s.yearEnd, true)})` : ''}.`}
        </p>
      )}

      {s.changes.length > 1 && (
        <Field label="How the period changed" required error={s.errors.change ?? null}>
          <Select value={s.change} onChange={s.setChange} options={s.changes.map((c) => ({ value: c, label: CHANGE_LABELS[c] }))} />
        </Field>
      )}

      {s.noticeShown && (
        <Field
          label="AA01 notice given on"
          required={s.noticeRequired}
          optional={!s.noticeRequired}
          hint="The day the change of accounting reference date was given to Companies House."
          error={s.errors.noticeOn ?? null}
        >
          <DateInput value={s.noticeOn} onChange={s.setNoticeOn} />
        </Field>
      )}

      <div className="flex flex-col gap-3">
        <Checkbox
          checked={s.withinSevenDays}
          onChange={s.setWithinSevenDays}
          label="Made up to a date within 7 days of the accounting reference date"
          description="CA 2006 s390(3): the directors may end the period up to 7 days either side of it, and the deadlines follow the reference date."
        />
        {s.withinSevenDays && (
          <Field label="Accounting reference date" required error={s.errors.referenceDate ?? null}>
            <DateInput value={s.referenceDate} onChange={s.setReferenceDate} />
          </Field>
        )}
      </div>

      <Field
        label="HMRC’s notice to file served on"
        optional
        hint="Only if HMRC served a notice to deliver a Corporation Tax return (CT603): the return is then never due before 3 months after it."
        error={s.errors.ctNoticeServedOn ?? null}
      >
        <DateInput value={s.ctNoticeServedOn} onChange={s.setCtNoticeServedOn} />
      </Field>

      {s.partner && (
        <div className="flex flex-col gap-3">
          <Field label="Exception to a limit" hint="Partners only: a period over 18 months, or a second extension within 5 years (CA 2006 s392)." error={s.errors.limitException ?? null}>
            <Select<ExceptionChoice>
              value={s.limitException ?? NO_EXCEPTION}
              onChange={(v) => s.setLimitException(v === NO_EXCEPTION ? null : v)}
              options={EXCEPTION_OPTIONS}
            />
          </Field>
          {s.limitException && (
            <Field label="Why the exception applies" required error={s.errors.limitExceptionReason ?? null}>
              <TextArea value={s.limitExceptionReason} onChange={(e) => s.setLimitExceptionReason(e.target.value)} rows={2} maxLength={PERIOD_LIMITS.exceptionReason} />
            </Field>
          )}
        </div>
      )}
    </>
  )
}

function PreviewStep(s: ChangePeriodState): JSX.Element | null {
  const p = s.preview
  if (!p) return null
  const v = p.period
  const errors = p.check.errors
  const changes = p.moved.length + p.redated.length + p.added.length + p.revived.length + p.retired.length + p.removed.length + p.noted.length
  return (
    <div className="flex flex-col gap-4" data-testid="period-preview-rows">
      <section className="flex flex-col gap-1" aria-label="The period">
        <p className="text-[13px] text-fg">
          {v.scope === 'ct' ? 'Corporation Tax period' : 'Period of account'} {formatDate(v.startsOn, 'long')} to {formatDate(v.endsOn, 'long')}: {CHANGE_LABELS[v.change].toLowerCase()}
          {v.noticeOn ? `, AA01 notice given on ${formatDate(v.noticeOn, 'long')}` : ''}
          {v.referenceDate ? `, made up to within 7 days of ${formatDate(v.referenceDate, 'long')}` : ''}.
        </p>
        {v.ctNoticeServedOn && <p className="text-[12px] text-fg-muted">HMRC’s notice to file served on {formatDate(v.ctNoticeServedOn, 'long')}.</p>}
        {p.yearEnd.after && (
          <p className="text-[12px] text-fg-muted">
            The year end changes from {formatYearEnd(p.yearEnd.before, true)} to {formatYearEnd(p.yearEnd.after, true)}.
          </p>
        )}
      </section>

      <Issues issues={errors} tone="danger" title="This change can’t be saved" />
      <Issues issues={p.check.warnings} tone="warning" title="Check before saving" />

      {errors.length === 0 && changes === 0 && <p className="text-[13px] text-fg-muted">No deadline changes: the period is recorded, and the deadlines worked out already follow it.</p>}
      <MovedGroup rows={p.moved} />
      <RedatedGroup rows={p.redated} />
      <RowGroup title="Added" note="Worked out for the periods as they will be." rows={p.added} />
      <RowGroup title="Brought back" note="Kept as not needed before, and back on the list on the same deadline." rows={p.revived} />
      <RowGroup title="No longer apply" note="Worked on or overdue, so kept as not needed; removing the period brings them back." rows={p.retired} />
      <RowGroup title="Removed" note="Not started, for periods that are gone: taken off the list." rows={p.removed} />
      <NotedGroup rows={p.noted} />
      {p.breakerCount > 0 && (
        <p className="text-[13px] text-fg-muted">
          HMRC: {p.breakerCount} step{p.breakerCount === 1 ? '' : 's'} for this connected client would need a partner to confirm.
        </p>
      )}

      {s.canSave && (
        <>
          <Field label="Why" required hint="Kept with the period, so the rest of the practice knows where it came from." error={s.errors.reason ?? null}>
            <TextArea value={s.reason} onChange={(e) => s.setReason(e.target.value)} rows={2} maxLength={PERIOD_LIMITS.reason} data-autofocus />
          </Field>
          <Field label="Evidence" optional hint="For example: the AA01 filed on Companies House, or the board minute." error={s.errors.evidence ?? null}>
            <TextArea value={s.evidence} onChange={(e) => s.setEvidence(e.target.value)} rows={2} maxLength={PERIOD_LIMITS.evidence} />
          </Field>
        </>
      )}
    </div>
  )
}

function Issues({ issues, tone, title }: { issues: PeriodIssue[]; tone: 'danger' | 'warning'; title: string }): JSX.Element | null {
  if (issues.length === 0) return null
  const danger = tone === 'danger'
  return (
    <section
      role={danger ? 'alert' : 'note'}
      aria-label={title}
      className={danger ? 'rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger' : 'rounded-xl border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] leading-5 text-fg'}
      data-testid={danger ? 'period-errors' : 'period-warnings'}
    >
      <p className="flex items-center gap-2 font-medium">
        <TriangleAlert size={15} className="shrink-0" aria-hidden />
        {title}
      </p>
      <ul className="mt-1 flex list-disc flex-col gap-1 pl-8">
        {issues.map((i, n) => (
          <li key={`${i.code}:${n}`} data-issue={i.code}>
            {i.message}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Group({ title, note, count, children }: { title: string; note: string; count: number; children: ReactNode }): JSX.Element | null {
  if (count === 0) return null
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-[13px] font-medium text-fg">
        {title} ({count})
      </h3>
      <p className="text-[12px] text-fg-muted">{note}</p>
      <ul className="flex flex-col gap-1.5">{children}</ul>
    </section>
  )
}

function RowGroup({ title, note, rows }: { title: string; note: string; rows: PeriodDeadline[] }): JSX.Element | null {
  return (
    <Group title={title} note={note} count={rows.length}>
      {rows.map((r) => (
        <li key={r.id}>
          <RowLabel row={r} />
        </li>
      ))}
    </Group>
  )
}

function MovedGroup({ rows }: { rows: MovedDeadline[] }): JSX.Element | null {
  return (
    <Group title="Moved" note="Open deadlines moved onto the new periods, keeping who has them, their notes and links." count={rows.length}>
      {rows.map((r) => (
        <li key={r.id}>
          <RowLabel row={r} />
          <span className="block text-[12px] text-fg-muted">
            Was {r.fromLabel}, due {formatDate(r.fromDueDate)}
          </span>
        </li>
      ))}
    </Group>
  )
}

function RedatedGroup({ rows }: { rows: RedatedDeadline[] }): JSX.Element | null {
  return (
    <Group title="New due date" note="The same period, with the due date the new period gives." count={rows.length}>
      {rows.map((r) => (
        <li key={r.id}>
          <RowLabel row={r} />
          <span className="block text-[12px] text-fg-muted">Was due {formatDate(r.fromDueDate)}</span>
        </li>
      ))}
    </Group>
  )
}

function NotedGroup({ rows }: { rows: NotedDeadline[] }): JSX.Element | null {
  return (
    <Group title="To check" note="From the workbook or added by hand: the rules never change these, so check each one." count={rows.length}>
      {rows.map((r) => (
        <li key={r.id}>
          <RowLabel row={r} />
          <span className="block text-[12px] text-fg-muted">{r.note}</span>
        </li>
      ))}
    </Group>
  )
}

function RowLabel({ row }: { row: PeriodDeadline }): JSX.Element {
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
