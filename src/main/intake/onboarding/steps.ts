/**
 * The steps of one client's onboarding checklist as they stand (block 11G,
 * 08 §9; docs/04_TRD.md §9.24). Owned by the intake domain.
 *
 * A step a person settles is what that person said. The others are read off
 * the client's record each time, by the rules of Onboarding gaps
 * (src/main/records/compliance/onboarding.ts), so none can be called done
 * while the record says otherwise, and one opens again when what settled it
 * goes. For AML only a check on file counts: a gap marked as held elsewhere,
 * or waived, isn't one.
 *
 * What was worked out is written down when something has changed (refresh()),
 * since how long a step has been open is counted in days from when its turn
 * came: when it had nothing to wait for, or when the step before it was
 * settled.
 */
import type { ClientGapItem } from '@shared/contracts/compliance'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { isSettled, type StepKind, type StepState } from '@shared/domain/onboarding'
import type { Db } from '../../db/connection'
import type { ClientOnboardingStepsRow, ClientOnboardingsRow } from '../../db/schema.generated'
import { gapsOf } from '../../records/compliance/onboarding'

export interface Step {
  row: ClientOnboardingStepsRow
  state: StepState
  openSince: CivilDate | null
  /** The step it waits for, while that one isn't settled. */
  waitsFor: string | null
  reason: string | null
  /** For `record`: what the client's record still lacks. */
  lacks: string[]
  /** What a person may say of it now. */
  can: StepState[]
}

/** The gap each kind of step is settled by. */
const GAP: Partial<Record<StepKind, string>> = { engagement_letter: 'engagement_letter', aml: 'aml_check', authorisation: 'signed_64_8' }
const OWN_GAPS: ReadonlySet<string> = new Set(Object.values(GAP))

/** What the client's record says of a step; null when it says nothing, and what a person said stands. */
function onRecord(kind: StepKind, gaps: readonly ClientGapItem[]): { state: StepState; reason: string | null; lacks: string[] } | null {
  if (kind === 'hand') return null
  if (kind === 'record') {
    const lacks = gaps.filter((g) => g.status === 'missing' && !OWN_GAPS.has(g.key)).map((g) => g.label)
    return { state: lacks.length === 0 ? 'verified' : 'outstanding', reason: null, lacks }
  }
  const gap = gaps.find((g) => g.key === GAP[kind])
  if (kind === 'aml') return gap?.source === 'evidence' ? { state: 'verified', reason: null, lacks: [] } : null
  if (!gap) return { state: 'not_needed', reason: 'Not asked of a client of this type with these services.', lacks: [] }
  if (gap.status === 'provided') return { state: 'verified', reason: null, lacks: [] }
  return gap.status === 'waived' ? { state: 'not_needed', reason: gap.markReason, lacks: [] } : null
}

/** What a person may say of a step as it stands. `marked`: that it isn't needed was said by somebody, in Onboarding gaps. */
function mayBecome(kind: StepKind, state: StepState, marked: boolean): StepState[] {
  if (kind === 'record') return []
  if (state === 'verified') return kind === 'hand' ? ['outstanding'] : []
  if (state === 'not_needed') return kind === 'hand' || marked ? ['outstanding'] : []
  const settle: StepState[] = kind === 'hand' ? ['verified', 'not_needed'] : kind === 'aml' ? [] : ['not_needed']
  return state === 'outstanding' ? ['received', ...settle] : [...settle, 'outstanding']
}

/** Works out each step, in order: a step waits only for one above it. */
export function workOut(rows: readonly ClientOnboardingStepsRow[], gaps: readonly ClientGapItem[], today: CivilDate): Step[] {
  const steps: Step[] = []
  for (const row of rows) {
    const kind = row.kind as StepKind
    const said = row.state as StepState
    // Settled by the record before, and the record says so no longer: open again, with whatever was received.
    const byHand = kind === 'hand' || !isSettled(said) ? said : 'outstanding'
    const read = onRecord(kind, gaps)
    const state = read?.state ?? byHand
    // A step before it that isn't on this list, since it was switched off, is nothing to wait for.
    const before = row.waits_for === null ? undefined : steps.find((s) => s.row.key === row.waits_for)
    const waits = before !== undefined && !isSettled(before.state) && !isSettled(state)
    const can = mayBecome(kind, state, gaps.some((g) => g.key === GAP[kind] && g.status === 'waived'))
    steps.push({ row, state, can, openSince: waits ? null : (row.open_since ?? today), waitsFor: waits ? before.row.label : null, reason: read?.reason ?? (state === 'not_needed' ? row.reason : null), lacks: read?.lacks ?? [] })
  }
  return steps
}

export const stepRows = (db: Db, onboardingId: number): ClientOnboardingStepsRow[] =>
  db.prepare('SELECT * FROM client_onboarding_steps WHERE onboarding_id = ? ORDER BY position, id').all(onboardingId) as ClientOnboardingStepsRow[]

/** The steps of these checklists as they stand now, by checklist. One that has ended stands as it was left. */
export function stepsOf(db: Db, onboardings: ReadonlyArray<Pick<ClientOnboardingsRow, 'id' | 'client_id' | 'state'>>, now: Date): Map<number, Step[]> {
  const today = todayInLondon(now)
  const gaps = gapsOf(db, onboardings.filter((o) => o.state === 'open').map((o) => o.client_id))
  return new Map(
    onboardings.map((o) => {
      const rows = stepRows(db, o.id)
      if (o.state === 'open') return [o.id, workOut(rows, gaps.get(o.client_id) ?? [], today)]
      return [o.id, rows.map((row): Step => ({ row, state: row.state as StepState, openSince: row.open_since, waitsFor: null, reason: row.reason, lacks: [], can: [] }))]
    })
  )
}

/** Writes down what has changed since it was last worked out, and answers with the steps as they stand. */
export function refresh(db: Db, onboarding: Pick<ClientOnboardingsRow, 'id' | 'client_id' | 'state'>, now: Date): Step[] {
  const steps = stepsOf(db, [onboarding], now).get(onboarding.id) ?? []
  if (onboarding.state !== 'open') return steps
  const at = now.toISOString()
  // What was settled stays so from when it was; what the record settles now is settled from now, by nobody.
  const write = db.prepare(
    `UPDATE client_onboarding_steps SET state = @state, reason = @reason, open_since = @openSince, updated_at = @at,
       settled_at = CASE WHEN @settled = 0 THEN NULL WHEN state = @state THEN settled_at ELSE @at END,
       stalled_told_at = CASE WHEN @settled = 1 OR @openSince IS NULL THEN NULL ELSE stalled_told_at END
     WHERE id = @id`
  )
  for (const { row, state, reason, openSince } of steps) {
    if (row.state === state && row.reason === reason && row.open_since === openSince) continue
    write.run({ id: row.id, state, reason, openSince, at, settled: isSettled(state) ? 1 : 0 })
  }
  return steps
}

/** Whether the client has customer due diligence on file, whatever the practice's list asks for. */
export const amlOnFile = (db: Db, clientId: number): boolean => (gapsOf(db, [clientId]).get(clientId) ?? []).some((g) => g.key === GAP.aml && g.source === 'evidence')

/** The required steps that hold the client in Onboarding. */
export const leftOf = (steps: readonly Step[]): Step[] => steps.filter((s) => s.row.required === 1 && !isSettled(s.state))
