/**
 * A client's files, as the index holds them (block 11B; 08 §5.3, §5.4).
 * Owned by the files domain.
 *
 * listClientFiles() answers what a client's Files tab shows: where the place
 * stands on this PC, the client's folder, the sub-folders a file can go in,
 * and every file the index holds for the client, with its tags, who added it
 * and which other files hold the same content.
 *
 * Nothing is read from the disk. Where the place stands is the caller's to
 * find (locationState() reads the marker) and is passed in; the rest is the
 * database's: the folder's record (folders.ts), the index the scan keeps
 * (index-store.ts) and the tags (tags.ts). So the answer is what the last
 * scan found, and it is the same whether or not this PC can reach the place.
 *
 * The client's stored documents are sealed files of the client's. Before the
 * list is read, each that has no record yet is given one, and each record
 * whose document was renamed since takes its name (sealed-index.ts): the one
 * thing a list writes, and nothing where the index already agrees.
 *
 * The same content (sameContentOf()). Two files hold the same content when
 * their fingerprints are the same. Only a file that is there counts as
 * holding one: present in a folder, or sealed. A missing file's record still
 * says what it held, so it is told where that content is filed now. An empty
 * file is no file's copy: every empty file has the one fingerprint. A file
 * not read yet, or too large to read, has no fingerprint and no entry.
 *
 * What a person is told of the other files depends on whose they are. The
 * client's own are in the list. One under another client the person may see
 * is named with its client, the first MOST_ELSEWHERE_NAMED of them. One under
 * a client the person may not see is counted and nothing more, as the HMRC
 * identity card counts the clients a person may not open; so is one in a
 * folder that is no client's (an enquiry's, block 11C), until that block
 * says who may see it.
 *
 * The work grows with the number of files and not with its square: a
 * content held by five thousand files of one client is one entry that names
 * each once.
 */
import { extname, join } from 'node:path'
import type { ClientFile, ClientFiles, ClientFolderStatus, SameContent } from '@shared/contracts/files'
import type { ClientFileSource, ClientFileState } from '@shared/domain/files'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { assertClientAccess, personIdOf, seesAllClients, type Doer } from '../access/policy'
import type { Db } from '../db/connection'
import type { ClientFilesRow } from '../db/schema.generated'
import { opensDirectly } from '../records/comms/documents'
import { folderOfClient, type ClientFolder } from './folders'
import type { LocationState } from './location'
import { foldName, SUB_FOLDERS, subFolderOf } from './names'
import { reconcileSealed } from './sealed-index'

/** The most files under other clients that one content's entry names; the rest are counted. */
export const MOST_ELSEWHERE_NAMED = 10

/** What the listing is told and does not look for itself. */
export interface ListingDeps {
  /** Where the place stands on this PC, as the caller found it (locationState()). */
  location: LocationState
  /** The time a stored document's record is written at, when one is made; now, when none is given. */
  now?: Date
}

/** A file's record as the list reads it, with the name of the person who added it. */
type ListedRow = Pick<ClientFilesRow, 'id' | 'rel_path' | 'file_name' | 'size_bytes' | 'modified_at' | 'sha256' | 'missing_since' | 'note' | 'added_by' | 'document_id' | 'created_at'> & {
  // The table's CHECKs hold the two columns to the shared lists.
  state: ClientFileState
  source: ClientFileSource
  added_by_name: string | null
}

/** A file that holds a content, with whose it is. */
type HolderRow = Pick<ClientFilesRow, 'id' | 'file_name' | 'rel_path'> & {
  sha256: string
  state: ClientFileState
  client_id: number | null
  client_code: string | null
  client_name: string | null
  assigned_to: number | null
}

/** Names as a person reads them: 'file 2' before 'file 10', and a letter's case or accent no reason to part two names. */
const byName = new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' })

/** The folders a place lies in, without the file's own name: 'Accounts/2026' for 'Accounts/2026/Accounts.pdf', '' at the top. */
const foldersOf = (relPath: string): string => relPath.slice(0, Math.max(0, relPath.lastIndexOf('/')))

