/**
 * What attaching a message is the same in, whether to a client or to an
 * enquiry (block 11C, 08 §6; docs/04_TRD.md §9.21). Owned by the messages
 * domain.
 *
 * A person says where each file goes, and nothing is guessed: into the
 * *Incoming* folder, into the encrypted store, or nowhere. A program or a
 * script goes nowhere and is not asked about.
 *
 * For a client the files for the folder go first, each written straight from
 * its encrypted form and recorded the moment it is there (files/add.ts), so a
 * message whose folder can't be written to still waits, with its text and with
 * the files that are left. Then those for the encrypted store are copied
 * there, encrypted as they are, and all the rest is one change. Only after it
 * are the held files that are needed no longer removed: whatever stops the app
 * on the way, no file is lost. An enquiry can keep a file encrypted, so there
 * the change is first, and a file the folder won't take stays kept with it.
 *
 * An email that was read from a mailbox (block 11D) is itself a file too, and
 * nobody is asked about it: it goes into *Correspondence*, where any mail
 * program can open it, and nowhere while there are no client folders. What the
 * practice sent goes there with it, since it is not something that came in.
 */
import { HELD_FILE_PLACES, type HeldFilePlace } from '@shared/contracts/messages'
import { DOCUMENT_CATEGORIES, type DocumentCategory } from '@shared/domain/comms'
import { todayInLondon } from '@shared/domain/dates'
import type { ClientFileSource } from '@shared/domain/files'
import type { Doer } from '../access/policy'
import type { Db } from '../db/connection'
import type { MessageFilesRow, MessagesRow } from '../db/schema.generated'
import type { AddDeps, FileToWrite } from '../files/add'
import { conflict, invalid } from '../ipc/errors'
import { oneOf, record, requiredId } from '../ipc/input'
import { storeEncryptedCopy, type StoredCopy } from '../records/comms/documents'
import { heldPath, removeHeld, writeHeldTo } from './held-files'
import { senderInWords } from './messages'

/** What attaching needs of this PC. `findPlace` is asked only when a file is for the folder, and gives null when the client folders can't be used. */
export interface FilingDeps {
  heldRoot: string
  documentsRoot: string
  findPlace(): Promise<AddDeps | null>
}

/** The sub-folder for the files that came with a message, a client's and an enquiry's alike. */
export const INCOMING = 'Incoming'
/** The one for an email itself, and for the files the practice sent. */
export const CORRESPONDENCE = 'Correspondence'
export const subFolderFor = (message: Pick<MessagesRow, 'direction'>): string => (message.direction === 'outgoing' ? CORRESPONDENCE : INCOMING)

/** Why the message still waits, when a file couldn't be put in its client's folder. */
export const stillWaits = (fileName: string, reason: string): string => `“${fileName}” couldn’t be put in the folder. ${reason} The message still waits, so you can try again or choose the encrypted store for it.`

const NO_PLACE = 'The client folders can’t be reached just now, so no file can be put in a folder. Choose the encrypted store for each file, or try again when they can be reached.'
const EACH_FILE = 'Choose where each file goes.'
const CHANGED_MEANWHILE = 'This message has changed since you opened it. Open it again.'

export interface Choice {
  file: MessageFilesRow
  to: HeldFilePlace
  /** Set when, and only when, it goes to the encrypted store. */
  category: DocumentCategory | null
}

/** What a person chose for each file of the message that still waits: one choice each, for those files and no others. */
export function choicesFor(files: readonly MessageFilesRow[], given: unknown): Choice[] {
  if (given !== undefined && !Array.isArray(given)) throw invalid(EACH_FILE, 'files')
  const chosen = new Map<number, { to: HeldFilePlace; category: DocumentCategory | null }>()
  for (const item of (given as unknown[] | undefined) ?? []) {
    const choice = record(item)
    const to = oneOf(choice.to, HELD_FILE_PLACES, 'files', 'Where a file goes')
    chosen.set(requiredId(choice.id, 'files', 'The file'), { to, category: to === 'encrypted' ? oneOf(choice.category, DOCUMENT_CATEGORIES, 'files', 'The category') : null })
  }
  const waiting = files.filter((file) => file.state === 'held')
  if (waiting.some((file) => !chosen.has(file.id))) throw invalid(EACH_FILE, 'files')
  if (chosen.size > waiting.length) throw conflict(CHANGED_MEANWHILE)
  return waiting.map((file) => ({ file, ...(chosen.get(file.id) as { to: HeldFilePlace; category: DocumentCategory | null }) }))
}

