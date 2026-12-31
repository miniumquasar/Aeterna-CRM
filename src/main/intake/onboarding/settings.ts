/**
 * The practice's own onboarding checklist, and how often a client is asked
 * again (block 11G, 08 §9; docs/04_TRD.md §9.24). Owned by the intake domain.
 *
 * It is one setting, whole: the list a practice starts with until a partner
 * changes it. A change holds for the checklists that start from then on; one
 * under way keeps the steps it started with, so nothing moves under a person
 * who is working through it.
 *
 * The steps the app reads off the record are there once each. They can be
 * worded anew, moved, made optional or switched off, and what settles them
 * stays what it was.
 */
import type { OnboardingSettings } from '@shared/contracts/onboarding'
import { CHASE_DAYS, ONBOARDING_LIMITS, STEP_ASKED, USUAL_STEPS, stepsProblem, type StepDefinition } from '@shared/domain/onboarding'
import type { Actor } from '@shared/domain/roles'
import { randomUUID } from 'node:crypto'
import { recordChange } from '../../access/audit'
import { requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { invalid } from '../../ipc/errors'
import { oneOf, optionalInteger, optionalText, record, requiredInteger, requiredText } from '../../ipc/input'

const GROUP = 'onboarding'

/** The steps the app settles itself, by their keys. */
const READ_OFF = new Map(USUAL_STEPS.filter((s) => s.kind !== 'hand').map((s) => [s.key, s]))

/** One step as a screen gave it, checked. Its kind is never taken from the screen. */
function stepOf(given: unknown): StepDefinition {
  const s = record(given)
  const label = requiredText(s.label, 'steps', 'The name of a step', { max: ONBOARDING_LIMITS.label })
  const key = optionalText(s.key, 'steps', 'The step', { max: 60 })
  const known = key === null ? undefined : READ_OFF.get(key)
  const { min, max } = ONBOARDING_LIMITS.days
  return {
    key: key !== null && /^[a-z0-9_-]+$/.test(key) ? key : `own-${randomUUID()}`,
    label,
    about: optionalText(s.about, 'steps', `What “${label}” asks for`, { max: ONBOARDING_LIMITS.about }) ?? '',
    kind: known?.kind ?? 'hand',
    asked: known?.asked ?? oneOf(s.asked, STEP_ASKED, 'steps', `Whom “${label}” waits for`),
    expectedDays: requiredInteger(s.expectedDays, 'steps', `The days “${label}” usually takes`, { min, max }),
    waitsFor: optionalText(s.waitsFor, 'steps', `What “${label}” comes after`, { max: 60 }),
    required: s.required === true,
    on: s.on === true
  }
}

/** The practice's list as it is stored; the usual one where none is, or where what is stored isn't one. */
export function checklist(db: Db): StepDefinition[] {
  const stored = getSetting(db, GROUP, 'steps')
  if (!Array.isArray(stored)) return USUAL_STEPS.map((s) => ({ ...s }))
  try {
    const steps = stored.map(stepOf)
    if (stepsProblem(steps) === null) return steps
  } catch {
    // Not a list this version can read.
  }
  return USUAL_STEPS.map((s) => ({ ...s }))
}

/** Days from asking a client to asking again. */
export function chaseDays(db: Db): number {
  const value = getSetting(db, GROUP, 'chaseDays')
  return typeof value === 'number' && Number.isInteger(value) && value >= CHASE_DAYS.min && value <= CHASE_DAYS.max ? value : CHASE_DAYS.usual
}

export function readOnboardingSettings(db: Db, actor: Actor): OnboardingSettings {
  requireRole(actor, 'manager', 'see the onboarding checklist')
  return { steps: checklist(db), chaseDays: chaseDays(db) }
}

/** Saves the whole list. Partners. */
export function saveOnboardingSettings(db: Db, actor: Actor, req: unknown, now: Date): OnboardingSettings {
  requireRole(actor, 'partner', 'change the onboarding checklist')
  const body = record(req)
  if (!Array.isArray(body.steps)) throw invalid('Send the whole checklist.', 'steps')
  const steps = body.steps.map(stepOf)
  const problem = stepsProblem(steps)
  if (problem) throw invalid(problem, 'steps')
  const gone = [...READ_OFF.values()].filter((s) => !steps.some((x) => x.key === s.key))
  if (gone.length > 0) throw invalid(`“${gone[0].label}” can’t be removed. Switch it off instead.`, 'steps')
  if (!steps.some((s) => s.on)) throw invalid('Leave at least one step switched on.', 'steps')
  const days = optionalInteger(body.chaseDays, 'chaseDays', 'The days between two reminders', CHASE_DAYS) ?? chaseDays(db)
  return db.transaction((): OnboardingSettings => {
    const before = { steps: checklist(db), chaseDays: chaseDays(db) }
    const after = { steps, chaseDays: days }
    if (JSON.stringify(before) === JSON.stringify(after)) return before
    setSetting(db, GROUP, 'steps', steps, actor.id)
    setSetting(db, GROUP, 'chaseDays', days, actor.id)
    const words = (s: OnboardingSettings): Record<string, unknown> => ({ steps: s.steps.filter((x) => x.on).map((x) => x.label), chase_days: s.chaseDays })
    recordChange(db, actor, { action: 'clientOnboarding.saveSettings', entity: 'settings', entityId: GROUP, summary: 'Changed the onboarding checklist', before: words(before), after: words(after) }, now)
    return after
  })()
}