/** Where a file lies as a person is told it. A sealed file is in the app's store, so it lies nowhere in the folder. */
function placeOf(row: { rel_path: string; state: ClientFileState }): Pick<ClientFile, 'subFolder' | 'folder'> {
  return row.state === 'sealed' ? { subFolder: null, folder: '' } : { subFolder: subFolderOf(row.rel_path), folder: foldersOf(row.rel_path) }
}

/**
 * Which files hold each of these contents, as far as this person, looking at
 * this client, may be told: by fingerprint, for every fingerprint that a
 * present or a sealed file has. See the header for who is named and who is
 * only counted.
 */
export function sameContentOf(db: Db, actor: Doer, clientId: number, sha256s: readonly string[]): Map<string, SameContent> {
  const found = new Map<string, SameContent>()
  const holders = db
    .prepare(
      `SELECT f.id, f.sha256, f.file_name, f.rel_path, f.state, ff.client_id, c.code AS client_code, c.name AS client_name, c.assigned_to
       FROM client_files f
       JOIN file_folders ff ON ff.id = f.folder_id
       LEFT JOIN clients c ON c.id = ff.client_id
       WHERE f.sha256 IS NOT NULL AND f.sha256 IN (SELECT value FROM json_each(?)) AND f.state IN ('present', 'sealed')
       ORDER BY c.code COLLATE NOCASE, f.rel_path COLLATE NOCASE, f.id`
    )
    .all(JSON.stringify([...new Set(sha256s)])) as HolderRow[]
  const everyClient = seesAllClients(actor)
  for (const row of holders) {
    let entry = found.get(row.sha256)
    if (!entry) found.set(row.sha256, (entry = { files: [], elsewhere: [], elsewhereMore: 0, hidden: 0 }))
    const theirs = row.client_id
    if (theirs === clientId) entry.files.push(row.id)
    else if (theirs === null || !(everyClient || row.assigned_to === personIdOf(actor))) entry.hidden++
    else if (entry.elsewhere.length >= MOST_ELSEWHERE_NAMED) entry.elsewhereMore++
    // A folder that has a client has that client's code and name: the join gave them.
    else entry.elsewhere.push({ id: row.id, fileName: row.file_name, subFolder: placeOf(row).subFolder, client: { id: theirs, code: row.client_code as string, name: row.client_name as string } })
  }
  return found
}

/** A file of the client's own that holds this content, the oldest first: for what need not be there twice. An empty file is no file's copy. */
export const sameFileOf = (db: Db, clientId: number, sha256: string): number | null =>
  (db
    .prepare("SELECT f.id FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id WHERE ff.client_id = ? AND f.sha256 = ? AND f.size_bytes > 0 AND f.state IN ('present', 'sealed') ORDER BY f.id LIMIT 1")
    .pluck()
    .get(clientId, sha256) as number | undefined) ?? null

/** How many files hold a content, whoever's they are. */
export const holdersIn = (entry: SameContent): number => entry.files.length + entry.elsewhere.length + entry.elsewhereMore + entry.hidden

/** Where the folder stands by its record, and its path on this PC while it is made and the place is ready here. */
function folderStatus(folder: ClientFolder, location: LocationState): ClientFolderStatus {
  const state = folder.missingSince !== null ? 'missing' : folder.madeAt !== null ? 'made' : 'not_made'
  return { name: folder.folderName, state, ...(state === 'made' && location.state === 'ready' ? { path: join(location.path, folder.folderName) } : {}) }
}

/**
 * The sub-folders a file can go in: the ones a new folder starts with, in
 * their order, each as the folder spells it where the index has a file in
 * it, then every other sub-folder the index has a file in, by name. Only a
 * present file says a sub-folder is there.
 */
