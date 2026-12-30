/**
 * Where a client's files are on this PC's disk, and how a file is given its
 * name there (block 11B; 08 §5.4; docs/04_TRD.md §9.19, "Inside the place").
 * Owned by the files domain.
 *
 * What a person does to a file through the app (add.ts, open.ts, change.ts)
 * needs the same few things of the disk. They are here, so that each is done
 * one way:
 *
 *   folderOnDisk()     a client's folder, by its record: straight under the
 *                      place's real path, a real folder and never a link
 *   subFolderName()    what a screen may name as a sub-folder: one part of
 *                      a path, and nothing the scan would pass over
 *   subFolderOnDisk()  that sub-folder, as the folder spells it. One a new
 *                      folder starts with is made if it has gone; any other
 *                      must be there
 *   namesIn()          the names a folder has taken, whatever holds them
 *   takenIn()          the names taken in a sub-folder: those, and any the
 *                      index still has there
 *   freeName()         'Letter.pdf', then 'Letter (2).pdf', 'Letter (3).pdf'
 *   placeNew()         gives a file the app has just written its name
 *   moveTo()           gives a file that is already someone's another name
 *   isKept()           whether the scan would index a name
 *   fileOnDisk()       the file a record names, looked for part by part
 *   factsOf()          a file's size, time and ID, as the index keeps them
 *
 * A screen never sends a path (docs/04_TRD.md §5.8) and the database holds
 * none. Every path here is built from this PC's path to the place, a
 * folder's name and a record's place inside it, each part asked of the disk
 * itself (lstat), so nothing is reached through a link, and what comes out
 * is checked to lie inside the place. Who may see the client is the
 * caller's to settle first: nothing here checks it.
 *
 * Nothing replaces a file. A name is taken when anything in the folder has
 * it, however its letters are written (foldName()): on a disk that tells
 * 'A.pdf' from 'a.pdf' the app still gives the second file a number, so the
 * folder reads the same on every PC. A file the app has just written is
 * given its name by a hard link, which the system refuses when the name is
 * taken, and its working name then goes; where a disk has no hard links (FAT,
 * some shares) the name is looked for and then taken by a rename. Its record
 * is written the moment it has its name, so that a scan can't record it
 * first (placeNew()). A file
 * that is already someone's is only ever renamed, after the name was looked
 * for: a rename fails cleanly while a program has the file open, where a
 * link would leave it under both names. Between the look and the rename
 * another PC could take the name; on such a disk nothing here can close
 * that gap, and it is a few thousandths of a second wide.
 *
 * Every read gives up after REACH_LIMIT_MS, so a share that stops answering
 * holds nothing up, and a refusal's words never hold a path. A brief lock by
 * another program (a virus scanner opening a new file) is waited out for
 * about a second.
 */
