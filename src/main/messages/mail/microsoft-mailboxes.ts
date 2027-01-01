/**
 * The practice's mailboxes at Microsoft 365 (block 11I, 08 §7.6;
 * docs/04_TRD.md §9.26): signing in to one, and opening it for a check. Owned
 * by the messages domain.
 *
 * Signing in happens in the PC's own browser, at Microsoft, with the
 * practice's own app registration, whose two ids are in Settings → Email. The
 * app never sees the password. What it is given for staying signed in is
 * sealed as a mailbox's password is, allows reading and nothing else, and is
 * used to send mail by nobody: sending has a sign-in of its own.
 */
import type { Mailbox, SignInMailboxInput } from '@shared/contracts/mailboxes'
import { addDays, todayInLondon } from '@shared/domain/dates'
import { MAILBOX_LIMITS, READ_BACK_DAYS } from '@shared/domain/mailboxes'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { MailboxesRow } from '../../db/schema.generated'
import { isEmailAddress } from '../../email/message'
import { MicrosoftError, TO_READ, refreshTokens, signIn, type FetchLike, type MicrosoftEndpoints } from '../../email/microsoft'
import { microsoftApp } from '../../email/service'
import { UserFacingError, conflict, invalid } from '../../ipc/errors'
import { optionalInteger, optionalText, record, requiredId } from '../../ipc/input'
import { graphMailbox } from './graph'
import { audited, mailboxFor, opened, sealed, toMailbox, tooManyMailboxes } from './mailboxes'
import { MailError, type FollowedSession } from './reader'

/** The host such a mailbox is on, as the mailboxes' own table has it. */
export const MICROSOFT_HOST = 'graph.microsoft.com'

export interface MicrosoftDeps {
  fetch: FetchLike
  openBrowser(url: string): Promise<void>
  /** A test's stand-in for Microsoft. */
  endpoints?: MicrosoftEndpoints
}

const NOT_REGISTERED = 'Enter the tenant ID and the application (client) ID first, in Settings → Email under Microsoft 365. The administrator guide says how the practice registers the app with Microsoft.'

/** Whether a mailbox is another's than whoever signed in to it. */
const isShared = (row: Pick<MailboxesRow, 'address' | 'account'>): boolean => row.address.toLowerCase() !== (row.account ?? '').toLowerCase()

/** Opens a mailbox to read, for one check. */
export async function openMicrosoftMailbox(db: Db, row: MailboxesRow, deps: Omit<MicrosoftDeps, 'openBrowser'>): Promise<FollowedSession> {
  const app = microsoftApp(db)
  if (!app) throw new MailError(NOT_REGISTERED, 'account')
  const token = opened(row.password_enc)
  try {
    const { accessToken, refreshToken } = await refreshTokens({ ...app, refreshToken: token, fetch: deps.fetch, endpoints: deps.endpoints, wanted: TO_READ })
    // Microsoft gives a new one with each use, and the old one ends in time. It changes nothing of the mailbox, so its own day of change stays.
    if (refreshToken !== token) db.prepare('UPDATE mailboxes SET password_enc = ? WHERE id = ? AND password_enc = ?').run(sealed(refreshToken), row.id, row.password_enc)
    return graphMailbox({ fetch: deps.fetch, accessToken, address: isShared(row) ? row.address : null, endpoints: deps.endpoints })
  } catch (err) {
    if (!(err instanceof MicrosoftError)) throw err
    throw err.kind === 'sign-in-again'
      ? new MailError('Microsoft 365 asks for a new sign-in to this mailbox. A partner signs in again in Settings → Mailboxes.', 'account', { cause: err })
      : new MailError(err.message, 'later', { cause: err })
  }
}

interface Wanted {
  name: string | null
  address: string | null
  readsSent: boolean
  readBack: number
}

