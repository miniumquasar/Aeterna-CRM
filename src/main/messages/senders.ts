/**
 * What the app does with a sender's next message (block 11C, 08 §6). Owned by
 * the messages domain.
 *
 * A sender is remembered for one client, who is then offered first, or
 * blocked, and then nothing of theirs is stored and only a count is kept. One
 * sender has one rule on one channel, whichever was chosen last, and goes by
 * the key its address or its number has however it is written (senderKey(),
 * src/shared/domain/messages.ts). Managers and partners choose, and can undo.
 *
 * The audit log is told what was chosen and for which client, and never whose
 * address it was (docs/04_TRD.md §9.20).
 */
import type { MessageSender } from '@shared/contracts/messages'
import type { MessageChannel, SenderRule } from '@shared/domain/messages'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { assertClientAccess, requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import type { MessageSendersRow } from '../db/schema.generated'
import { notFound } from '../ipc/errors'
import { record, requiredId } from '../ipc/input'

/** Who sent something: the key it goes by, and the address or the number as it was written. */
export interface SenderOf {
  channel: MessageChannel
  key: string
  address: string
}

/** The rule for a sender, if there is one. */
export function ruleFor(db: Db, channel: MessageChannel, key: string): Pick<MessageSendersRow, 'id' | 'rule' | 'client_id'> | null {
  return (db.prepare('SELECT id, rule, client_id FROM message_senders WHERE channel = ? AND sender_key = ?').get(channel, key) as Pick<MessageSendersRow, 'id' | 'rule' | 'client_id'> | undefined) ?? null
}

/** Counts a message of a blocked sender that was not stored. */
export function countTurnedAway(db: Db, id: number): void {
  db.prepare("UPDATE message_senders SET turned_away = turned_away + 1 WHERE id = ? AND rule = 'blocked'").run(id)
}

/** Writes the rule, in place of whichever there was, and gives its record's id. */
function setRule(db: Db, actor: Actor, sender: SenderOf, rule: SenderRule, clientId: number | null, now: Date): number {
  const at = now.toISOString()
  return Number(
    db
      .prepare(
        `INSERT INTO message_senders (channel, sender_key, shown_as, rule, client_id, created_at, updated_at, created_by, updated_by) VALUES (@channel, @key, @address, @rule, @clientId, @at, @at, @by, @by)
         ON CONFLICT (channel, sender_key) DO UPDATE SET shown_as = excluded.shown_as, rule = excluded.rule, client_id = excluded.client_id, turned_away = 0, updated_at = excluded.updated_at, updated_by = excluded.updated_by
         RETURNING id`
      )
      .pluck()
      .get({ ...sender, rule, clientId, at, by: actor.id })
  )
}

/** Remembers a sender for a client this person may see. Run inside the change it is part of. */
export function rememberSender(db: Db, actor: Actor, sender: SenderOf, clientId: number, now: Date): void {
  assertClientAccess(db, actor, clientId)
  const before = ruleFor(db, sender.channel, sender.key)
  if (before?.rule === 'client' && before.client_id === clientId) return
  const id = setRule(db, actor, sender, 'client', clientId, now)
  recordChange(db, actor, { action: 'messages.remember', entity: 'message_sender', entityId: id, clientId, summary: 'Remembered a sender for this client', after: { channel: sender.channel } }, now)
}

/** Blocks a sender. `waiting` is how many of its messages were deleted with it. Run inside the change it is part of. */
export function blockSenderOf(db: Db, actor: Actor, sender: SenderOf, waiting: number, now: Date): void {
  const id = setRule(db, actor, sender, 'blocked', null, now)
  recordChange(db, actor, { action: 'messages.block', entity: 'message_sender', entityId: id, summary: 'Blocked a sender', after: { channel: sender.channel, messagesDeleted: waiting } }, now)
}

type SenderRow = MessageSendersRow & { client_code: string | null; client_name: string | null }

/** Every sender with a rule: the blocked first, then by address. */
export function listSenders(db: Db, actor: Actor): MessageSender[] {
  requireRole(actor, 'manager', 'see the blocked and the remembered senders')
  const rows = db
    .prepare("SELECT s.*, c.code AS client_code, c.name AS client_name FROM message_senders s LEFT JOIN clients c ON c.id = s.client_id ORDER BY s.rule = 'client', s.shown_as COLLATE NOCASE, s.id")
    .all() as SenderRow[]
  return rows.map((row) => ({
    id: row.id,
    channel: row.channel as MessageChannel,
    address: row.shown_as,
    rule: row.rule as SenderRule,
    // The join gives a name exactly when the rule names a client.
    client: row.client_name === null ? null : { id: Number(row.client_id), code: String(row.client_code), name: row.client_name },
    turnedAway: row.turned_away,
    since: row.updated_at
  }))
}

/** Forgets a sender's rule: its next message waits in the review list again. */
export function forgetSender(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): void {
  requireRole(actor, 'manager', 'change what happens to a sender’s messages')
  const id = requiredId(record(req).id, 'id', 'The sender')
  db.transaction(() => {
    const row = db.prepare('SELECT * FROM message_senders WHERE id = ?').get(id) as MessageSendersRow | undefined
    if (!row) throw notFound('That sender has been forgotten already.')
    db.prepare('DELETE FROM message_senders WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      {
        action: 'messages.forgetSender',
        entity: 'message_sender',
        entityId: id,
        clientId: row.client_id ?? undefined,
        summary: row.rule === 'blocked' ? 'Unblocked a sender' : 'Forgot a sender remembered for this client',
        before: { channel: row.channel, rule: row.rule }
      },
      now
    )
  })()
}
