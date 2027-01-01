/**
 * The practice's mailboxes (block 11D, 08 §7.1; docs/04_TRD.md §9.22): adding
 * one, changing it, trying it, and what a check needs of it. Owned by the
 * messages domain.
 *
 * The password is sealed with the field keys and is never given back: not to a
 * screen, not to a log, not to the audit log, which is told only that it was
 * changed. It is only ever sent to the server it was typed for. When the
 * server or the user name changes it has to be typed again, so that nobody who
 * can change a mailbox can have its password sent somewhere else.
 *
 * One of Microsoft 365 has no password here: microsoft-mailboxes.ts signs in to
 * it, and what is changed of it here is its name and what is read of it.
 *
 * Partners set mailboxes up; managers see them.
 */
import type { Mailbox, MailboxTried } from '@shared/contracts/mailboxes'
import { addDays, todayInLondon } from '@shared/domain/dates'
import { MAILBOX_LIMITS, MAIL_SECURITIES, READ_BACK_DAYS, type MailFolderRole, type MailSecurity, type MailService, type ReadBackDays } from '@shared/domain/mailboxes'
import type { Actor } from '@shared/domain/roles'
import { changedFields, recordChange } from '../../access/audit'
import { requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { MailboxesRow, MailboxFoldersRow } from '../../db/schema.generated'
import { isEmailAddress } from '../../email/message'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalInteger, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { decryptField, encryptField } from '../../security/field-crypto'
import type { MailAccount, OpenMailbox } from './reader'

const HOST = /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/
const SEALED_FOR = 'mailboxes.password_enc'

/** What stands in the way of using the password that is held, in words. */
export const TYPE_IT_AGAIN = 'Type the password again: the server or the user name has changed, and a password is only ever sent to the server it was typed for.'
const PASSWORD_UNREADABLE = 'The password that is held can’t be read on this PC any more. Type it again in Settings → Mailboxes.'

export const toMailbox = (r: MailboxesRow): Mailbox => ({
  id: r.id,
  name: r.name,
  address: r.address,
  service: r.service as MailService,
  account: r.account,
  host: r.host,
  port: r.port,
  security: r.security as MailSecurity,
  username: r.username,
  readsSent: r.reads_sent === 1,
  readFrom: r.read_from,
  paused: r.paused === 1,
  lastCheckedAt: r.last_checked_at,
  lastReadAt: r.last_read_at,
  problem: r.problem
})

export const mailboxFor = (db: Db, id: number): MailboxesRow => {
  const row = db.prepare('SELECT * FROM mailboxes WHERE id = ?').get(id) as MailboxesRow | undefined
  if (!row) throw notFound('That mailbox is no longer here.')
  return row
}

/** Every mailbox, by name. */
export const mailboxRows = (db: Db): MailboxesRow[] => db.prepare('SELECT * FROM mailboxes ORDER BY lower(name), id').all() as MailboxesRow[]

export function listMailboxes(db: Db, actor: Actor): Mailbox[] {
  requireRole(actor, 'manager', 'see the practice’s mailboxes')
  return mailboxRows(db).map(toMailbox)
}

/** What a mailbox was typed in as, checked. */
interface Typed {
  name: string
  address: string
  host: string
  port: number
  security: MailSecurity
  username: string
  password: string | null
  readsSent: boolean
  readBack: ReadBackDays
  paused: boolean
}

function typed(values: Record<string, unknown>): Typed {
  const line = (value: unknown, field: string, label: string, max: number): string => {
    const text = requiredText(value, field, label, { max })
    if (/[\r\n]/.test(text)) throw invalid(`${label} can’t contain a line break.`, field)
    return text
  }
  const address = line(values.address, 'address', 'The email address', MAILBOX_LIMITS.address)
  if (!isEmailAddress(address)) throw invalid('Enter the mailbox’s email address, like office@example.co.uk.', 'address')
  const host = line(values.host, 'host', 'The mail server', MAILBOX_LIMITS.host)
  if (!HOST.test(host)) throw invalid('The mail server should be a name like imap.example.com.', 'host')
  const port = optionalInteger(values.port, 'port', 'The port', { min: 1, max: 65_535 })
  if (port === null) throw invalid('The port is a number, usually 993.', 'port')
  // A password is taken as it is typed, spaces and all: some are.
  const password = values.password === undefined || values.password === null || values.password === '' ? null : values.password
  if (password !== null && (typeof password !== 'string' || password.length > MAILBOX_LIMITS.password || /[\r\n\0]/.test(password))) throw invalid('That password is too long, or has a line break in it.', 'password')
  const back = optionalInteger(values.readBack, 'readBack', 'How far back it is read', { min: 0, max: 90 }) ?? 0
  if (!(READ_BACK_DAYS as readonly number[]).includes(back)) throw invalid('Choose how far back it is read.', 'readBack')
  return {
    name: optionalText(values.name, 'name', 'The mailbox’s name', { max: MAILBOX_LIMITS.name }) ?? address.slice(0, MAILBOX_LIMITS.name),
    address: address.toLowerCase(),
    host: host.toLowerCase(),
    port,
    security: oneOf(values.security, MAIL_SECURITIES, 'security', 'The connection'),
    username: line(values.username, 'username', 'The user name', MAILBOX_LIMITS.username),
    password: password as string | null,
    readsSent: values.readsSent !== false,
    readBack: back as ReadBackDays,
    paused: values.paused === true
  }
}

/** The password to use: the one typed, or the one held, where it is still for the same server and person. */
function passwordFor(typedIn: Typed, before: MailboxesRow | null): { typed: string } | { held: string } {
  if (typedIn.password !== null) return { typed: typedIn.password }
  if (!before) throw invalid('Enter the password. Many providers need an app password here, not the account password.', 'password')
  if (before.host !== typedIn.host || before.port !== typedIn.port || before.security !== typedIn.security || before.username !== typedIn.username) throw invalid(TYPE_IT_AGAIN, 'password')
  return { held: before.password_enc }
}

/** The password, or what Microsoft gave for staying signed in, sealed for the table. */
export const sealed = (secret: string): string => encryptField(secret, SEALED_FOR) as string

/** What is held, opened. */
export function opened(sealed: string): string {
  let password: string | null = null
  try {
    password = decryptField(sealed, SEALED_FOR)
  } catch {
    // Sealed with another key, or damaged: either way it can't be used.
  }
  if (!password) throw conflict(PASSWORD_UNREADABLE, 'password')
  return password
}

/** What a session is opened with. */
export const accountOf = (row: MailboxesRow): MailAccount => ({ host: row.host, port: row.port, security: row.security as MailSecurity, username: row.username, password: opened(row.password_enc) })

/** Signs in with what was typed, and says what was found. Changes nothing, here or there. */
export async function tryMailbox(db: Db, actor: Actor, req: unknown, open: OpenMailbox, testCa?: string | Buffer): Promise<MailboxTried> {
  requireRole(actor, 'partner', 'set up a mailbox')
  const body = record(req)
  const before = body.id === undefined || body.id === null ? null : mailboxFor(db, requiredId(body.id, 'id', 'The mailbox'))
  if (before?.service === 'microsoft365') throw conflict('That mailbox is read through Microsoft’s sign-in, so there is no password to try.')
  const values = typed(record(body.values))
  const password = passwordFor(values, before)
  const session = await open({ host: values.host, port: values.port, security: values.security, username: values.username, password: 'typed' in password ? password.typed : opened(password.held), ...(testCa ? { testCa } : {}) })
  try {
    return { inbox: (await session.open(session.inbox)).count, sent: session.sent }
  } finally {
    await session.close()
  }
}

/** What the audit log is told of one: everything but the password. */
export const audited = (r: MailboxesRow): Record<string, unknown> => ({
  name: r.name,
  address: r.address,
  ...(r.service === 'imap' ? { host: r.host, port: r.port, security: r.security, username: r.username } : { service: r.service, account: r.account }),
  reads_sent: r.reads_sent,
  read_from: r.read_from,
  paused: r.paused
})

/** What changed, as it was and as it is. */
function changesOf(before: MailboxesRow, after: MailboxesRow): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const changes = Object.entries(changedFields(audited(before), audited(after)))
  return { before: Object.fromEntries(changes.map(([k, v]) => [k, v.before])), after: Object.fromEntries(changes.map(([k, v]) => [k, v.after])) }
}

