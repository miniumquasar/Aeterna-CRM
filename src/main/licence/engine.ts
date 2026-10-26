/**
 * The licence engine: pure functions, no I/O and no clock.
 *
 * Each key says which days it covers: from its start date for its full
 * term. The vendor tool sets the start date when it issues a key, by the
 * renewal rule: the later of the day after the firm's current licence ends
 * and the key's issue date. So paying early never loses time, paying after
 * a lapse still gives a full year, and the same key gives the same answer
 * on every PC (a new PC needs only the current key). Keys that overlap (a
 * replacement for a change of name has the same dates) add no extra time.
 *
 *   licensed       a key covers today
 *   trial          the 60 days from the first run on this PC
 *   grace          the 3 days after a licence ends: everything still works, with a banner
 *   expired / trial_expired
 *                  read-only: everything stays viewable and exportable
 *
 * Everything here derives from signed data (start date, term) and the trial
 * start sealed on this PC; no stored date can be edited to gain time.
 */
import { addDays, addMonths, daysBetween, type CivilDate } from '../../shared/domain/dates'
import type { LicenceState } from '../../shared/contracts/licence'
import type { Term } from './format'

export interface TermKey {
  id: string
  signingKeyId: number
  serial: number
  term: Term
  issuedOn: CivilDate
  startsOn: CivilDate
  machineBound: boolean
  /** The licensed firm, as signed in the key. */
  firm: string
}

/** Half-open interval: use from `start` up to, not including, `end`. */
export interface Interval {
  keyId: string
  start: CivilDate
  end: CivilDate
}

/** The day after a key's last day. */
export const endOf = (start: CivilDate, term: Term): CivilDate => (term.unit === 'months' ? addMonths(start, term.amount) : addDays(start, term.amount))

/** The days each key covers, earliest first. The order keys were entered in never matters. */
export function timeline(keys: readonly TermKey[]): Interval[] {
  return keys
    .map((k) => ({ keyId: k.id, start: k.startsOn, end: endOf(k.startsOn, k.term) }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.keyId.localeCompare(b.keyId))
}

export interface EngineStatus {
  state: LicenceState
  active: boolean
  /** Last day of the licence or trial, inclusive. */
  validUntil: CivilDate | null
  /** Days of use left, counting today; during grace, days of grace left. 0 when inactive. */
  daysRemaining: number
  /** Days in the period being counted down (the run of licences, the trial or the grace). */
  periodDays: number
  remind: boolean
  trialStartedOn: CivilDate | null
  /** Last trial day, inclusive. */
  trialEndsOn: CivilDate | null
  /** A paid period that has not started yet. */
  pendingFrom: CivilDate | null
  /** Last day of grace after the licence ends, inclusive. */
  graceEndsOn: CivilDate | null
  /** The firm named in the key that applies now (or applied last, or applies next). */
  licensedTo: string | null
  intervals: Interval[]
}

/** The most recently issued key among these: a replacement key (a firm's new name) wins. */
function newest(keys: readonly TermKey[]): TermKey | null {
  return [...keys].sort((a, b) => b.issuedOn.localeCompare(a.issuedOn) || b.signingKeyId - a.signingKeyId || b.serial - a.serial)[0] ?? null
}

export interface EngineInput {
  keys: readonly TermKey[]
  /** The first run on this PC, or null when the trial no longer counts here. */
  trialStartedOn: CivilDate | null
  today: CivilDate
  trialDays: number
  reminderDays: number
  graceDays: number
}

export function computeStatus(input: EngineInput): EngineStatus {
  const { today, keys } = input
  const intervals = timeline(keys)
  const byId = new Map(keys.map((k) => [k.id, k]))
  const keyOf = (i: Interval): TermKey => byId.get(i.keyId) as TermKey
  const trialEnd = input.trialStartedOn ? addDays(input.trialStartedOn, input.trialDays) : null
  const pending = intervals.filter((i) => i.start > today)
  const base = {
    trialStartedOn: input.trialStartedOn,
    trialEndsOn: trialEnd ? addDays(trialEnd, -1) : null,
    pendingFrom: pending[0]?.start ?? null,
    intervals
  }

  const covering = intervals.filter((i) => i.start <= today && today < i.end)
  if (covering.length) {
    // Run on across back-to-back or overlapping periods, so "valid until" is the real last day.
    let runStart = covering.map((i) => i.start).sort()[0] as CivilDate
    let runEnd = covering.map((i) => i.end).sort().at(-1) as CivilDate
    for (const i of intervals) {
      if (i.start > runEnd) break
      if (i.end > runEnd) runEnd = i.end
    }
    // …and back across periods that ran into this one, so the ring shows the whole run.
    for (const i of [...intervals].reverse()) {
      if (i.end >= runStart && i.start < runStart) runStart = i.start
    }
    const days = daysBetween(today, runEnd)
    return {
      ...base,
      state: 'licensed',
      active: true,
      validUntil: addDays(runEnd, -1),
      daysRemaining: days,
      periodDays: daysBetween(runStart, runEnd),
      remind: days <= input.reminderDays,
      graceEndsOn: addDays(runEnd, input.graceDays - 1),
      licensedTo: newest(covering.map(keyOf))?.firm ?? null
    }
  }

  const ended = intervals.filter((i) => i.end <= today)
  const lastEnd = ended.map((i) => i.end).sort().at(-1) ?? null
  const lastFirm = lastEnd ? (newest(ended.filter((i) => i.end === lastEnd).map(keyOf))?.firm ?? null) : null
  const nextFirm = pending.length ? (newest(pending.filter((i) => i.start === pending[0].start).map(keyOf))?.firm ?? null) : null

  if (trialEnd && today < trialEnd) {
    const days = Math.min(daysBetween(today, trialEnd), input.trialDays)
    return {
      ...base,
      state: 'trial',
      active: true,
      validUntil: addDays(trialEnd, -1),
      daysRemaining: days,
      periodDays: input.trialDays,
      remind: days <= input.reminderDays,
      graceEndsOn: null,
      licensedTo: nextFirm ?? lastFirm
    }
  }

  if (lastEnd) {
    const graceEnd = addDays(lastEnd, input.graceDays)
    if (today < graceEnd) {
      return {
        ...base,
        state: 'grace',
        active: true,
        validUntil: addDays(lastEnd, -1),
        daysRemaining: daysBetween(today, graceEnd),
        periodDays: input.graceDays,
        remind: true,
        graceEndsOn: addDays(graceEnd, -1),
        licensedTo: lastFirm
      }
    }
    return {
      ...base,
      state: 'expired',
      active: false,
      validUntil: addDays(lastEnd, -1),
      daysRemaining: 0,
      periodDays: 0,
      remind: false,
      graceEndsOn: addDays(graceEnd, -1),
      licensedTo: lastFirm
    }
  }

  return {
    ...base,
    state: 'trial_expired',
    active: false,
    validUntil: base.trialEndsOn,
    daysRemaining: 0,
    periodDays: 0,
    remind: false,
    graceEndsOn: null,
    licensedTo: nextFirm
  }
}
