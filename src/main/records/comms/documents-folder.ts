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
 *   - Each record that changes is audited with its old and new place.
 *   - A file that can't be found anywhere is left recorded as it was and
 *     counted, so the log says how many are missing.
 *
 * Safe to run at every start: nothing is done twice. Owned by the comms domain.
 */
import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { SYSTEM_ACTOR, recordChange } from '../../access/audit'
import type { Db } from '../../db/connection'
import { absolutePath, destinationFor, isInside } from './documents'

export interface DocumentsBroughtIn {
  /** Records whose file is where it says. */
  present: number
  /** Records whose file was copied in from an earlier folder by this run. */
  copied: number
  /** Records whose file is nowhere to be found. */
  missing: number
}

const sizeOf = (p: string): number | null => {
  try {
    return statSync(p).size
  } catch {
    return null
  }
}
const digest = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex')
const sameFile = (a: string, b: string): boolean => sizeOf(a) === sizeOf(b) && digest(a) === digest(b)

export function bringDocumentsIn(db: Db, docsDir: string, earlierDataDirs: readonly string[], now: Date = new Date()): DocumentsBroughtIn {
  const out: DocumentsBroughtIn = { present: 0, copied: 0, missing: 0 }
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
    let dest = { absolute: target, relPath: doc.rel_path, fileName: doc.file_name }
    if (existsSync(dest.absolute) && !sameFile(source, dest.absolute)) dest = destinationFor(docsDir, folder, doc.file_name)
    if (!existsSync(dest.absolute)) {
      mkdirSync(dirname(dest.absolute), { recursive: true })
      copyFileSync(source, dest.absolute, constants.COPYFILE_EXCL)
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
