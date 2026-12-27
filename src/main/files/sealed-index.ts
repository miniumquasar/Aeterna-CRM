/**
 * The stored documents in the index (block 11B; 08 §5.5; docs/04_TRD.md
 * §9.19, "The store in the index"). Owned by the files domain.
 *
 * A stored document is a sealed file of its client's: it is listed with the
 * client's files, takes tags, and can be unsealed. Sealing a file makes the
 * document and the file's record one change (seal.ts). But documents come
 * into the store other ways too: through a client's Documents tab, before
 * client folders were switched on and after; and a receipt the app makes
 * itself. And the documents store tells nobody when a document is added,
 * renamed or given another note. So reconcileSealed() brings the index into
 * line with the store, each time a client's files are listed and each time
 * the client folders are scanned:
 *
 *   - a document with no record is given one: sealed, at the top of its
 *     client's folder, with the document's name, size and note, and added by
 *     whoever stored it, when they stored it. It is marked as made by the app
 *     where its audit entry says so (the documents store's GENERATED_ACTION),
 *     and as added in the app otherwise
 *   - a sealed record whose document has since been given another name or
 *     another note takes the document's
 *
 * Nothing else is changed and nothing is removed: a document that was
 * deleted took its record with it (the table's own rule). Nothing is read
 * from a disk, and nothing leaves the store: a document stored before the
 * switch stays sealed until a manager or a partner unseals it. The records
 * are the app's own bookkeeping, by nobody, and are not on a client's
 * history: the document's own entry is.
 *
 * Two questions find what there is to do. Asked of one client, each starts
 * from that client's documents by their index (sealedQuestions()), so what a
 * list costs grows with the client's documents and not with the practice's.
 */
import type { ClientFileSource } from '@shared/domain/files'
import { SYSTEM_ACTOR } from '../access/audit'
import type { Db } from '../db/connection'
import { GENERATED_ACTION } from '../records/comms/documents'
import { ensureFolderRow } from './folders'
import { fileIndex, IndexRefusal } from './index-store'

/** What a reconciliation did. */
export interface SealedReconciled {
  /** Stored documents given a record. */
  added: number
  /** Sealed records that took their document's new name or note. */
  followed: number
  /** Documents and records left as they were, because the index can't hold the name. */
  refused: number
}

/** A stored document that no record names. */
interface Unlisted {
  id: number
  client_id: number
  file_name: string
  size_bytes: number
  note: string | null
  added_by: number | null
  created_at: string
}

/**
 * The two questions: which stored documents no record names, and which
 * sealed records have another name or note than their document. Of one
 * client's documents, with that client as each one's only value, or of every
 * client's, with none. A question of one client is never written as one of
 * all with a client let through: that reads both tables whole.
 */
export function sealedQuestions(oneClient: boolean): { unlisted: string; renamed: string } {
  const theirs = oneClient ? 'd.client_id = ? AND ' : ''
  return {
    unlisted: `SELECT d.id, d.client_id, d.file_name, d.size_bytes, d.note, d.added_by, d.created_at FROM documents d
       WHERE ${theirs}NOT EXISTS (SELECT 1 FROM client_files f WHERE f.document_id = d.id) ORDER BY d.id`,
    renamed: `SELECT f.id, f.folder_id, d.file_name, d.note FROM documents d JOIN client_files f ON f.document_id = d.id
       WHERE ${theirs}f.state = 'sealed' AND (f.file_name <> d.file_name OR f.note IS NOT d.note) ORDER BY f.id`
  }
}

/**
 * Gives every stored document a sealed record, and every sealed record its
 * document's name and note: for one client, or for all with none named. One
 * change, and none at all where the index already agrees with the store.
 * `touched` is given the folders whose records were written, for a caller
 * that tells open screens whose files changed.
 */
export function reconcileSealed(db: Db, clientId: number | null = null, now: Date = new Date(), touched?: Set<number>): SealedReconciled {
  const ask = sealedQuestions(clientId !== null)
  const of = clientId === null ? [] : [clientId]
  const unlisted = db.prepare(ask.unlisted).all(...of) as Unlisted[]
  const renamed = db.prepare(ask.renamed).all(...of) as Array<{ id: number; folder_id: number; file_name: string; note: string | null }>
  const done: SealedReconciled = { added: 0, followed: 0, refused: 0 }
  if (unlisted.length === 0 && renamed.length === 0) return done

  const index = fileIndex(db)
  // The newest entry that says a document of this id was stored: an id can be given again once its document is deleted.
  const storedAs = db.prepare("SELECT action FROM audit_log WHERE entity = 'document' AND entity_id = ? AND action IN ('documents.add', ?) ORDER BY id DESC LIMIT 1").pluck()
  const sourceOf = (documentId: number): ClientFileSource => (storedAs.get(String(documentId), GENERATED_ACTION) === GENERATED_ACTION ? 'generated' : 'app')
  /** One record's change, in a folder; a name the index can't hold leaves that record as it was, and the rest go on. */
  const each = (folderId: number, change: () => void, counted: 'added' | 'followed'): void => {
    try {
      change()
      done[counted]++
      touched?.add(folderId)
    } catch (err) {
      if (!(err instanceof IndexRefusal)) throw err
      done.refused++
    }
  }
  db.transaction(() => {
    for (const doc of unlisted) {
      const folder = ensureFolderRow(db, doc.client_id, SYSTEM_ACTOR, now)
      const stored = { documentId: doc.id, fileName: doc.file_name, size: doc.size_bytes, sha256: null, note: doc.note, addedBy: doc.added_by, addedAt: doc.created_at }
      each(folder.id, () => void index.insertSealed(folder.id, stored, sourceOf(doc.id), now), 'added')
    }
    for (const row of renamed) each(row.folder_id, () => void index.followDocument(row.id, row.file_name, row.note, now), 'followed')
  })()
  return done
}
