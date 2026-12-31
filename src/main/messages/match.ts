/**
 * Who a held message may be from (block 11C; 08 §7.3: the app never guesses).
 * Owned by the messages domain.
 *
 * candidatesFor() looks for the clients and the open enquiries that have the
 * sender's address or number, on their own record or a contact's, that have
 * the sender's name, that a person chose for this sender before
 * (senders.ts), or whose email the message answers. It says which of these each is found by, the likeliest first,
 * and decides nothing: a name can be anyone's, two people can share an
 * address, and an address can be written by anybody.
 */
import type { MessageCandidate } from '@shared/contracts/messages'
import type { MessageChannel } from '@shared/domain/messages'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'
import { findDuplicates } from '../intake/duplicates'
import { requireHeld } from './messages'
import { ruleFor } from './senders'

/** The clients and open enquiries a held message may be from, the likeliest first; none when nobody the practice knows is like its sender. */
export function candidatesFor(db: Db, actor: Actor, messageId: number): MessageCandidate[] {
  const message = requireHeld(db, actor, messageId)
  const sender = message.channel === 'email' ? { email: message.sender_address } : { phone: message.sender_address }
  const found: MessageCandidate[] = findDuplicates(db, actor, { values: { ...sender, name: message.sender_name } }).matches.map((match) => ({ ...match, remembered: false }))

  const rule = ruleFor(db, message.channel as MessageChannel, String(message.sender_key))
  if (rule?.rule === 'client') {
    const known = found.find((match) => match.kind === 'client' && match.id === rule.client_id)
    if (known) known.remembered = true
    else {
      // The rule goes with its client, and whoever reads the review list sees every client.
      const client = db.prepare('SELECT id, name, code FROM clients WHERE id = ?').get(rule.client_id) as { id: number; name: string; code: string }
      found.push({ kind: 'client', ...client, by: [], remembered: true })
    }
  }
  if (message.answers_id !== null) {
    const theirs = db.prepare('SELECT c.id, c.name, c.code FROM communications x JOIN clients c ON c.id = x.client_id WHERE x.id = ?').get(message.answers_id) as { id: number; name: string; code: string } | undefined
    const known = theirs && found.find((match) => match.kind === 'client' && match.id === theirs.id)
    if (known) known.answered = true
    else if (theirs) found.push({ kind: 'client', ...theirs, by: [], remembered: false, answered: true })
  }
  // Chosen by a person before, or whose email it answers; then the address or the number; then only the name. Each part keeps the order it came in.
  const likely = (c: MessageCandidate): number => (c.remembered || c.answered ? 0 : c.by.some((by) => by !== 'name') ? 1 : 2)
  return found.map((c, i) => ({ c, i })).sort((a, b) => likely(a.c) - likely(b.c) || a.i - b.i).map(({ c }) => c)
}
