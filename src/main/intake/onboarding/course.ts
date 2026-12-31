/**
 * The course of a client's onboarding (block 11G, 08 §9, OD-155;
 * docs/04_TRD.md §9.24): the checklist starts when a client's status becomes
 * Onboarding, holds them there until its required steps are settled, and ends
 * when they are made Active or are a client no longer. Owned by the intake
 * domain.
 *
 * It hears of a client's changes through the clients domain's own hook
 * (src/main/records/clients/hooks.ts), inside the change, so that refusing
 * here undoes it, whichever screen it came from: the client's record, the
 * list for many at once, or a stop that is taken back. Making a client Active
 * from their checklist ends the checklist first and changes the status then,
 * so the same rule lets it through.
 *
 * An import tells of no change of status: a client takes the status the
 * workbook has, and is held by nothing. catchUp() puts the checklists right
 * after one.
 */
import { isNoLongerStatus, liveClientsSql, noLongerClientSql } from '@shared/domain/client-status'
import { todayInLondon } from '@shared/domain/dates'
import { ONBOARDING_LIMITS, type OnboardingState } from '@shared/domain/onboarding'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange, SYSTEM_ACTOR, type SystemActor } from '../../access/audit'
import { completeSubject } from '../../access/notify'
import { assertClientAccess, personIdOf, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { ClientOnboardingsRow } from '../../db/schema.generated'
import { conflict, notFound } from '../../ipc/errors'
import { optionalText, record, requiredId } from '../../ipc/input'
import { setClientStatus } from '../../records/clients/clients'
import type { ClientChangeListener } from '../../records/clients/hooks'
import { checklist } from './settings'
import { amlOnFile, leftOf, refresh, type Step } from './steps'

/** The client's open checklist, if there is one. */
export const openOnboarding = (db: Db, clientId: number): ClientOnboardingsRow | undefined => db.prepare("SELECT * FROM client_onboardings WHERE client_id = ? AND state = 'open'").get(clientId) as ClientOnboardingsRow | undefined

/** What notifications about a client's onboarding name, so that they are dealt with when it ends. */
export const onboardingSubject = (onboardingId: number): string => `onboarding:${onboardingId}`

const nameOf = (db: Db, clientId: number): string => (db.prepare('SELECT name FROM clients WHERE id = ?').pluck().get(clientId) as string | undefined) ?? 'This client'

/** Starts a checklist from the practice's list, unless one is open. Runs in the caller's transaction where there is one. */
export function startOnboarding(db: Db, clientId: number, who: Actor | SystemActor, now: Date): void {
  if (openOnboarding(db, clientId)) return
  const by = personIdOf(who)
  const at = now.toISOString()
  db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO client_onboardings (client_id, started_on, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?)').run(clientId, todayInLondon(now), at, at, by, by).lastInsertRowid)
    const add = db.prepare(
      `INSERT INTO client_onboarding_steps (onboarding_id, position, key, label, about, kind, asked, required, expected_days, waits_for, created_at, updated_at)
       VALUES (@id, @position, @key, @label, @about, @kind, @asked, @required, @expectedDays, @waitsFor, @at, @at)`
    )
    const steps = checklist(db).filter((s) => s.on)
    for (const [position, s] of steps.entries()) {
      add.run({ id, position, key: s.key, label: s.label, about: s.about || null, kind: s.kind, asked: s.asked, required: s.required ? 1 : 0, expectedDays: s.expectedDays, waitsFor: s.waitsFor, at })
    }
    refresh(db, { id, client_id: clientId, state: 'open' }, now)
    recordChange(db, who, { action: 'clientOnboarding.start', entity: 'client_onboarding', entityId: id, clientId, summary: `Started the onboarding checklist: ${steps.length === 1 ? '1 step' : `${steps.length} steps`}` }, now)
  })()
}

/** Ends it. */
function end(db: Db, onboarding: ClientOnboardingsRow, state: Exclude<OnboardingState, 'open'>, who: Actor | SystemActor, now: Date, override: { reason: string; left: string[] } | null, summary: string): void {
  const at = now.toISOString()
  const by = personIdOf(who)
  db.prepare('UPDATE client_onboardings SET state = ?, ended_at = ?, override_reason = ?, steps_left = ?, updated_at = ?, updated_by = ? WHERE id = ?')
    .run(state, at, override?.reason ?? null, override ? JSON.stringify(override.left) : null, at, by, onboarding.id)
  completeSubject(db, onboardingSubject(onboarding.id), now)
  recordChange(db, who, { action: 'clientOnboarding.end', entity: 'client_onboarding', entityId: onboarding.id, clientId: onboarding.client_id, summary, after: { state, ...(override ? { reason: override.reason, left: override.left } : {}) } }, now)
}

const COMPLETE = 'Finished the onboarding checklist'