import type { BigIntStats } from 'node:fs'
import { link, lstat, mkdir, readdir, realpath, rename, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { Db } from '../db/connection'
import { nowIso } from '../db/sql'
import { conflict, invalid, notFound } from '../ipc/errors'
import { isInside, safeFileName } from '../records/comms/documents'
import { isTransientLock } from '../system/atomic-write'
import { fileIdOf } from './file-id'
import { ENQUIRY_SUB_FOLDERS, enquiryFolder, type EnquiryFolder } from './enquiry-folders'
import { folderOfClient, folderPath, makeOne, type ClientFolder, type PlacedFolder } from './folders'
import type { FileFacts } from './index-store'
import { codeOf, MARKER_FILE, REACH_LIMIT_MS, within } from './location'
import { ENQUIRIES_FOLDER, foldName, SUB_FOLDERS } from './names'
import { isPassedOver, isShortcut, modifiedInstant } from './walk'

/** The place can't be read just now: a drive unplugged, a share that is down. */
export const NOT_REACHED = 'The client folders can’t be reached just now. Check the drive or the network, then try again.'
/** The client's folder has a record and has never been made. */
export const FOLDER_NOT_MADE = 'This client’s folder hasn’t been made yet. Make the folder first.'
/** The client's folder was made and is not there. */
export const FOLDER_MISSING = 'This client’s folder is missing from the client folders. Make the folder again first.'
/** Something that is not a folder has the folder's name. */
export const FOLDER_IN_THE_WAY = 'A file or a link has the name of this client’s folder in the client folders, so its files can’t be reached. Move it or rename it, then try again.'
/** Something that is not a folder has the name of an enquiry's folder, or of `Enquiries` itself. */
export const ENQUIRY_IN_THE_WAY = 'A file or a link has the name of this enquiry’s folder, or of the Enquiries folder, so its files can’t be reached. Move it or rename it, then try again.'
/** An enquiry's folder couldn't be made. */
export const ENQUIRY_NOT_MADE = 'The enquiry’s folder couldn’t be made. Check that this Windows or Mac account can save into the client folders and that the drive has room, then try again.'
/** The request named something that can't be a sub-folder. */
export const NOT_A_SUB_FOLDER = 'Choose one of the client’s sub-folders.'
/** The request named a sub-folder the client's folder doesn't have. */
export const NO_SUCH_SUB_FOLDER = 'That sub-folder isn’t in the client’s folder. Choose one that is.'
/** Something that is not a folder has the sub-folder's name. */
export const SUB_FOLDER_IN_THE_WAY = 'A file or a link has that sub-folder’s name in the client’s folder. Move it or rename it, then try again.'
/** A sub-folder the folder had lost couldn't be made again. */
export const SUB_FOLDER_NOT_MADE = 'The sub-folder couldn’t be made. Check that this Windows or Mac account can save into the client folders and that the drive has room, then try again.'

/** The steps that change the disk. A test stands in for one to act as a disk here can't be made to: no hard links, a file another program holds. */
export interface PlaceSteps {
  link(from: string, to: string): Promise<void>
  unlink(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  mkdir(path: string): Promise<unknown>
}

/** What these need of this PC. */
export interface PlaceDeps {
  /** This PC's path to the place, which the caller has just found ready (locationState()). */
  root: string
  /** How long one read of the disk may take. */
  limitMs?: number
  /** Stand-ins for the steps that change the disk (tests). */
  steps?: Partial<PlaceSteps>
}

/** What the steps that need no place take. */
export type StepDeps = Pick<PlaceDeps, 'limitMs' | 'steps'>

/** A folder on this PC's disk: a client's, unless it says otherwise. */
export interface FolderOnDisk<F extends PlacedFolder = ClientFolder> {
  folder: F
  /** The place's real path. */
  root: string
  /** The folder's own path: straight under the place, or under `Enquiries` in it for an enquiry's; and a real folder. */
  dir: string
}

/** A sub-folder of a client's folder on this PC's disk. */
export interface SubFolderOnDisk {
  /** Its name as the index writes it: in NFC. */
  name: string
  /** Its path, as the disk spells it. */
  path: string
}

/** What the disk has where a record says a file is. */
export type OnDisk =
  /** The file, by the path the disk spells. */
  | { is: 'file'; path: string; facts: FileFacts }
  /** Nothing has the name: the file was moved, renamed or deleted outside the app. */
  | { is: 'gone' }
  /** Something else has the name, or a link stands in the way: a folder, a link, a device. */
  | { is: 'not_a_file' }

const limitOf = (deps: Pick<PlaceDeps, 'limitMs'>): number => deps.limitMs ?? REACH_LIMIT_MS
const stepsOf = (deps: Pick<PlaceDeps, 'steps'>): PlaceSteps => ({ link, unlink, rename, mkdir, ...deps.steps })

/** Codes that say a name is not there, as against a disk that did not answer. */
const NOT_THERE = new Set(['ENOENT', 'ENOTDIR'])

/** How often a step is tried while another program briefly holds the file, and the longest wait between two tries. */
const TRIES = 6
const LONGEST_WAIT_MS = 400

/** Runs a step on a file, trying again while another program briefly holds it (Windows: a virus scanner, the search indexer). */
async function patiently<T>(step: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step()
    } catch (err) {
      if (attempt >= TRIES || !isTransientLock(err)) throw err
      await new Promise((resolve) => setTimeout(resolve, Math.min(LONGEST_WAIT_MS, 25 * 2 ** attempt)))
    }
  }
}

/** What has a name: a real folder, something else (a file, a link), nothing, or a disk that gave no answer. */
async function whatIs(path: string, limitMs: number): Promise<'folder' | 'other' | 'nothing' | 'unanswered'> {
  try {
    return (await within(limitMs, () => lstat(path))).isDirectory() ? 'folder' : 'other'
  } catch (err) {
    return NOT_THERE.has(codeOf(err)) ? 'nothing' : 'unanswered'
  }
}

/** True while the place itself still answers, so that a name not found is the name's and not the drive's. */
async function placeAnswers(root: string, limitMs: number): Promise<boolean> {
  try {
    return (await within(limitMs, () => lstat(join(root, MARKER_FILE)))).isFile()
  } catch {
    return false
  }
}

