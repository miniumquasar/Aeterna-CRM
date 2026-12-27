/**
 * The index's rows (block 11B; 08 §5.2; 05_Schema §6.7.5). Owned by the
 * files domain.
 *
 * One module writes `client_files`, so every rule about a file's record is in
 * one place, as records/comms/documents.ts is for stored documents. What a
 * row may hold is the table's own CHECKs; what is here is how a record moves
 * between its states:
 *
 *   (none)  --insertFound, insertAdded--> present
 *   present --markMissing--> missing --markBack--> present
 *   present --markSeen, markChanged, markMoved, setFingerprint--> present
 *   present, missing --setNote--> as it was
 *   missing --forget--> (none)
 *
 * A sealed row is its stored document's (P11.44). Nothing here changes one
 * but followDocument(), which keeps its name and its note the same as that
 * document's. Nothing a scan writes deletes a row: a file that has gone
 * keeps its record, its tags and who added it, until a person forgets it
 * (forget(), for a missing file only).
 *
 * Every write sets `updated_at`. A write that changes what the record says of
 * the file also says who made it (`by`: nobody, for a scan); a sighting and a
 * fingerprint only record what was read, and leave `updated_by` as it was.
 *
 * The operating system's ID is kept as last read. Where a read gave none, the
 * one on record stays: it is only ever a short cut to a file, taken with the
 * file's size and time (match.ts), so an old one can only fail to match.
 *
 * Nothing here is audited: what a scan finds on the disk is an observation,
 * not a person's change (OD-147). What a person does to a file through the
 * app is audited by the action that does it (P11.35 onward).
 */
import type { ClientFileSource, ClientFileState } from '@shared/domain/files'
import type { Db } from '../db/connection'
import type { ClientFilesRow } from '../db/schema.generated'
import { nowIso } from '../db/sql'

/** A file's record, as the scan and the matching use it. */
export interface IndexedFile {
  id: number
  folderId: number
  /** Inside its folder: `/` between parts, each part in NFC. */
  relPath: string
  /** In bytes. */
  size: number
  /** The file's own modified time when last seen (an instant), or null where no instant could hold it. */
  modifiedAt: string | null
  /** '<device>:<file number>' as last read, or null. */
  fileId: string | null
  /** The content's fingerprint; null until it has been read, and for a file too large to read. */
  sha256: string | null
  state: ClientFileState
  missingSince: string | null
  lastSeenAt: string | null
}

/** Where a file is: its client's folder, and its place inside it. */
export interface FilePlace {
  folderId: number
  relPath: string
}

/** What a look at the file itself gave. */
export interface FileFacts {
  size: number
  modifiedAt: string | null
  fileId: string | null
}

/** Why the index refused a place. */
export type IndexRefusalReason = 'place_taken' | 'not_indexable'

const REFUSALS: Record<IndexRefusalReason, string> = {
  place_taken: 'Another file’s record already has that place in the folder.',
  not_indexable: 'The file’s name or place can’t be kept in the index.'
}

/** A place the index can't give a record. Names no file: the scan records the words as they are. */
export class IndexRefusal extends Error {
  constructor(readonly reason: IndexRefusalReason) {
    super(REFUSALS[reason])
    this.name = 'IndexRefusal'
  }
}

type Kept = Pick<ClientFilesRow, 'id' | 'folder_id' | 'rel_path' | 'size_bytes' | 'modified_at' | 'os_file_id' | 'sha256' | 'state' | 'missing_since' | 'last_seen_at'>

const KEPT = 'id, folder_id, rel_path, size_bytes, modified_at, os_file_id, sha256, state, missing_since, last_seen_at'

function fromRow(row: Kept): IndexedFile {
  return {
    id: row.id,
    folderId: row.folder_id,
    relPath: row.rel_path,
    size: row.size_bytes,
    modifiedAt: row.modified_at,
    fileId: row.os_file_id,
    sha256: row.sha256,
    // The table's CHECK holds the column to these three.
    state: row.state as ClientFileState,
    missingSince: row.missing_since,
    lastSeenAt: row.last_seen_at
  }
}

