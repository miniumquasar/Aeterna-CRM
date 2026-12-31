/**
 * The review list's messages (block 11C, 08 §6; docs/04_TRD.md §9.21). Owned
 * by the messages domain.
 *
 * holdMessage() is the one way in, whatever a message came by: a person who
 * adds one by hand, and later the mailboxes (block 11D) and the WhatsApp link
 * (11F). Its text and its sender are rows of the encrypted database; its files
 * go encrypted into a folder of their own (held-files.ts), but for a
 * program or a script, which is named and not kept. A blocked sender's is not
 * stored, only counted, and one whose outside id is known is not stored twice.
 *
 * It waits for a person until its day, and then it is deleted (dismiss.ts).
 * The list and the message are for managers and partners: a personal message
 * can reach it, so staff don't see it.
 */
import { HELD_PAGE_SIZE, type HeldFileSummary, type HeldMessage, type HeldMessageDetail, type HeldMessagePage, type MessageAdded } from '@shared/contracts/messages'
import { MESSAGE_CHANNELS, MESSAGE_LIMITS, isProgramFile, senderKey, type MessageChannel, type MessageSource } from '@shared/domain/messages'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../access/audit'
import { requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import type { MessageFilesRow, MessagesRow } from '../db/schema.generated'
import { conflict, invalid, notFound } from '../ipc/errors'
import { oneOf, optionalInteger, optionalOneOf, optionalText, record, requiredText } from '../ipc/input'
import { intakePeriods } from '../intake/settings'
import { optionalInstant } from '../records/comms/common'
import { opensDirectly } from '../records/comms/documents'
import { nameProgram, takeIn, type HeldDeps, type TakenIn } from './held-files'
import { countTurnedAway, ruleFor } from './senders'

/** A message as whatever read it gives it. */
export interface IncomingMessage {
  channel: MessageChannel
  source: MessageSource
  /** The email's Message-ID or WhatsApp's own; null for one added by hand. */
  outsideId: string | null
  senderName: string | null
  senderAddress: string
  subject: string | null
  /** Plain text. */
  body: string
  sentAt: string
  /** The files that came with it, by their paths: only the main process ever gives them. */
  files: readonly string[]
}

export type HoldOutcome = ({ outcome: 'held' } & MessageAdded) | { outcome: 'blocked' } | { outcome: 'known'; id: number }

/** Why a file past the most a message may have is not kept. */
export const TOO_MANY = `A message keeps at most ${MESSAGE_LIMITS.files} files.`

/** The key a sender goes by. One that is no address and no number, as a mailbox can hold, goes by what was written. */
export const keyOf = (channel: MessageChannel, address: string): string => senderKey(channel, address) ?? address.normalize('NFKC').trim().toLowerCase()

/** Stores a message until a person decides, or says why it isn't stored. */
export async function holdMessage(db: Db, by: Actor | SystemActor, message: IncomingMessage, deps: HeldDeps, now: Date): Promise<HoldOutcome> {
  const key = keyOf(message.channel, message.senderAddress)
  const known = (): number | undefined =>
    message.outsideId === null ? undefined : (db.prepare('SELECT id FROM messages WHERE channel = ? AND outside_id = ?').pluck().get(message.channel, message.outsideId) as number | undefined)
  const before = known()
  if (before !== undefined) return { outcome: 'known', id: before }
  const rule = ruleFor(db, message.channel, key)
  if (rule?.rule === 'blocked') {
    countTurnedAway(db, rule.id)
    return { outcome: 'blocked' }
  }

  // The files first, each encrypted and read back; nothing names them until the message is written.
  const kept: Array<{ file: Pick<TakenIn, 'fileName' | 'sizeBytes' | 'sha256'>; taken: TakenIn | null }> = []
  const skipped: MessageAdded['skipped'] = []
  const nameOf = (path: string): string => path.split(/[\\/]/).at(-1) ?? ''
  try {
    for (const [i, path] of message.files.entries()) {
      const name = nameOf(path)
      if (i >= MESSAGE_LIMITS.files) {
        skipped.push({ name, reason: TOO_MANY })
      } else if (isProgramFile(name)) {
        const program = await nameProgram(path, deps)
        if ('skip' in program) skipped.push({ name, reason: program.skip })
        else kept.push({ file: program, taken: null })
      } else {
        const taken = await takeIn(db, path, deps)
        if ('skip' in taken) skipped.push({ name, reason: taken.skip })
        else kept.push({ file: taken, taken })
      }
    }

    const at = now.toISOString()
    const userId = 'id' in by ? by.id : null
    return db.transaction((): HoldOutcome => {
      // Asked again: another PC may have read the same mailbox while the files were being copied.
      const meanwhile = known()
      if (meanwhile !== undefined) {
        for (const { taken } of kept) taken?.discard()
        return { outcome: 'known', id: meanwhile }
      }
      const id = Number(
        db
          .prepare(
            `INSERT INTO messages (channel, source, outside_id, sender_name, sender_address, sender_key, subject, body, sent_at, delete_on, created_at, updated_at)
             VALUES (@channel, @source, @outsideId, @senderName, @senderAddress, @key, @subject, @body, @sentAt, ${DELETE_ON.replace('created_at', '@at')}, @at, @at)`
          )
          .run({ ...message, key, days: intakePeriods(db).heldDays, at }).lastInsertRowid
      )
      const addFile = db.prepare(
        'INSERT INTO message_files (message_id, file_name, size_bytes, sha256, state, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      for (const { file, taken } of kept) {
        const fileId = Number(addFile.run(id, file.fileName, file.sizeBytes, file.sha256, taken ? 'held' : 'refused', at, at, userId, userId).lastInsertRowid)
        taken?.place(fileId)
      }
      if (message.source === 'hand') recordChange(db, by, { action: 'messages.add', entity: 'message', entityId: id, summary: 'Added a message to the review list', after: { channel: message.channel, files: kept.length } }, now)
      return { outcome: 'held', id, skipped }
    })()
  } catch (err) {
    for (const { taken } of kept) taken?.discard()
    throw err
  }
}

/** The day a held message is deleted under a period, in SQL: whole days in the calendar, from the day it was taken in. */
export const DELETE_ON = "date(created_at, '+' || @days || ' days')"

const SENDER_BLOCKED = 'This sender is blocked, so the message isn’t kept. Unblock them first (Settings → Enquiries and messages).'

/** Adds a message a person has in front of them. `files` are the ones they chose in the main process's own dialog. */
export async function addMessage(db: Db, actor: Actor, req: unknown, files: readonly string[], deps: HeldDeps, now: Date): Promise<MessageAdded> {
  requireRole(actor, 'manager', 'add a message to the review list')
  const body = record(req)
  const channel = oneOf(body.channel, MESSAGE_CHANNELS, 'channel', 'How it came')
  const senderAddress = requiredText(body.senderAddress, 'senderAddress', channel === 'email' ? 'The email address it came from' : 'The number it came from', { max: MESSAGE_LIMITS.senderAddress })
  if (senderKey(channel, senderAddress) === null) {
    throw invalid(channel === 'email' ? 'Enter the email address it came from, like name@example.co.uk.' : 'Enter the number it came from, like 07700 900123, or with its country code.', 'senderAddress')
  }
  const outcome = await holdMessage(
    db,
    actor,
    {
      channel,
      source: 'hand',
      outsideId: null,
      senderName: optionalText(body.senderName, 'senderName', 'The sender’s name', { max: MESSAGE_LIMITS.senderName }),
      senderAddress,
      subject: channel === 'email' ? optionalText(body.subject, 'subject', 'The subject', { max: MESSAGE_LIMITS.subject }) : null,
      body: requiredText(body.body, 'body', 'What it says', { max: MESSAGE_LIMITS.body }),
      sentAt: optionalInstant(body.sentAt, 'sentAt', 'When it was sent', now) ?? now.toISOString(),
      files
    },
    deps,
    now
  )
  if (outcome.outcome === 'blocked') throw conflict(SENDER_BLOCKED, 'senderAddress')
  return outcome.outcome === 'held' ? { id: outcome.id, skipped: outcome.skipped } : { id: outcome.id, skipped: [] }
}

/** Who sent a message, in a few words: the name that came with it, or its address or number. */
export const senderInWords = (row: Pick<MessagesRow, 'sender_name' | 'sender_address'>): string => row.sender_name?.trim() || String(row.sender_address)

/** How much of a text its first line is taken from. */
const PREVIEW = 160
const previewOf = (text: string): string => text.replace(/\s+/gu, ' ').trim().slice(0, PREVIEW)

type HeldRow = MessagesRow & { files: number }

function heldOf(row: MessagesRow): Omit<HeldMessage, 'files' | 'preview'> {
  return {
    id: row.id,
    channel: row.channel as MessageChannel,
    senderName: row.sender_name,
    // A held message always has these three: the table's CHECKs hold it.
    senderAddress: String(row.sender_address),
    subject: row.subject,
    sentAt: String(row.sent_at),
    deleteOn: String(row.delete_on)
  }
}

/** One page of the messages that wait for a person, the newest first. */
export function heldMessages(db: Db, actor: Actor, req: unknown): HeldMessagePage {
  requireRole(actor, 'manager', 'see the review list')
  const body = req === undefined || req === null ? {} : record(req)
  const channel = optionalOneOf(body.channel, MESSAGE_CHANNELS, 'channel', 'The channel')
  const asked = optionalInteger(body.page, 'page', 'The page', { min: 1 }) ?? 1
  const counts = Object.fromEntries(MESSAGE_CHANNELS.map((c) => [c, 0])) as Record<MessageChannel, number>
  for (const row of db.prepare("SELECT channel, count(*) AS n FROM messages WHERE state = 'held' GROUP BY channel").all() as Array<{ channel: MessageChannel; n: number }>) counts[row.channel] = row.n
  const total = channel === null ? MESSAGE_CHANNELS.reduce((n, c) => n + counts[c], 0) : counts[channel]
  const pages = Math.max(1, Math.ceil(total / HELD_PAGE_SIZE))
  const page = Math.min(asked, pages)
  const rows = db
    .prepare(
      `SELECT m.id, m.channel, m.sender_name, m.sender_address, m.subject, substr(m.body, 1, ${PREVIEW * 4}) AS body, m.sent_at, m.delete_on, (SELECT count(*) FROM message_files f WHERE f.message_id = m.id) AS files
         FROM messages m WHERE m.state = 'held' AND (? IS NULL OR m.channel = ?) ORDER BY m.sent_at DESC, m.id DESC LIMIT ? OFFSET ?`
    )
    .all(channel, channel, HELD_PAGE_SIZE, (page - 1) * HELD_PAGE_SIZE) as HeldRow[]
  return { rows: rows.map((row) => ({ ...heldOf(row), preview: previewOf(row.body ?? ''), files: row.files })), total, page, pageSize: HELD_PAGE_SIZE, pages, counts }
}

export const DEALT_WITH = 'This message has been dealt with already.'

/** A message that still waits, for whoever may decide on it. */
export function requireHeld(db: Db, actor: Actor, id: number): MessagesRow {
  requireRole(actor, 'manager', 'work on the review list')
  const row = db.prepare("SELECT * FROM messages WHERE id = ? AND state = 'held'").get(id) as MessagesRow | undefined
  if (!row) throw notFound(DEALT_WITH)
  return row
}

/** The messages of this one's sender that wait, this one among them. */
export const waitingFrom = (db: Db, message: Pick<MessagesRow, 'channel' | 'sender_key'>): number[] =>
  db.prepare("SELECT id FROM messages WHERE channel = ? AND sender_key = ? AND state = 'held' ORDER BY id").pluck().all(message.channel, message.sender_key) as number[]

/** The files that came with a message, in the order they came. */
export const filesOf = (db: Db, messageId: number): MessageFilesRow[] => db.prepare('SELECT * FROM message_files WHERE message_id = ? ORDER BY id').all(messageId) as MessageFilesRow[]

const summaryOf = (file: MessageFilesRow): HeldFileSummary => ({
  id: file.id,
  fileName: file.file_name,
  sizeBytes: file.size_bytes,
  can: file.state === 'refused' ? 'refused' : opensDirectly(file.file_name) ? 'opens' : 'kept'
})

/** One held message with its files. */
export function heldMessage(db: Db, actor: Actor, id: number): HeldMessageDetail {
  const row = requireHeld(db, actor, id)
  return { ...heldOf(row), body: row.body ?? '', files: filesOf(db, id).map(summaryOf), fromSender: waitingFrom(db, row).length }
}

/** How many messages this person attached, dismissed or blocked: what keeps a person's record (05_Schema.md §7.5). */
export function countDecidedBy(db: Db, userId: number): number {
  return Number(db.prepare('SELECT count(*) FROM messages WHERE decided_by = ?').pluck().get(userId))
}