/**
 * The client's folder on this PC's disk, for a client whose record says it
 * is made. Refused, in words that say what to do, when it has never been
 * made, when it has gone, when something else has its name, and when the
 * place can't be read.
 */
export async function folderOnDisk(db: Db, clientId: number, deps: PlaceDeps): Promise<FolderOnDisk> {
  const limitMs = limitOf(deps)
  const folder = folderOfClient(db, clientId)
  if (!folder || folder.madeAt === null) throw conflict(FOLDER_NOT_MADE)
  if (folder.missingSince !== null) throw conflict(FOLDER_MISSING)
  let root: string
  try {
    root = await within(limitMs, () => realpath(deps.root))
  } catch {
    throw conflict(NOT_REACHED)
  }
  const dir = folderPath(root, folder)
  // One part of a path, inside the place: the table's own rule, held again here before the disk is asked.
  if (basename(dir) !== folder.folderName || !isInside(root, dir)) throw conflict(FOLDER_MISSING)
  const what = await whatIs(dir, limitMs)
  if (what === 'other') throw conflict(FOLDER_IN_THE_WAY)
  // Not found: the folder went since the last scan, unless it is the place that went.
  if (what !== 'folder') throw conflict(what === 'nothing' && (await placeAnswers(root, limitMs)) ? FOLDER_MISSING : NOT_REACHED)
  return { folder, root, dir }
}

/**
 * An enquiry's folder on this PC's disk (block 11C). Unlike a client's, it is
 * made here when it isn't there, whether it never was or has gone: an enquiry
 * is new, and nobody has to be asked. Nothing is ever made through a link, or
 * in the place of a file. Refused in words when it can't be reached or made.
 */
export async function enquiryFolderOnDisk(db: Db, folderId: number, deps: PlaceDeps, now: Date): Promise<FolderOnDisk<EnquiryFolder>> {
  const limitMs = limitOf(deps)
  const folder = enquiryFolder(db, folderId)
  if (!folder) throw notFound('That enquiry no longer has a folder.')
  let root: string
  try {
    root = await within(limitMs, () => realpath(deps.root))
  } catch {
    throw conflict(NOT_REACHED)
  }
  const make = (path: string): Promise<unknown> => stepsOf(deps).mkdir(path)
  /** Makes one that isn't there, straight under a folder that is; true when this is what made it. */
  const have = async (parent: string, name: string, subFolders: ReadonlyArray<{ name: string }>): Promise<boolean> => {
    const what = await whatIs(join(parent, name), limitMs)
    if (what === 'folder') return false
    if (what === 'other') throw conflict(ENQUIRY_IN_THE_WAY)
    if (what === 'unanswered' || !(await placeAnswers(root, limitMs))) throw conflict(NOT_REACHED)
    const made = await makeOne(parent, name, limitMs, make, subFolders)
    if (made.is === 'in_the_way') throw conflict(ENQUIRY_IN_THE_WAY)
    if (made.is === 'refused') throw conflict(ENQUIRY_NOT_MADE)
    return made.is === 'made'
  }
  await have(root, ENQUIRIES_FOLDER, [])
  const made = await have(join(root, ENQUIRIES_FOLDER), folder.folderName, ENQUIRY_SUB_FOLDERS)
  if (made || folder.madeAt === null || folder.missingSince !== null) {
    const at = nowIso(now)
    db.prepare('UPDATE file_folders SET made_at = COALESCE(made_at, ?), seen_at = ?, missing_since = NULL, updated_at = ? WHERE id = ?').run(at, at, at, folder.id)
  }
  return { folder: { ...folder, madeAt: folder.madeAt ?? nowIso(now), missingSince: null }, root, dir: folderPath(root, folder) }
}

/**
 * What a screen may name as a sub-folder: one part of a path, in NFC, that a
 * disk can hold and the scan would not pass over. Anything else is refused
 * as `invalid` on `subFolder`: a path, a name that climbs out, a hidden name.
 */
export function subFolderName(value: unknown): string {
  const name = typeof value === 'string' ? value.normalize('NFC').trim() : ''
  // safeFileName() leaves a name alone only when it is one part of a path with nothing a disk refuses in it.
  if (!name || safeFileName(name, '') !== name || isPassedOver(name)) throw invalid(NOT_A_SUB_FOLDER, 'subFolder')
  return name
}

/** The names in a folder, as the disk spells them. */
async function listing(path: string, limitMs: number): Promise<string[]> {
  try {
    return await within(limitMs, () => readdir(path))
  } catch {
    throw conflict(NOT_REACHED)
  }
}

