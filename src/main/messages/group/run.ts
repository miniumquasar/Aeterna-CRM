/**
 * Sending a group reminder, one client at a time (block 11E, 08 §7.5;
 * docs/04_TRD.md §9.23). Owned by the messages domain.
 *
 * Each email goes by the same way as one a person writes to one client
 * (src/main/email/service.ts), in the name of whoever started it or went on
 * with it last: it is in the client's conversation, in the audit log and,
 * where the app keeps copies, in the client's folder. What is asked again just
 * before each one: that it can be sent from the app, that this person still
 * may, and that the client is still one and still takes them.
 *
 * It stops by itself, and says so, when several in a row can't be sent, so
 * that a mail service that has had enough isn't sent hundreds more. It never
 * goes on by itself after the app was closed, or everybody had signed out (which
 * closes the data): a person says so, since what was right to send on Friday may
 * not be on Monday. One that was on its way then
 * may or may not have gone, and isn't sent again.
 */
import type { EmailSendResult, SendEmailInput } from '@shared/contracts/comms'
import { FAILURES_IN_A_ROW, GROUP_NOT_READY, type LeftOutFor, type PausedFor } from '@shared/domain/group-messages'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange, SYSTEM_ACTOR } from '../../access/audit'
import { completeSubject, notify } from '../../access/notify'
import type { Db } from '../../db/connection'
import type { GroupMessageClientsRow, GroupMessagesRow } from '../../db/schema.generated'
import { UserFacingError } from '../../ipc/errors'
import { CLIENT_COLUMNS, commsClient, type ClientColumns } from '../../records/comms/common'
import { cantSend, groupSubject, setState } from './batches'

export interface RunDeps {
  send(db: Db, actor: Actor, input: SendEmailInput, now: Date): Promise<EmailSendResult>
  now(): Date
  /** Told what couldn't be done, and never whom it was for. */
  log(message: string, err?: unknown): void
}

/** What one step came to: an email went or didn't, or there was one fewer to send without any. Null when nothing is being sent. */
export type Step = { groupId: number; clientId: number | null; tried: boolean } | null

const WHY: Record<Exclude<PausedFor, 'person'>, string> = {
  closed: 'AETERNA CRM was closed, or nobody was signed in, before everyone had theirs. Go on with it or stop it.',
  failing: `The last ${FAILURES_IN_A_ROW} emails couldn’t be sent, so the rest wait. See why, then go on with it or stop it.`,
  not_ready: GROUP_NOT_READY,
  sender: 'Whoever started it can no longer send emails for the practice, so the rest wait for someone else to go on with it.'
}

/** Pauses one for a reason of the app's own, and tells the managers. */
function pauseFor(db: Db, group: Pick<GroupMessagesRow, 'id' | 'name'>, why: Exclude<PausedFor, 'person'>, now: Date): void {
  db.transaction(() => {
    setState(db, group.id, 'paused', why, now, null)
    recordChange(db, SYSTEM_ACTOR, { action: 'groupMessages.pause', entity: 'group_message', entityId: group.id, summary: `The group reminder “${group.name}” was paused`, after: { paused_for: why } }, now)
    const title = `The group reminder “${group.name}” is paused`
    notify(db, { audience: 'managers', kind: 'comms.groupPaused', severity: 'warning', title, body: WHY[why], subjectKey: groupSubject(group.id), route: 'communications', routeParams: { tab: 'group' } }, now)
  })()
}

/** The numbers of those being sent. */
export const beingSent = (db: Db): number[] => db.prepare("SELECT id FROM group_messages WHERE state = 'sending'").pluck().all() as number[]

/** Pauses `those`, which were being sent when the app was closed. An email that was on its way then may have gone, and isn't sent again. Asked before anything is sent. */
export function pauseInterrupted(db: Db, those: readonly number[], now: Date): number {
  return db.transaction(() => {
    db.prepare("UPDATE group_message_clients SET state = 'unsure', subject = NULL, body = NULL, updated_at = ? WHERE state = 'sending'").run(now.toISOString())
    const groups = db.prepare("SELECT id, name FROM group_messages WHERE state = 'sending' AND id IN (SELECT value FROM json_each(?)) ORDER BY id").all(JSON.stringify(those)) as Array<Pick<GroupMessagesRow, 'id' | 'name'>>
    for (const group of groups) pauseFor(db, group, 'closed', now)
    return groups.length
  })()
}

/** Whoever sends it, while they still can. */
function senderOf(db: Db, group: GroupMessagesRow): Actor | null {
  const actor = db.prepare('SELECT id, username, name, role FROM users WHERE id = ? AND active = 1').get(group.updated_by) as Actor | undefined
  return actor && roleAtLeast(actor.role, 'manager') ? actor : null
}