function wantedIn(req: Record<string, unknown>): Wanted {
  const v = record(req.values)
  const address = optionalText(v.address, 'address', 'The email address', { max: MAILBOX_LIMITS.address })
  if (address !== null && !isEmailAddress(address)) throw invalid('Enter the shared mailbox’s email address, like info@example.co.uk, or leave it empty.', 'address')
  const readBack = optionalInteger(v.readBack, 'readBack', 'How far back it is read', { min: 0, max: 90 }) ?? 0
  if (!(READ_BACK_DAYS as readonly number[]).includes(readBack)) throw invalid('Choose how far back it is read.', 'readBack')
  return { name: optionalText(v.name, 'name', 'The mailbox’s name', { max: MAILBOX_LIMITS.name }), address: address?.toLowerCase() ?? null, readsSent: v.readsSent !== false, readBack }
}

/** Signs in, tries the mailbox, and then adds it, or signs in again to one that is there. Nothing is stored until it has been read. */
export async function signInToMailbox(db: Db, actor: Actor, req: SignInMailboxInput | undefined, deps: MicrosoftDeps, now: () => Date): Promise<Mailbox> {
  requireRole(actor, 'partner', 'set up a mailbox')
  const body = record(req)
  const before = body.id === undefined || body.id === null ? null : mailboxFor(db, requiredId(body.id, 'id', 'The mailbox'))
  if (before && before.service !== 'microsoft365') throw conflict('That mailbox isn’t read through Microsoft’s sign-in.')
  const wanted = before ? null : wantedIn(body)
  if (!before) tooManyMailboxes(db)
  const app = microsoftApp(db)
  if (!app) throw conflict(NOT_REGISTERED)

  let account: string
  let token: string
  let address: string
  try {
    const signed = await signIn({ ...app, fetch: deps.fetch, openBrowser: (url) => deps.openBrowser(url), endpoints: deps.endpoints, wanted: TO_READ })
    account = signed.account
    token = signed.refreshToken
    address = before?.address ?? wanted?.address ?? account.toLowerCase()
    const session = graphMailbox({ fetch: deps.fetch, accessToken: signed.accessToken, address: isShared({ address, account }) ? address : null, endpoints: deps.endpoints })
    await session.count(session.inbox)
  } catch (err) {
    if (err instanceof MicrosoftError || err instanceof MailError) throw new UserFacingError('unavailable', err.message)
    throw err
  }

  const at = now().toISOString()
  return db.transaction((): Mailbox => {
    if (before) {
      db.prepare('UPDATE mailboxes SET password_enc = ?, account = ?, problem = NULL, updated_at = ?, updated_by = ? WHERE id = ?').run(sealed(token), account, at, actor.id, before.id)
      // Refused, with nothing stored, when it was removed while the browser was open.
      const again = mailboxFor(db, before.id)
      recordChange(db, actor, { action: 'mailboxes.signInAgain', entity: 'mailbox', entityId: before.id, summary: `Signed in again to the mailbox ${again.name} at Microsoft 365, as ${account}` }, now())
      return toMailbox(again)
    }
    tooManyMailboxes(db)
    const twin = db.prepare('SELECT name FROM mailboxes WHERE lower(address) = lower(?)').pluck().get(address)
    if (twin !== undefined) throw conflict(`This mailbox is set up already, as “${String(twin)}”.`, 'address')
    const { name, readsSent, readBack } = wanted as Wanted
    const id = Number(
      db
        .prepare(
          `INSERT INTO mailboxes (name, address, service, account, host, port, security, username, password_enc, reads_sent, read_from, created_at, updated_at, created_by, updated_by)
           VALUES (@name, @address, 'microsoft365', @account, @host, 443, 'tls', @address, @token, @readsSent, @readFrom, @at, @at, @by, @by)`
        )
        .run({ name: name ?? address.slice(0, MAILBOX_LIMITS.name), address, account, host: MICROSOFT_HOST, token: sealed(token), readsSent: readsSent ? 1 : 0, readFrom: addDays(todayInLondon(now()), -readBack), at, by: actor.id }).lastInsertRowid
    )
    const added = mailboxFor(db, id)
    recordChange(db, actor, { action: 'mailboxes.save', entity: 'mailbox', entityId: id, summary: `Set up the mailbox ${added.name} at Microsoft 365, signed in as ${account}`, after: audited(added) }, now())
    return toMailbox(added)
  })()
}
