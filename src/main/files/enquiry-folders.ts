/**
 * The folder of each enquiry (block 11C; 08 §5.1, §6; docs/04_TRD.md §9.20).
 * Owned by the files domain.
 *
 * Someone who has asked about the practice's services and is not a client yet
 * has a folder too, for what they send: `Enquiries/<name>` in the client-
 * folders place, with *Incoming* and *General* in it. Its record is a row of
 * `file_folders` of the kind `enquiry`, which names no client; the enquiry
 * names it (`enquiries.folder_id`). When the enquiry becomes a client the
 * folder does too, and when it is erased the folder is.
 *
 * As for a client's folder (folders.ts), the record comes first and touches no
 * disk, so an enquiry can be added with the place out of reach, and the
 * folder is made by the next pass. An enquiry has no code to know its folder
 * by, so a folder a person renamed is not followed: it is recorded as
 * missing, and is found again when it has its name back.
 *
 * Whose an enquiry is, and which have no folder's record yet, is the intake
 * domain's to say, and that domain is above this one. So it registers itself
 * here (setEnquiryKeeper()), and with nobody registered no enquiry's file is
 * reached.
 *
 * What is audited of an enquiry's folder names nobody: neither the folder's
 * name nor the enquiry's is written in a log that can't be erased from
 * (docs/04_TRD.md §9.20).
 */
import { lstat, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Actor } from '@shared/domain/roles'
import { recordChange, SYSTEM_ACTOR, type SystemActor } from '../access/audit'
import { log } from '../app/logger'
import type { Db } from '../db/connection'
import type { FileFoldersRow } from '../db/schema.generated'
import { nowIso } from '../db/sql'
import { makeOne, type FoldersOptions, type PlacedFolder } from './folders'
import { codeOf, REACH_LIMIT_MS, within } from './location'
import { clientFolderName, ENQUIRIES_FOLDER, foldName, folderNameWithEnd, INCOMING_FOLDER } from './names'

/** An enquiry's folder, as the files domain passes it about. */
export interface EnquiryFolder extends PlacedFolder {
  enquiry: true
  /** When the app made the folder, or took one already there (an instant); null until then. */
  madeAt: string | null
  /** When a folder that had been made was first not found. */
  missingSince: string | null
}

/** The sub-folders an enquiry's folder starts with. The rest come with the client. */
export const ENQUIRY_SUB_FOLDERS = Object.freeze([{ name: INCOMING_FOLDER }, { name: 'General' }] as const)

/** What the intake domain tells this one. */
export interface EnquiryKeeper {
  /**
   * The folder's record of an enquiry this person may work on; refuses in words
   * otherwise. To `open` it or to `add` to it, a record is made if there is
   * none, and to `add` the enquiry must be open. Null for one that has none to
   * `read`, and for one that is a client now: its folder is the client's.
   */
  folderOf(db: Db, actor: Actor, enquiryId: number, to: 'read' | 'open' | 'add', now: Date): number | null
  /** Refuses unless this person may work on the enquiry whose folder this is, and gives the enquiry. */
  enquiryOf(db: Db, actor: Actor, folderId: number): number
  /** Gives each open enquiry that has no folder's record one, with ensureEnquiryFolder(). */
  ensureFolders(db: Db, now: Date): void
}
let keeper: EnquiryKeeper | null = null
export function setEnquiryKeeper(next: EnquiryKeeper | null): void {
  keeper = next
}
export const enquiryKeeper = (): EnquiryKeeper | null => keeper

type FolderRow = Pick<FileFoldersRow, 'id' | 'folder_name' | 'made_at' | 'missing_since'>
const COLUMNS = 'id, folder_name, made_at, missing_since'
const fromRow = (row: FolderRow): EnquiryFolder => ({ id: row.id, folderName: row.folder_name, enquiry: true, madeAt: row.made_at, missingSince: row.missing_since })

