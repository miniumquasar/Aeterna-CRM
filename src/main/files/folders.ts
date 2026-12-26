/**
 * Each client's folder in the client-folders place, as the database records
 * it (block 11B; 08 §5.1; docs/05_Schema.md §6.7.4). Owned by the files
 * domain.
 *
 * The record comes first. A client's row in `file_folders` is made in the
 * database, inside the change that makes the client where there is one
 * (P11.19), with `made_at` empty: nothing here touches the disk, so a drive
 * that is unplugged or a share that is off never undoes a new client. The
 * folder itself is made later, when the place can be reached (P11.18).
 *
 * The name is the client's code and name ('CL0042 Harbour Bakery Ltd',
 * clientFolderName()), and it is the row's from then on: a client's later
 * change of name never renames its folder, and a folder a person renamed is
 * still found by the code it starts with. Two folders never share a name,
 * whatever the case of its letters. Where a second client's name would give
 * a name already taken (two codes that differ only by a character a folder's
 * name can't hold, say), the later one says its code again at the end, and
 * counts after that; the client's name is shortened to make room, never the
 * end, so the two stay apart at any length.
 *
 * Each record made is audited, with the client and the folder's name and
 * never a path.
 */
import type { Actor } from '@shared/domain/roles'
import { recordChange, SYSTEM_ACTOR, type SystemActor } from '../access/audit'
import type { Db } from '../db/connection'
import type { FileFoldersRow } from '../db/schema.generated'
import { nowIso } from '../db/sql'
import { notFound } from '../ipc/errors'
import { clientFolderName, foldName, MAX_FOLDER_NAME } from './names'

/** A client's folder, as the files domain passes it about. */
export interface ClientFolder {
  id: number
  clientId: number
  /** The folder's own name in the place: one part of a path. */
  folderName: string
  /** When the app made the folder, or adopted one already there (an instant); null until then. */
  madeAt: string | null
  /** When the folders were last looked through and this one was there. */
  seenAt: string | null
  /** When a folder that had been made was first not found. */
  missingSince: string | null
}

type Who = Actor | SystemActor | null

const COLUMNS = 'id, kind, client_id, folder_name, made_at, seen_at, missing_since, created_at, updated_at, created_by, updated_by'

function fromRow(row: FileFoldersRow): ClientFolder {
  return { id: row.id, clientId: Number(row.client_id), folderName: row.folder_name, madeAt: row.made_at, seenAt: row.seen_at, missingSince: row.missing_since }
}

const personId = (who: Who): number | null => (who && 'id' in who ? who.id : null)

/** The client's folder record, or null when it has none yet. */
export function folderOfClient(db: Db, clientId: number): ClientFolder | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM file_folders WHERE kind = 'client' AND client_id = ?`).get(clientId) as FileFoldersRow | undefined
  return row ? fromRow(row) : null
}

/** Every client folder's name, as names are compared, for telling whether a new one is free. */
function takenNames(db: Db): Set<string> {
  const names = db.prepare("SELECT folder_name FROM file_folders WHERE kind = 'client'").pluck().all() as string[]
  return new Set(names.map(foldName))
}

/** How many names are tried after the plain one before giving up; far more than clients can ever share one. */
const MOST_TRIES = 10_000

/** The most of a name its end may take. A code longer than a person may type is not said again: a count stands in. */
const LONGEST_END = MAX_FOLDER_NAME / 2

/** The name with the end after it, shortened to make room: the start gives way, never the end. */
function withEnd(plain: string, end: string): string {
  const room = MAX_FOLDER_NAME - Array.from(end).length - 1
  const start = Array.from(plain).slice(0, room).join('').replace(/[. ]+$/, '')
  return `${start} ${end}`
}

/**
 * A name for the client's folder that no other client folder has: the plain
 * 'CODE Name' when it is free, else that with the code again at the end
 * ('AB_1 Smith (AB_1)'), then with a count ('AB_1 Smith (AB_1 2)').
 */
function freeName(code: string, name: string, taken: ReadonlySet<string>): string {
  const plain = clientFolderName(code, name)
  if (!taken.has(foldName(plain))) return plain
  const again = clientFolderName('', `(${code})`)
  const sayCode = Array.from(again).length <= LONGEST_END
  for (let n = 1; n <= MOST_TRIES; n++) {
    const end = !sayCode ? `(${n + 1})` : n === 1 ? again : clientFolderName('', `(${code} ${n})`)
    const candidate = withEnd(plain, end)
    if (!taken.has(foldName(candidate))) return candidate
  }
  throw new Error('No free name was found for a client folder.')
}

/** Makes the record, and audits it. `taken` gains the new name. */
function makeRow(db: Db, client: { id: number; code: string; name: string }, who: Who, now: Date, taken: Set<string>): ClientFolder {
  const folderName = freeName(client.code, client.name, taken)
  const at = nowIso(now)
  const by = personId(who)
  const id = Number(
    db.prepare("INSERT INTO file_folders (kind, client_id, folder_name, created_at, updated_at, created_by, updated_by) VALUES ('client', ?, ?, ?, ?, ?, ?)").run(client.id, folderName, at, at, by, by)
      .lastInsertRowid
  )
  taken.add(foldName(folderName))
  recordChange(db, who, { action: 'files.folder.record', entity: 'file_folder', entityId: id, clientId: client.id, summary: `Named the client’s folder ${folderName}`, after: { folderName } }, now)
  return { id, clientId: client.id, folderName, madeAt: null, seenAt: null, missingSince: null }
}

/**
 * The client's folder record, made now if there is none. Nothing touches the
 * disk: the record starts with `made_at` empty. Runs inside the caller's
 * transaction where there is one, so a new client and its folder record are
 * made together or not at all.
 */
export function ensureFolderRow(db: Db, clientId: number, who: Who, now: Date = new Date()): ClientFolder {
  const run = (): ClientFolder => {
    const existing = folderOfClient(db, clientId)
    if (existing) return existing
    const client = db.prepare('SELECT id, code, name FROM clients WHERE id = ?').get(clientId) as { id: number; code: string; name: string } | undefined
    if (!client) throw notFound('That client no longer exists.')
    return makeRow(db, client, who, now, takenNames(db))
  }
  return db.inTransaction ? run() : db.transaction(run)()
}

/**
 * Makes a folder record for every client that has none, whatever its status:
 * a former client's files are the practice's to keep too. Gives how many
 * were made. One transaction, in the clients' own order, so the same
 * database always gives the same names.
 */
export function ensureFolderRows(db: Db, who: Who = SYSTEM_ACTOR, now: Date = new Date()): number {
  const run = (): number => {
    const clients = db
      .prepare("SELECT c.id, c.code, c.name FROM clients c WHERE NOT EXISTS (SELECT 1 FROM file_folders f WHERE f.kind = 'client' AND f.client_id = c.id) ORDER BY c.id")
      .all() as Array<{ id: number; code: string; name: string }>
    if (clients.length === 0) return 0
    const taken = takenNames(db)
    for (const client of clients) makeRow(db, client, who, now, taken)
    return clients.length
  }
  return db.inTransaction ? run() : db.transaction(run)()
}
