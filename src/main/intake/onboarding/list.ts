/**
 * Reading onboarding checklists (block 11G, 08 §9; docs/04_TRD.md §9.24):
 * one client's, the clients being onboarded, whom to ask again, and which
 * steps have stalled. Owned by the intake domain.
 */
import type { ClientOnboarding, OnboardingChaser, OnboardingClient, OnboardingRow, OnboardingStep } from '@shared/contracts/onboarding'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { isChaseDue, isSettled, isStalled, stepDueOn, type OnboardingState, type StepAsked, type StepKind } from '@shared/domain/onboarding'
import type { Actor } from '@shared/domain/roles'
import { assertClientAccess, clientScopeSql } from '../../access/policy'
import { completeSubject, notify } from '../../access/notify'
import type { Db } from '../../db/connection'
import type { ClientOnboardingFilesRow, ClientOnboardingsRow } from '../../db/schema.generated'
import { mayFinish, onboardingSubject } from './course'
import { chaseDays } from './settings'
import { leftOf, refresh, stepsOf, type Step } from './steps'

type Joined = ClientOnboardingsRow & { code: string; client_name: string; assigned_to: number | null; assignee: string | null; ended_by: string | null }

const SELECT = `SELECT o.*, c.code, c.name AS client_name, c.assigned_to, a.name AS assignee, e.name AS ended_by
  FROM client_onboardings o JOIN clients c ON c.id = o.client_id LEFT JOIN users a ON a.id = c.assigned_to LEFT JOIN users e ON e.id = o.updated_by`

const clientOf = (o: Joined): OnboardingClient => ({ id: o.client_id, code: o.code, name: o.client_name, assignedTo: o.assigned_to !== null && o.assignee !== null ? { id: o.assigned_to, name: o.assignee } : null })

const stalled = (s: Step, today: CivilDate): boolean => !isSettled(s.state) && s.openSince !== null && isStalled(s.openSince, s.row.expected_days, today)

function toStep(s: Step, files: readonly ClientOnboardingFilesRow[], people: ReadonlyMap<number, string>, today: CivilDate): OnboardingStep {
  const { row } = s
  return {
    id: row.id, key: row.key, label: row.label, about: row.about, kind: row.kind as StepKind, asked: row.asked as StepAsked, required: row.required === 1, expectedDays: row.expected_days,
    state: s.state, waitsFor: s.waitsFor, openSince: s.openSince, dueOn: s.openSince !== null && !isSettled(s.state) ? stepDueOn(s.openSince, row.expected_days) : null, stalled: stalled(s, today),
    lacks: s.lacks, reason: s.reason, settledBy: row.settled_by === null ? null : (people.get(row.settled_by) ?? null), settledAt: isSettled(s.state) ? row.settled_at : null,
    lastAskedOn: row.last_asked_on, timesAsked: row.times_asked, can: s.can, files: files.filter((f) => f.step_id === row.id).map((f) => ({ id: f.id, fileId: f.client_file_id, name: f.file_name }))
  }
}

/** Files that came from the client and that no step has: since it started or, on the first checklist of a client who was an enquiry, since they first got in touch. */
function arrivedSince(db: Db, onboarding: ClientOnboardingsRow): ClientOnboarding['arrived'] {
  return db
    .prepare(
      `SELECT f.id AS fileId, f.file_name AS name, f.created_at AS addedAt FROM client_files f JOIN file_folders d ON d.id = f.folder_id
       WHERE d.client_id = @clientId AND f.source IN ('email', 'whatsapp') AND f.state <> 'missing' AND lower(f.file_name) NOT LIKE '%.eml'
         AND f.created_at >= coalesce((SELECT e.created_at FROM enquiries e WHERE e.client_id = @clientId AND NOT EXISTS (SELECT 1 FROM client_onboardings b WHERE b.client_id = @clientId AND b.id < @id)), @since)
         AND NOT EXISTS (SELECT 1 FROM client_onboarding_files x JOIN client_onboarding_steps s ON s.id = x.step_id WHERE s.onboarding_id = @id AND x.client_file_id = f.id)
       ORDER BY f.created_at DESC, f.id DESC LIMIT 20`
    )
    .all({ clientId: onboarding.client_id, since: onboarding.created_at, id: onboarding.id }) as ClientOnboarding['arrived']
}

/** A client's checklist: the open one, or the last there was. `write` says whether what was worked out may be written down. */
export function clientOnboarding(db: Db, actor: Actor, clientId: number, now: Date, write: boolean): ClientOnboarding | null {
  assertClientAccess(db, actor, clientId)
  const o = db.prepare(`${SELECT} WHERE o.client_id = ? ORDER BY o.state = 'open' DESC, o.id DESC LIMIT 1`).get(clientId) as Joined | undefined
  if (!o) return null
  const today = todayInLondon(now)
  if (write) db.transaction(() => refresh(db, o, now))()
  const steps = stepsOf(db, [o], now).get(o.id) ?? []
  const files = db.prepare('SELECT f.* FROM client_onboarding_files f JOIN client_onboarding_steps s ON s.id = f.step_id WHERE s.onboarding_id = ? ORDER BY f.id').all(o.id) as ClientOnboardingFilesRow[]
  const people = new Map(db.prepare('SELECT id, name FROM users').raw().all() as Array<[number, string]>)
  const open = o.state === 'open'
  return {
    id: o.id,
    client: clientOf(o),
    state: o.state as OnboardingState,
    startedOn: o.started_on,
    endedAt: o.ended_at,
    override: o.state === 'overridden' ? { by: o.ended_by, reason: o.override_reason ?? '', left: JSON.parse(o.steps_left ?? '[]') as string[] } : null,
    steps: steps.map((s) => toStep(s, files, people, today)),
    left: open ? leftOf(steps).map((s) => s.row.label) : [],
    finish: open ? mayFinish(db, actor, clientId, steps) : null,
    arrived: open ? arrivedSince(db, o) : []
  }
}

