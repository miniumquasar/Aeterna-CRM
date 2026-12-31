/**
 * Who a group reminder goes to, and exactly what each of them gets (block
 * 11E, 08 §7.5; docs/04_TRD.md §9.23). Owned by the messages domain.
 *
 * The group is the client list's own filter, over the clients the practice
 * acts for. Each gets an email of their own, filled in from their record. One
 * whose record can't fill in every blank gets none: an email that says
 * "{vat_number}" is worse than none, and the person is told whose it was.
 *
 * What is shown before Send is what is sent. The same work is done again when
 * it starts, and `key` stands for every address and every word of it, so that
 * a change in between is seen and nothing goes out that nobody looked at.
 */
import { createHash } from 'node:crypto'
import type { GroupClient, GroupDraft, GroupFilter } from '@shared/contracts/group-messages'
import { COMMS_LIMITS, fillMergeFields, unfilled } from '@shared/domain/comms'
import { MOST_IN_A_GROUP } from '@shared/domain/group-messages'
import { senderKey } from '@shared/domain/messages'
import type { Actor } from '@shared/domain/roles'
import { requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import { isEmailAddress } from '../../email/message'
import { invalid } from '../../ipc/errors'
import { optionalText, record, requiredText } from '../../ipc/input'
import { matchingClientIds } from '../../records/clients/list'
import { commsClient, CLIENT_COLUMNS, type ClientColumns } from '../../records/comms/common'
import { mergeContext } from '../../records/comms/templates'

/** What one client gets. */
export interface Ready {
  clientId: number
  to: string
  subject: string
  body: string
}

export interface Group {
  clients: GroupClient[]
  ready: Ready[]
  key: string
}

/** A draft as a screen gave it, checked. */
export function draftOf(req: unknown): GroupDraft {
  const body = record(req)
  const subject = requiredText(body.subject, 'subject', 'The subject', { max: COMMS_LIMITS.subject })
  if (/[\r\n]/.test(subject)) throw invalid('The subject is one line.', 'subject')
  // What each may be is the client list's own to say; anything else that came with them is left out of it.
  const { type, status, assignee, service } = record(body.filter ?? {}) as GroupFilter
  return {
    filter: { type, status, assignee, service },
    templateKey: optionalText(body.templateKey, 'templateKey', 'The template', { max: COMMS_LIMITS.templateKey }),
    subject,
    body: requiredText(body.body, 'body', 'The message', { max: COMMS_LIMITS.body })
  }
}

/** Who was ticked off, checked. */
export function leftOutOf(req: unknown): Set<number> {
  const { leaveOut } = record(req)
  if (!Array.isArray(leaveOut) || leaveOut.some((id) => !Number.isInteger(id))) throw invalid('Choose who is left out again.', 'leaveOut')
  return new Set(leaveOut as number[])
}

/** Where a client's email goes: their own address, or the first contact's who has one, the main contact first. */
export function addressOf(db: Db, clientId: number): string | null {
  const written = db
    .prepare(
      `SELECT email FROM (
         SELECT email, 0 AS n, 0 AS id FROM clients WHERE id = @clientId
         UNION ALL SELECT email, CASE WHEN is_primary = 1 THEN 1 ELSE 2 END, id FROM client_contacts WHERE client_id = @clientId
       ) WHERE email IS NOT NULL ORDER BY n, id`
    )
    .pluck()
    .all({ clientId }) as string[]
  return written.map((address) => address.trim()).find(isEmailAddress) ?? null
}

/** The clients who take no group messages. */
export const takesNone = (db: Db): Set<number> => new Set(db.prepare('SELECT client_id FROM group_opt_outs').pluck().all() as number[])

/** Lets the app's other work have its turn: filling in one client's email reads what they owe and their deadlines. */
const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** Works out the whole of it: each client of the group, and what those who can get one would get. */
export async function groupFor(db: Db, actor: Actor, draft: GroupDraft, now: Date): Promise<Group> {
  requireRole(actor, 'manager', 'send a group reminder')
  const { type, status, assignee, service } = draft.filter
  const { ids } = matchingClientIds(db, actor, { view: 'current', type, status, assignee, service })
  if (ids.length > MOST_IN_A_GROUP) throw invalid(`That’s ${ids.length.toLocaleString('en-GB')} clients, and a group reminder goes to at most ${MOST_IN_A_GROUP}. Narrow the group first.`, 'filter')
  const none = takesNone(db)
  const nameOf = db.prepare(`SELECT ${CLIENT_COLUMNS} FROM clients c WHERE c.id = ?`)
  const clients: GroupClient[] = []
  const ready: Ready[] = []
  for (const clientId of ids) {
    const row = nameOf.get(clientId) as ClientColumns | undefined
    // Deleted while the others were worked out.
    if (!row) continue
    const client = commsClient(row)
    const to = addressOf(db, clientId)
    if (none.has(clientId)) clients.push({ client, to, leftOutFor: 'takes_none' })
    else if (to === null) clients.push({ client, to, leftOutFor: 'no_address' })
    else {
      const { values } = mergeContext(db, actor, clientId, now)
      const subject = fillMergeFields(draft.subject, values).replace(/\s+/g, ' ').trim()
      const body = fillMergeFields(draft.body, values)
      // Looked for in the message, not in what filled it in: a client's name can have brackets in it.
      const known = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value && 'x']))
      const blanks = unfilled(fillMergeFields(`${draft.subject}\n${draft.body}`, known))
      if (blanks.length > 0) clients.push({ client, to, leftOutFor: 'not_filled', blanks })
      else {
        clients.push({ client, to, leftOutFor: null })
        ready.push({ clientId, to, subject, body })
      }
      await breathe()
    }
  }
  return { clients: withShared(clients), ready, key: createHash('sha256').update(JSON.stringify(ready)).digest('hex') }
}

/** Says of each who gets one how many others of them have the same address. */
function withShared(clients: GroupClient[]): GroupClient[] {
  const times = new Map<string, number>()
  const keyOf = (c: GroupClient): string | null => (c.leftOutFor === null ? senderKey('email', c.to ?? '') : null)
  for (const c of clients) {
    const key = keyOf(c)
    if (key !== null) times.set(key, (times.get(key) ?? 0) + 1)
  }
  return clients.map((c) => {
    const others = (times.get(keyOf(c) ?? '') ?? 1) - 1
    return others > 0 ? { ...c, sharedWith: others } : c
  })
}
