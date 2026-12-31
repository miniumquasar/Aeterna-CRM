/**
 * A client's onboarding checklist, drawn: how far it has come and making the
 * client active; files that came from them and are on no step; and the steps
 * in order, each with where it stands, what it waits for, its files and what
 * can be done with it. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useClientOnboardingTab().
 * Owned by the intake domain.
 */
import type { ReactNode } from 'react'
import { ArrowUpRight, Check, ClipboardCheck, FileCheck2, Inbox, Paperclip, RotateCcw, UserCheck, X } from 'lucide-react'
import type { ClientOnboarding, OnboardingStep } from '@shared/contracts/onboarding'
import { STEP_ASKED_LABELS, isSettled, type OnboardingState, type StepState } from '@shared/domain/onboarding'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassButton, GlassCard, GlassPanel, LoadProblem, Loading, Select, type BadgeTone } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { StepBadge, stepWords } from './onboardingKit'
import type { ClientOnboardingTabState } from './useClientOnboardingTab'

export interface ClientOnboardingTabViewProps extends ClientOnboardingTabState {
  /** The dialog that is open, drawn. */
  dialog?: ReactNode
}

const STATES: Record<OnboardingState, { words: string; tone: BadgeTone }> = {
  open: { words: 'Under way', tone: 'info' },
  complete: { words: 'Finished', tone: 'success' },
  overridden: { words: 'Ended early', tone: 'warning' },
  ended: { words: 'Ended', tone: 'neutral' }
}

export function ClientOnboardingTabView({ dialog, ...t }: ClientOnboardingTabViewProps): JSX.Element {
  const { onboarding, problem } = t
  if (problem) return <LoadProblem title="The onboarding checklist couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
  if (onboarding === undefined) return <Loading label="Loading the onboarding checklist…" />
  if (onboarding === null) return <EmptyState icon={ClipboardCheck} title="No onboarding checklist" body="One starts when the client’s status becomes Onboarding, and holds them there until its steps are settled." />
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <Summary onboarding={onboarding} t={t} />
      {t.withFiles && onboarding.arrived.length > 0 && <Arrived onboarding={onboarding} t={t} />}
      <ol className="flex flex-col gap-2.5" aria-label="Steps" data-testid="onboarding-steps">
        {onboarding.steps.map((step) => (
          <li key={step.id}>
            <Step step={step} open={onboarding.state === 'open'} t={t} />
          </li>
        ))}
      </ol>
      {dialog}
    </div>
  )
}

function Summary({ onboarding, t }: { onboarding: ClientOnboarding; t: ClientOnboardingTabState }): JSX.Element {
  const { steps, state, left, finish, override } = onboarding
  const settled = steps.filter((s) => isSettled(s.state)).length
  return (
    <GlassCard
      title="Onboarding"
      subtitle={`Started ${formatDate(onboarding.startedOn)}${onboarding.endedAt ? `, ended ${formatDateTime(onboarding.endedAt)}` : ''}`}
      padding="md"
      actions={
        <GlassBadge tone={STATES[state].tone} dot size="sm">
          {STATES[state].words}
        </GlassBadge>
      }
    >
      <div className="flex flex-col gap-3">
        <span className="tabular text-sm font-medium text-fg" data-testid="onboarding-progress">
          {settled} of {plural(steps.length, 'step')} settled
        </span>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-accent-soft" role="progressbar" aria-label="Steps settled" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={settled}>
          <div className="h-full rounded-full bg-accent-text" style={{ width: `${(settled / Math.max(1, steps.length)) * 100}%` }} />
        </div>
        {override && (
          <div className="text-[13px] leading-5 text-fg-muted">
            <p>
              Made active early{override.by ? ` by ${override.by}` : ''}: {override.reason}
            </p>
            <p>Left then: {override.left.join(', ')}</p>
          </div>
        )}
        {finish === 'ready' && (
          <div className="flex flex-wrap items-center gap-3">
            <WriteButton variant="primary" icon={UserCheck} disabled={t.busy} onClick={t.finish} data-testid="onboarding-finish">
              Make them active
            </WriteButton>
            <span className="text-[13px] text-fg-muted">Everything that is required is settled.</span>
          </div>
        )}
        {finish === 'reason' && (
          <div className="flex flex-wrap items-center gap-3">
            <WriteButton size="sm" variant="ghost" icon={UserCheck} disabled={t.busy} onClick={() => t.ask({ what: 'finish' })} data-testid="onboarding-override">
              Make them active now…
            </WriteButton>
            <span className="text-[13px] text-fg-muted">{plural(left.length, 'required step is', 'required steps are')} left, so this asks for a reason.</span>
          </div>
        )}
        {(finish === 'manager' || finish === 'partner') && (
          <p className="text-[13px] text-fg-muted">
            They stay in Onboarding until {plural(left.length, 'required step is', 'required steps are')} settled.{' '}
            {finish === 'partner' ? 'With no AML check on file, only a partner can make them active before that.' : 'A manager or a partner can make them active before that, with a reason.'}
          </p>
        )}
      </div>
    </GlassCard>
  )
}