/** The open checklists of the clients this person sees, with their steps as they stand. */
function openOnes(db: Db, actor: Actor, now: Date): Array<{ o: Joined; steps: Step[] }> {
  const scope = clientScopeSql(actor, 'c')
  const rows = db.prepare(`${SELECT} WHERE o.state = 'open' AND ${scope.sql} ORDER BY c.name COLLATE NOCASE, c.id`).all(...scope.params) as Joined[]
  const steps = stepsOf(db, rows, now)
  return rows.map((o) => ({ o, steps: steps.get(o.id) ?? [] }))
}

/** The clients being onboarded, by name. */
export function listOnboarding(db: Db, actor: Actor, now: Date): OnboardingRow[] {
  const today = todayInLondon(now)
  return openOnes(db, actor, now).map(({ o, steps }) => ({
    client: clientOf(o),
    startedOn: o.started_on,
    settled: steps.filter((s) => isSettled(s.state)).length,
    steps: steps.length,
    open: leftOf(steps).filter((s) => s.openSince !== null).map((s) => s.row.label),
    stalled: steps.filter((s) => stalled(s, today)).map((s) => s.row.label),
    toVerify: steps.filter((s) => s.state === 'received').length,
    ready: leftOf(steps).length === 0
  }))
}

/** Whom to ask again today, with everything they are asked for, those who have waited longest first. */
export function listChasers(db: Db, actor: Actor, now: Date): OnboardingChaser[] {
  const today = todayInLondon(now)
  const every = chaseDays(db)
  const since = (s: OnboardingChaser['steps'][number]): string => s.lastAskedOn ?? s.openSince
  const oldest = (c: OnboardingChaser): string => c.steps.map(since).sort()[0]
  return openOnes(db, actor, now)
    .map(({ o, steps }): OnboardingChaser & { due: boolean } => {
      const waiting = steps.filter((s) => s.row.asked === 'client' && s.state === 'outstanding' && s.openSince !== null)
      return {
        client: clientOf(o),
        // One reminder asks for everything the client still owes, once any of it is due.
        due: waiting.some((s) => isChaseDue({ asked: 'client', state: s.state, openSince: s.openSince, lastAskedOn: s.row.last_asked_on }, every, today)),
        steps: waiting.map((s) => ({ id: s.row.id, label: s.row.label, about: s.row.about, openSince: s.openSince as CivilDate, lastAskedOn: s.row.last_asked_on, timesAsked: s.row.times_asked }))
      }
    })
    .filter((c) => c.due)
    .map(({ due: _due, ...c }) => c)
    .sort((a, b) => (oldest(a) < oldest(b) ? -1 : oldest(a) > oldest(b) ? 1 : 0))
}

/** Writes down how every open checklist stands, and tells whoever looks after a client of each step that has stalled, once. Returns how many were told. */
export function tellStalled(db: Db, now: Date): number {
  const today = todayInLondon(now)
  let told = 0
  for (const o of db.prepare(`${SELECT} WHERE o.state = 'open' ORDER BY o.id`).all() as Joined[]) {
    db.transaction(() => {
      const slow = refresh(db, o, now).filter((s) => stalled(s, today))
      if (slow.length === 0) return void completeSubject(db, onboardingSubject(o.id), now)
      const late = slow.filter((s) => s.row.stalled_told_at === null)
      if (late.length === 0) return
      const active = o.assigned_to !== null && db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(o.assigned_to) !== undefined
      notify(
        db,
        {
          ...(active ? { recipientId: o.assigned_to as number } : { audience: 'managers' as const }),
          kind: 'intake.stalled', severity: 'warning', title: `Onboarding ${o.client_name} has stalled`,
          body: `${late.map((s) => s.row.label).join(', ')}: open for much longer than ${late.length === 1 ? 'it usually takes' : 'they usually take'}.`,
          // One for each time something new stalls, all of them dealt with together.
          subjectKey: onboardingSubject(o.id), dedupeKey: `intake.stalled:${late.map((s) => s.row.id).join(',')}`, clientId: o.client_id, route: 'clientFile', routeParams: { clientId: o.client_id, tab: 'onboarding' }
        },
        now
      )
      for (const s of late) db.prepare('UPDATE client_onboarding_steps SET stalled_told_at = ? WHERE id = ?').run(now.toISOString(), s.row.id)
      told += late.length
    })()
  }
  return told
}