/** The last part of a place: the file's own name. */
export const fileNameOf = (relPath: string): string => relPath.slice(relPath.lastIndexOf('/') + 1)

/** Runs a write that names a place, and says in plain words why the table refused it. */
function placing<T>(write: () => T): T {
  try {
    return write()
  } catch (err) {
    // The database's own errors are objects that carry its code.
    const code = (err as { code?: unknown }).code
    if (code === 'SQLITE_CONSTRAINT_UNIQUE') throw new IndexRefusal('place_taken')
    if (code === 'SQLITE_CONSTRAINT_CHECK') throw new IndexRefusal('not_indexable')
    throw err
  }
}

/** The index, read and written. Each write answers whether a row took it. */
export interface FileIndex {
  /** The present files of one folder, in the order of their places. */
  presentIn(folderId: number): IndexedFile[]
  /** Every missing file, in every folder. */
  missingRows(): IndexedFile[]
  /** The present and missing files, in any folder, last read with this operating-system ID. */
  byFileId(fileId: string): IndexedFile[]
  /** Records a file a scan found, with its fingerprint when one was read. Gives the new record's id. */
  insertFound(place: FilePlace, facts: FileFacts, sha256: string | null, now: Date): number
  /** Found again where it was, and as it was. */
  markSeen(id: number, fileId: string | null, now: Date): boolean
  /** Found where it was with another size or time: its fingerprint is cleared, to be read again. */
  markChanged(id: number, facts: FileFacts, now: Date): boolean
  /** Found at another place: renamed, moved to another sub-folder, or to another client's folder. */
  markMoved(id: number, place: FilePlace, facts: FileFacts, now: Date): boolean
  /** Not found. The time it was first not found is kept. */
  markMissing(id: number, now: Date): boolean
  /** A missing file found again, at the place it is in now. */
  markBack(id: number, place: FilePlace, facts: FileFacts, now: Date): boolean
  /** The fingerprint of a present file's content, once read. */
  setFingerprint(id: number, sha256: string, now: Date): boolean
  /**
   * Records a file the app has just put in a folder, with where it came from
   * (`app` for one a person added) and, as who added it, the person the
   * index is opened for. Gives the new record's id.
   */
  insertAdded(place: FilePlace, facts: FileFacts, sha256: string | null, source: ClientFileSource, now: Date): number
  /** A present or a missing file's note; null for none. */
  setNote(id: number, note: string | null, now: Date): boolean
  /** A sealed file's name and note, as its stored document now has them. */
  followDocument(id: number, fileName: string, note: string | null, now: Date): boolean
  /** Removes a missing file's record, and with it the tags it carried. The one way a record is deleted. */
  forget(id: number): boolean
}

/**
 * Opens the index on a connection. `by` is who the changes are by: a person's
 * id when the app acts for one, nobody when a scan records what it found.
 */
