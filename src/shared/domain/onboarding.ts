/**
 * Onboarding a client: the checklist's vocabularies and small rules, for both
 * processes (block 11G; docs/08_Client_Files_Messages_Onboarding.md §9;
 * OD-155). Pure, with no channels: the shapes and the channels stay in the
 * contract (src/shared/contracts/onboarding.ts). Owned by the intake domain.
 *
 * A client whose status is Onboarding has a checklist: the practice's steps,
 * copied when it starts, so that changing the practice's list changes none
 * that is under way. Some steps a person settles; the others the app reads
 * off the client's record, and nobody can say they are done while they aren't.
 * Until every required step is verified or not needed the client isn't made
 * Active, unless a manager or a partner says so with a reason.
 */
import { addDays, daysBetween, type CivilDate } from './dates'

/**
 * How a step is settled:
 *
 *   hand               a person says so
 *   engagement_letter  the client's record has the day the letter was signed
 *   aml                the client has customer due diligence on file
 *   authorisation      HMRC lets the practice act: an active authorisation
 *   record             the record has all else that this client needs (Onboarding gaps)
 */
export const STEP_KINDS = ['hand', 'engagement_letter', 'aml', 'authorisation', 'record'] as const
export type StepKind = (typeof STEP_KINDS)[number]

/** Whom a step waits for: the client, who is then chased; somebody else, such as the previous accountant or HMRC; or the practice itself. */
export const STEP_ASKED = ['client', 'other', 'practice'] as const
export type StepAsked = (typeof STEP_ASKED)[number]
export const STEP_ASKED_LABELS: Record<StepAsked, string> = { client: 'The client', other: 'Somebody else', practice: 'The practice' }

export const STEP_STATES = ['outstanding', 'received', 'verified', 'not_needed'] as const
export type StepState = (typeof STEP_STATES)[number]
export const STEP_STATE_LABELS: Record<StepState, string> = { outstanding: 'Outstanding', received: 'Received', verified: 'Verified', not_needed: 'Not needed' }

/** Whether a step holds nothing up any more. What was received still has to be looked at. */
export const isSettled = (state: StepState): boolean => state === 'verified' || state === 'not_needed'

/**
 * Where one client's checklist stands:
 *
 *   open        under way
 *   complete    every required step was settled, and the client made Active
 *   overridden  the client was made Active before that, with a reason
 *   ended       the practice stopped acting for them first, or an import made them Active
 */
export const ONBOARDING_STATES = ['open', 'complete', 'overridden', 'ended'] as const
export type OnboardingState = (typeof ONBOARDING_STATES)[number]

/** One step of the practice's checklist. */
export interface StepDefinition {
  /** What it is known by, for as long as the practice has it. */
  key: string
  label: string
  /** What is asked for, or how to check it. */
  about: string
  kind: StepKind
  asked: StepAsked
  /** Days it usually takes, from when its turn comes. */
  expectedDays: number
  /** The step before it, by its key; null when its turn comes at once. */
  waitsFor: string | null
  /** Holds the client in Onboarding until it is settled. */
  required: boolean
  /** Part of a checklist that starts now. */
  on: boolean
}

export const ONBOARDING_LIMITS = Object.freeze({ steps: 30, label: 120, about: 500, reason: 500, days: { min: 1, max: 365 }, filesOfAStep: 50 })

/** Days from asking the client to asking again: at first, and the least and the most it can be set to. */
export const CHASE_DAYS = { usual: 2, min: 1, max: 60 } as const

/** A step that has been open for this many times as long as it usually takes is stalled. */
export const STALLED_AFTER = 1.5

/** The steps a practice starts with. The kinds other than `hand` are there once each and can be switched off, and not removed. */
export const USUAL_STEPS: readonly StepDefinition[] = Object.freeze([
  {
    key: 'engagement_letter', label: 'Engagement letter signed',
    about: 'Settled by the engagement letter date on the client’s record.',
    kind: 'engagement_letter', asked: 'client', expectedDays: 2, waitsFor: null, required: true, on: true
  },
  {
    key: 'identity', label: 'Photo ID and proof of address',
    about: 'A passport or driving licence, and a bank statement or utility bill from the last three months, for each person the law asks about.',
    kind: 'hand', asked: 'client', expectedDays: 3, waitsFor: null, required: true, on: true
  },
  {
    key: 'aml', label: 'AML due diligence recorded',
    about: 'Settled by a check on the client’s AML tab.',
    kind: 'aml', asked: 'practice', expectedDays: 3, waitsFor: 'identity', required: true, on: true
  },
  {
    key: 'clearance_asked', label: 'Professional clearance requested',
    about: 'Write to the previous accountant. Not needed when there was none.',
    kind: 'hand', asked: 'practice', expectedDays: 2, waitsFor: 'engagement_letter', required: true, on: true
  },
  {
    key: 'clearance_reply', label: 'Clearance reply received',
    about: 'From the previous accountant, with what they hand over.',
    kind: 'hand', asked: 'other', expectedDays: 14, waitsFor: 'clearance_asked', required: true, on: true
  },
  {
    key: 'authorisation', label: 'Agent authorisation in place',
    about: 'Settled by an active authorisation on the client’s References tab.',
    kind: 'authorisation', asked: 'other', expectedDays: 21, waitsFor: 'engagement_letter', required: true, on: true
  },
  {
    key: 'records', label: 'Records and prior-year papers',
    about: 'Last year’s accounts and returns, and the records for this year so far.',
    kind: 'hand', asked: 'client', expectedDays: 4, waitsFor: 'engagement_letter', required: true, on: true
  },
  {
    key: 'record', label: 'Record details',
    about: 'Settled once the client’s record has everything their type and services need.',
    kind: 'record', asked: 'practice', expectedDays: 4, waitsFor: null, required: true, on: true
  }
])

/** The day a step is expected to be settled by. */
export const stepDueOn = (openSince: CivilDate, expectedDays: number): CivilDate => addDays(openSince, expectedDays)

/** Whether an unsettled step has been open for much longer than it usually takes. */
export const isStalled = (openSince: CivilDate, expectedDays: number, today: CivilDate): boolean => daysBetween(openSince, today) > expectedDays * STALLED_AFTER

/** Whether the client should be asked for a step again: so many days after its turn came, or after they were last asked. */
export const isChaseDue = (step: { asked: StepAsked; state: StepState; openSince: CivilDate | null; lastAskedOn: CivilDate | null }, everyDays: number, today: CivilDate): boolean =>
  step.asked === 'client' && step.state === 'outstanding' && step.openSince !== null && daysBetween(step.lastAskedOn ?? step.openSince, today) >= everyDays

/** Why a list of steps can't be a practice's checklist, in words; null when it can. */
export function stepsProblem(steps: readonly StepDefinition[]): string | null {
  if (steps.length === 0) return 'Keep at least one step.'
  if (steps.length > ONBOARDING_LIMITS.steps) return `A checklist has at most ${ONBOARDING_LIMITS.steps} steps.`
  const at = new Map(steps.map((s, i) => [s.key, i]))
  if (at.size !== steps.length) return 'Two of these steps are the same one.'
  for (const [i, s] of steps.entries()) {
    if (s.waitsFor === null) continue
    const before = at.get(s.waitsFor)
    if (before === undefined) return `“${s.label}” waits for a step that isn’t in the list. Choose another.`
    // A step waits only for one above it, so nothing can wait for itself, however many steps lie between.
    if (before >= i) return `“${s.label}” waits for “${steps[before].label}”, so it has to come after it.`
  }
  return null
}
