/**
 * Group reminders on record: starting one, listing them, pausing, going on
 * and stopping, the pace, and the clients who take none (block 11E, 08 §7.5;
 * docs/04_TRD.md §9.23). Owned by the messages domain. run.ts sends them.
 *
 * Starting one writes down every email it will send, filled in, before the
 * first goes. The audit log says who started it, how many it goes to and what
 * it is called; each email sent has its own entry, as any other has.
 */
import type { GroupMessage, GroupMessageClient, GroupMessageDetail, GroupMessages, GroupPreview } from '@shared/contracts/group-messages'
import { NO_REASON_GIVEN } from '@shared/domain/comms'
import { GROUP_ITEM_STATES, GROUP_SECONDS, type GroupItemState, type GroupState, type LeftOutFor, type PausedFor } from '@shared/domain/group-messages'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { completeSubject } from '../../access/notify'
import { assertClientAccess, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { GroupMessageClientsRow, GroupMessagesRow } from '../../db/schema.generated'
import { getSetting, setSetting } from '../../db/settings'
import { emailStatus } from '../../email/service'
import { conflict, notFound } from '../../ipc/errors'
import { optionalInteger, record, requiredText } from '../../ipc/input'
import { CLIENT_COLUMNS, commsClient, many, type ClientColumns } from '../../records/comms/common'
import { addressOf, draftOf, groupFor, leftOutOf } from './recipients'

/** Why no group reminder can be sent now: each has to go from the app, which a link to the mail app can't. */
export function cantSend(db: Db, actor: Actor): string | null {
  const status = emailStatus(db, actor)
  if (!status.sendsDirectly) return 'Emails open in the mail app on this computer, which can’t send one to each client. Choose another way in Settings → Email first.'
  return status.ready ? null : (status.problem ?? 'Email isn’t set up yet. See Settings → Email.')
}

/** Who gets one and who doesn't, before anything is sent. */
export async function previewGroup(db: Db, actor: Actor, req: unknown, now: Date): Promise<GroupPreview> {
  requireRole(actor, 'manager', 'send a group reminder')
  const { clients, ready, key } = await groupFor(db, actor, draftOf(req), now)
  return { clients, ready: ready.length, key, from: emailStatus(db, actor).from, problem: cantSend(db, actor) }
}

const CHANGED = 'Something about these clients has changed since you looked: a detail, an address, or who is in the group. Look at the list again, then send.'

const STARTED = 'This message to this group has been started already, and hasn’t ended. It is in the list: go on with it or stop it there.'

/** Starts one: writes down who gets what. The first goes at once (run.ts). */
export async function startGroup(db: Db, actor: Actor, req: unknown, now: Date): Promise<GroupMessage> {
  requireRole(actor, 'manager', 'send a group reminder')
  const draft = draftOf(req)
  const key = requiredText(record(req).key, 'key', 'What you looked at', { max: 64 })
  const tickedOff = leftOutOf(req)
  const problem = cantSend(db, actor)
  if (problem) throw conflict(problem)
  const group = await groupFor(db, actor, draft, now)
  if (group.key !== key) throw conflict(CHANGED)
  const gets = new Map(group.ready.filter((r) => !tickedOff.has(r.clientId)).map((r) => [r.clientId, r]))
  if (gets.size === 0) throw conflict('Nobody in this group would get it.')
  const chosen = JSON.stringify(draft.filter)
  const template = draft.templateKey ? (db.prepare('SELECT name FROM email_templates WHERE key = ?').pluck().get(draft.templateKey) as string | undefined) : undefined
  const at = now.toISOString()
  const by = actor.id
  const id = db.transaction((): number => {
    // Asked twice, such as after an answer that never came, nobody gets two.
    if (db.prepare("SELECT 1 FROM group_messages WHERE state IN ('sending', 'paused') AND subject = ? AND body = ? AND chosen = ?").get(draft.subject, draft.body, chosen)) throw conflict(STARTED)
    const id = Number(
      db
        .prepare(
          `INSERT INTO group_messages (name, template_key, subject, body, chosen, state, started_at, created_at, updated_at, created_by, updated_by)
           VALUES (@name, @templateKey, @subject, @body, @chosen, 'sending', @at, @at, @at, @by, @by)`
        )
        .run({ name: template ?? draft.subject, templateKey: draft.templateKey, subject: draft.subject, body: draft.body, chosen, at, by }).lastInsertRowid
    )
    const add = db.prepare(
      `INSERT INTO group_message_clients (group_message_id, client_id, address, subject, body, state, left_out_for, created_at, updated_at)
       VALUES (@id, @clientId, @to, @subject, @body, @state, @leftOutFor, @at, @at)`
    )
    for (const { client, to, leftOutFor } of group.clients) {
      const theirs = gets.get(client.id)
      add.run({ id, clientId: client.id, to, subject: theirs?.subject ?? null, body: theirs?.body ?? null, state: theirs ? 'waiting' : 'left_out', leftOutFor: theirs ? null : (leftOutFor ?? 'by_hand'), at })
    }
    const leftOut = group.clients.length - gets.size
    const name = template ?? draft.subject
    recordChange(
      db,
      actor,
      { action: 'groupMessages.start', entity: 'group_message', entityId: id, summary: `Started the group reminder “${name}” to ${many(gets.size, 'client', 'clients')}`, after: { name, sent_to: gets.size, left_out: leftOut, chosen: draft.filter } },
      now
    )
    return id
  })()
  return groupMessage(db, id)
}

// ── Reading ─────────────────────────────────────────────────────────────────

type MessageRow = GroupMessagesRow & { started_by: string | null; came_back: number; counts: string }

const SELECT = `SELECT g.*, u.name AS started_by,
    (SELECT count(*) FROM group_message_clients x JOIN communication_returns r ON r.communication_id = x.communication_id WHERE x.group_message_id = g.id) AS came_back,
    (SELECT json_group_object(state, n) FROM (SELECT state, count(*) AS n FROM group_message_clients WHERE group_message_id = g.id GROUP BY state)) AS counts
  FROM group_messages g LEFT JOIN users u ON u.id = g.created_by`

function toMessage(r: MessageRow): GroupMessage {
  const counted = JSON.parse(r.counts) as Partial<Record<GroupItemState, number>>
  return {
    id: r.id,
    name: r.name,
    subject: r.subject,
    state: r.state as GroupState,
    pausedFor: r.paused_for as PausedFor | null,
    startedAt: r.started_at,
    startedBy: r.started_by,
    finishedAt: r.finished_at,
    counts: Object.fromEntries(GROUP_ITEM_STATES.map((state) => [state, counted[state] ?? 0])) as Record<GroupItemState, number>,
    cameBack: r.came_back
  }
}

function rowOf(db: Db, id: number): MessageRow {
  const row = db.prepare(`${SELECT} WHERE g.id = ?`).get(id) as MessageRow | undefined
  if (!row) throw notFound('That group reminder is no longer here.')
  return row
}

const groupMessage = (db: Db, id: number): GroupMessage => toMessage(rowOf(db, id))

export function listGroupMessages(db: Db, actor: Actor): GroupMessages {
  requireRole(actor, 'manager', 'see the group reminders')
  const rows = db.prepare(`${SELECT} ORDER BY g.started_at DESC, g.id DESC LIMIT 100`).all() as MessageRow[]
  return { messages: rows.map(toMessage), seconds: groupSeconds(db), problem: cantSend(db, actor) }
}

export function groupMessageDetail(db: Db, actor: Actor, id: number): GroupMessageDetail {
  requireRole(actor, 'manager', 'see the group reminders')
  const row = rowOf(db, id)
  const clients = db
    .prepare(
      `SELECT x.*, ${CLIENT_COLUMNS}, r.id AS returned, r.reason AS returned_reason
       FROM group_message_clients x JOIN clients c ON c.id = x.client_id LEFT JOIN communication_returns r ON r.communication_id = x.communication_id
       WHERE x.group_message_id = ? ORDER BY x.id`
    )
    .all(id) as Array<GroupMessageClientsRow & ClientColumns & { returned: number | null; returned_reason: string | null }>
  return {
    ...toMessage(row),
    body: row.body,
    clients: clients.map(
      (x): GroupMessageClient => ({
        client: commsClient(x),
        to: x.address,
        state: x.state as GroupItemState,
        leftOutFor: x.left_out_for as LeftOutFor | null,
        problem: x.problem,
        triedAt: x.tried_at,
        ...(x.returned === null ? {} : { cameBack: x.returned_reason ?? NO_REASON_GIVEN })
      })
    )
  }
}

// ── Pausing, going on, stopping ─────────────────────────────────────────────

/** Pauses one that is being sent. The one email on its way still goes. */
export function pauseGroup(db: Db, actor: Actor, id: number, now: Date): GroupMessage {
  requireRole(actor, 'manager', 'pause a group reminder')
  return db.transaction(() => {
    const row = rowOf(db, id)
    if (row.state !== 'sending') return toMessage(row)
    setState(db, id, 'paused', 'person', now, actor.id)
    recordChange(db, actor, { action: 'groupMessages.pause', entity: 'group_message', entityId: id, summary: `Paused the group reminder “${row.name}”` }, now)
    return groupMessage(db, id)
  })()
}

/** Goes on with a paused one, in the name of whoever says so: they are who sends the rest. */
export function resumeGroup(db: Db, actor: Actor, id: number, now: Date): GroupMessage {
  requireRole(actor, 'manager', 'go on with a group reminder')
  const problem = cantSend(db, actor)
  if (problem) throw conflict(problem)
  return db.transaction(() => {
    const row = rowOf(db, id)
    if (row.state === 'sending') return toMessage(row)
    if (row.state !== 'paused') throw conflict('This group reminder has ended, so it can’t go on. Start a new one.')
    setState(db, id, 'sending', null, now, actor.id)
    completeSubject(db, groupSubject(id), now)
    recordChange(db, actor, { action: 'groupMessages.resume', entity: 'group_message', entityId: id, summary: `Went on with the group reminder “${row.name}”` }, now)
    return groupMessage(db, id)
  })()
}

/**
 * Sends once more what couldn't be sent, word for word, each to the address
 * the client has now, since a wrong one is why many can't be. One that may
 * have gone isn't among them. Whoever says so is who sends them.
 */
export function tryGroupAgain(db: Db, actor: Actor, id: number, now: Date): GroupMessage {
  requireRole(actor, 'manager', 'send a group reminder')
  const problem = cantSend(db, actor)
  if (problem) throw conflict(problem)
  return db.transaction(() => {
    const row = rowOf(db, id)
    if (row.state === 'sending') throw conflict('This group reminder is still being sent. Try again once it has ended or is paused.')
    if (row.state === 'stopped') throw conflict('This group reminder was stopped, so nothing more of it is sent. Start a new one.')
    const failed = db.prepare("SELECT id, client_id, address FROM group_message_clients WHERE group_message_id = ? AND state = 'failed'").all(id) as Array<Pick<GroupMessageClientsRow, 'id' | 'client_id' | 'address'>>
    if (failed.length === 0) throw conflict('Every email of this group reminder that was tried has gone.')
    const wait = db.prepare("UPDATE group_message_clients SET state = 'waiting', address = ?, problem = NULL, tried_at = NULL, communication_id = NULL, updated_at = ? WHERE id = ?")
    for (const item of failed) wait.run(addressOf(db, item.client_id) ?? item.address, now.toISOString(), item.id)
    setState(db, id, 'sending', null, now, actor.id)
    completeSubject(db, groupSubject(id), now)
    recordChange(db, actor, { action: 'groupMessages.tryAgain', entity: 'group_message', entityId: id, summary: `Sent the group reminder “${row.name}” again to ${many(failed.length, 'client', 'clients')} it couldn’t be sent to` }, now)
    return groupMessage(db, id)
  })()
}

/** Ends one before everybody's turn has come. Those who haven't had theirs get none. */
export function stopGroup(db: Db, actor: Actor, id: number, now: Date): GroupMessage {
  requireRole(actor, 'manager', 'stop a group reminder')
  return db.transaction(() => {
    const row = rowOf(db, id)
    if (row.state !== 'sending' && row.state !== 'paused') return toMessage(row)
    const at = now.toISOString()
    const left = db.prepare("UPDATE group_message_clients SET state = 'left_out', left_out_for = 'stopped', subject = NULL, body = NULL, updated_at = ? WHERE group_message_id = ? AND state = 'waiting'").run(at, id).changes
    // Nothing of it is sent any more, so what couldn't be isn't kept to be tried again.
    db.prepare("UPDATE group_message_clients SET subject = NULL, body = NULL, updated_at = ? WHERE group_message_id = ? AND state = 'failed'").run(at, id)
    setState(db, id, 'stopped', null, now, actor.id)
    completeSubject(db, groupSubject(id), now)
    recordChange(db, actor, { action: 'groupMessages.stop', entity: 'group_message', entityId: id, summary: `Stopped the group reminder “${row.name}” with ${many(left, 'client', 'clients')} still to come`, after: { not_sent: left } }, now)
    return groupMessage(db, id)
  })()
}

/** What a notification about one names, so that it is dealt with when the group reminder goes on or ends. */
export const groupSubject = (id: number): string => `group:${id}`

/** Writes where one stands. `by`: who said so; null for the app itself, which leaves who sends it as it was. */
export function setState(db: Db, id: number, state: GroupState, pausedFor: PausedFor | null, now: Date, by: number | null): void {
  const at = now.toISOString()
  db.prepare('UPDATE group_messages SET state = ?, paused_for = ?, finished_at = ?, updated_at = ?, updated_by = COALESCE(?, updated_by) WHERE id = ?').run(state, pausedFor, state === 'done' || state === 'stopped' ? at : null, at, by, id)
}

// ── The pace, and who takes none ────────────────────────────────────────────

const SETTINGS = 'messages'
const SECONDS = 'groupSeconds'

/** Seconds from one email to the next. */
export function groupSeconds(db: Db): number {
  const value = getSetting(db, SETTINGS, SECONDS)
  return typeof value === 'number' && Number.isInteger(value) && value >= GROUP_SECONDS.min && value <= GROUP_SECONDS.max ? value : GROUP_SECONDS.usual
}

export function saveGroupSeconds(db: Db, actor: Actor, req: unknown, now: Date): { seconds: number } {
  requireRole(actor, 'manager', 'change how fast group reminders go')
  const seconds = optionalInteger(record(req).seconds, 'seconds', 'The time between two emails', GROUP_SECONDS) ?? GROUP_SECONDS.usual
  return db.transaction(() => {
    const before = groupSeconds(db)
    if (seconds !== before) {
      setSetting(db, SETTINGS, SECONDS, seconds, actor.id)
      recordChange(db, actor, { action: 'groupMessages.savePace', entity: 'settings', entityId: SECONDS, summary: `Group reminders go one every ${many(seconds, 'second', 'seconds')}`, before: { seconds: before }, after: { seconds } }, now)
    }
    return { seconds }
  })()
}

/** Whether a client takes group reminders: everybody does until it is said that they don't. */
export function takesGroupMessages(db: Db, actor: Actor, clientId: number): { takes: boolean } {
  assertClientAccess(db, actor, clientId)
  return { takes: db.prepare('SELECT 1 FROM group_opt_outs WHERE client_id = ?').get(clientId) === undefined }
}

/** Says whether a client takes them. One that is under way leaves out a client who no longer does. */
export function setTakesGroupMessages(db: Db, actor: Actor, clientId: number, takes: boolean, now: Date): { takes: boolean } {
  return db.transaction(() => {
    if (takesGroupMessages(db, actor, clientId).takes === takes) return { takes }
    const at = now.toISOString()
    if (takes) db.prepare('DELETE FROM group_opt_outs WHERE client_id = ?').run(clientId)
    else db.prepare('INSERT INTO group_opt_outs (client_id, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?)').run(clientId, at, at, actor.id, actor.id)
    recordChange(db, actor, { action: 'groupMessages.setTakes', entity: 'client', entityId: clientId, clientId, summary: takes ? 'Takes group reminders again' : 'Takes no group reminders', before: { takes: !takes }, after: { takes } }, now)
    return { takes }
  })()
}