/**
 * The sub-folder of a client's folder to put a file in, as the folder
 * spells it. `wanted` is a name subFolderName() passed. One of the
 * sub-folders a new folder starts with is made when the folder has lost it;
 * any other must be there. A link is never taken for a folder.
 */
export async function subFolderOnDisk(dir: string, wanted: string, deps: PlaceDeps): Promise<SubFolderOnDisk> {
  const limitMs = limitOf(deps)
  const folded = foldName(wanted)
  const spelled = (await listing(dir, limitMs)).filter((name) => foldName(name) === folded).sort()
  // On a disk that tells two spellings apart, the one asked for; otherwise the one there is.
  const there = spelled.find((name) => name.normalize('NFC') === wanted) ?? spelled[0]
  if (there !== undefined) {
    const path = join(dir, there)
    const what = await whatIs(path, limitMs)
    // Listed and then not to be had: it went meanwhile, the disk stopped answering, or its name can't be written the way the disk holds it.
    if (what !== 'folder') throw conflict(what === 'other' ? SUB_FOLDER_IN_THE_WAY : NOT_REACHED)
    return { name: there.normalize('NFC'), path }
  }
  const readyMade = SUB_FOLDERS.find((sub) => foldName(sub.name) === folded)
  if (!readyMade) throw invalid(NO_SUCH_SUB_FOLDER, 'subFolder')
  const path = join(dir, readyMade.name)
  try {
    await within(limitMs, () => stepsOf(deps).mkdir(path))
  } catch (err) {
    // Made by another PC since the listing: then it is there, which is all that was wanted.
    if (codeOf(err) !== 'EEXIST') throw conflict(SUB_FOLDER_NOT_MADE)
  }
  return { name: readyMade.name, path }
}

/** The names a folder has taken, each folded, whatever holds it: a file, a folder or a link. */
export async function namesIn(path: string, deps: Pick<PlaceDeps, 'limitMs'>): Promise<Set<string>> {
  return new Set((await listing(path, limitOf(deps))).map(foldName))
}

/**
 * The names taken in a sub-folder of a client's folder, each folded: by
 * anything the sub-folder holds, and by any file the index still has there,
 * since a file deleted since the last scan keeps its place until a scan says
 * so. `folderId` is the record of the client's folder the sub-folder is in.
 * A file that is missing has given its name up.
 */
export async function takenIn(db: Db, folderId: number, sub: SubFolderOnDisk, deps: Pick<PlaceDeps, 'limitMs'>): Promise<Set<string>> {
  const taken = await namesIn(sub.path, deps)
  const recorded = db.prepare("SELECT rel_path FROM client_files WHERE folder_id = ? AND state = 'present'").pluck().all(folderId) as string[]
  // What follows the sub-folder's name is a file's name there, or a place deeper in, which is no name and takes none.
  for (const relPath of recorded) if (relPath.startsWith(`${sub.name}/`)) taken.add(foldName(relPath.slice(sub.name.length + 1)))
  return taken
}

/** The name itself, or the first of 'name (2).pdf', 'name (3).pdf' and so on that nothing has taken, however its letters are written. */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(foldName(name))) return name
  const ending = extname(name)
  const stem = ending ? name.slice(0, -ending.length) : name
  for (let n = 2; ; n++) {
    const numbered = `${stem} (${n})${ending}`
    if (!taken.has(foldName(numbered))) return numbered
  }
}

/** True for a name the app keeps in a client's folder: one the scan would index, so the file keeps its record. */
export const isKept = (name: string): boolean => !isPassedOver(name) && !isShortcut(name)

/** True when nothing has the name. A disk that doesn't answer is thrown. */
async function isFree(path: string, limitMs: number): Promise<boolean> {
  try {
    await within(limitMs, () => lstat(path))
    return false
  } catch (err) {
    if (codeOf(err) !== 'ENOENT') throw err
    return true
  }
}

/**
 * Gives a file the app has just written, under a working name in the same
 * folder, its own name. Answers false, with the working file left as it
 * was, when the name is taken; the caller then tries the next name.
 *
 * `record` is what the caller writes of the file: its row in the index. It
 * is run the moment the file has its name, before anything else is waited
 * for, so nothing else can record the file first: a scan that a change in
 * the folder has just started would otherwise find the file while its
 * working name was still being removed, and record it as found in the
 * folder, added by nobody. If `record` throws, the name is given up again,
 * the working file is left for the caller to remove, and the fault is
 * passed on.
 */