function subFoldersOf(rows: readonly ListedRow[]): string[] {
  const spellings = new Map<string, Set<string>>()
  for (const row of rows) {
    const top = row.state === 'present' ? subFolderOf(row.rel_path) : null
    if (top === null) continue
    const folded = foldName(top)
    const known = spellings.get(folded)
    if (known) known.add(top)
    else spellings.set(folded, new Set([top]))
  }
  const inOrder = (names: Iterable<string>): string[] => [...names].sort((a, b) => byName.compare(a, b) || (a < b ? -1 : 1))
  const listed: string[] = []
  for (const readyMade of SUB_FOLDERS) {
    const folded = foldName(readyMade.name)
    const spelled = spellings.get(folded)
    listed.push(...(spelled ? inOrder(spelled) : [readyMade.name]))
    spellings.delete(folded)
  }
  return [...listed, ...inOrder([...spellings.values()].flatMap((names) => [...names]))]
}

/** A client's files, for someone who may see the client. Reads the database only, once the client's stored documents each have their record. */
export function listClientFiles(db: Db, actor: Actor, clientId: number, deps: ListingDeps): ClientFiles {
  assertClientAccess(db, actor, clientId)
  reconcileSealed(db, clientId, deps.now)
  const location = deps.location.state
  const can = { forget: roleAtLeast(actor.role, 'partner') }
  const folder = folderOfClient(db, clientId)
  if (!folder) return { location, folder: null, subFolders: subFoldersOf([]), files: [], sameContent: [], can }

  const rows = db
    .prepare(
      `SELECT f.id, f.rel_path, f.file_name, f.size_bytes, f.modified_at, f.sha256, f.state, f.missing_since, f.source, f.note, f.added_by, f.document_id, f.created_at, u.name AS added_by_name
       FROM client_files f LEFT JOIN users u ON u.id = f.added_by
       WHERE f.folder_id = ?
       ORDER BY f.rel_path COLLATE NOCASE, f.id`
    )
    .all(folder.id) as ListedRow[]

  const tags = new Map<number, number[]>()
  const links = db.prepare('SELECT t.file_id, t.tag_id FROM client_file_tags t JOIN client_files f ON f.id = t.file_id WHERE f.folder_id = ? ORDER BY t.file_id, t.tag_id').all(folder.id) as Array<{ file_id: number; tag_id: number }>
  for (const link of links) {
    const carried = tags.get(link.file_id)
    if (carried) carried.push(link.tag_id)
    else tags.set(link.file_id, [link.tag_id])
  }

  /** The fingerprint a file is compared by: none for an empty file. */
  const fingerprintOf = (row: ListedRow): string | null => (row.size_bytes > 0 ? row.sha256 : null)
  const holders = sameContentOf(db, actor, clientId, rows.flatMap((row) => fingerprintOf(row) ?? []))
  const sameContent: SameContent[] = []
  const placed = new Map<SameContent, number>()
  /** The file's entry in the answer, when a file other than itself holds its content. */
  const entryOf = (row: ListedRow): number | null => {
    const entry = holders.get(fingerprintOf(row) ?? '')
    // A file that is there is one of its content's holders; a missing one is not.
    if (!entry || holdersIn(entry) - (row.state === 'missing' ? 0 : 1) < 1) return null
    let at = placed.get(entry)
    if (at === undefined) {
      at = sameContent.push(entry) - 1
      placed.set(entry, at)
    }
    return at
  }

  const files = rows.map(
    (row): ClientFile => ({
      id: row.id,
      fileName: row.file_name,
      extension: extname(row.file_name).replace(/^\./, '').toLowerCase(),
      ...placeOf(row),
      sizeBytes: row.size_bytes,
      modifiedAt: row.modified_at,
      state: row.state,
      missingSince: row.missing_since,
      source: row.source,
      note: row.note,
      tags: tags.get(row.id) ?? [],
      // The join gives a name exactly when a person added the file.
      addedBy: row.added_by_name === null ? null : { id: Number(row.added_by), name: row.added_by_name },
      addedAt: row.created_at,
      opensDirectly: opensDirectly(row.file_name),
      documentId: row.document_id,
      sameContent: entryOf(row)
    })
  )

  return { location, folder: folderStatus(folder, deps.location), subFolders: subFoldersOf(rows), files, sameContent, can }
}