/** Who may make this client Active now, and whether a reason is needed. With no AML check on file only a partner may before the end, whether or not the practice's list has that step (OD-155). */
export function mayFinish(db: Db, actor: Actor, clientId: number, steps: readonly Step[]): 'ready' | 'reason' | 'partner' | 'manager' {
  const left = leftOf(steps)
  if (left.length === 0) return 'ready'
  if (!amlOnFile(db, clientId)) return roleAtLeast(actor.role, 'partner') ? 'reason' : 'partner'
  return roleAtLeast(actor.role, 'manager') ? 'reason' : 'manager'
}

/** Makes the client Active: when every required step is settled, or before that with a reason, which is kept with what was left. */
export function finishOnboarding(db: Db, actor: Actor, req: unknown, now: Date): number {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  return db.transaction(() => {
    const onboarding = openOnboarding(db, clientId)
    if (!onboarding) throw notFound('This client has no open onboarding checklist.')
    const steps = refresh(db, onboarding, now)
    const may = mayFinish(db, actor, clientId, steps)
    if (may === 'ready') end(db, onboarding, 'complete', actor, now, null, COMPLETE)
    else {
      requireRole(actor, may === 'partner' ? 'partner' : 'manager', may === 'partner' ? 'make a client active with no AML check on file' : 'make a client active before their onboarding is finished')
      const reason = optionalText(body.reason, 'reason', 'Why they are made active now', { max: ONBOARDING_LIMITS.reason })
      const left = leftOf(steps).map((s) => s.row.label)
      if (reason === null) throw conflict(`${left.length === 1 ? 'One step is' : `${left.length} steps are`} left. Say why this client is made active before that.`, 'reason')
      end(db, onboarding, 'overridden', actor, now, { reason, left }, `Made active before the onboarding checklist was finished (${left.join(', ')} left): ${reason}`)
    }
    setClientStatus(db, actor, { ids: [clientId], status: 'active' }, now)
    return clientId
  })()
}

/** The steps that are left, the first few by name: 'Engagement letter signed, Records and 3 others are'. */
function leftWords(left: readonly Step[]): string {
  const names = left.map((s) => s.row.label)
  if (names.length === 1) return `${names[0]} is`
  const more = names.length - 3
  return more > 0 ? `${names.slice(0, 3).join(', ')} and ${more === 1 ? '1 other' : `${more} others`} are` : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are`
}

/** What the clients domain tells of a client's changes. `on` says whether onboarding is switched on. */
export const onboardingListener = (on: () => boolean): ClientChangeListener => ({
  id: 'intake.onboarding',
  onChange(db, change, { actor, now }) {
    if (!on() || change.kind === 'deleting') return
    const { clientId } = change
    const who = actor ?? SYSTEM_ACTOR
    if (change.kind === 'created') {
      const status = db.prepare('SELECT status FROM clients WHERE id = ?').pluck().get(clientId)
      if (status === 'onboarding') startOnboarding(db, clientId, who, now)
      return
    }
    if (change.kind === 'status' && change.to === 'onboarding') return startOnboarding(db, clientId, who, now)
    const onboarding = openOnboarding(db, clientId)
    if (!onboarding) return
    if (change.kind === 'status' && isNoLongerStatus(change.to)) return end(db, onboarding, 'ended', who, now, null, 'Ended the onboarding checklist: no longer a client')
    const steps = refresh(db, onboarding, now)
    if (change.kind !== 'status' || change.to !== 'active') return
    const left = leftOf(steps)
    if (left.length === 0) return end(db, onboarding, 'complete', who, now, null, COMPLETE)
    throw conflict(`${nameOf(db, clientId)} is still being onboarded: ${leftWords(left)} left. The Onboarding tab says how to settle ${left.length === 1 ? 'it' : 'them'}, or a manager or a partner can make them active there with a reason.`, 'status')
  }
})

/**
 * Puts right what nobody told of: a client in Onboarding who has no checklist
 * gets one (those who were there before it was switched on, and those an
 * import brought), and the checklist of one an import made Active, or who is a
 * client no longer (by an import, or a company Companies House lists as
 * dissolved), is ended. Returns how many there were.
 */
export function catchUp(db: Db, now: Date): number {
  const over = db
    .prepare(`SELECT o.*, c.status AS client_status FROM client_onboardings o JOIN clients c ON c.id = o.client_id WHERE o.state = 'open' AND (c.status = 'active' OR ${noLongerClientSql('c')}) ORDER BY o.id`)
    .all() as Array<ClientOnboardingsRow & { client_status: string }>
  for (const o of over) {
    const why = o.client_status === 'active' ? 'an import made the client Active' : 'no longer a client'
    db.transaction(() => end(db, o, 'ended', SYSTEM_ACTOR, now, null, `Ended the onboarding checklist: ${why}`))()
  }
  const without = db
    .prepare(`SELECT id FROM clients c WHERE status = 'onboarding' AND ${liveClientsSql('c')} AND NOT EXISTS (SELECT 1 FROM client_onboardings o WHERE o.client_id = c.id AND o.state = 'open') ORDER BY id`)
    .pluck()
    .all() as number[]
  for (const clientId of without) startOnboarding(db, clientId, SYSTEM_ACTOR, now)
  return over.length + without.length
}
