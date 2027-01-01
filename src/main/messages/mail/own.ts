/**
 * The practice's own email addresses (block 11D, 08 §7.3; docs/04_TRD.md
 * §9.22). Owned by the messages domain.
 *
 * What the practice's own people send each other is nobody's enquiry, and on
 * an email that was sent it is the other ones that say whose it is. The
 * mailboxes' addresses, the people's, and what the app sends as are the
 * practice's.
 */
import { senderKey } from '@shared/domain/messages'
import type { Db } from '../../db/connection'
import { practiceSendsAs } from '../../email/service'

/** Every address that is the practice's own, in the form addresses are compared in. */
export function ownAddresses(db: Db): Set<string> {
  const written = db.prepare("SELECT address FROM mailboxes UNION SELECT username FROM mailboxes UNION SELECT account FROM mailboxes WHERE account IS NOT NULL UNION SELECT email FROM users WHERE email IS NOT NULL").pluck().all() as string[]
  return new Set([...written, ...practiceSendsAs(db)].flatMap((address) => senderKey('email', address) ?? []))
}
