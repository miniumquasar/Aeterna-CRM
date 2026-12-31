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
 * end, so the two stay apart at any length (folderNameWithEnd()).
 *
 * Each record made is audited, with the client and the folder's name and
 * never a path.
 *
 * The folders on the disk (makeFolders(), P11.18). One pass reads the place's
 * top level once and settles every client's folder:
 *
 *   - a folder under the record's own name is the client's;
 *   - failing that, one folder that starts with the client's code is the
 *     client's, and the record takes the name found: a folder the practice
 *     already had is adopted, and one a person renamed is followed;
 *   - failing that, a record that has never had a folder gets one, with the
 *     sub-folders a new folder starts with (SUB_FOLDERS);
 *   - a folder that was made and is not there is recorded as missing, and is
 *     not made again by a pass: remakeFolder() makes it when a person asks.
 *
 * The app does not guess. Where more than one folder could be the client's,
 * or a folder's code could be two clients', none is taken and nothing is
 * made; the folders are left as they are and counted as not recognised, as
 * every folder that is no client's is. `Enquiries` is block 11C's. Nothing is
 * ever renamed, moved or deleted here, and a folder already there is given no
 * sub-folders: what a person put in the place stays as they left it (08 §5.2).
 *
 * A link or a junction at the top level is never a folder, so nothing can
 * lead the app out of the place, and every folder is made straight under the
 * place's real path (docs/04_TRD.md §9.19). A pass that can't read the top
 * level, or doesn't find the practice's marker in it, writes nothing: a drive
 * that was unplugged must not make every client's folder look gone.
 *
 * What a pass finds on the disk (there, missing, back) is the record's own
 * state and is not audited, as a file changed outside the app is not
 * (OD-147). What it decides or does is: a record that takes another name, on
 * its client's history; and one line for the folders a pass made or took,
 * on no client's history. What a person asks for (remakeFolder()) is audited
 * as that person's act whenever it changes the record. The log gets counts
 * and the system's error codes, never a name or a path.
 */
import type { Dirent } from 'node:fs'
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Actor } from '@shared/domain/roles'
import { recordChange, SYSTEM_ACTOR, type ChangeRecord, type SystemActor } from '../access/audit'
import { log } from '../app/logger'
import type { Db } from '../db/connection'
import type { FileFoldersRow } from '../db/schema.generated'
import { nowIso } from '../db/sql'
import { conflict, notFound } from '../ipc/errors'
import { isInside } from '../records/comms/documents'
import { codeOf, isSystemName, MARKER_FILE, practiceLocation, REACH_LIMIT_MS, within } from './location'
import { clientFolderName, ENQUIRIES_FOLDER, foldName, folderCodeReader, folderNameWithEnd, MAX_FOLDER_NAME, MAX_FOLDER_NAME_BYTES, SUB_FOLDERS } from './names'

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

/** A folder the app keeps in the place, whosever it is: a client's, at the top of the place, or an enquiry's (block 11C), under `Enquiries`. */
export interface PlacedFolder {
  id: number
  /** The folder's own name: one part of a path. */
  folderName: string
  /** True for an enquiry's. */
  enquiry?: boolean
}

/** Where a folder is, from the place's path. */
export const folderPath = (root: string, folder: PlacedFolder): string => (folder.enquiry ? join(root, ENQUIRIES_FOLDER, folder.folderName) : join(root, folder.folderName))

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

/** True when an end is short enough to say the code in: at most half a name, however a disk counts it. A longer code gets a count alone. */
const fitsAnEnd = (end: string): boolean => Array.from(end).length <= MAX_FOLDER_NAME / 2 && Buffer.byteLength(end, 'utf8') <= MAX_FOLDER_NAME_BYTES / 2

/**
 * A name for the client's folder that no other client folder has: the plain
 * 'CODE Name' when it is free, else that with the code again at the end
 * ('AB_1 Smith (AB_1)'), then with a count ('AB_1 Smith (AB_1 2)').
 */
