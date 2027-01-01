/**
 * Small pieces the onboarding screens share: the pill for where a step
 * stands, the words for its days, and what a change makes stale. Visual only
 * (03_UI_Spec §7.1). Owned by the intake domain.
 */
import type { OnboardingStep } from '@shared/contracts/onboarding'
import { STEP_STATE_LABELS, type StepState } from '@shared/domain/onboarding'
import type { Channel } from '@shared/ipc/contract'
import { GlassBadge, type BadgeTone } from '@renderer/components/ui'
import { formatDate, plural } from '@renderer/lib/format'

/** What a change to a checklist makes stale. */
export const ONBOARDING_QUERIES: readonly Channel[] = ['clientOnboarding.get', 'clientOnboarding.list', 'clientOnboarding.chasers', 'onboarding.gaps', 'onboarding.forClient']

/**
 * How a checklist is read: afresh each time it is shown, since steps are
 * settled by what is done on other screens (an AML check, an authorisation,
 * the letter's date), and none of those says so.
 */
export const ALWAYS_READ = { staleTime: 0 } as const

const TONES: Record<StepState, BadgeTone> = { outstanding: 'warning', received: 'info', verified: 'success', not_needed: 'neutral' }

/** Where a step stands. One whose turn hasn't come is only waiting. */
export function StepBadge({ step }: { step: Pick<OnboardingStep, 'state' | 'waitsFor' | 'stalled'> }): JSX.Element {
  const waits = step.waitsFor !== null
  return (
    <GlassBadge tone={step.stalled ? 'danger' : waits ? 'neutral' : TONES[step.state]} dot size="sm">
      {step.stalled ? 'Stalled' : waits ? 'Waiting' : STEP_STATE_LABELS[step.state]}
    </GlassBadge>
  )
}

/** The line under a step: what it waits for, when it was settled and by whom, or since when it is open. */
export function stepWords(step: OnboardingStep): string {
  if (step.waitsFor !== null) return `Its turn comes after “${step.waitsFor}”.`
  if (step.state === 'not_needed') return `${step.reason ?? 'Not needed.'}${step.settledBy ? ` (${step.settledBy})` : ''}`
  if (step.state === 'verified') return `${step.settledBy ? `By ${step.settledBy}` : 'On the client’s record'}${step.settledAt ? `, ${formatDate(step.settledAt.slice(0, 10))}` : ''}.`
  const asked = step.timesAsked > 0 && step.lastAskedOn ? ` Asked ${step.timesAsked === 1 ? 'once' : `${step.timesAsked} times`}, last on ${formatDate(step.lastAskedOn)}.` : ''
  return `Open since ${formatDate(step.openSince)}, usually done in ${plural(step.expectedDays, 'day')}.${asked}`
}

/** What a reminder says a client still owes, one to a line. */
export const owedText = (steps: ReadonlyArray<{ label: string; about: string | null }>): string => steps.map((s) => `- ${s.label}`).join('\n')