/** Why a client is left out after all, or null. */
function notNow(db: Db, clientId: number): LeftOutFor | null {
  if (db.prepare('SELECT 1 FROM group_opt_outs WHERE client_id = ?').get(clientId)) return 'takes_none'
  const client = db.prepare(`SELECT ${CLIENT_COLUMNS} FROM clients c WHERE c.id = ?`).get(clientId) as ClientColumns
  return commsClient(client).noLonger === null ? null : 'not_current'
}

/** Its words are kept only while they may still be sent: one that has gone is in the client's conversation. */
const SETTLED = `UPDATE group_message_clients SET state = @state, left_out_for = @leftOutFor, problem = @problem, communication_id = @communicationId,
  subject = CASE @state WHEN 'failed' THEN subject END, body = CASE @state WHEN 'failed' THEN body END, updated_at = @at WHERE id = @id`

/** Whether the last few that were tried all failed. */
function isFailing(db: Db, groupId: number): boolean {
  const last = db.prepare('SELECT state FROM group_message_clients WHERE group_message_id = ? AND tried_at IS NOT NULL ORDER BY tried_at DESC, id DESC LIMIT ?').pluck().all(groupId, FAILURES_IN_A_ROW) as string[]
  return last.length === FAILURES_IN_A_ROW && last.every((state) => state === 'failed')
}

/** Ends one whose turn has come for everybody. */
function finish(db: Db, group: GroupMessagesRow, now: Date): void {
  db.transaction(() => {
    setState(db, group.id, 'done', null, now, null)
    completeSubject(db, groupSubject(group.id), now)
    recordChange(db, SYSTEM_ACTOR, { action: 'groupMessages.done', entity: 'group_message', entityId: group.id, summary: `The group reminder “${group.name}” is done: nobody is left to send it to` }, now)
  })()
}

/** Sends the next email of the group reminder that was started first. */
export async function sendNext(db: Db, deps: RunDeps): Promise<Step> {
  const group = db.prepare("SELECT * FROM group_messages WHERE state = 'sending' ORDER BY started_at, id LIMIT 1").get() as GroupMessagesRow | undefined
  if (!group) return null
  const step = { groupId: group.id, clientId: null, tried: false }
  const item = db.prepare("SELECT * FROM group_message_clients WHERE group_message_id = ? AND state = 'waiting' ORDER BY id LIMIT 1").get(group.id) as GroupMessageClientsRow | undefined
  if (!item) return finish(db, group, deps.now()), step
  const actor = senderOf(db, group)
  if (!actor) return pauseFor(db, group, 'sender', deps.now()), step
  if (cantSend(db, actor)) return pauseFor(db, group, 'not_ready', deps.now()), step

  const settle = db.prepare(SETTLED)
  const leftOutFor = notNow(db, item.client_id)
  if (leftOutFor) {
    settle.run({ id: item.id, state: 'left_out', leftOutFor, problem: null, communicationId: null, at: deps.now().toISOString() })
    return { ...step, clientId: item.client_id }
  }
  const at = deps.now().toISOString()
  db.prepare("UPDATE group_message_clients SET state = 'sending', tried_at = ?, updated_at = ? WHERE id = ?").run(at, at, item.id)
  let result: Pick<EmailSendResult, 'outcome' | 'error'> & { id: number | null }
  try {
    const sent = await deps.send(db, actor, { clientId: item.client_id, to: String(item.address), subject: String(item.subject), body: String(item.body), templateKey: group.template_key }, deps.now())
    result = { outcome: sent.outcome, error: sent.error, id: sent.communication.id }
  } catch (err) {
    if (!(err instanceof UserFacingError)) deps.log(`An email of the group reminder ${group.id} couldn’t be sent.`, err)
    result = { outcome: 'failed', error: err instanceof UserFacingError ? err.message : 'Something went wrong while it was being sent.', id: null }
  }
  const failed = result.outcome === 'failed'
  settle.run({ id: item.id, state: failed ? 'failed' : 'sent', leftOutFor: null, problem: failed ? (result.error ?? 'It couldn’t be sent.') : null, communicationId: result.id, at: deps.now().toISOString() })
  if (failed && isFailing(db, group.id)) {
    // Somebody may have paused or stopped it while this one was on its way.
    const state = db.prepare('SELECT state FROM group_messages WHERE id = ?').pluck().get(group.id)
    if (state === 'sending') pauseFor(db, group, 'failing', deps.now())
  }
  return { groupId: group.id, clientId: item.client_id, tried: true }
}
