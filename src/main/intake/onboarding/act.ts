/**
 * Working through a client's onboarding checklist (block 11G, 08 §9;
 * docs/04_TRD.md §9.24): settling a step by hand, putting the client's files
 * on one, and noting that they were asked. Owned by the intake domain.
 *
 * The app never verifies by itself what a person has to look at: a file on a
 * step makes it Received, and somebody says that it is what was asked for. A
 * step the app reads off the record can't be verified here at all. That one
 * isn't needed is said once, as in Onboarding gaps, and both show it.
 */
import type { SetStepInput } from '@shared/contracts/onboarding'
import { todayInLondon } from '@shared/domain/dates'
import { ONBOARDING_LIMITS, STEP_STATES, STEP_STATE_LABELS, isSettled, type StepKind, type StepState } from '@shared/domain/onboarding'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { ClientOnboardingStepsRow, ClientOnboardingsRow } from '../../db/schema.generated'
import { fileFor } from '../../files/open'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, record, requiredId, requiredText } from '../../ipc/input'
import { markGap, unmarkGap } from '../../records/compliance/onboarding'
import { openOnboarding } from './course'
import { refresh, stepRows, type Step } from './steps'

interface Found {
  onboarding: ClientOnboardingsRow
  step: Step
}

/** The step, on a checklist that is open and is of a client this person may see. */
function openStep(db: Db, actor: Actor, id: number, now: Date): Found {
  const onboarding = db.prepare('SELECT o.* FROM client_onboardings o JOIN client_onboarding_steps s ON s.onboarding_id = o.id WHERE s.id = ?').get(id) as ClientOnboardingsRow | undefined
  if (!onboarding) throw notFound('That step is no longer there.')
  assertClientAccess(db, actor, onboarding.client_id)
  if (onboarding.state !== 'open') throw conflict('This onboarding checklist has ended, so nothing on it changes any more.')
  const step = refresh(db, onboarding, now).find((s) => s.row.id === id)
  if (!step) throw notFound('That step is no longer there.')
  return { onboarding, step }
}

/** Where a step the app reads off the record is settled. */
const SETTLED_IN: Record<Exclude<StepKind, 'hand'>, string> = {
  engagement_letter: 'enter the engagement letter date on the client’s record',
  aml: 'record the check on the client’s AML tab',
  authorisation: 'mark the authorisation active on the client’s References tab',
  record: 'fill in what the client’s record lacks'
}
/** The gaps that can be said not to be needed from here. */
const WAIVED_AS: Partial<Record<StepKind, string>> = { engagement_letter: 'engagement_letter', authorisation: 'signed_64_8' }

/** Settles a step, or opens it again. Answers with the client it is of. */
export function setStep(db: Db, actor: Actor, req: SetStepInput | undefined, now: Date): number {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The step')
  const state = oneOf(body.state, STEP_STATES, 'state', 'Where the step stands')
  const reason = state === 'not_needed' ? requiredText(body.reason, 'reason', 'Why it isn’t needed', { max: ONBOARDING_LIMITS.reason }) : null
  return db.transaction(() => {
    const { onboarding, step } = openStep(db, actor, id, now)
    const clientId = onboarding.client_id
    const kind = step.row.kind as StepKind
    if (step.state === state && step.reason === reason) return clientId
    if (kind !== 'hand') settleElsewhere(db, actor, { clientId, kind, label: step.row.label, from: step.state, to: state, reason }, now)
    if (kind === 'hand' || state === 'received' || state === 'outstanding') write(db, actor, step.row, state, reason, now)
    refresh(db, onboarding, now)
    recordChange(
      db,
      actor,
      {
        action: 'clientOnboarding.setStep', entity: 'client_onboarding_step', entityId: id, clientId,
        summary: `“${step.row.label}”: ${STEP_STATE_LABELS[state].toLowerCase()}${reason ? ` (${reason})` : ''}`,
        before: { state: step.state, reason: step.reason }, after: { state, reason }
      },
      now
    )
    return clientId
  })()
}

function write(db: Db, actor: Actor, row: Pick<ClientOnboardingStepsRow, 'id'>, state: StepState, reason: string | null, now: Date): void {
  const at = now.toISOString()
  const settled = isSettled(state)
  db.prepare('UPDATE client_onboarding_steps SET state = ?, reason = ?, settled_at = ?, settled_by = ?, updated_at = ? WHERE id = ?').run(state, reason, settled ? at : null, settled ? actor.id : null, at, row.id)
}

