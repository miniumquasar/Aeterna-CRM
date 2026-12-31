/**
 * The files that came with held messages, encrypted (block 11C; 08 §6;
 * docs/04_TRD.md §9.21). Owned by the messages domain.
 *
 * Each is one file in `.held` of the documents folder, under the number of
 * its record alone (message_files.id): the name says nothing of what it holds.
 * It is encrypted with the keys and in the form stored documents are
 * (records/comms/at-rest.ts), and lies among them, so a backup has it and a
 * restore brings it back as they do a document, and it becomes a stored
 * document by being copied, without ever lying plain. A client's folder is
 * named by the client's code, and no code makes a name that starts with a dot
 * (folderFor(), records/comms/documents.ts).
 *
 *   taking in   a file by its path, which only the main process gives, or one
 *               the app was given itself, as an email's are. It is encrypted
 *               under a working name and read back, and gets its
 *               number once its record is written: one that was never recorded
 *               keeps that name, which no backup takes, and is cleared away
 *               (clearStray())
 *   opening     a read-only copy, marked as from the internet and removed
 *               after half an hour, as a stored document's is. Only a kind of
 *               file the app opens in its own program
 *   programs    a program or a script (isProgramFile()) is named on its
 *               message and not kept at all, so it can't be opened or given
 *               out by any mistake; one that got here all the same is refused
 *   giving out  written where a file of a client's or an enquiry's goes, and
 *               held to what was taken in
 *
 * What the disk won't let go stays, named by nothing, and is cleared away the
 * next day. No fault passed on from here says a path.
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import { isProgramFile } from '@shared/domain/messages'
import { BackupCryptoError, decryptFile, hashFile, type ContentKeys } from '../backup/crypto'
import type { Db } from '../db/connection'
import { conflict, notFound, UserFacingError } from '../ipc/errors'
import { KEY_UNREADABLE, atRestKeys, isEncryptedAtRest, readableCopy, writeStored } from '../records/comms/at-rest'
import { NOT_STORED, opensDirectly, safeFileName, whyNotStored } from '../records/comms/documents'
import type { CommsPlatform } from '../records/comms/platform'
import { removeWithRetry, renameWithRetry } from '../system/atomic-write'

/** Where the held files are, and the data folder none is ever taken from. */
export interface HeldDeps {
  heldRoot: string
  dataRoot: string
}

/** A held file as its record has it. */
export interface HeldFile {
  id: number
  file_name: string
  size_bytes: number
  sha256: string
}

export const heldPath = (heldRoot: string, id: number): string => join(heldRoot, String(id))

/** The name a file has until its record is written: a document's working file's, which a backup passes over (backup/create.ts). */
const waitingName = (): string => `.new.${randomBytes(6).toString('hex')}.partial`

const missing = (fileName: string): UserFacingError => notFound(`“${fileName}” is missing from the app’s data folder. It may have been moved or deleted outside the app.`)

const damaged = (fileName: string): UserFacingError => conflict(`“${fileName}” couldn’t be read: the stored file has been changed or damaged outside the app.`)

export const NEVER_OPENED = 'This is a program or a script, so AETERNA CRM doesn’t keep it.'
export const NOT_OPENED_HERE = 'AETERNA CRM doesn’t open this kind of file from the review list. Attach the message to a client or an enquiry to have the file in its folder.'

/** The keys, which a held file is never written without. */
function keysOf(db: Db): ContentKeys {
  const keys = atRestKeys(db)
  if (!keys) throw new UserFacingError('unavailable', KEY_UNREADABLE)
  return keys
}

/** Removes a file if the disk lets it go. */
function letGo(path: string): boolean {
  try {
    removeWithRetry(path)
    return true
  } catch {
    return false
  }
}

/** A copy that failed, with the system's own code where it gave one: never its words, which can hold a path. */
const notCopied = (err: unknown): string => {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return `The file couldn’t be copied in${code ? ` (${code})` : ''}.`
}

/** A file encrypted into `.held` and not recorded yet. */
export interface TakenIn {
  fileName: string
  sizeBytes: number
  sha256: string
  /** Gives it its number. Run inside the change that writes its record, so that a record has its file. */
  place(id: number): void
  /** Removes it: for a message that wasn't recorded after all. */
  discard(): void
}

/** A file the app was given itself, as an email's are: its name and what is in it. It never lies plain on the disk. */
export interface GivenFile {
  name: string
  content: Buffer
}

/** Why a file isn't taken in, in words, or null. */
const whyNotTaken = (source: string | GivenFile, dataRoot: string): string | null =>
  typeof source === 'string' ? whyNotStored(source, dataRoot) : source.content.length > MAX_DOCUMENT_BYTES ? NOT_STORED.tooLarge : null
const nameOf = (source: string | GivenFile): string => safeFileName(typeof source === 'string' ? basename(source) : source.name).normalize('NFC')