export function fileIndex(db: Db, by: number | null = null): FileIndex {
  const select = {
    present: db.prepare(`SELECT ${KEPT} FROM client_files WHERE folder_id = ? AND state = 'present' ORDER BY rel_path`),
    missing: db.prepare(`SELECT ${KEPT} FROM client_files WHERE state = 'missing' ORDER BY id`),
    byFileId: db.prepare(`SELECT ${KEPT} FROM client_files WHERE os_file_id = ? AND state IN ('present', 'missing') ORDER BY id`)
  }
  const write = {
    insert: db.prepare(
      `INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, modified_at, os_file_id, sha256, state, source, added_by, last_seen_at, created_at, updated_at, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'present', ?, ?, ?, ?, ?, ?, ?)`
    ),
    seen: db.prepare("UPDATE client_files SET os_file_id = COALESCE(?, os_file_id), last_seen_at = ?, updated_at = ? WHERE id = ? AND state = 'present'"),
    changed: db.prepare(
      "UPDATE client_files SET size_bytes = ?, modified_at = ?, os_file_id = COALESCE(?, os_file_id), sha256 = NULL, last_seen_at = ?, updated_at = ?, updated_by = ? WHERE id = ? AND state = 'present'"
    ),
    moved: db.prepare(
      `UPDATE client_files SET folder_id = ?, rel_path = ?, file_name = ?, size_bytes = ?, modified_at = ?, os_file_id = COALESCE(?, os_file_id), last_seen_at = ?, updated_at = ?, updated_by = ?
       WHERE id = ? AND state = 'present'`
    ),
    missing: db.prepare("UPDATE client_files SET state = 'missing', missing_since = ?, updated_at = ?, updated_by = ? WHERE id = ? AND state = 'present'"),
    back: db.prepare(
      `UPDATE client_files SET state = 'present', missing_since = NULL, folder_id = ?, rel_path = ?, file_name = ?, size_bytes = ?, modified_at = ?, os_file_id = COALESCE(?, os_file_id),
         last_seen_at = ?, updated_at = ?, updated_by = ?
       WHERE id = ? AND state = 'missing'`
    ),
    fingerprint: db.prepare("UPDATE client_files SET sha256 = ?, updated_at = ? WHERE id = ? AND state = 'present'"),
    note: db.prepare("UPDATE client_files SET note = ?, updated_at = ?, updated_by = ? WHERE id = ? AND state IN ('present', 'missing')"),
    // The place keeps its folders and takes the new name: every value on the right is the row's as it was.
    follow: db.prepare(
      `UPDATE client_files SET file_name = ?, rel_path = substr(rel_path, 1, length(rel_path) - length(file_name)) || ?, note = ?, updated_at = ?, updated_by = ?
       WHERE id = ? AND state = 'sealed'`
    ),
    forget: db.prepare("DELETE FROM client_files WHERE id = ? AND state = 'missing'")
  }
  const rows = (found: unknown[]): IndexedFile[] => (found as Kept[]).map(fromRow)
  const took = (result: { changes: number }): boolean => result.changes > 0
  /** A new present record: found by a scan (`folder`, added by nobody) or put there by the app. */
  const insert = (place: FilePlace, facts: FileFacts, sha256: string | null, source: ClientFileSource, addedBy: number | null, now: Date): number => {
    const at = nowIso(now)
    const result = placing(() => write.insert.run(place.folderId, place.relPath, fileNameOf(place.relPath), facts.size, facts.modifiedAt, facts.fileId, sha256, source, addedBy, at, at, at, by, by))
    return Number(result.lastInsertRowid)
  }

  return {
    presentIn: (folderId) => rows(select.present.all(folderId)),
    missingRows: () => rows(select.missing.all()),
    byFileId: (fileId) => rows(select.byFileId.all(fileId)),
    insertFound: (place, facts, sha256, now) => insert(place, facts, sha256, 'folder', null, now),
    insertAdded: (place, facts, sha256, source, now) => insert(place, facts, sha256, source, by, now),
    markSeen(id, fileId, now) {
      const at = nowIso(now)
      return took(write.seen.run(fileId, at, at, id))
    },
    markChanged(id, facts, now) {
      const at = nowIso(now)
      return took(write.changed.run(facts.size, facts.modifiedAt, facts.fileId, at, at, by, id))
    },
    markMoved(id, place, facts, now) {
      const at = nowIso(now)
      return took(placing(() => write.moved.run(place.folderId, place.relPath, fileNameOf(place.relPath), facts.size, facts.modifiedAt, facts.fileId, at, at, by, id)))
    },
    markMissing(id, now) {
      const at = nowIso(now)
      return took(write.missing.run(at, at, by, id))
    },
    markBack(id, place, facts, now) {
      const at = nowIso(now)
      return took(placing(() => write.back.run(place.folderId, place.relPath, fileNameOf(place.relPath), facts.size, facts.modifiedAt, facts.fileId, at, at, by, id)))
    },
    setFingerprint(id, sha256, now) {
      return took(write.fingerprint.run(sha256, nowIso(now), id))
    },
    setNote(id, note, now) {
      return took(write.note.run(note, nowIso(now), by, id))
    },
    followDocument(id, fileName, note, now) {
      return took(placing(() => write.follow.run(fileName, fileName, note, nowIso(now), by, id)))
    },
    forget(id) {
      return took(write.forget.run(id))
    }
  }
}
