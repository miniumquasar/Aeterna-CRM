/**
 * The files domain's side of emails (block 11D, 08 §7.4; docs/04_TRD.md
 * §9.19, §9.22): reading a client's files to go with one, showing them for a
 * person to drag into the mail app, and keeping a copy of what was sent.
 * Owned by the files domain, which hands it to the email service at start-up
 * (src/main/email/files.ts).
 *
 * A file is named by its record and has to be the client's the email is for:
 * a file of another client's never goes to this one, whatever a screen asks.
 * A sealed file goes from the encrypted store, and never lies plain on this
 * PC's disk on the way. What was found changed since its record was written
 * is sent as it is now, as it would be from the folder.
 */
import { lstat, open, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'
import type { EmailFiles } from '../email/files'
import { UserFacingError, conflict, invalid, notFound } from '../ipc/errors'
import { readDocument, showDocumentInFolder } from '../records/comms/documents'
import { addFiles, type AddDeps } from './add'
import { makeFirstFolder } from './folders'
import { REACH_LIMIT_MS, within } from './location'
import { fileFor, goneWords, pathOf, type FileOfClient, type OpenDeps } from './open'

export interface EmailFilesDeps extends OpenDeps {
  /** The place, or null where none has been chosen; refused in words when it can't be reached. */
  placeOrNone(): Promise<AddDeps | null>
}

/** Where a copy of an email that was sent is kept, as those read from a mailbox are (src/main/messages/filing.ts). */
const SUB_FOLDER = 'Correspondence'

const inMb = (bytes: number): string => `${(bytes / (1024 * 1024)).toLocaleString('en-GB', { maximumFractionDigits: 1 })} MB`

/** The client's own files with these numbers, in their order. */
function filesOf(db: Db, actor: Actor, clientId: number, ids: readonly number[]): FileOfClient[] {
  return ids.map((id) => {
    const file = fileFor(db, actor, id)
    if (file.client_id !== clientId) throw conflict(`${file.file_name} belongs to another client, so it isn’t sent with this email.`, 'files')
    if (file.state === 'missing') throw notFound(goneWords(file.file_name))
    return file
  })
}

const tooMuch = (bytes: number, most: number): UserFacingError =>
  invalid(`The files come to ${inMb(bytes)} together, and an email from here takes at most ${inMb(most)}. Send fewer, or share the folder another way. A manager or a partner changes the limit in Settings → Email.`, 'files')

export const emailFilesOf = (deps: (db: Db) => EmailFilesDeps): EmailFiles => ({
  async read(db, actor, clientId, ids, mostBytes) {
    const files = filesOf(db, actor, clientId, ids)
    const { place, documents } = deps(db)
    // As the records have them first, so that nothing large is read for nothing; then as they are.
    const recorded = files.reduce((n, file) => n + file.size_bytes, 0)
    if (recorded > mostBytes) throw tooMuch(recorded, mostBytes)
    const read: Array<{ id: number; name: string; content: Buffer }> = []
    let bytes = 0
    for (const file of files) {
      let content: Buffer
      if (file.state === 'sealed') content = await readDocument(db, actor, file.document_id as number, documents())
      else {
        const { limitMs = REACH_LIMIT_MS, ...rest } = await place()
        const path = await pathOf(db, file, { ...rest, limitMs })
        const { size } = await within(limitMs, () => lstat(path))
        if (bytes + size > mostBytes) throw tooMuch(bytes + size, mostBytes)
        content = await within(60_000 + size / 1_000, () => readFile(path)).catch(() => {
          throw new UserFacingError('unavailable', `${file.file_name} couldn’t be read, so nothing was sent. It may be open in another program.`, 'files')
        })
      }
      bytes += content.length
      if (bytes > mostBytes) throw tooMuch(bytes, mostBytes)
      read.push({ id: file.id, name: file.file_name, content })
    }
    return read
  },

  async show(db, actor, clientId, ids) {
    const files = filesOf(db, actor, clientId, ids)
    const { place, documents, platform } = deps(db)
    const shown = new Set<string>()
    for (const file of files) {
      if (file.state === 'sealed') {
        await showDocumentInFolder(db, actor, { id: file.document_id }, documents())
        continue
      }
      const path = await pathOf(db, file, await place())
      // One window for a folder, however many of its files go.
      if (shown.has(dirname(path))) continue
      shown.add(dirname(path))
      await platform.showInFolder(path)
    }
    return files.map((file) => ({ id: file.id, name: file.file_name, sizeBytes: file.size_bytes }))
  },

  async keepCopy(db, actor, clientId, copy, now) {
    try {
      const place = await deps(db).placeOrNone()
      if (!place) return null
      await makeFirstFolder(db, clientId, place, now)
      const written = {
        fileName: copy.name,
        sizeBytes: copy.content.length,
        async writeTo(target: string): Promise<void> {
          const file = await open(target, 'wx')
          try {
            await file.writeFile(copy.content)
          } finally {
            await file.close()
          }
        },
        recorded: () => undefined
      }
      const { added, skipped } = await addFiles(db, actor, { clientId, subFolder: SUB_FOLDER }, [written], 'email', place, now)
      const [there] = added
      return there ? { id: there.id, name: there.fileName, sizeBytes: there.sizeBytes } : { reason: skipped[0]?.reason ?? 'The file couldn’t be recorded.' }
    } catch (err) {
      return { reason: err instanceof UserFacingError ? err.message : 'The client’s folder couldn’t be written to.' }
    }
  }
})