/** What came from the client and is on no step yet, each with the step to put it on. */
function Arrived({ onboarding, t }: { onboarding: ClientOnboarding; t: ClientOnboardingTabState }): JSX.Element {
  const steps = onboarding.steps.filter((s) => s.kind !== 'record')
  return (
    <GlassCard title="Came from the client" subtitle="Files they sent by email or WhatsApp, on no step yet" padding="sm">
      <ul className="hairline flex flex-col divide-y" aria-label="Files that came" data-testid="onboarding-arrived">
        {onboarding.arrived.map((file) => (
          <li key={file.fileId} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 flex-1">
              <GlassButton size="sm" variant="ghost" icon={FileCheck2} aria-label={`Open ${file.name}`} onClick={() => t.openFile({ id: 0, fileId: file.fileId, name: file.name })}>
                <span className="block max-w-[24rem] truncate">{file.name}</span>
              </GlassButton>
              <span className="ml-2 text-xs text-fg-muted">{formatDateTime(file.addedAt)}</span>
            </span>
            <Select
              size="sm"
              aria-label={`Put ${file.name} on a step`}
              value=""
              placeholder="Put it on a step…"
              options={steps.map((s) => ({ value: String(s.id), label: s.label }))}
              disabled={t.busy}
              onChange={(id) => {
                const step = steps.find((s) => String(s.id) === id)
                if (step) t.put(step, [file.fileId])
              }}
              className="w-64"
            />
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}

function Step({ step, open, t }: { step: OnboardingStep; open: boolean; t: ClientOnboardingTabState }): JSX.Element {
  const settled = isSettled(step.state)
  const elsewhere = t.elsewhere(step)
  const may = (state: StepState): boolean => step.can.includes(state)
  return (
    <GlassPanel as="article" padding="sm" className={cx('flex flex-col gap-2', step.stalled && 'ring-1 ring-danger/30')} aria-label={step.label} data-testid={`onboarding-step-${step.key}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
            {step.label}
            <StepBadge step={step} />
            {!step.required && <span className="text-xs font-normal text-fg-muted">Not required</span>}
          </h3>
          <p className="mt-0.5 text-xs text-fg-muted">
            {stepWords(step)}
            {!settled && step.waitsFor === null && step.asked !== 'practice' && ` Waits for ${step.asked === 'client' ? 'the client' : STEP_ASKED_LABELS.other.toLowerCase()}.`}
          </p>
          {!settled && step.about && <p className="mt-1.5 max-w-2xl text-[13px] leading-5 text-fg-muted">{step.about}</p>}
          {step.lacks.length > 0 && <p className="mt-1.5 max-w-2xl text-[13px] leading-5 text-fg">Still missing: {step.lacks.join(', ')}.</p>}
        </div>
      </div>
      {step.files.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`Files on ${step.label}`}>
          {step.files.map((file) => (
            <li key={file.id} className="flex min-w-0 max-w-full items-center">
              {file.fileId === null ? (
                <span className="truncate px-2 text-xs text-fg-muted">{file.name} · no longer among the client’s files</span>
              ) : (
                <GlassButton size="sm" variant="ghost" icon={FileCheck2} aria-label={`Open ${file.name}`} onClick={() => t.openFile(file)}>
                  <span className="block max-w-[18rem] truncate">{file.name}</span>
                </GlassButton>
              )}
              {open && <WriteButton size="sm" variant="ghost" iconOnly icon={X} aria-label={`Take ${file.name} off this step`} disabled={t.busy} onClick={() => t.takeOff(file)} />}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={`What to do with ${step.label}`} data-print="hide">
          {may('verified') && (
            <WriteButton size="sm" variant={step.state === 'received' ? 'primary' : 'secondary'} icon={Check} disabled={t.busy} onClick={() => t.set(step, 'verified')}>
              Mark as verified
            </WriteButton>
          )}
          {may('received') && (
            <WriteButton size="sm" icon={Inbox} disabled={t.busy} onClick={() => t.set(step, 'received')}>
              Mark as received
            </WriteButton>
          )}
          {t.withFiles && step.kind !== 'record' && !settled && (
            <WriteButton size="sm" variant="ghost" icon={Paperclip} disabled={t.busy} onClick={() => t.ask({ what: 'files', step })}>
              Put files on it…
            </WriteButton>
          )}
          {may('not_needed') && (
            <WriteButton size="sm" variant="ghost" disabled={t.busy} onClick={() => t.ask({ what: 'notNeeded', step })}>
              Not needed…
            </WriteButton>
          )}
          {may('outstanding') && (
            <WriteButton size="sm" variant="ghost" icon={RotateCcw} disabled={t.busy} onClick={() => t.set(step, 'outstanding')}>
              Open it again
            </WriteButton>
          )}
          {elsewhere && !settled && (
            <GlassButton size="sm" variant="ghost" icon={ArrowUpRight} onClick={elsewhere.go}>
              {elsewhere.words}
            </GlassButton>
          )}
        </div>
      )}
    </GlassPanel>
  )
}