export async function placeNew(working: string, to: string, deps: StepDeps, record: () => void = () => undefined): Promise<boolean> {
  const limitMs = limitOf(deps)
  const steps = stepsOf(deps)
  let linked = true
  try {
    await within(limitMs, () => steps.link(working, to))
  } catch {
    // The name is taken, or this disk has no hard links: look for the name, and take it if it is free.
    if (!(await isFree(to, limitMs))) return false
    await patiently(() => within(limitMs, () => steps.rename(working, to)))
    linked = false
  }
  try {
    record()
  } catch (err) {
    await within(limitMs, () => (linked ? steps.unlink(to) : steps.rename(to, working))).catch(() => undefined)
    throw err
  }
  // Linked, the file has both names and the working one goes. If it can't be removed it is left: the file is whole under its own name, and the scan passes a working name over.
  if (linked) await patiently(() => within(limitMs, () => steps.unlink(working))).catch(() => undefined)
  return true
}

/**
 * Gives a file that is already in a folder another name, in that folder or
 * another of the same disk. Answers false, with the file left where it was,
 * when the name is taken. `sameFile` says the new name is the old one
 * written another way (its case, or how an accent is stored), which a disk
 * that folds names would report as taken by the file itself.
 */
export async function moveTo(from: string, to: string, deps: StepDeps, sameFile = false): Promise<boolean> {
  const limitMs = limitOf(deps)
  if (!sameFile && !(await isFree(to, limitMs))) return false
  await patiently(() => within(limitMs, () => stepsOf(deps).rename(from, to)))
  return true
}

/** A file's size, modified time and operating-system ID as the index keeps them, or null for anything but a regular file. */
export async function factsOf(path: string, deps: Pick<PlaceDeps, 'limitMs'>): Promise<FileFacts | null> {
  const stats = await within(limitOf(deps), () => lstat(path, { bigint: true }))
  return stats.isFile() ? { size: Number(stats.size), modifiedAt: modifiedInstant(stats.mtimeNs), fileId: fileIdOf(stats) } : null
}

/**
 * The file a record names, in a client's folder: `relPath` is the record's
 * place, with / between its parts and each part in NFC. Each part is asked
 * of the disk in turn, so a link put where a folder or the file was is never
 * followed. A part not found as written is looked for in its folder's
 * listing by the name that is the same in NFC: a Mac may store 'é' as two
 * characters, and on a disk that tells the two forms apart only its own
 * spelling opens the file. A disk that doesn't answer is refused in words.
 */
export async function fileOnDisk(place: Pick<FolderOnDisk, 'root' | 'dir'>, relPath: string, deps: Pick<PlaceDeps, 'limitMs'>): Promise<OnDisk> {
  const limitMs = limitOf(deps)
  const folders = relPath.split('/')
  // A place is never empty (the table's own rule), so it has a last part: the file's name.
  const fileName = folders.pop() as string
  /** What a folder has under a name, by the path the disk spells; null when nothing has it. */
  const find = async (folder: string, name: string): Promise<{ path: string; stats: BigIntStats } | null> => {
    const asWritten = join(folder, name)
    try {
      return { path: asWritten, stats: await within(limitMs, () => lstat(asWritten, { bigint: true })) }
    } catch (err) {
      if (!NOT_THERE.has(codeOf(err))) throw err
    }
    const spelled = (await within(limitMs, () => readdir(folder))).find((other) => other !== name && other.normalize('NFC') === name)
    if (spelled === undefined) return null
    const asSpelled = join(folder, spelled)
    return { path: asSpelled, stats: await within(limitMs, () => lstat(asSpelled, { bigint: true })) }
  }
  try {
    let folder = place.dir
    for (const part of folders) {
      const found = await find(folder, part)
      if (!found) return { is: 'gone' }
      if (!found.stats.isDirectory()) return { is: 'not_a_file' }
      folder = found.path
    }
    const found = await find(folder, fileName)
    if (!found) return { is: 'gone' }
    // Every part was a real folder and this a real file, so this is the file's own path; it is held once more against the place.
    if (!found.stats.isFile() || !isInside(place.root, found.path)) return { is: 'not_a_file' }
    return { is: 'file', path: found.path, facts: { size: Number(found.stats.size), modifiedAt: modifiedInstant(found.stats.mtimeNs), fileId: fileIdOf(found.stats) } }
  } catch {
    // The disk did not answer, or a part went between two reads: nothing can be said of the file just now.
    throw conflict(NOT_REACHED)
  }
}