/** An enquiry's folder by its record, or null when there is no such record. */
export function enquiryFolder(db: Db, folderId: number): EnquiryFolder | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM file_folders WHERE kind = 'enquiry' AND id = ?`).get(folderId) as FolderRow | undefined
  return row ? fromRow(row) : null
}

/** Every enquiry's folder's record. */
function enquiryFolders(db: Db): EnquiryFolder[] {
  return (db.prepare(`SELECT ${COLUMNS} FROM file_folders WHERE kind = 'enquiry' ORDER BY id`).all() as FolderRow[]).map(fromRow)
}

/** The folders of enquiries that are there: made, and not missing. */
export const enquiryFoldersPresent = (db: Db): EnquiryFolder[] => enquiryFolders(db).filter((folder) => folder.madeAt !== null && folder.missingSince === null)

/**
 * Makes the record of a folder for an enquiry with this name, and gives it:
 * the enquiry's name made safe for a disk, with a number when another
 * enquiry's folder has it. Nothing touches the disk. Runs inside the change
 * that adds the enquiry, so the two are made together or not at all.
 */
export function ensureEnquiryFolder(db: Db, name: string, who: Actor | SystemActor, now: Date): EnquiryFolder {
  const taken = new Set(enquiryFolders(db).map((folder) => foldName(folder.folderName)))
  const plain = clientFolderName('', name)
  let folderName = plain
  for (let n = 2; taken.has(foldName(folderName)); n++) folderName = folderNameWithEnd(plain, `(${n})`)
  const at = nowIso(now)
  const by = 'id' in who ? who.id : null
  const added = db.prepare("INSERT INTO file_folders (kind, folder_name, created_at, updated_at, created_by, updated_by) VALUES ('enquiry', ?, ?, ?, ?, ?)").run(folderName, at, at, by, by)
  const id = Number(added.lastInsertRowid)
  recordChange(db, who, { action: 'files.folder.record', entity: 'file_folder', entityId: id, summary: 'Named a folder for an enquiry' }, now)
  return { id, folderName, enquiry: true, madeAt: null, missingSince: null }
}

/**
 * What has each name in `Enquiries`: its real folders, by name as names are
 * compared, and whatever else has one. A file or a link in the place of
 * `Enquiries` itself is never followed.
 */
async function whatIsThere(dir: string, limitMs: number): Promise<{ folders: Set<string>; others: Set<string> } | 'nothing' | 'unanswered' | 'in_the_way'> {
  try {
    if (!(await within(limitMs, () => lstat(dir))).isDirectory()) return 'in_the_way'
    const folders = new Set<string>()
    const others = new Set<string>()
    for (const entry of await within(limitMs, () => readdir(dir, { withFileTypes: true }))) (entry.isDirectory() ? folders : others).add(foldName(entry.name))
    return { folders, others }
  } catch (err) {
    return codeOf(err) === 'ENOENT' ? 'nothing' : 'unanswered'
  }
}

/** The most folders refused one after another before the pass leaves the rest for the next. */
const MOST_REFUSALS_IN_A_ROW = 3

/**
 * One pass over `Enquiries`, as makeFolders() is over the place's top level:
 * every open enquiry has a record, a folder is made for each record that has
 * never had one, and a folder that has gone, or is back, is recorded so. A
 * folder already there with an enquiry's name is taken as its own. Gives the
 * folders that are there. `root` is the place's real path, which the caller
 * has just read; the pass writes nothing when `Enquiries` gives no answer.
 */
export async function passEnquiryFolders(db: Db, root: string, now: Date, options: FoldersOptions = {}): Promise<EnquiryFolder[]> {
  db.transaction(() => keeper?.ensureFolders(db, now))()
  const records = enquiryFolders(db)
  if (records.length === 0) return []
  const limitMs = options.limitMs ?? REACH_LIMIT_MS
  const make = options.mkdir ?? ((path: string) => mkdir(path))
  const dir = join(root, ENQUIRIES_FOLDER)
  let there = await whatIsThere(dir, limitMs)
  if (there === 'nothing') {
    const made = await makeOne(root, ENQUIRIES_FOLDER, limitMs, make, [])
    there = made.is === 'made' ? { folders: new Set(), others: new Set() } : made.is === 'there' ? await whatIsThere(dir, limitMs) : 'unanswered'
  }
  if (there === 'in_the_way') log().child('files').warn('A file or a link has the name of the Enquiries folder, so the enquiries’ folders can’t be reached.')
  if (typeof there === 'string') return []

  const at = nowIso(now)
  const seen = db.prepare('UPDATE file_folders SET made_at = COALESCE(made_at, ?), seen_at = ?, missing_since = NULL, updated_at = ? WHERE id = ?')
  const lost = db.prepare('UPDATE file_folders SET missing_since = ?, updated_at = ? WHERE id = ? AND missing_since IS NULL')
  const present: EnquiryFolder[] = []
  let made = 0
  let refused = 0
  let inARow = 0
  for (const folder of records) {
    let here = there.folders.has(foldName(folder.folderName))
    if (!here && folder.madeAt === null && inARow < MOST_REFUSALS_IN_A_ROW) {
      const outcome: { is: string } = there.others.has(foldName(folder.folderName)) ? { is: 'in_the_way' } : await makeOne(dir, folder.folderName, limitMs, make, ENQUIRY_SUB_FOLDERS)
      here = outcome.is === 'made' || outcome.is === 'there'
      if (here) {
        made++
        inARow = 0
      } else {
        refused++
        inARow++
      }
    }
    if (here) {
      seen.run(at, at, at, folder.id)
      present.push({ ...folder, madeAt: folder.madeAt ?? at, missingSince: null })
    } else if (folder.madeAt !== null) lost.run(at, at, folder.id)
  }
  if (made > 0) recordChange(db, SYSTEM_ACTOR, { action: 'files.folders.make', entity: 'file_location', summary: made === 1 ? 'Made or took a folder for an enquiry' : `Made or took folders for ${made} enquiries` }, now)
  if (refused > 0) log().child('files').warn('Some enquiries’ folders couldn’t be made.', { refused })
  return present
}