/** How a file is named in a folder: the day the message was sent, who sent it or whom to, and its own name. '2026-12-30 Ann Lee - passport.jpg' */
export function filedName(message: Pick<MessagesRow, 'sent_at' | 'sender_name' | 'sender_address' | 'direction'>, fileName: string): string {
  const who = Array.from(senderInWords(message)).slice(0, 40).join('').trim()
  return `${todayInLondon(new Date(String(message.sent_at)))} ${message.direction === 'outgoing' ? 'to ' : ''}${who} - ${fileName}`
}

/** The place the folder's files and the email itself go to, looked for only when there are any. Refused when a file was meant for it and it can't be used. */
export async function placeFor(choices: readonly Choice[], email: MessageFilesRow | null, deps: Pick<FilingDeps, 'findPlace'>): Promise<AddDeps | null> {
  const wanted = choices.some((choice) => choice.to === 'folder')
  if (!wanted && email === null) return null
  const place = await deps.findPlace()
  if (!place && wanted) throw conflict(NO_PLACE)
  return place
}

/** Where the email itself goes: into the folder, where there is one. */
export const emailChoice = (email: MessageFilesRow | null, place: AddDeps | null): Choice[] => (email === null ? [] : [{ file: email, to: place ? 'folder' : 'none', category: null }])

/** A file for the folder, as the files domain takes one. Its record on the message says where it went, in the change that records it there. */
function toWrite(db: Db, message: MessagesRow, file: MessageFilesRow, heldRoot: string, now: Date): FileToWrite {
  return {
    fileName: filedName(message, file.file_name),
    sizeBytes: file.size_bytes,
    writeTo: (target) => writeHeldTo(db, file, target, { heldRoot }),
    recorded(id) {
      const set = db.prepare("UPDATE message_files SET state = 'filed', category = NULL, client_file_id = ?, updated_at = ? WHERE id = ? AND state IN ('held', 'kept')").run(id, now.toISOString(), file.id)
      // Another person was quicker: this copy is not recorded, and goes.
      if (set.changes !== 1) throw conflict(CHANGED_MEANWHILE)
    }
  }
}

/**
 * Writes the files that are for the folder there, with `add`, which adds them
 * to a client's or an enquiry's. One that is there is there for good, and its
 * encrypted form goes. Gives those that couldn't be put there, and why.
 */
export async function writeOut<S extends { name: string; reason: string }>(
  db: Db,
  message: MessagesRow,
  choices: readonly Choice[],
  heldRoot: string,
  add: (files: FileToWrite[]) => Promise<{ skipped: readonly S[] }>,
  now: Date
): Promise<readonly S[]> {
  const files = choices.filter((choice) => choice.to === 'folder').map(({ file }) => file)
  const { skipped } = await add(files.map((file) => toWrite(db, message, file, heldRoot, now)))
  const there = db.prepare("SELECT 1 FROM message_files WHERE id = ? AND state = 'filed'")
  removeHeld(heldRoot, files.map((file) => file.id).filter((id) => there.get(id) !== undefined))
  return skipped
}

/** Copies a held or a kept file, encrypted as it is, into the encrypted store of the client with this code. */
export const copyIntoStore = (db: Db, actor: Doer, clientCode: string, file: MessageFilesRow, deps: Pick<FilingDeps, 'heldRoot' | 'documentsRoot'>): Promise<StoredCopy> =>
  storeEncryptedCopy(db, actor, { clientCode, from: heldPath(deps.heldRoot, file.id), fileName: file.file_name, sizeBytes: file.size_bytes, sha256: file.sha256 }, deps.documentsRoot)

/** What the files a message came with are recorded as having come by. */
export const sourceOf = (message: Pick<MessagesRow, 'channel'>): ClientFileSource => (message.channel === 'whatsapp' ? 'whatsapp' : 'email')