/** Refuses one more than there can be. */
export function tooManyMailboxes(db: Db): void {
  if (Number(db.prepare('SELECT count(*) FROM mailboxes').pluck().get()) >= MAILBOX_LIMITS.mailboxes) throw conflict(`At most ${MAILBOX_LIMITS.mailboxes} mailboxes can be set up.`)
}

/** Changes what can be changed of a mailbox at Microsoft 365: everything else is settled by signing in to it (microsoft-mailboxes.ts). */
function saveFollowed(db: Db, actor: Actor, before: MailboxesRow, values: Record<string, unknown>, now: Date): Mailbox {
  const name = optionalText(values.name, 'name', 'The mailbox’s name', { max: MAILBOX_LIMITS.name }) ?? before.address.slice(0, MAILBOX_LIMITS.name)
  if (/[\r\n]/.test(name)) throw invalid('The mailbox’s name can’t contain a line break.', 'name')
  const [readsSent, paused] = [values.readsSent === false ? 0 : 1, values.paused === true ? 1 : 0]
  db.prepare('UPDATE mailboxes SET name = ?, reads_sent = ?, paused = ?, problem = NULL, updated_at = ?, updated_by = ? WHERE id = ?').run(name, readsSent, paused, now.toISOString(), actor.id, before.id)
  const after = mailboxFor(db, before.id)
  recordChange(db, actor, { action: 'mailboxes.save', entity: 'mailbox', entityId: before.id, summary: `Changed the mailbox ${after.name}`, ...changesOf(before, after) }, now)
  return toMailbox(after)
}

