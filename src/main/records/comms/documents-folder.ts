/**
 * Documents left in an earlier build's data folder (before the app was
 * renamed, say) are brought into this build's documents folder, so they
 * open again — the app only opens files inside its own documents folder.
 *
 *   - A record whose file is already where it says is left alone.
 *   - A missing file is looked for under each earlier folder by the same
 *     relative path, then by its name in the client's folder. Files are
 *     copied, never moved; nothing already in the documents folder is
 *     overwritten. A different file already using the name gets a numbered
 *     name, and the record is pointed at it.
 *   - Each copy is stored encrypted at rest, as documents.ts stores a new
 *     one (GAP-SC-15, OD-13, P2.49a): encrypted under a working name beside
 *     its place, read back and checked against the earlier file, made
 *     durable, then renamed into place. A file the earlier build had already
 *     encrypted is copied as it is once it reads back under this database's
 *     key. A copy that can't be encrypted, or no key, leaves the document out
 *     (recorded as it was, listed with the reason) rather than stored plain;
 *     it is tried again at the next start.
 *   - Each record that changes is audited with its old and new place.
 *   - A file that can't be found anywhere is left recorded as it was and
 *     counted, so the log says how many are missing.
 *
 * Safe to run at every start: nothing is done twice. Owned by the comms domain.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { SYSTEM_ACTOR, recordChange } from '../../access/audit'
import { decryptFile, encryptFile, hashFile, isStoredDocument, type ContentKeys } from '../../backup/crypto'
import type { Db } from '../../db/connection'
import { removeWithRetry, renameWithRetry } from '../../system/atomic-write'
import { absolutePath, destinationFor, isInside } from './documents'

export interface DocumentsBroughtIn {
  /** Records whose file is where it says. */
  present: number
  /** Records whose file was copied in from an earlier folder by this run. */
  copied: number
  /** Records whose file is nowhere to be found. */
  missing: number
  /** Records whose earlier file was found but couldn't be stored encrypted; left out, tried again at the next start. */
  failed: { id: number; fileName: string; reason: string }[]
}

const NO_KEY = 'the database key can’t be read just now, so it can’t be stored encrypted'

/** A name beside `target` for the file while it is written; renamed into place once complete. */
const workingName = (target: string): string => join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.partial`)

/**
 * Writes the earlier file, encrypted at rest, to `working`: checked by reading
 * it back, and made durable. An earlier file already encrypted is copied as
 * it is, once it reads back under these keys.
 */
async function writeEncrypted(keys: ContentKeys, source: string, working: string): Promise<void> {
  if (await isStoredDocument(source)) {
    try {
      await decryptFile(keys, 'stored', source, null)
    } catch {
      throw new Error('the earlier file is encrypted under a different database key, or is damaged')
    }
    const src = await open(source, 'r')
    const out = await open(working, 'wx', 0o600)
    try {
      for await (const chunk of src.createReadStream({ autoClose: false })) await out.write(chunk as Buffer)
      await out.datasync()
    } finally {
      await out.close()
      await src.close()
    }
    await decryptFile(keys, 'stored', working, null)
    return
  }
  const before = await hashFile(source)
  const written = await encryptFile(keys, 'stored', source, working)
  const check = await decryptFile(keys, 'stored', working, null)
  if (written.sha256 !== before.sha256 || check.sha256 !== before.sha256 || check.bytes !== before.bytes) {
    throw new Error('the earlier file changed while it was being copied, or the encrypted copy didn’t read back the same')
  }
  const fh = await open(working, 'r+')
  try {
    await fh.datasync()
  } finally {
    await fh.close()
  }
}

/**
 * Brings each missing document in from the earlier folders, stored encrypted
 * under `keys` (from the database key); null when the key can't be read, so
 * nothing is copied and each found file is listed as left out.
 */
export async function bringDocumentsIn(db: Db, docsDir: string, earlierDataDirs: readonly string[], keys: ContentKeys | null, now: Date = new Date()): Promise<DocumentsBroughtIn> {
  const out: DocumentsBroughtIn = { present: 0, copied: 0, missing: 0, failed: [] }
  const earlierDocs = earlierDataDirs.filter((d) => !!d).map((d) => join(d, 'documents')).filter((d) => !isInside(docsDir, d) && d !== docsDir)
  const rows = db.prepare('SELECT d.id, d.client_id, d.file_name, d.rel_path, d.size_bytes, c.name AS client_name FROM documents d JOIN clients c ON c.id = d.client_id ORDER BY d.id').all() as Array<{
    id: number
    client_id: number
    file_name: string
    rel_path: string
    size_bytes: number
    client_name: string
  }>
  const relink = db.prepare("UPDATE documents SET rel_path = ?, file_name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
  for (const doc of rows) {
    const target = absolutePath(docsDir, doc.rel_path)
    if (existsSync(target)) {
      out.present += 1
      continue
    }
    const folder = doc.rel_path.includes('/') ? doc.rel_path.slice(0, doc.rel_path.lastIndexOf('/')) : dirname(doc.rel_path)
    // The same relative path under an earlier folder, or the file's name in the client's folder there.
    const candidates = earlierDocs.flatMap((root) => [absolutePath(root, doc.rel_path), join(root, folder, basename(doc.file_name))])
    const source = candidates.find((p) => earlierDocs.some((root) => isInside(root, p)) && existsSync(p) && statSync(p).isFile())
    if (!source) {
      out.missing += 1
      continue
    }
    if (!keys) {
      out.failed.push({ id: doc.id, fileName: doc.file_name, reason: NO_KEY })
      continue
    }
    let dest = { absolute: target, relPath: doc.rel_path, fileName: doc.file_name }
    const working = workingName(target)
    try {
      mkdirSync(dirname(target), { recursive: true })
      await writeEncrypted(keys, source, working)
      // Never on top of a file that has appeared meanwhile: that one keeps its name.
      if (existsSync(dest.absolute)) dest = destinationFor(docsDir, folder, basename(dest.absolute))
      renameWithRetry(working, dest.absolute)
    } catch (err) {
      try {
        removeWithRetry(working)
      } catch {
        /* never written */
      }
      out.failed.push({ id: doc.id, fileName: doc.file_name, reason: err instanceof Error ? err.message : String(err) })
      continue
    }
    db.transaction(() => {
      relink.run(dest.relPath, dest.fileName, doc.id)
      recordChange(
        db,
        SYSTEM_ACTOR,
        { action: 'documents.broughtIn', entity: 'document', entityId: doc.id, clientId: doc.client_id, summary: `Brought the document “${doc.file_name}” for ${doc.client_name} into the documents folder from ${source}`, before: { rel_path: doc.rel_path, source }, after: { rel_path: dest.relPath } },
        now
      )
    })()
    out.copied += 1
  }
  return out
}
