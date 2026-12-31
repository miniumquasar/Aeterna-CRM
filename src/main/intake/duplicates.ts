/**
 * Whether an enquiry is somebody the practice already knows (block 11C,
 * 08 §6). Owned by the intake domain.
 *
 * findDuplicates() looks for the clients, current and past, and the open
 * enquiries that share something with what was typed: the company number, an
 * address or a phone number (a client's own or one of its contacts'), however
 * they were written, or a name that is the same once its case, its accents,
 * its signs and Ltd, LLP or PLC are set aside, a client's trading name
 * counting as its name does. It says what they share, and it only informs:
 * two people can share a telephone, and a past client can come back.
 *
 * One this person may not see is counted and not named, so a member of staff
 * learns that somebody should look, and nothing about whom.
 *
 * whoHasAddress() is the narrower question an email that has just been read
 * asks.
 */
import type { EnquiryDuplicates, EnquiryMatch, EnquiryMatchReason } from '@shared/contracts/intake'
import { whatsappNumber } from '@shared/domain/comms'
import { OPEN_ENQUIRY_STATUSES } from '@shared/domain/intake'
import { senderKey } from '@shared/domain/messages'
import { MAX_REFERENCE_LENGTH, checkCompanyNumber } from '@shared/domain/references'
import type { Actor } from '@shared/domain/roles'
import { seesAllClients } from '../access/policy'
import type { Db } from '../db/connection'
import { record, requiredId } from '../ipc/input'
import { nameKey } from '../records/clients'
import { seesAllEnquiries } from './access'

/** The most matches named; what they share is what matters, and past this it is a common name or a shared switchboard. */
export const MOST_MATCHES = 20

/** What was typed, each part in the form it is compared in; null for one that was not, or can't be. */
interface Asked {
  companyNumber: string | null
  email: string | null
  phone: string | null
  name: string | null
}

interface Candidate {
  kind: EnquiryMatch['kind']
  id: number
  name: string
  trading_name: string | null
  code: string | null
  company_number: string | null
  /** Whose it is: who looks after the client, or who owns the enquiry. */
  person: number | null
}

/** A name as it is compared: nameKey(), without the ending that says what kind of company it is, which people leave out. */
const looseName = (name: string | null): string => nameKey(name).replace(/ (ltd|llp|plc|cic)$/, '')

const typed = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

function askedFrom(values: Record<string, unknown>): Asked {
  const number = typed(values.companyNumber)
  const name = typed(values.name)
  return {
    companyNumber: number === null || number.length > MAX_REFERENCE_LENGTH ? null : checkCompanyNumber(number).value,
    email: senderKey('email', typed(values.email)),
    phone: whatsappNumber(typed(values.phone)),
    // A name that is only signs has no key, and would match every other such name.
    name: name === null ? null : looseName(name) || null
  }
}

/** Who has this address or this number, by the way it is compared: clients on their own record or a contact's, and open enquiries. */
function holders(db: Db, column: 'email' | 'phone', key: string | null, keyOf: (value: string) => string | null): Set<string> {
  const found = new Set<string>()
  if (key === null) return found
  const rows = db
    .prepare(
      `SELECT 'client' AS kind, id, ${column} AS value FROM clients WHERE ${column} IS NOT NULL
       UNION ALL SELECT 'client', client_id, ${column} FROM client_contacts WHERE ${column} IS NOT NULL
       ${column === 'phone' ? "UNION ALL SELECT 'client', client_id, mobile FROM client_contacts WHERE mobile IS NOT NULL" : ''}
       UNION ALL SELECT 'enquiry', id, ${column} FROM enquiries WHERE ${column} IS NOT NULL`
    )
    .all() as Array<{ kind: string; id: number; value: string }>
  for (const row of rows) if (keyOf(row.value) === key) found.add(`${row.kind}:${row.id}`)
  return found
}

/**
 * Everybody the practice knows with this email address, on their own record or
 * a contact's: clients, current and past, and enquiries that are open. What an
 * email is filed by without anybody being asked (src/main/messages/mail/), so
 * it is the address and nothing else that counts.
 */
export function whoHasAddress(db: Db, address: string): Array<Pick<EnquiryMatch, 'kind' | 'id'>> {
  const isOpen = db.prepare(`SELECT 1 FROM enquiries WHERE id = ? AND status IN (${OPEN_ENQUIRY_STATUSES.map((s) => `'${s}'`).join(', ')})`)
  return [...holders(db, 'email', senderKey('email', address), (v) => senderKey('email', v))]
    .map((key) => ({ kind: key.startsWith('client:') ? ('client' as const) : ('enquiry' as const), id: Number(key.slice(key.indexOf(':') + 1)) }))
    .filter((who) => who.kind === 'client' || isOpen.get(who.id) !== undefined)
}

/**
 * The clients and open enquiries that may be the one typed. `req.id` is the
 * enquiry being changed, which is not its own duplicate.
 */
export function findDuplicates(db: Db, actor: Actor, req: unknown): EnquiryDuplicates {
  const body = record(req)
  const self = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The enquiry')
  const asked = askedFrom(record(body.values))
  if (Object.values(asked).every((part) => part === null)) return { matches: [], more: 0, hidden: 0 }

  const byEmail = holders(db, 'email', asked.email, (v) => senderKey('email', v))
  const byPhone = holders(db, 'phone', asked.phone, (v) => whatsappNumber(v))
  const open = OPEN_ENQUIRY_STATUSES.map((s) => `'${s}'`).join(', ')
  const candidates = db
    .prepare(
      `SELECT 'client' AS kind, id, name, trading_name, code, company_number, assigned_to AS person FROM clients
       UNION ALL SELECT 'enquiry', id, name, NULL, NULL, company_number, owner_id FROM enquiries WHERE status IN (${open}) AND id IS NOT ?`
    )
    .all(self) as Candidate[]

  const found: Array<{ match: EnquiryMatch; person: number | null }> = []
  for (const c of candidates) {
    const by: EnquiryMatchReason[] = []
    if (asked.companyNumber !== null && c.company_number === asked.companyNumber) by.push('companyNumber')
    if (byEmail.has(`${c.kind}:${c.id}`)) by.push('email')
    if (byPhone.has(`${c.kind}:${c.id}`)) by.push('phone')
    if (asked.name !== null && [c.name, c.trading_name].some((name) => looseName(name) === asked.name)) by.push('name')
    if (by.length > 0) found.push({ match: { kind: c.kind, id: c.id, name: c.name, code: c.code, by }, person: c.person })
  }

  const visible = found.filter(({ match, person }) => (match.kind === 'client' ? seesAllClients(actor) : seesAllEnquiries(actor)) || person === actor.id)
  // What shares the most first; then clients before enquiries; then by name.
  const matches = visible.map((f) => f.match).sort((a, b) => b.by.length - a.by.length || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'en-GB') || a.id - b.id)
  return { matches: matches.slice(0, MOST_MATCHES), more: Math.max(0, matches.length - MOST_MATCHES), hidden: found.length - visible.length }
}