/** Encrypts a file into `.held`, one at a path or one the app was given, or says why it can't be taken. */
export async function takeIn(db: Db, source: string | GivenFile, deps: HeldDeps): Promise<TakenIn | { skip: string }> {
  const keys = keysOf(db)
  const skip = whyNotTaken(source, deps.dataRoot)
  if (skip) return { skip }
  let path = join(deps.heldRoot, waitingName())
  let written: Awaited<ReturnType<typeof writeStored>>
  try {
    written = await writeStored(keys, typeof source === 'string' ? source : source.content, path, true)
  } catch (err) {
    return { skip: err instanceof UserFacingError ? err.message : notCopied(err) }
  }
  return {
    fileName: nameOf(source),
    sizeBytes: written.bytes,
    // An encrypted file always has the fingerprint of what was read.
    sha256: written.sha256 as string,
    place(id) {
      // A number can be used again after its message has gone; whatever the disk still had under it is replaced.
      const target = heldPath(deps.heldRoot, id)
      renameWithRetry(path, target)
      path = target
    },
    discard: () => void letGo(path)
  }
}

/** A program or a script: what is needed to name it on its message. It is read for its fingerprint and not kept. */
export async function nameProgram(source: string | GivenFile, deps: Pick<HeldDeps, 'dataRoot'>): Promise<Pick<TakenIn, 'fileName' | 'sizeBytes' | 'sha256'> | { skip: string }> {
  const skip = whyNotTaken(source, deps.dataRoot)
  if (skip) return { skip }
  try {
    const { sha256, bytes } = typeof source === 'string' ? await hashFile(source) : { sha256: createHash('sha256').update(source.content).digest('hex'), bytes: source.content.length }
    return { fileName: nameOf(source), sizeBytes: bytes, sha256 }
  } catch (err) {
    return { skip: notCopied(err) }
  }
}

/** Opens a read-only copy of a held file in its own program. */
export async function openHeldFile(db: Db, file: HeldFile, deps: Pick<HeldDeps, 'heldRoot'> & { platform: Pick<CommsPlatform, 'openPath'> }): Promise<void> {
  if (isProgramFile(file.file_name)) throw conflict(NEVER_OPENED)
  if (!opensDirectly(file.file_name)) throw conflict(NOT_OPENED_HERE)
  const path = heldPath(deps.heldRoot, file.id)
  if (!existsSync(path)) throw missing(file.file_name)
  keysOf(db)
  // None is ever kept plain, so one that is was put there by something else.
  if (!(await isEncryptedAtRest(path))) throw damaged(file.file_name)
  const problem = await deps.platform.openPath(await readableCopy(db, path, file.file_name))
  if (problem) throw new UserFacingError('unavailable', `“${file.file_name}” couldn’t be opened: ${problem}`)
}

/** Writes a held file out plain to `target`, which must not exist yet, and holds it to what was taken in. A failure leaves nothing there. */
export async function writeHeldTo(db: Db, file: HeldFile, target: string, deps: Pick<HeldDeps, 'heldRoot'>): Promise<void> {
  if (isProgramFile(file.file_name)) throw conflict(NEVER_OPENED)
  const path = heldPath(deps.heldRoot, file.id)
  if (!existsSync(path)) throw missing(file.file_name)
  const keys = keysOf(db)
  const out = await open(target, 'wx')
  try {
    try {
      const written = await decryptFile(keys, 'stored', path, async (plain) => {
        await out.write(plain)
      })
      if (written.sha256 !== file.sha256 || written.bytes !== file.size_bytes) throw damaged(file.file_name)
      await out.sync()
    } finally {
      await out.close()
    }
  } catch (err) {
    await unlink(target).catch(() => undefined)
    throw err instanceof BackupCryptoError ? damaged(file.file_name) : err
  }
}

/** Removes the held files with these numbers. One the disk won't let go is cleared away later. */
export function removeHeld(heldRoot: string, ids: readonly number[]): void {
  for (const id of ids) letGo(heldPath(heldRoot, id))
}

/** How old a file that was never recorded is before it is cleared away: no message is a day being taken in. */
const STRAY_AFTER_MS = 24 * 60 * 60_000

/** Clears away what is in `.held` and no record names: files of messages that have gone, and ones never recorded. Gives how many went. */
export function clearStray(heldRoot: string, recorded: (id: number) => boolean, nowMs: number): number {
  let names: string[]
  try {
    names = readdirSync(heldRoot)
  } catch {
    // No message has ever had a file.
    return 0
  }
  let cleared = 0
  for (const name of names) {
    const path = join(heldRoot, name)
    // A file that has a number was given it as its record was written, or will have it any moment: only a day-old one is judged.
    if (/^\d+$/.test(name) ? recorded(Number(name)) : !name.endsWith('.partial')) continue
    try {
      if (nowMs - statSync(path).mtimeMs < STRAY_AFTER_MS) continue
    } catch {
      continue
    }
    if (letGo(path)) cleared++
  }
  return cleared
}