function freeName(code: string, name: string, taken: ReadonlySet<string>): string {
  const plain = clientFolderName(code, name)
  if (!taken.has(foldName(plain))) return plain
  const again = clientFolderName('', `(${code})`)
  const sayCode = fitsAnEnd(again)
  for (let n = 1; n <= MOST_TRIES; n++) {
    const end = !sayCode ? `(${n + 1})` : n === 1 ? again : clientFolderName('', `(${code} ${n})`)
    const candidate = folderNameWithEnd(plain, end)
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
 * Forgets that any folder was ever made, an enquiry's as a client's, because the folders are
 * started again in an empty place: the next pass makes each one anew, under
 * the name its record has, instead of recording them all as missing. The
 * files' own records stay, for the files a backup puts back. Runs inside the
 * caller's transaction.
 */
export function forgetFoldersMade(db: Db, by: number, now: Date): void {
  db.prepare("UPDATE file_folders SET made_at = NULL, seen_at = NULL, missing_since = NULL, updated_at = ?, updated_by = ?").run(nowIso(now), by)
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

// ── What keeps a client, and a person ───────────────────────────────────────

/**
 * How many files' records the client's folder holds: present, missing or
 * sealed. Each keeps the folder's record (`client_files.folder_id`), and so
 * its client: the delete check says so in words before the database refuses.
 */
export function countClientFiles(db: Db, clientId: number): number {
  const row = db.prepare('SELECT count(*) AS n FROM client_files f JOIN file_folders d ON d.id = f.folder_id WHERE d.client_id = ?').get(clientId) as { n: number }
  return row.n
}

/** How many files' records name the person as the one who added them (`client_files.added_by`). */
export function countFilesAddedBy(db: Db, userId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM client_files WHERE added_by = ?').get(userId) as { n: number }).n
}

// ── The folders on the disk ─────────────────────────────────────────────────

/** Why a client's folder isn't there for the app to use. */
export type FolderProblemReason =
  /** More than one folder could be the client's, and the app doesn't pick. */
  | 'two_folders'
  /** A file or a link has the name the folder would have. */
  | 'in_the_way'
  /** The system refused to make it: no permission, no room, a name the disk can't hold. */
  | 'not_made'

export interface FolderProblem {
  folderId: number
  clientId: number
  reason: FolderProblemReason
}

/** What one pass over the place's top level did. It names no folder and no path. */
export type FoldersRun =
  /** The top level couldn't be read, or the practice's marker isn't in it: nothing was written, and nothing is marked missing. */
  | { reached: false; reason: 'unreachable' | 'no_marker' }
  | {
      reached: true
      /** The client folders that are there now, for a scan to walk, each under the name this PC found it by. */
      present: ClientFolder[]
      /** Folder records made first, for clients that had none. */
      recorded: number
      /** Folders the app made, each with its sub-folders. */
      made: number
      /** Folders that were already there and are now a client's. */
      adopted: number
      /** Folders a person renamed, found again by the code they start with. */
      renamed: number
      /** Folders the app had made or adopted that are not there. */
      missing: number
      /** Of the folders found, those that had been missing. */
      back: number
      /** Top-level folders that are no client's, or could be more than one's: left alone. */
      notRecognised: number
      problems: FolderProblem[]
      /** True when the place stopped answering, or refused one folder after another: the rest wait for the next pass. */
      stopped: boolean
    }

export interface FoldersOptions {
  /** How long a share may take to answer each question; the location's own limit by default. */
  limitMs?: number
  /** Makes one folder; the system's own by default (tests stand in a disk that refuses). */
  mkdir?: (path: string) => Promise<unknown>
}

/** Folders made before their records are written, so a first pass over a slow database isn't one write for each. */
const WRITE_EVERY = 100

/** After this many folders refused one after another, the place is refusing them all: the pass stops. */
const MOST_REFUSALS_IN_A_ROW = 10

/** What the system says when the place itself has gone, not one folder in it. */
const GONE = new Set(['ENOENT', 'ENOTDIR', 'ETIMEDOUT', 'EIO', 'ENODEV', 'ENXIO', 'ESTALE', 'EHOSTDOWN', 'EHOSTUNREACH', 'ENETDOWN', 'ENETUNREACH', 'ENOTCONN', 'ECONNRESET', 'ECONNABORTED'])

interface TopLevel {
  /** The place by its real path: every folder is looked for, and made, straight under it. */
  root: string
  /** The folders there, by name as names are compared. A list, since a disk that tells case apart can hold two. */
  folders: Map<string, string[]>
  /** Names, as compared, that something other than a folder holds: a file, a link, a junction. */
  others: Set<string>
}

/**
 * Reads the place's top level once: its real folders, and what else holds a
 * name. The practice's marker must be in the same listing. What the system
 * keeps there, a name starting with a dot and `Enquiries` are passed over.
 */
async function readTopLevel(root: string, limitMs: number): Promise<TopLevel | 'unreachable' | 'no_marker'> {
  let listing: { real: string; entries: Dirent[] }
  try {
    const real = await within(limitMs, () => realpath(root))
    listing = { real, entries: await within(limitMs, () => readdir(real, { withFileTypes: true })) }
  } catch {
    return 'unreachable'
  }
  const { real, entries } = listing
  if (!entries.some((entry) => entry.name === MARKER_FILE && entry.isFile())) return 'no_marker'
  const folders = new Map<string, string[]>()
  const others = new Set<string>()
  const enquiries = foldName(ENQUIRIES_FOLDER)
  for (const entry of entries) {
    const name = entry.name
    if (name === MARKER_FILE || name.startsWith('.') || isSystemName(name)) continue
    const key = foldName(name)
    if (!entry.isDirectory()) others.add(key)
    else if (key !== enquiries) folders.set(key, [...(folders.get(key) ?? []), name])
  }
  return { root: real, folders, others }
}

/**
 * The client folders among those named that the app has made or adopted and
 * has not lost: for a scan of the folders a change was noticed in (P11.24a).
 * A name is compared as folder names are (foldName()), so the case of a
 * letter and the form of an accent don't matter.
 */
export function clientFoldersNamed(db: Db, names: readonly string[]): ClientFolder[] {
  const wanted = new Set(names.map(foldName))
  if (wanted.size === 0) return []
  const rows = db.prepare(`SELECT ${COLUMNS} FROM file_folders WHERE kind = 'client' AND made_at IS NOT NULL AND missing_since IS NULL ORDER BY id`).all() as FileFoldersRow[]
  return rows.map(fromRow).filter((folder) => wanted.has(foldName(folder.folderName)))
}

interface FolderRecord extends ClientFolder {
  /** The client's code today. */
  code: string
}

function clientFolders(db: Db): FolderRecord[] {
  const columns = COLUMNS.split(', ')
    .map((column) => `f.${column}`)
    .join(', ')
  const rows = db.prepare(`SELECT ${columns}, c.code FROM file_folders f JOIN clients c ON c.id = f.client_id WHERE f.kind = 'client' ORDER BY f.id`).all() as Array<FileFoldersRow & { code: string }>
  return rows.map((row) => ({ ...fromRow(row), code: row.code }))
}

/** Where a client's folder is, as the top level shows it. */
type Found =
  /** Under the record's own name; `name` is as the disk spells it. */
  | { is: 'there'; name: string }
  /** One folder that starts with the client's code, and is nobody else's. */
  | { is: 'elsewhere'; name: string }
  /** More than one folder could be the client's. */
  | { is: 'several' }
  | { is: 'nowhere' }

/** Matches every record to the top level's folders: by its own name first, then by the code a folder starts with. */
function survey(rows: readonly FolderRecord[], top: TopLevel): { found: Map<number, Found>; notRecognised: number } {
  const found = new Map<number, Found>()
  const own = new Set<string>()
  for (const row of rows) {
    const spelt = top.folders.get(foldName(row.folderName)) ?? []
    const name = spelt.length === 1 ? spelt[0] : spelt.find((one) => one === row.folderName)
    if (name !== undefined) {
      found.set(row.id, { is: 'there', name })
      own.add(name)
    } else if (spelt.length > 1) found.set(row.id, { is: 'several' })
  }

  const read = folderCodeReader(rows.map((row) => row.code))
  const byCode = new Map(rows.map((row) => [row.code, row]))
  const could = new Map<number, string[]>()
  let notRecognised = 0
  for (const spelt of top.folders.values()) {
    for (const name of spelt) {
      if (own.has(name)) continue
      const codes = read(name)
      // No client's code, a code two clients' codes stand as, or a second folder of a client whose own is there.
      const row = codes.length === 1 ? byCode.get(codes[0]!) : undefined
      if (!row || found.get(row.id)?.is === 'there') notRecognised++
      else could.set(row.id, [...(could.get(row.id) ?? []), name])
    }
  }

  for (const row of rows) {
    const first = found.get(row.id)
    if (first?.is === 'there') continue
    const names = could.get(row.id) ?? []
    if (first || names.length > 1) {
      found.set(row.id, { is: 'several' })
      notRecognised += names.length
    } else found.set(row.id, names.length === 1 ? { is: 'elsewhere', name: names[0]! } : { is: 'nowhere' })
  }
  return { found, notRecognised }
}

interface Tally {
  adopted: number
  renamed: number
  missing: number
  back: number
  problems: FolderProblem[]
}

const emptyTally = (): Tally => ({ adopted: 0, renamed: 0, missing: 0, back: 0, problems: [] })

function writers(db: Db) {
  return {
    /** Seen, and nothing else about it has changed. */
    sight: db.prepare('UPDATE file_folders SET seen_at = ?, updated_at = ? WHERE id = ?'),
    /** There: under this name, made if it never was, and not missing. */
    take: db.prepare('UPDATE file_folders SET folder_name = ?, made_at = COALESCE(made_at, ?), seen_at = ?, missing_since = NULL, updated_at = ?, updated_by = ? WHERE id = ?'),
    /** Made just now. */
    make: db.prepare('UPDATE file_folders SET made_at = ?, seen_at = ?, missing_since = NULL, updated_at = ?, updated_by = ? WHERE id = ?'),
    lose: db.prepare('UPDATE file_folders SET missing_since = ?, updated_at = ?, updated_by = ? WHERE id = ? AND missing_since IS NULL')
  }
}

type Writers = ReturnType<typeof writers>

/**
 * The audit entry for a record that takes the folder found for it: adopted
 * (it never had one), followed (a person renamed it), or found again under
 * the name it had.
 */
function takenChange(row: FolderRecord, name: string): ChangeRecord {
  const renamed = name.normalize('NFC') !== row.folderName.normalize('NFC')
  const how = row.madeAt === null ? 'adopt' : renamed ? 'follow' : 'find'
  const summary = {
    adopt: `Took the folder ${name}, already there, as the client’s folder`,
    follow: `Found the client’s folder under a new name, ${name}`,
    find: `Found the client’s folder again, ${name}`
  }[how]
  const before = renamed ? { before: { folderName: row.folderName } } : {}
  return { action: `files.folder.${how}`, entity: 'file_folder', entityId: row.id, clientId: row.clientId, summary, ...before, after: { folderName: name } }
}

/**
 * Writes what the top level showed about one record. Gives true when its
 * folder has still to be made: it never had one. `names` is every record's
 * name as compared, kept in step, so no record takes a name another holds.
 */
function settle(db: Db, write: Writers, row: FolderRecord, found: Found, who: Who, now: Date, names: Set<string>, tally: Tally): boolean {
  const at = nowIso(now)
  const by = personId(who)
  let where = found
  if ((where.is === 'there' || where.is === 'elsewhere') && foldName(where.name) !== foldName(row.folderName) && names.has(foldName(where.name))) where = { is: 'several' }

  if (where.is === 'there' || where.is === 'elsewhere') {
    // Stored another way (its marks apart, as some disks keep them) is not another name.
    const renamed = where.name.normalize('NFC') !== row.folderName.normalize('NFC')
    if (where.name === row.folderName && row.madeAt !== null && row.missingSince === null) write.sight.run(at, at, row.id)
    else write.take.run(where.name, at, at, at, by, row.id)
    names.delete(foldName(row.folderName))
    names.add(foldName(where.name))
    if (row.madeAt === null) tally.adopted++
    else if (renamed) tally.renamed++
    if (row.missingSince !== null) tally.back++
    if (renamed) recordChange(db, who, takenChange(row, where.name), now)
    return false
  }

  if (where.is === 'several') tally.problems.push({ folderId: row.id, clientId: row.clientId, reason: 'two_folders' })
  else if (row.madeAt === null) return true
  if (row.madeAt !== null) {
    write.lose.run(at, at, by, row.id)
    tally.missing++
  }
  return false
}

export type Made =
  /** `whole` is false when a sub-folder couldn't be made; `code` is then the system's word for why. */
  | { is: 'made'; whole: boolean; code?: string }
  /** A folder took the name since the top level was read: another PC's pass made it. */
  | { is: 'there' }
  | { is: 'in_the_way' }
  | { is: 'refused'; code: string }

/**
 * Makes one folder straight under `root` (the place, for a client's), then its
 * sub-folders. It never replaces anything: a name that is taken stays as it is.
 */
export async function makeOne(
  root: string,
  folderName: string,
  limitMs: number,
  make: (path: string) => Promise<unknown>,
  subFolders: ReadonlyArray<{ readonly name: string }> = SUB_FOLDERS
): Promise<Made> {
  const target = join(root, folderName)
  // One part of a path, inside the place: the table's own rule, held again here before anything is made.
  if (basename(target) !== folderName || !isInside(root, target)) return { is: 'refused', code: 'EINVAL' }
  try {
    await within(limitMs, () => make(target))
  } catch (err) {
    if (codeOf(err) !== 'EEXIST') return { is: 'refused', code: codeOf(err) || 'UNKNOWN' }
    try {
      return (await within(limitMs, () => lstat(target))).isDirectory() ? { is: 'there' } : { is: 'in_the_way' }
    } catch (again) {
      return { is: 'refused', code: codeOf(again) || 'UNKNOWN' }
    }
  }
  const subs = await Promise.allSettled(subFolders.map((sub) => within(limitMs, () => make(join(target, sub.name)))))
  const failed = subs.find((sub): sub is PromiseRejectedResult => sub.status === 'rejected' && codeOf(sub.reason) !== 'EEXIST')
  return failed ? { is: 'made', whole: false, code: codeOf(failed.reason) || 'UNKNOWN' } : { is: 'made', whole: true }
}

/** True while the place itself still answers, so a refusal was about one folder and not the drive or the share. */
async function stillThere(root: string, limitMs: number): Promise<boolean> {
  try {
    return (await within(limitMs, () => lstat(join(root, MARKER_FILE)))).isFile()
  } catch {
    return false
  }
}

const count = (n: number, one: string, several: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : several}`

/** The line for the folders a pass made or took. */
function passWords(made: number, adopted: number): string {
  const madeWords = `Made ${count(made, 'client folder', 'client folders')}`
  if (adopted === 0) return madeWords
  const as = adopted === 1 ? 'as a client’s folder' : 'as clients’ folders'
  if (made === 0) return `Took ${count(adopted, 'folder', 'folders')} already there ${as}`
  return `${madeWords} and took ${adopted.toLocaleString('en-GB')} already there ${as}`
}

/**
 * One pass over the place's top level (see the header): every client has a
 * record, every record is matched to what is there, and a folder is made for
 * each record that has never had one. `root` is this PC's path to the place,
 * which the caller has found ready. It never throws for anything the disk
 * does: a folder that can't be made is recorded and the rest carry on.
 */
export async function makeFolders(db: Db, root: string, now: Date = new Date(), options: FoldersOptions = {}): Promise<FoldersRun> {
  const limitMs = options.limitMs ?? REACH_LIMIT_MS
  const make = options.mkdir ?? ((path: string) => mkdir(path))
  const top = await readTopLevel(root, limitMs)
  if (typeof top === 'string') return { reached: false, reason: top }

  const tally = emptyTally()
  let recorded = 0
  let notRecognised = 0
  const toMake: FolderRecord[] = []
  db.transaction(() => {
    recorded = ensureFolderRows(db, SYSTEM_ACTOR, now)
    const rows = clientFolders(db)
    const seen = survey(rows, top)
    notRecognised = seen.notRecognised
    const names = new Set(rows.map((row) => foldName(row.folderName)))
    const write = writers(db)
    for (const row of rows) {
      if (settle(db, write, row, seen.found.get(row.id) ?? { is: 'nowhere' }, SYSTEM_ACTOR, now, names, tally)) toMake.push(row)
    }
  })()

  const at = nowIso(now)
  const write = writers(db)
  const waiting: Array<{ id: number; folderName: string; made: boolean }> = []
  const record = (): void => {
    if (waiting.length === 0) return
    db.transaction(() => {
      for (const one of waiting.splice(0)) {
        if (one.made) write.make.run(at, at, at, null, one.id)
        else write.take.run(one.folderName, at, at, at, null, one.id)
      }
    })()
  }
  const codes = new Set<string>()
  let made = 0
  let incomplete = 0
  let refusals = 0
  let stopped = false
  for (const row of toMake) {
    const outcome: Made = top.others.has(foldName(row.folderName)) ? { is: 'in_the_way' } : await makeOne(top.root, row.folderName, limitMs, make)
    if (outcome.is === 'made' || outcome.is === 'there') {
      refusals = 0
      waiting.push({ id: row.id, folderName: row.folderName, made: outcome.is === 'made' })
      if (outcome.is === 'there') tally.adopted++
      else {
        made++
        if (!outcome.whole) {
          incomplete++
          codes.add(outcome.code ?? 'UNKNOWN')
        }
      }
      if (waiting.length >= WRITE_EVERY) record()
      continue
    }
    if (outcome.is === 'in_the_way') {
      tally.problems.push({ folderId: row.id, clientId: row.clientId, reason: 'in_the_way' })
      continue
    }
    codes.add(outcome.code)
    tally.problems.push({ folderId: row.id, clientId: row.clientId, reason: 'not_made' })
    if (++refusals >= MOST_REFUSALS_IN_A_ROW || (GONE.has(outcome.code) && !(await stillThere(top.root, limitMs)))) {
      stopped = true
      break
    }
  }
  db.transaction(() => {
    record()
    if (made + tally.adopted === 0) return
    const change = { action: 'files.folders.make', entity: 'file_location', entityId: practiceLocation(db)?.id ?? null, summary: passWords(made, tally.adopted), after: { made, adopted: tally.adopted } }
    recordChange(db, SYSTEM_ACTOR, change, now)
  })()

  if (tally.problems.length > 0 || incomplete > 0 || stopped) {
    const reasons = (reason: FolderProblemReason): number => tally.problems.filter((problem) => problem.reason === reason).length
    const detail = { notMade: reasons('not_made'), inTheWay: reasons('in_the_way'), twoFolders: reasons('two_folders'), withoutEverySubFolder: incomplete, stopped, codes: [...codes].sort() }
    log().child('files').warn('Some client folders couldn’t be made or matched.', detail)
  }

  const present = clientFolders(db)
    .filter((row) => row.madeAt !== null && row.missingSince === null)
    .map(({ code: _code, ...folder }) => folder)
  return { reached: true, present, recorded, made, adopted: tally.adopted, renamed: tally.renamed, missing: tally.missing, back: tally.back, notRecognised, problems: tally.problems, stopped }
}

/**
 * Makes a client's folder that has never been made, with any others that wait
 * for theirs: the pass the next scan would make, for something that is filed
 * with a client added since the last one. One that was made and has gone is
 * left alone, for a person to say where it went. As a pass, it never throws
 * for anything the disk does; whoever files finds the folder there or not.
 */
export async function makeFirstFolder(db: Db, clientId: number, place: { root: string; limitMs?: number }, now: Date): Promise<void> {
  if ((folderOfClient(db, clientId)?.madeAt ?? null) === null) await makeFolders(db, place.root, now, { limitMs: place.limitMs })
}

const NOT_REACHED = 'The client folders can’t be reached just now. Check the drive or the network, then try again.'
const IN_THE_WAY = 'A file or a link already has the name this client’s folder would have. Move it or rename it, then try again.'
const NOT_MADE = 'The folder couldn’t be made. Check that this Windows or Mac account can save into the client folders and that the drive has room, then try again.'
const twoFolders = (code: string): string =>
  `More than one folder in the client folders starts with ${code}, so AETERNA CRM can’t tell which is this client’s. Rename the others so that they don’t start with ${code}, then try again.`

/**
 * Makes a client's folder when a person asks: one that was made and has gone,
 * or one a pass couldn't make. It reads the top level as a pass does and
 * takes the same care. A folder that is there after all, under the record's
 * name or as the one folder with the client's code, is taken and nothing is
 * made; where the app can't tell which folder is the client's, or something
 * has the name, it says so in words and makes nothing.
 *
 * Every change it makes to the record is audited as the person's act, and a
 * record that needs no change is not written: a write with no audit entry is
 * what the registry reports (src/main/ipc/registry.ts). `root` is this PC's
 * path to the place, which the caller has found ready.
 */
export async function remakeFolder(db: Db, root: string, clientId: number, actor: Actor, now: Date = new Date(), options: FoldersOptions = {}): Promise<ClientFolder> {
  const limitMs = options.limitMs ?? REACH_LIMIT_MS
  const top = await readTopLevel(root, limitMs)
  if (typeof top === 'string') throw conflict(NOT_REACHED)

  const at = nowIso(now)
  const recorded = (): ClientFolder => {
    const folder = folderOfClient(db, clientId)
    if (!folder) throw notFound('That client no longer exists.')
    return folder
  }
  const toMake = db.transaction((): FolderRecord | null => {
    ensureFolderRow(db, clientId, actor, now)
    const rows = clientFolders(db)
    const mine = rows.find((row) => row.clientId === clientId)
    if (!mine) throw notFound('That client no longer exists.')
    const found = survey(rows, top).found.get(mine.id) ?? { is: 'nowhere' }
    if (found.is === 'nowhere') return mine
    const name = found.is === 'several' ? null : found.name
    const anothers = name !== null && foldName(name) !== foldName(mine.folderName) && rows.some((row) => row.id !== mine.id && foldName(row.folderName) === foldName(name))
    if (name === null || anothers) throw conflict(twoFolders(mine.code))
    // There after all. A record that already says so is left as it is: stored another way is not another name.
    const renamed = name.normalize('NFC') !== mine.folderName.normalize('NFC')
    if (!renamed && mine.madeAt !== null && mine.missingSince === null) return null
    writers(db).take.run(name, at, at, at, actor.id, mine.id)
    recordChange(db, actor, takenChange(mine, name), now)
    return null
  })()
  if (!toMake) return recorded()

  if (top.others.has(foldName(toMake.folderName))) throw conflict(IN_THE_WAY)
  const outcome = await makeOne(top.root, toMake.folderName, limitMs, options.mkdir ?? ((path: string) => mkdir(path)))
  if (outcome.is === 'in_the_way') throw conflict(IN_THE_WAY)
  if (outcome.is === 'refused') {
    log().child('files').warn('A client folder couldn’t be made when a person asked.', { code: outcome.code })
    throw conflict(GONE.has(outcome.code) && !(await stillThere(top.root, limitMs)) ? NOT_REACHED : NOT_MADE)
  }
  db.transaction(() => {
    const write = writers(db)
    if (outcome.is === 'there') {
      // Another PC made it between the reading and the making.
      write.take.run(toMake.folderName, at, at, at, actor.id, toMake.id)
      recordChange(db, actor, takenChange(toMake, toMake.folderName), now)
      return
    }
    write.make.run(at, at, at, actor.id, toMake.id)
    const again = toMake.madeAt !== null
    const summary = again ? `Made the client’s folder again, ${toMake.folderName}` : `Made the client’s folder ${toMake.folderName}`
    const before = again ? { before: { madeAt: toMake.madeAt, missingSince: toMake.missingSince } } : {}
    recordChange(db, actor, { action: 'files.folder.make', entity: 'file_folder', entityId: toMake.id, clientId, summary, ...before, after: { folderName: toMake.folderName } }, now)
  })()
  if (outcome.is === 'made' && !outcome.whole) log().child('files').warn('A client folder was made without every sub-folder.', { code: outcome.code ?? 'UNKNOWN' })
  return recorded()
}
