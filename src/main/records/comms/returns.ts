/**
 * Emails that came back: a mail server's report that one didn't arrive, kept
 * with the email in the client's conversation (block 11E, 08 §7.5). Owned by
 * the comms domain; the messages domain, which reads the mailboxes, says so.
 *
 * Whoever sent it is told, once: an address that no longer works has to be
 * put right on the client's record. For a group reminder one notification
 * stands for all of its emails that came back, since its own list has each.
 */
import type { Communication } from '@shared/contracts/comms'
import { recordChange, SYSTEM_ACTOR } from '../../access/audit'
import { notify, type NotificationRecipient } from '../../access/notify'
import type { Db } from '../../db/connection'
import type { CommunicationsRow } from '../../db/schema.generated'

/** What came back of each of these, by the email's number. */
export function returnsOf(db: Db, ids: readonly number[]): Map<number, NonNullable<Communication['cameBack']>> {
  const rows = db
    .prepare('SELECT communication_id, returned_at, address, reason FROM communication_returns WHERE communication_id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(ids)) as Array<{ communication_id: number; returned_at: string; address: string | null; reason: string | null }>
  return new Map(rows.map((r) => [r.communication_id, { at: r.returned_at, address: r.address, reason: r.reason }]))
}

/** The email, with whose it is and who sent it: by a person, or in a group reminder. */
type SentEmail = Pick<CommunicationsRow, 'client_id' | 'direction' | 'author_id'> & {
  client_name: string
  author_active: number | null
  group_id: number | null
  group_name: string | null
}

/** Marks an email the practice sent as come back, and tells whoever sent it. False when it is no such email, or was marked before. */
export function recordReturn(db: Db, id: number, report: { address: string | null; reason: string | null }, now: Date): boolean {
  return db.transaction(() => {
    const sent = db
      .prepare(
        `SELECT x.client_id, c.name AS client_name, x.direction, x.author_id, u.active AS author_active, g.id AS group_id, g.name AS group_name
         FROM communications x JOIN clients c ON c.id = x.client_id LEFT JOIN users u ON u.id = x.author_id
           LEFT JOIN group_message_clients m ON m.communication_id = x.id LEFT JOIN group_messages g ON g.id = m.group_message_id
         WHERE x.id = ? AND x.channel = 'email'`
      )
      .get(id) as SentEmail | undefined
    if (!sent || sent.direction !== 'outgoing') return false
    const at = now.toISOString()
    if (db.prepare('INSERT OR IGNORE INTO communication_returns (communication_id, returned_at, address, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(id, at, report.address, report.reason, at).changes === 0) return false
    recordChange(db, SYSTEM_ACTOR, { action: 'comms.returned', entity: 'communication', entityId: id, clientId: sent.client_id, summary: 'An email to this client came back: it didn’t arrive' }, now)
    const to: NotificationRecipient = sent.author_id !== null && sent.author_active === 1 ? { recipientId: sent.author_id } : { audience: 'managers' }
    if (sent.group_id !== null) {
      notify(db, { ...to, kind: 'comms.groupReturned', severity: 'warning', title: `Some emails of “${sent.group_name}” came back`, body: 'Its list says which clients they were for, and why.',
        subjectKey: `groupReturned:${sent.group_id}`, route: 'communications', routeParams: { tab: 'group' } }, now)
    } else {
      notify(db, { ...to, kind: 'comms.returned', severity: 'warning', title: `An email to ${sent.client_name} came back`, body: 'It didn’t arrive. The conversation says why, as far as the mail server did.',
        subjectKey: `returned:${id}`, clientId: sent.client_id, route: 'clientFile', routeParams: { clientId: sent.client_id, tab: 'communications' } }, now)
    }
    return true
  })()
}