/** Adds a mailbox, or changes one. */
export function saveMailbox(db: Db, actor: Actor, req: unknown, now: Date): Mailbox {
  requireRole(actor, 'partner', 'set up a mailbox')
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The mailbox')
  const there = id === null ? null : mailboxFor(db, id)
  if (there?.service === 'microsoft365') return db.transaction(() => saveFollowed(db, actor, there, record(body.values), now))()
  const values = typed(record(body.values))
  return db.transaction((): Mailbox => {
    const before = id === null ? null : mailboxFor(db, id)
    const password = passwordFor(values, before)
    const twin = db.prepare('SELECT name FROM mailboxes WHERE lower(host) = lower(?) AND lower(username) = lower(?) AND id <> ?').pluck().get(values.host, values.username, id ?? 0)
    if (twin !== undefined) throw conflict(`This mailbox is set up already, as “${String(twin)}”.`, 'username')
    if (!before) tooManyMailboxes(db)
    const at = now.toISOString()
    const row = {
      name: values.name, address: values.address, host: values.host, port: values.port, security: values.security, username: values.username,
      password: 'typed' in password ? sealed(password.typed) : password.held,
      readsSent: values.readsSent ? 1 : 0, paused: values.paused ? 1 : 0, at, by: actor.id
    }
    let saved: number
    if (before) {
      saved = before.id
      db.prepare(
        `UPDATE mailboxes SET name = @name, address = @address, host = @host, port = @port, security = @security, username = @username, password_enc = @password, reads_sent = @readsSent, paused = @paused, problem = NULL,
         updated_at = @at, updated_by = @by WHERE id = @id`
      ).run({ ...row, id: saved })
      // Another server, or another person's mailbox: what was read of the old one says nothing of this one.
      if (before.host !== values.host || before.username !== values.username) {
        db.prepare('DELETE FROM mailbox_folders WHERE mailbox_id = ?').run(saved)
        db.prepare('UPDATE mailboxes SET read_from = ?, last_checked_at = NULL, last_read_at = NULL WHERE id = ?').run(todayInLondon(now), saved)
      }
    } else {
      saved = Number(
        db
          .prepare(
            `INSERT INTO mailboxes (name, address, host, port, security, username, password_enc, reads_sent, read_from, paused, created_at, updated_at, created_by, updated_by)
             VALUES (@name, @address, @host, @port, @security, @username, @password, @readsSent, @readFrom, @paused, @at, @at, @by, @by)`
          )
          .run({ ...row, readFrom: addDays(todayInLondon(now), -values.readBack) }).lastInsertRowid
      )
    }
    const after = mailboxFor(db, saved)
    const summary = before ? `Changed the mailbox ${after.name}` : `Set up the mailbox ${after.name}`
    const what = before ? changesOf(before, after) : { after: audited(after) }
    recordChange(db, actor, { action: 'mailboxes.save', entity: 'mailbox', entityId: saved, summary: 'typed' in password && before ? `${summary}, with a new password` : summary, ...what }, now)
    return toMailbox(after)
  })()
}

/** Stops reading a mailbox and forgets its password. What came from it stays where it is. */
export function removeMailbox(db: Db, actor: Actor, id: number, now: Date): void {
  requireRole(actor, 'partner', 'remove a mailbox')
  db.transaction(() => {
    const row = mailboxFor(db, id)
    db.prepare('DELETE FROM mailboxes WHERE id = ?').run(id)
    recordChange(db, actor, { action: 'mailboxes.remove', entity: 'mailbox', entityId: id, summary: `Stopped reading the mailbox ${row.name}`, before: audited(row) }, now)
  })()
}

// ── How far each folder has been read ───────────────────────────────────────

/** How far a folder has been read, or null when none of it has. */
export const readSoFar = (db: Db, mailboxId: number, role: MailFolderRole): MailboxFoldersRow | null =>
  (db.prepare('SELECT * FROM mailbox_folders WHERE mailbox_id = ? AND role = ?').get(mailboxId, role) as MailboxFoldersRow | undefined) ?? null

/** Remembers that a folder has been read as far as this message. */
export function rememberRead(db: Db, mailboxId: number, role: MailFolderRole, at: { path: string; uidValidity: string; lastUid: number; mark?: string | null }, now: Date): void {
  db.prepare(
    `INSERT INTO mailbox_folders (mailbox_id, role, path, uid_validity, last_uid, mark, created_at, updated_at) VALUES (@mailboxId, @role, @path, @uidValidity, @lastUid, @mark, @now, @now)
     ON CONFLICT (mailbox_id, role) DO UPDATE SET path = excluded.path, uid_validity = excluded.uid_validity, last_uid = excluded.last_uid, mark = excluded.mark, updated_at = excluded.updated_at`
  ).run({ mark: null, mailboxId, role, ...at, now: now.toISOString() })
}

/** Remembers how a check of a mailbox went. */
export function rememberChecked(db: Db, mailboxId: number, problem: string | null, toTheEnd: boolean, now: Date): void {
  db.prepare('UPDATE mailboxes SET last_checked_at = @at, last_read_at = CASE WHEN @end THEN @at ELSE last_read_at END, problem = @problem WHERE id = @id').run({ id: mailboxId, at: now.toISOString(), end: toTheEnd ? 1 : 0, problem })
}
