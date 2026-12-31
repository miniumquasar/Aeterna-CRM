/**
 * One client's conversation: the emails and WhatsApp messages sent from the
 * app, and the calls, meetings, notes and messages received that people log
 * by hand, each able to carry a follow-up. Staff see and record their own
 * clients' conversations; who wrote an item is the person signed in,
 * whatever a screen says. Every write is audited in the same transaction.
 * Owned by the comms domain.
 */
import type { PersonRef } from '@shared/contracts/clients'
import type {
  ClientTimeline,
  CommChannel,
  CommDirection,
  CommStatus,
  CommsSummary,
  Communication,
  CommunicationFile,
  ConversationFilter,
  ConversationList,
  ConversationRow,
  FollowUpState,
  SentVia,
  TimelineContact
} from '@shared/contracts/comms'
import { COMMS_LIMITS, COMM_CHANNELS, COMM_CHANNEL_LABELS, COMM_DIRECTIONS } from '@shared/domain/comms'
import { daysBetween, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { roleAtLeast, type Actor, type Role } from '@shared/domain/roles'
import { SYSTEM_ACTOR } from '../../access/audit'
import { completeSubject, handOverSubject, notify, type NotificationRecipient } from '../../access/notify'
import { assertClientAccess, clientScopeSql, personIdOf, type Doer } from '../../access/policy'
import type { Db } from '../../db/connection'
import { UserFacingError, notFound } from '../../ipc/errors'
import { oneOf, optionalDate, optionalInteger, optionalOneOf, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { CLIENT_COLUMNS, auditChange, clientFor, commsClient, has, insertRow, many, matches, onlyChanged, optionalInstant, person, previewOf, updateRow, words, type ClientColumns, type Row } from './common'
import { returnsOf } from './returns'

interface CommRow extends ClientColumns {
  id: number
  client_id: number
  channel: CommChannel
  direction: CommDirection | null
  subject: string | null
  body: string
  status: CommStatus
  recipients: string | null
  sent_via: SentVia | null
  message_id: string | null
  error: string | null
  template_key: string | null
  happened_at: string
  duration_minutes: number | null
  with_whom: string | null
  follow_up_on: string | null
  follow_up_done_at: string | null
  follow_up_done_by: number | null
  author_id: number | null
  created_at: string
  updated_at: string
  author_name: string | null
  done_by_name: string | null
}

const SELECT = `SELECT x.*, ${CLIENT_COLUMNS}, a.name AS author_name, d.name AS done_by_name
  FROM communications x
  JOIN clients c ON c.id = x.client_id
  LEFT JOIN users a ON a.id = x.author_id
  LEFT JOIN users d ON d.id = x.follow_up_done_by`

export const followUpSubjectKey = (id: number): string => `followup:${id}`

const DEFAULT_LIMIT = 200
const MAX_LIMIT = 1000
const TIMELINE_LIMIT = 1000

function followUp(r: Pick<CommRow, 'follow_up_on' | 'follow_up_done_at'>, today: CivilDate): { state: FollowUpState; daysLeft: number | null } {
  if (!r.follow_up_on) return { state: 'none', daysLeft: null }
  if (r.follow_up_done_at) return { state: 'done', daysLeft: null }
  const daysLeft = daysBetween(today, r.follow_up_on)
  return { state: daysLeft < 0 ? 'overdue' : 'due', daysLeft }
}

/** Written down by a person, who may put it right; a message that was sent, or read from a mailbox, is a record of what it said. */
const isTyped = (r: Pick<CommRow, 'status' | 'message_id'>): boolean => r.status === 'logged' && r.message_id === null

function toCommunication(r: CommRow, actor: Actor, today: CivilDate): Communication {
  const manager = roleAtLeast(actor.role, 'manager')
  const mine = r.author_id === actor.id
  const f = followUp(r, today)
  return {
    id: r.id,
    client: commsClient(r),
    channel: r.channel,
    direction: r.direction,
    subject: r.subject,
    body: r.body,
    preview: previewOf(r.body),
    status: r.status,
    recipients: r.recipients,
    sentVia: r.sent_via,
    messageId: r.message_id,
    error: r.error,
    templateKey: r.template_key,
    happenedAt: r.happened_at,
    durationMinutes: r.duration_minutes,
    withWhom: r.with_whom,
    followUpOn: r.follow_up_on,
    followUpDone: r.follow_up_done_at ? { at: r.follow_up_done_at, by: person(r.follow_up_done_by, r.done_by_name) } : null,
    followUpState: f.state,
    followUpDaysLeft: f.daysLeft,
    author: person(r.author_id, r.author_name),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    can: { change: isTyped(r) && (mine || manager), delete: mine || manager }
  }
}

/** What came or went with each of these, by its number. */
function filesWith(db: Db, ids: readonly number[]): Map<number, CommunicationFile[]> {
  const found = new Map<number, CommunicationFile[]>()
  const rows = db
    .prepare('SELECT communication_id, client_file_id, file_name, size_bytes, part FROM communication_files WHERE communication_id IN (SELECT value FROM json_each(?)) ORDER BY id')
    .all(JSON.stringify(ids)) as Array<{ communication_id: number; client_file_id: number | null; file_name: string; size_bytes: number; part: CommunicationFile['part'] }>
  for (const r of rows) found.set(r.communication_id, [...(found.get(r.communication_id) ?? []), { fileId: r.client_file_id, name: r.file_name, sizeBytes: r.size_bytes, part: r.part }])
  return found
}

/** Records what came or went with a message. Run inside the change that writes the message, or says what became of it. */
export function recordFilesWith(db: Db, id: number, files: ReadonlyArray<Omit<CommunicationFile, 'part'> & { part?: CommunicationFile['part'] }>, now: Date): void {
  const add = db.prepare('INSERT INTO communication_files (communication_id, client_file_id, file_name, size_bytes, part, created_at) VALUES (?, ?, ?, ?, ?, ?)')
  for (const file of files) add.run(id, file.fileId, file.name, file.sizeBytes, file.part ?? 'file', now.toISOString())
}

function rowOf(db: Db, id: number): CommRow {
  const row = db.prepare(`${SELECT} WHERE x.id = ?`).get(id) as CommRow | undefined
  if (!row) throw notFound('That item is no longer in the conversation.')
  return row
}

export function getCommunication(db: Db, actor: Actor, id: number, now: Date): Communication {
  const row = rowOf(db, id)
  assertClientAccess(db, actor, row.client_id)
  const files = filesWith(db, [id]).get(id)
  const cameBack = returnsOf(db, [id]).get(id)
  return { ...toCommunication(row, actor, todayInLondon(now)), ...(files ? { files } : {}), ...(cameBack ? { cameBack } : {}) }
}

/** What an item is, for an audit summary: 'a call with', 'an email to', 'a note about'. */
function describe(r: Pick<CommRow, 'channel' | 'direction'>): string {
  switch (r.channel) {
    case 'call':
      return r.direction === 'incoming' ? 'a call from' : 'a call with'
    case 'meeting':
      return 'a meeting with'
    case 'note':
      return 'a note about'
    case 'email':
      return r.direction === 'incoming' ? 'an email from' : 'an email to'
    case 'whatsapp':
      return r.direction === 'incoming' ? 'a WhatsApp message from' : 'a WhatsApp message to'
  }
}

// ── Lists ───────────────────────────────────────────────────────────────────

interface ConversationSql extends ClientColumns {
  items: number
  last_at: string
  open_follow_ups: number
  overdue_follow_ups: number
  due_today_follow_ups: number
  next_follow_up_on: string | null
  mine: number
  last_id: number
  last_channel: CommChannel
  last_direction: CommDirection | null
  last_subject: string | null
  last_body: string
  last_author_id: number | null
  last_author_name: string | null
}

export function listConversations(db: Db, actor: Actor, req: unknown, now: Date): ConversationList {
  const body = record(req ?? {})
  const today = todayInLondon(now)
  const filter = optionalOneOf(body.filter, ['all', 'followUps', 'mine'] as const satisfies readonly ConversationFilter[], 'filter', 'The filter') ?? 'all'
  const search = words(optionalText(body.search, 'search', 'The search', { max: 200 }) ?? '')
  const limit = body.limit === undefined || body.limit === null ? DEFAULT_LIMIT : Math.min(MAX_LIMIT, requiredId(body.limit, 'limit', 'The number of rows'))
  const scope = clientScopeSql(actor, 'c')
  const rows = db
    .prepare(
      `SELECT ${CLIENT_COLUMNS},
         count(*) AS items,
         max(x.happened_at) AS last_at,
         sum(CASE WHEN x.follow_up_on IS NOT NULL AND x.follow_up_done_at IS NULL THEN 1 ELSE 0 END) AS open_follow_ups,
         sum(CASE WHEN x.follow_up_on IS NOT NULL AND x.follow_up_done_at IS NULL AND x.follow_up_on < ? THEN 1 ELSE 0 END) AS overdue_follow_ups,
         sum(CASE WHEN x.follow_up_on IS NOT NULL AND x.follow_up_done_at IS NULL AND x.follow_up_on = ? THEN 1 ELSE 0 END) AS due_today_follow_ups,
         min(CASE WHEN x.follow_up_on IS NOT NULL AND x.follow_up_done_at IS NULL THEN x.follow_up_on END) AS next_follow_up_on,
         sum(CASE WHEN x.author_id = ? THEN 1 ELSE 0 END) AS mine,
         (SELECT y.id FROM communications y WHERE y.client_id = c.id ORDER BY y.happened_at DESC, y.id DESC LIMIT 1) AS last_id
       FROM communications x JOIN clients c ON c.id = x.client_id
       WHERE ${scope.sql}
       GROUP BY c.id`
    )
    .all(today, today, actor.id, ...scope.params) as ConversationSql[]
  const lastOf = db.prepare('SELECT y.channel AS last_channel, y.direction AS last_direction, y.subject AS last_subject, y.body AS last_body, y.author_id AS last_author_id, u.name AS last_author_name FROM communications y LEFT JOIN users u ON u.id = y.author_id WHERE y.id = ?')
  const all: ConversationRow[] = rows.map((r) => {
    const last = lastOf.get(r.last_id) as Pick<ConversationSql, 'last_channel' | 'last_direction' | 'last_subject' | 'last_body' | 'last_author_id' | 'last_author_name'>
    const summary = last.last_subject?.trim() || previewOf(last.last_body) || COMM_CHANNEL_LABELS[last.last_channel]
    return {
      client: commsClient(r),
      lastAt: r.last_at,
      lastChannel: last.last_channel,
      lastDirection: last.last_direction,
      lastSummary: summary,
      lastAuthor: person(last.last_author_id, last.last_author_name) as PersonRef | null,
      items: r.items,
      openFollowUps: r.open_follow_ups,
      overdueFollowUps: r.overdue_follow_ups,
      nextFollowUpOn: r.next_follow_up_on,
      attention: r.overdue_follow_ups > 0 || r.due_today_follow_ups > 0,
      mine: r.mine > 0
    } as ConversationRow & { mine: boolean }
  })
  const attention = all.filter((r) => r.attention).length
  const filtered = all
    .filter((r) => (filter === 'followUps' ? r.openFollowUps > 0 : filter === 'mine' ? (r as ConversationRow & { mine: boolean }).mine : true))
    .filter((r) => matches(`${r.client.name} ${r.client.code} ${r.lastSummary}`, search))
    .sort((a, b) => Number(b.attention) - Number(a.attention) || b.overdueFollowUps - a.overdueFollowUps || (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0))
  return {
    rows: filtered.slice(0, limit).map((r) => {
      const { mine: _mine, ...row } = r as ConversationRow & { mine: boolean }
      return row
    }),
    total: filtered.length,
    attention,
    today
  }
}

export function clientTimeline(db: Db, actor: Actor, clientId: number, now: Date): ClientTimeline {
  const client = clientFor(db, actor, clientId)
  const today = todayInLondon(now)
  const rows = db.prepare(`${SELECT} WHERE x.client_id = ? ORDER BY x.happened_at DESC, x.id DESC LIMIT ?`).all(clientId, TIMELINE_LIMIT) as CommRow[]
  const files = filesWith(db, rows.map((r) => r.id))
  const returns = returnsOf(db, rows.map((r) => r.id))
  const items = rows.map((r) => ({ ...toCommunication(r, actor, today), ...(files.has(r.id) ? { files: files.get(r.id) } : {}), ...(returns.has(r.id) ? { cameBack: returns.get(r.id) } : {}) }))
  const followUps = items.filter((i) => i.followUpState === 'due' || i.followUpState === 'overdue').sort((a, b) => (a.followUpOn! < b.followUpOn! ? -1 : a.followUpOn! > b.followUpOn! ? 1 : a.id - b.id))
  const contacts = db
    .prepare('SELECT id, name, role, email, phone, mobile, is_primary FROM client_contacts WHERE client_id = ? ORDER BY is_primary DESC, name COLLATE NOCASE, id')
    .all(clientId) as Array<{ id: number; name: string; role: string; email: string | null; phone: string | null; mobile: string | null; is_primary: number }>
  return {
    client: { ...commsClient(client), email: client.client_email, phone: client.client_phone, contacts: contacts.map((k): TimelineContact => ({ id: k.id, name: k.name, role: k.role, email: k.email, phone: k.phone, mobile: k.mobile, isPrimary: k.is_primary === 1 })) },
    items,
    followUps,
    today
  }
}

export function commsSummary(db: Db, actor: Actor, now: Date): CommsSummary {
  const today = todayInLondon(now)
  const scope = clientScopeSql(actor, 'c')
  const open = db
    .prepare(`SELECT x.follow_up_on, x.author_id FROM communications x JOIN clients c ON c.id = x.client_id WHERE x.follow_up_on IS NOT NULL AND x.follow_up_done_at IS NULL AND ${scope.sql}`)
    .all(...scope.params) as Array<{ follow_up_on: string; author_id: number | null }>
  const count = (rows: typeof open): { open: number; dueToday: number; overdue: number } => ({ open: rows.length, dueToday: rows.filter((r) => r.follow_up_on === today).length, overdue: rows.filter((r) => r.follow_up_on < today).length })
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString()
  const recent = (db.prepare(`SELECT count(*) AS n FROM communications x JOIN clients c ON c.id = x.client_id WHERE x.happened_at >= ? AND ${scope.sql}`).get(since, ...scope.params) as { n: number }).n
  return { followUps: { ...count(open), mine: count(open.filter((r) => r.author_id === actor.id)) }, recent, today }
}

// ── Logging by hand ─────────────────────────────────────────────────────────

function directionFor(channel: CommChannel, given: CommDirection | null | undefined): CommDirection | null {
  if (channel === 'note' || channel === 'meeting') return null
  if (given) return given
  // A message logged by hand is usually one received; a call is usually one made.
  return channel === 'call' ? 'outgoing' : 'incoming'
}

export function logCommunication(db: Db, actor: Actor, req: unknown, now: Date): Communication {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const client = clientFor(db, actor, clientId)
  const channel = oneOf(body.channel, COMM_CHANNELS, 'channel', 'What happened')
  const direction = directionFor(channel, optionalOneOf(body.direction, COMM_DIRECTIONS, 'direction', 'Which way it went'))
  const text = requiredText(body.body, 'body', channel === 'note' ? 'The note' : channel === 'meeting' ? 'What was discussed' : channel === 'call' ? 'What was said' : 'The message', { max: COMMS_LIMITS.body })
  const subject = optionalText(body.subject, 'subject', 'The subject', { max: COMMS_LIMITS.subject })
  const happenedAt = optionalInstant(body.happenedAt, 'happenedAt', 'When it happened', now) ?? now.toISOString()
  const duration = optionalInteger(body.durationMinutes, 'durationMinutes', 'How long it took', { min: 0, max: COMMS_LIMITS.durationMinutes })
  const withWhom = optionalText(body.withWhom, 'withWhom', 'Who it was with', { max: COMMS_LIMITS.withWhom })
  const followUpOn = optionalDate(body.followUpOn, 'followUpOn', 'The follow-up date')
  const id = db.transaction(() => {
    const id = insertRow(
      db,
      'communications',
      { client_id: clientId, channel, direction, subject, body: text, status: 'logged', happened_at: happenedAt, duration_minutes: duration, with_whom: withWhom, follow_up_on: followUpOn, author_id: actor.id },
      actor,
      now
    )
    const row = rowOf(db, id)
    auditChange(db, actor, { action: 'comms.log', entity: 'communication', entityId: id, clientId, summary: `Logged ${describe(row)} ${client.client_name}${followUpOn ? `, to follow up on ${formatCivilDate(followUpOn)}` : ''}`, after: row as unknown as Row }, now)
    return id
  })()
  return getCommunication(db, actor, id, now)
}

const FIELD_WORDS: Record<string, string> = { subject: 'the subject', body: 'the text', direction: 'which way it went', happened_at: 'when it happened', duration_minutes: 'how long it took', with_whom: 'who it was with', follow_up_on: 'the follow-up date' }

export function updateCommunication(db: Db, actor: Actor, req: unknown, now: Date): Communication {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The item')
  const before = rowOf(db, id)
  assertClientAccess(db, actor, before.client_id)
  const values = record(body.values ?? {})
  const next: Row = {}
  if (has(values, 'subject')) next.subject = optionalText(values.subject, 'subject', 'The subject', { max: COMMS_LIMITS.subject })
  if (has(values, 'body')) next.body = requiredText(values.body, 'body', 'The text', { max: COMMS_LIMITS.body })
  if (has(values, 'direction')) next.direction = directionFor(before.channel, optionalOneOf(values.direction, COMM_DIRECTIONS, 'direction', 'Which way it went'))
  if (has(values, 'happenedAt')) next.happened_at = optionalInstant(values.happenedAt, 'happenedAt', 'When it happened', now) ?? before.happened_at
  if (has(values, 'durationMinutes')) next.duration_minutes = optionalInteger(values.durationMinutes, 'durationMinutes', 'How long it took', { min: 0, max: COMMS_LIMITS.durationMinutes })
  if (has(values, 'withWhom')) next.with_whom = optionalText(values.withWhom, 'withWhom', 'Who it was with', { max: COMMS_LIMITS.withWhom })
  if (has(values, 'followUpOn')) next.follow_up_on = optionalDate(values.followUpOn, 'followUpOn', 'The follow-up date')
  const changes = onlyChanged(before as unknown as Row, next)
  const record_ = Object.keys(changes).filter((k) => k !== 'follow_up_on')
  if (record_.length && !isTyped(before)) {
    const which = before.status === 'logged' ? 'An email read from a mailbox is a record of what it said' : 'A message sent from the app is a record of what went out'
    throw new UserFacingError('conflict', `${which}, so its wording and details can’t be changed. Add a note instead, or change its follow-up.`)
  }
  if (record_.length && before.author_id !== actor.id && !roleAtLeast(actor.role, 'manager')) {
    throw new UserFacingError('forbidden', `Only ${before.author_name ?? 'the person who logged it'}, a manager or a partner can change this item.`)
  }
  if ('follow_up_on' in changes) {
    changes.follow_up_done_at = null
    changes.follow_up_done_by = null
  }
  if (Object.keys(changes).length === 0) return toCommunication(before, actor, todayInLondon(now))
  db.transaction(() => {
    updateRow(db, 'communications', id, changes, actor, now)
    const after = rowOf(db, id)
    const what = Object.keys(changes)
      .filter((k) => k in FIELD_WORDS)
      .map((k) => FIELD_WORDS[k])
    auditChange(db, actor, { action: 'comms.update', entity: 'communication', entityId: id, clientId: before.client_id, summary: `Changed ${what.join(', ')} of ${describe(before)} ${before.client_name}`, before: before as unknown as Row, after: after as unknown as Row }, now)
    if (changes.follow_up_on === null) completeSubject(db, followUpSubjectKey(id), now)
  })()
  return getCommunication(db, actor, id, now)
}

export function setFollowUp(db: Db, actor: Actor, req: unknown, now: Date): Communication {
  const body = record(req)
  return updateCommunication(db, actor, { id: body.id, values: { followUpOn: body.followUpOn ?? null } }, now)
}

export function completeFollowUp(db: Db, actor: Actor, req: unknown, now: Date): Communication {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The item')
  const done = body.done !== false
  const before = rowOf(db, id)
  assertClientAccess(db, actor, before.client_id)
  if (!before.follow_up_on) throw new UserFacingError('conflict', 'This item has no follow-up to mark done.')
  const already = !!before.follow_up_done_at
  if (already === done) return toCommunication(before, actor, todayInLondon(now))
  db.transaction(() => {
    updateRow(db, 'communications', id, { follow_up_done_at: done ? now.toISOString() : null, follow_up_done_by: done ? actor.id : null }, actor, now)
    const after = rowOf(db, id)
    auditChange(
      db,
      actor,
      { action: 'comms.followUp', entity: 'communication', entityId: id, clientId: before.client_id, summary: `${done ? 'Followed up' : 'Reopened the follow-up on'} ${describe(before)} ${before.client_name}`, before: before as unknown as Row, after: after as unknown as Row },
      now
    )
    if (done) completeSubject(db, followUpSubjectKey(id), now)
  })()
  return getCommunication(db, actor, id, now)
}

export function deleteCommunication(db: Db, actor: Actor, req: unknown, now: Date): void {
  const id = requiredId(record(req).id, 'id', 'The item')
  const before = rowOf(db, id)
  assertClientAccess(db, actor, before.client_id)
  if (before.author_id !== actor.id && !roleAtLeast(actor.role, 'manager')) {
    throw new UserFacingError('forbidden', `Only ${before.author_name ?? 'the person who logged it'}, a manager or a partner can remove this item.`)
  }
  db.transaction(() => {
    db.prepare('DELETE FROM communications WHERE id = ?').run(id)
    auditChange(db, actor, { action: 'comms.delete', entity: 'communication', entityId: id, clientId: before.client_id, summary: `Removed ${describe(before)} ${before.client_name} from the conversation`, before: before as unknown as Row }, now)
    completeSubject(db, followUpSubjectKey(id), now)
  })()
}

// ── Messages sent from the app ──────────────────────────────────────────────

export interface MessageRecord {
  clientId: number
  channel: 'email' | 'whatsapp'
  subject: string | null
  body: string
  recipients: string
  status: 'pending' | 'opened'
  sentVia: SentVia
  templateKey: string | null
  followUpOn: CivilDate | null
}

/** A message as it was sent, from the review list or from a mailbox the app reads (src/main/messages/). */
export interface MessageToFile {
  clientId: number
  channel: 'email' | 'whatsapp'
  direction: CommDirection
  subject: string | null
  body: string
  happenedAt: string
  withWhom: string
  /** What an email is known by, where it was read from a mailbox: an answer to it names it, and its words are then a record nobody changes. */
  messageId: string | null
}

/**
 * Puts a message in a client's conversation as it was sent, and gives its
 * number. Run inside the change that says the message was dealt with. The app
 * itself can do it, for one that is plainly a client's; then nobody is its
 * author.
 */
export function fileMessage(db: Db, who: Doer, m: MessageToFile, now: Date): number {
  const client = clientFor(db, who, m.clientId)
  const values = {
    client_id: m.clientId, channel: m.channel, direction: m.direction, subject: m.subject, body: m.body, status: 'logged',
    happened_at: m.happenedAt, with_whom: m.withWhom.slice(0, COMMS_LIMITS.withWhom), message_id: m.messageId, author_id: personIdOf(who)
  }
  const id = insertRow(db, 'communications', values, who, now)
  const row = rowOf(db, id)
  auditChange(db, who, { action: 'comms.log', entity: 'communication', entityId: id, clientId: m.clientId, summary: `Logged ${describe(row)} ${client.client_name}`, after: row as unknown as Row }, now)
  return id
}

/** Records a message as it goes out (the email service and WhatsApp call this); returns its id. */
export function recordMessage(db: Db, actor: Actor, m: MessageRecord, now: Date): number {
  return db.transaction(() => {
    const id = insertRow(
      db,
      'communications',
      {
        client_id: m.clientId,
        channel: m.channel,
        direction: 'outgoing',
        subject: m.subject,
        body: m.body,
        status: m.status,
        recipients: m.recipients.slice(0, COMMS_LIMITS.recipients),
        sent_via: m.sentVia,
        template_key: m.templateKey,
        happened_at: now.toISOString(),
        follow_up_on: m.followUpOn,
        author_id: actor.id
      },
      actor,
      now
    )
    const row = rowOf(db, id)
    const what = m.channel === 'whatsapp' ? 'a WhatsApp message' : 'an email'
    auditChange(
      db,
      actor,
      { action: m.status === 'pending' ? 'comms.sending' : 'comms.opened', entity: 'communication', entityId: id, clientId: m.clientId, summary: `${m.status === 'pending' ? 'Sending' : 'Opened'} ${what} to ${row.client_name} (${m.recipients})${m.status === 'opened' ? ` in ${m.channel === 'whatsapp' ? 'WhatsApp' : 'the mail app'}` : ''}`, after: row as unknown as Row },
      now
    )
    return id
  })()
}

/** How a message being sent turned out: sent (with the service's message id) or failed (with why). */
export function settleMessage(db: Db, actor: Actor, id: number, outcome: { status: 'sent' | 'failed'; messageId?: string | null; error?: string | null }, now: Date): void {
  db.transaction(() => {
    const before = rowOf(db, id)
    updateRow(db, 'communications', id, { status: outcome.status, message_id: outcome.messageId ?? null, error: outcome.error ? String(outcome.error).slice(0, 1000) : null }, actor, now)
    const after = rowOf(db, id)
    auditChange(
      db,
      actor,
      { action: outcome.status === 'sent' ? 'comms.sent' : 'comms.failed', entity: 'communication', entityId: id, clientId: before.client_id, summary: outcome.status === 'sent' ? `Sent the email to ${before.client_name}` : `The email to ${before.client_name} wasn’t sent: ${outcome.error ?? 'unknown error'}`, before: before as unknown as Row, after: after as unknown as Row },
      now
    )
  })()
}

// ── Follow-up reminders and the other domains' questions ────────────────────

type FollowUpRow = Pick<CommRow, 'id' | 'client_id' | 'channel' | 'direction' | 'subject' | 'body' | 'follow_up_on' | 'happened_at' | 'author_id'> & {
  client_name: string
  assigned_to: number | null
  author_active: number | null
  author_role: Role | null
  assignee_active: number | null
}

/**
 * Who is reminded of a follow-up: the person who logged it while they can
 * sign in and may still see the client (a manager, a partner, or the member
 * of staff it is assigned to); otherwise the person the client is assigned
 * to, while they can sign in; otherwise managers and partners.
 */
function followUpRecipient(r: FollowUpRow): NotificationRecipient {
  if (r.author_id !== null && r.author_active === 1 && r.author_role !== null && (roleAtLeast(r.author_role, 'manager') || r.assigned_to === r.author_id)) {
    return { recipientId: r.author_id }
  }
  if (r.assigned_to !== null && r.assignee_active === 1) return { recipientId: r.assigned_to }
  return { audience: 'managers' }
}

/**
 * Raises a notification for each open follow-up due today or overdue, for
 * the person who looks after it (followUpRecipient()). A reminder raised
 * earlier for someone else (the client has moved on from them) is marked
 * done in the same step; one already on the right person's bell is left as
 * it is. Returns how many were raised or refreshed.
 */
export function followUpNotices(db: Db, now: Date): number {
  const today = todayInLondon(now)
  const rows = db
    .prepare(
      `SELECT x.id, x.client_id, x.channel, x.direction, x.subject, x.body, x.follow_up_on, x.happened_at, x.author_id, c.name AS client_name, c.assigned_to,
         a.active AS author_active, a.role AS author_role, s.active AS assignee_active
       FROM communications x JOIN clients c ON c.id = x.client_id
       LEFT JOIN users a ON a.id = x.author_id
       LEFT JOIN users s ON s.id = c.assigned_to
       WHERE x.follow_up_on IS NOT NULL AND x.follow_up_done_at IS NULL AND x.follow_up_on <= ?
       ORDER BY x.follow_up_on, x.id`
    )
    .all(today) as FollowUpRow[]
  let n = 0
  for (const r of rows) {
    const late = daysBetween(r.follow_up_on!, today)
    const when = late > 0 ? `${many(late, 'day', 'days')} overdue` : 'due today'
    const who = followUpRecipient(r)
    const subjectKey = followUpSubjectKey(r.id)
    db.transaction(() => {
      handOverSubject(db, subjectKey, who, now)
      notify(
        db,
        {
          ...who,
          kind: late > 0 ? 'comms.followUpOverdue' : 'comms.followUpDue',
          severity: late > 0 ? 'warning' : 'info',
          title: `Follow up ${r.client_name}`,
          body: `${describe(r).replace(/^an? /, (m) => m.charAt(0).toUpperCase() + m.slice(1))} ${r.client_name} on ${formatCivilDate(r.happened_at.slice(0, 10))}${r.subject ? `: ${r.subject}` : ''} — follow-up ${when}.`,
          subjectKey,
          clientId: r.client_id,
          route: 'communications',
          routeParams: { clientId: r.client_id }
        },
        now
      )
    })()
    n += 1
  }
  return n
}

/** Items a person wrote (the auth domain's removal check). */
export function countByAuthor(db: Db, userId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM communications WHERE author_id = ?').get(userId) as { n: number }).n
}

/** Follow-ups a person marked done (the auth domain's removal check). */
export function countFollowUpsDoneBy(db: Db, userId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM communications WHERE follow_up_done_by = ?').get(userId) as { n: number }).n
}

export { SYSTEM_ACTOR }