/** What can be said by hand of a step that the record settles: that it isn't needed, where Onboarding gaps can be told so, or that this isn't so after all. */
function settleElsewhere(db: Db, actor: Actor, s: { clientId: number; kind: Exclude<StepKind, 'hand'>; label: string; from: StepState; to: StepState; reason: string | null }, now: Date): void {
  const requirement = WAIVED_AS[s.kind]
  const waived = requirement !== undefined && db.prepare("SELECT 1 FROM onboarding_marks WHERE client_id = ? AND requirement = ? AND status = 'waived'").get(s.clientId, requirement) !== undefined
  if (s.to === 'not_needed' && requirement && s.reason !== null) return void markGap(db, actor, { clientId: s.clientId, requirement, status: 'waived', reason: s.reason }, now)
  if (s.to === 'verified' || s.to === 'not_needed') throw conflict(`“${s.label}” is settled by the client’s record: ${SETTLED_IN[s.kind]}.`, 'state')
  if (s.kind === 'record') throw conflict(`“${s.label}” is settled by the client’s record: ${SETTLED_IN.record}.`, 'state')
  if (waived && requirement) return void unmarkGap(db, actor, { clientId: s.clientId, requirement }, now)
  if (isSettled(s.from)) throw conflict(`“${s.label}” is settled by the client’s record, and opens again when that changes.`, 'state')
}

/** Puts files of the client's on a step. An outstanding one is then received. */
export function addStepFiles(db: Db, actor: Actor, req: { id: number; fileIds: number[] } | undefined, now: Date): number {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The step')
  if (!Array.isArray(body.fileIds) || body.fileIds.length === 0) throw invalid('Choose the files.', 'fileIds')
  const fileIds = [...new Set(body.fileIds.map((fileId) => requiredId(fileId, 'fileIds', 'The file')))]
  return db.transaction(() => {
    const { onboarding, step } = openStep(db, actor, id, now)
    const there = Number(db.prepare('SELECT count(*) FROM client_onboarding_files WHERE step_id = ?').pluck().get(id))
    if (there + fileIds.length > ONBOARDING_LIMITS.filesOfAStep) throw invalid(`A step has at most ${ONBOARDING_LIMITS.filesOfAStep} files.`, 'fileIds')
    const add = db.prepare('INSERT INTO client_onboarding_files (step_id, client_file_id, file_name, created_at, created_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    let added = 0
    for (const fileId of fileIds) {
      const file = fileFor(db, actor, fileId)
      if (file.client_id !== onboarding.client_id) throw conflict(`${file.file_name} belongs to another client.`, 'fileIds')
      added += add.run(id, fileId, file.file_name, now.toISOString(), actor.id).changes
    }
    if (step.state === 'outstanding' && step.row.kind !== 'record') write(db, actor, step.row, 'received', null, now)
    refresh(db, onboarding, now)
    const summary = `Put ${added === 1 ? 'a file' : `${added} files`} on “${step.row.label}”`
    if (added > 0) recordChange(db, actor, { action: 'clientOnboarding.addFiles', entity: 'client_onboarding_step', entityId: id, clientId: onboarding.client_id, summary }, now)
    return onboarding.client_id
  })()
}

/** Takes a file off a step. The file itself stays where it is, and so does what was said of the step. */
export function removeStepFile(db: Db, actor: Actor, id: number, now: Date): number {
  return db.transaction(() => {
    const row = db.prepare('SELECT step_id FROM client_onboarding_files WHERE id = ?').get(id) as { step_id: number } | undefined
    if (!row) throw notFound('That file is no longer on the step.')
    const { onboarding, step } = openStep(db, actor, row.step_id, now)
    db.prepare('DELETE FROM client_onboarding_files WHERE id = ?').run(id)
    recordChange(db, actor, { action: 'clientOnboarding.removeFile', entity: 'client_onboarding_step', entityId: row.step_id, clientId: onboarding.client_id, summary: `Took a file off “${step.row.label}”` }, now)
    return onboarding.client_id
  })()
}

/** Notes that the client was asked for these steps today, however they were asked. */
export function noteAsked(db: Db, actor: Actor, req: { clientId: number; stepIds: number[] } | undefined, now: Date): number {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  if (!Array.isArray(body.stepIds) || body.stepIds.length === 0) throw invalid('Say what they were asked for.', 'stepIds')
  const ids = new Set(body.stepIds.map((id) => requiredId(id, 'stepIds', 'The step')))
  return db.transaction(() => {
    const onboarding = openOnboarding(db, clientId)
    const rows = onboarding ? stepRows(db, onboarding.id).filter((row) => ids.has(row.id)) : []
    if (rows.length !== ids.size) throw notFound('One of those steps is no longer there.')
    const note = db.prepare('UPDATE client_onboarding_steps SET last_asked_on = ?, times_asked = times_asked + 1, updated_at = ? WHERE id = ?')
    for (const row of rows) note.run(todayInLondon(now), now.toISOString(), row.id)
    recordChange(db, actor, { action: 'clientOnboarding.asked', entity: 'client_onboarding', entityId: onboarding?.id, clientId, summary: `Asked the client for ${rows.map((row) => `“${row.label}”`).join(', ')}` }, now)
    return clientId
  })()
}
