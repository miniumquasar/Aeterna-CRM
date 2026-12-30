/**
 * Scans the client folders (block 11B; 08 §5.2). Owned by the files domain.
 *
 * scanLocation() brings the index up to date with the disk: it makes and
 * adopts the folders (folders.ts), walks each client's folder (walk.ts),
 * matches what it found to the index (match.ts), writes the result
 * (index-store.ts) and records the run in `file_scans`. A full scan first
 * gives every stored document its record, sealed (sealed-index.ts): the
 * documents store tells nobody when a document is added or renamed.
 *
 * The enquiries' folders (block 11C), under `Enquiries`, are walked in the
 * same way after the clients', so a file that is moved from an enquiry's
 * folder to a client's keeps its record. A folder there that is no enquiry's
 * is passed over.
 *
 * It only ever runs against the practice's own place, there and marked: the
 * marker is read before anything else, again whenever a walk could not read
 * something, and again before any record is marked missing. A drive pulled
 * out, a share that stopped answering or another disk under the same letter
 * marks nothing missing.
 *
 * It gives way. Everything in the main process shares one thread (04_TRD
 * GAP-TRD-10), so the folders are taken one at a time, each with its own
 * short writes; long lists are written in parts with a pause between; and
 * files' content is read one file at a time, only for as long as the run's
 * budget allows. A new file is recorded once its fingerprint is known, so
 * when the time runs out the files not yet read are left for the next run
 * and the run is recorded as not complete.
 *
 * It keeps little in memory: a folder's files that are where and as the
 * index has them are settled at once, and only what is left (new, changed,
 * moved, not found) is kept to be matched across the folders.
 *
 * Its own work grows with the number of files, not with its square: what is
 * left is matched once, and the new files are then read fifty at a time,
 * each lot settled against the records still open by its own content
 * (match.ts, settleRead()), never by matching every unread file again.
 *
 * The order of the writes matters, because a place is held once among a
 * folder's present records: records are marked missing first, then moved,
 * then changed, then new ones added. Names passed round in a ring (two files
 * that swapped names) are written by taking one record out of its place
 * first.
 *
 * Nothing here is audited: what a scan finds is an observation of the disk,
 * not a person's change (OD-147). The run's record names no client, no file
 * and no path.
 *
 * A scan of some folders only (`only`: those a change was noticed in) leaves
 * every other folder's records as they are. A file moved in from a folder it
 * did not walk is still followed, by its ID with its size and time; a record
 * is never taken from such a folder by its fingerprint, since the file may be
 * a copy. A file moved out to a folder it did not walk is missing until that
 * folder is scanned, and is then back with its record.
 *
 * It asks the disk again before it believes its own walk against a record.
 * The app adds, renames and moves files while a scan is walking, on this PC
 * and on others, and a folder's records are read after the folder was walked:
 * a record written in between names a file the walk could not have found
 * where the record says it is. So before a record is called missing, the
 * disk is asked for a file at its place, and a record whose file is there is
 * left as it is; and before a record is moved or brought back to where the
 * walk found its file, the disk is asked whether a file is still there, and
 * if none is the record is left as it is. What is left is
 * settled by the next scan, which finds the two agreeing. One question a
 * record, with no listing of its folder: after a folder of files is deleted,
 * thousands are asked.
 *
 * Two scans never run at once on a PC: a second call waits for the first.
 */
import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import type { FileScanCause } from '@shared/domain/files'
import { hashFile } from '../backup/crypto'
import type { Db } from '../db/connection'
import { nowIso } from '../db/sql'
import type { Emit } from '../events'
import { isInside } from '../records/comms/documents'
import { enquiryFoldersPresent, passEnquiryFolders } from './enquiry-folders'
import { clientFoldersNamed, folderPath, makeFolders, type FoldersOptions, type PlacedFolder } from './folders'
import { fileIndex, IndexRefusal, type IndexedFile } from './index-store'
import { settleLeftovers, type LeftoversSettled } from './leftovers'
import { codeOf, practiceLocation, REACH_LIMIT_MS, readMarker, within } from './location'
import { matchFound, openRecords, settleRead, type FoundFolder, type Matched, type MatchResult, type Placed } from './match'
import { ENQUIRIES_FOLDER, foldName } from './names'
import { reconcileSealed } from './sealed-index'
import { filesUnder, modifiedInstant, type WalkedFile, type WalkOptions } from './walk'

/** How many runs are kept in `file_scans`. */
export const KEEP_RUNS = 200

/** A record found where and as it was has its sighting written again once this old, not on every scan. */
export const SEEN_EVERY_MS = 24 * 60 * 60 * 1000

/** New files are matched and recorded after this many have been read, so a long first scan shows as it goes. */
const SETTLE_EVERY = 50

/** The most rows written in one go before the scan gives way. */
const WRITE_EVERY = 2_000

/** The most file IDs looked up before the scan gives way. */
const LOOK_UP_EVERY = 2_000

/** `files.changed` names the clients whose files changed, up to this many; past it, it says only that files changed. */
export const MOST_CLIENTS_NAMED = 50

export interface ScanRequest {
  cause: FileScanCause
  /** How long this run may spend reading files' content, in milliseconds. */
  budgetMs: number
  /** Who pressed Scan now; nobody for a job's run. */
  startedBy?: number | null
  /**
   * The names of the top-level folders to walk, in place of every client's:
   * those a change was noticed in. No folder is made or adopted then, a name
   * that is no client's folder is passed over, and the records of the folders
   * not walked are left as they are.
   */
  only?: readonly string[]
}

/** What the caller gives the scan, and what a test stands in. */
export interface ScanDeps {
  /** Reads a file's fingerprint; the backup's own by default. */
  hashFile?: (path: string) => Promise<{ sha256: string; bytes: number }>
  /** A clock that never goes back, in milliseconds, for the budget. */
  monotonicMs?: () => number
  /** The computer that runs the scan, for the run's record. */
  pcName?: string | null
  /** How long a share may take to answer one question. */
  limitMs?: number
  /** How long the read of one file's content may take, by its size. */
  readLimitMs?: (size: number) => number
  walk?: Pick<WalkOptions, 'readdir' | 'lstat' | 'mostFiles'>
  mkdir?: FoldersOptions['mkdir']
  /** Tells open screens that files changed; nothing is told without it. */
  emit?: Emit
}

export interface ScanCounts {
  /** Client folders walked. */
  folders: number
  /** Files found in them. */
  files: number
  added: number
  changed: number
  moved: number
  missing: number
  back: number
  /** Files whose content was not read before the time ran out: new ones, recorded once read, and changed ones. */
  leftOver: number
}

export type ScanOutcome =
  /** The place isn't there, isn't marked as the practice's, or didn't answer: nothing was looked at and no run is recorded. */
  | { ran: false; reason: 'not_ready' }
  /** `tidied` is there when the run settled something the app had been stopped in the middle of (leftovers.ts). */
  | ({ ran: true; scanId: number; complete: boolean; problem: string | null; tidied?: LeftoversSettled } & ScanCounts)

/** A found file, with its fingerprint once this run has read it. */
type ScanFile = WalkedFile & { sha256?: string | null }

const NOT_READY: ScanOutcome = { ran: false, reason: 'not_ready' }
const GONE = 'The client folders stopped answering during the scan.'

const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const many = (n: number, one: string, several: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : several}`

/** A minute, and a second for each megabyte: a share far slower than any in use still finishes, and one that hangs is given up on. */
const readLimit = (size: number): number => 60_000 + size / 1_000

function* parts<T>(list: readonly T[], size: number): Generator<T[]> {
  for (let from = 0; from < list.length; from += size) yield list.slice(from, from + size)
}

const placeKey = (folderId: number, relPath: string): string => `${folderId}:${relPath}`

/** Codes that say nothing has a name, as against a disk that did not answer. */
const NOT_THERE = new Set(['ENOENT', 'ENOTDIR'])

async function run(db: Db, root: string, request: ScanRequest, now: Date, deps: ScanDeps): Promise<ScanOutcome> {
  const limitMs = deps.limitMs ?? REACH_LIMIT_MS
  const clock = deps.monotonicMs ?? ((): number => performance.now())
  const hash = deps.hashFile ?? hashFile
  const readLimitMs = deps.readLimitMs ?? readLimit
  const startedMs = clock()

  const place = practiceLocation(db)
  if (place === null) return NOT_READY
  let real: string
  try {
    real = await within(limitMs, () => realpath(root))
  } catch {
    return NOT_READY
  }
  /** True while the place is there and carries the practice's own marker. */
  const ready = async (): Promise<boolean> => {
    const marker = await readMarker(real, limitMs)
    return marker.state === 'ok' && marker.id === place.id
  }
  if (!(await ready())) return NOT_READY

  let folders: PlacedFolder[]
  let notMade = 0
  if (request.only) {
    folders = clientFoldersNamed(db, request.only)
    // A change under Enquiries is told by that folder's name alone, so every enquiry's folder is walked.
    if (request.only.some((name) => foldName(name) === foldName(ENQUIRIES_FOLDER))) folders.push(...enquiryFoldersPresent(db))
  } else {
    const pass = await makeFolders(db, real, now, { limitMs, mkdir: deps.mkdir })
    if (!pass.reached || (pass.stopped && !(await ready()))) return NOT_READY
    folders = [...pass.present, ...(await passEnquiryFolders(db, real, now, { limitMs, mkdir: deps.mkdir }))]
    notMade = pass.problems.length
  }

  const at = nowIso(now)
  const scanId = Number(
    db
      .prepare('INSERT INTO file_scans (cause, started_at, pc_name, started_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(request.cause, at, deps.pcName ?? null, request.cause === 'manual' ? (request.startedBy ?? null) : null, at, at).lastInsertRowid
  )
  db.prepare('DELETE FROM file_scans WHERE id NOT IN (SELECT id FROM file_scans ORDER BY started_at DESC, id DESC LIMIT ?)').run(KEEP_RUNS)

  const counts: ScanCounts = { folders: 0, files: 0, added: 0, changed: 0, moved: 0, missing: 0, back: 0, leftOver: 0 }
  /** The folders whose files' records this run changed: what a screen shows of them is out of date. A sighting written again changes nothing a screen shows. */
  const touched = new Set<number>()
  const sinceStart = (): string => nowIso(new Date(now.getTime() + Math.max(0, Math.round(clock() - startedMs))))
  /** Tells open screens once, when the run wrote anything, whose files changed. */
  const tell = (when?: string): void => {
    if (deps.emit === undefined || touched.size === 0) return
    const clientOf = db.prepare('SELECT client_id FROM file_folders WHERE id = ?').pluck()
    const clients = new Set<number>()
    let enquiries = false
    for (const folderId of touched) {
      const clientId = clientOf.get(folderId)
      if (typeof clientId === 'number') clients.add(clientId)
      else enquiries = true
    }
    const clientIds = clients.size > MOST_CLIENTS_NAMED ? null : [...clients].sort((a, b) => a - b)
    deps.emit('files.changed', { clientIds, ...(enquiries ? { enquiries } : {}), at: when ?? sinceStart() })
  }
  let tidied: LeftoversSettled = { givenBack: 0, cleared: 0 }
  const finish = (complete: boolean, problem: string | null): ScanOutcome => {
    const finishedAt = sinceStart()
    db.prepare(
      'UPDATE file_scans SET finished_at = ?, complete = ?, folders = ?, files = ?, added = ?, changed = ?, moved = ?, missing = ?, back = ?, left_over = ?, problem = ?, updated_at = ? WHERE id = ?'
    ).run(finishedAt, complete ? 1 : 0, counts.folders, counts.files, counts.added, counts.changed, counts.moved, counts.missing, counts.back, counts.leftOver, problem, finishedAt, scanId)
    tell(finishedAt)
    return { ran: true, scanId, complete, problem, ...counts, ...(tidied.givenBack + tidied.cleared > 0 ? { tidied } : {}) }
  }

  try {
    // Every client's stored documents are in the index before the folders are walked; a scan of a few folders leaves that to the next full one.
    if (!request.only) reconcileSealed(db, null, now, touched)
    const index = fileIndex(db)
    const folderOf = new Map<number, PlacedFolder>()
    /** Records found where and as they were: settled, and no file elsewhere can be one of them. */
    const settled = new Set<number>()
    const openRows: IndexedFile[] = []
    const openFound: FoundFolder<ScanFile>[] = []
    /** Records at their place whose content is still to be read: changed ones, and ones an earlier run left. */
    const toReadAgain: Matched<ScanFile>[] = []
    const sightingDue = nowIso(new Date(now.getTime() - SEEN_EVERY_MS))
    let unreadPlaces = 0
    let tooMany = false
    /** Records not found where and as they were, though the walk saw a file at their place under some spelling of its name: a file the disk shows there now is that other file. */
    const walkSaw = new Set<number>()
    /** The app's own working files the walk passed over. */
    const unfinished: string[] = []

    // Each folder in turn: walk it, and settle what is where and as the index has it.
    for (const folder of folders) {
      folderOf.set(folder.id, folder)
      const dir = folderPath(real, folder)
      const { files, report } = await filesUnder(dir, { limitMs, unfinished: (diskPath) => void unfinished.push(join(dir, ...diskPath.split('/'))), ...deps.walk })
      if ((report.unread.length > 0 || report.stopped === 'failures') && !(await ready())) return finish(false, GONE)
      counts.folders++
      counts.files += files.length
      unreadPlaces += report.unread.length
      if (report.stopped === 'too_many') tooMany = true
      const walked: FoundFolder<ScanFile> = { folderId: folder.id, files, unread: report.unread, stopped: report.stopped !== null }
      const rows = index.presentIn(folder.id)
      const { seen } = matchFound(rows, [walked])
      const due = seen.filter(({ row, file }) => row.lastSeenAt === null || row.lastSeenAt < sightingDue || (row.fileId === null && file.fileId !== null))
      if (due.length > 0) {
        db.transaction(() => {
          for (const { row, file } of due) index.markSeen(row.id, file.fileId, now)
        })()
      }
      const here = new Set<ScanFile>()
      for (const sighting of seen) {
        settled.add(sighting.row.id)
        here.add(sighting.file)
        if (sighting.row.sha256 === null && sighting.file.size <= MAX_DOCUMENT_BYTES) toReadAgain.push(sighting)
      }
      const unsettled = rows.filter((row) => !settled.has(row.id))
      if (unsettled.length > 0) {
        const walkedAt = new Set(files.map((file) => foldName(file.relPath)))
        for (const row of unsettled) {
          if (walkedAt.has(foldName(row.relPath))) walkSaw.add(row.id)
          openRows.push(row)
        }
      }
      openFound.push({ ...walked, files: files.filter((file) => !here.has(file)) })
    }

    // What the app was stopped in the middle of, once every folder has been looked at. A file that has its name back is found by the next scan.
    if (!request.only) tidied = await settleLeftovers(unfinished, clock(), { limitMs })

    let readStartedMs: number | null = null
    const timeLeft = (): boolean => {
      readStartedMs ??= clock()
      return clock() - readStartedMs < request.budgetMs
    }
    /** The fingerprint of a found file, or null when it can't be read now or is no longer the file the walk saw. */
    const fingerprintOf = async (found: Placed<ScanFile>): Promise<string | null> => {
      // Every file found was found in a folder this run walked.
      const folder = folderOf.get(found.folderId) as PlacedFolder
      try {
        const path = await within(limitMs, () => realpath(join(folderPath(real, folder), ...found.file.diskPath.split('/'))))
        if (!isInside(real, path)) return null
        const read = await within(readLimitMs(found.file.size), () => hash(path))
        const after = await within(limitMs, () => lstat(path, { bigint: true }))
        const same = after.isFile() && read.bytes === found.file.size && Number(after.size) === found.file.size && modifiedInstant(after.mtimeNs) === found.file.modifiedAt
        return same ? read.sha256 : null
      } catch {
        return null
      }
    }

    /** Moves refused because a record that is not yet settled holds the place; tried again after each write. */
    let waiting: Matched<ScanFile>[] = []
    let notWritten = 0

    /** Writes moves and files back, in an order that leaves each place free before it is taken. */
    const writeMoves = (moves: readonly Matched<ScanFile>[]): Matched<ScanFile>[] => {
      const refused: Matched<ScanFile>[] = []
      if (moves.length === 0) return refused
      const holder = new Map<string, Matched<ScanFile>>()
      for (const move of moves) if (move.row.state === 'present') holder.set(placeKey(move.row.folderId, move.row.relPath), move)
      const left = new Set(moves)
      /** Records taken out of their place so that a ring of names can turn. */
      const parked = new Set<number>()
      db.transaction(() => {
        while (left.size > 0) {
          let wrote = false
          for (const move of left) {
            const blocker = holder.get(placeKey(move.folderId, move.file.relPath))
            if (blocker !== undefined && blocker !== move && left.has(blocker) && !parked.has(blocker.row.id)) continue
            left.delete(move)
            wrote = true
            const to = { folderId: move.folderId, relPath: move.file.relPath }
            const wasMissing = move.row.state === 'missing'
            try {
              // A record taken out of its place, in this write or one before it, is missing in the table by now: it goes back, at its new place.
              const took = (!wasMissing && index.markMoved(move.row.id, to, move.file, now)) || index.markBack(move.row.id, to, move.file, now)
              if (!took) continue
              if (wasMissing) counts.back++
              else counts.moved++
              touched.add(move.row.folderId).add(move.folderId)
            } catch (err) {
              if (!(err instanceof IndexRefusal)) throw err
              if (err.reason === 'place_taken') refused.push(move)
              else notWritten++
            }
          }
          if (wrote) continue
          // Every move left waits on another: names passed round in a ring. The record in the first one's way is taken out of its place, and is put at its new one when its turn comes.
          const [stuck] = left
          const inTheWay = holder.get(placeKey(stuck.folderId, stuck.file.relPath)) as Matched<ScanFile>
          index.markMissing(inTheWay.row.id, now)
          parked.add(inTheWay.row.id)
        }
      })()
      return refused
    }

    /** What the disk has at a place now: a file, nothing, or no answer. Every file found, and every record called missing, is of a folder this run walked. */
    const nowAt = async (folderId: number, placeOnDisk: string): Promise<'file' | 'nothing' | 'unanswered'> => {
      const folder = folderOf.get(folderId) as PlacedFolder
      try {
        return (await within(limitMs, () => lstat(join(folderPath(real, folder), ...placeOnDisk.split('/'))))).isFile() ? 'file' : 'nothing'
      } catch (err) {
        return NOT_THERE.has(codeOf(err)) ? 'nothing' : 'unanswered'
      }
    }
    /**
     * Of the records the walk did not find, those to call missing. A record
     * whose file is there now was written after its folder was walked, and is
     * left as it is; so is one the disk gave no answer for. A record the walk
     * saw another file at the place of is missing whatever is there now.
     */
    const goneFromDisk = async (rows: readonly IndexedFile[]): Promise<IndexedFile[]> => {
      const gone: IndexedFile[] = []
      for (const row of rows) if (walkSaw.has(row.id) || (await nowAt(row.folderId, row.relPath)) === 'nothing') gone.push(row)
      return gone
    }
    /** Of the records to move or bring back, those with a file still where the walk found theirs. A file renamed or moved since is not there, and its record already says where it is. */
    const stillFound = async (moves: readonly Matched<ScanFile>[]): Promise<Matched<ScanFile>[]> => {
      const kept: Matched<ScanFile>[] = []
      for (const move of moves) if ((await nowAt(move.folderId, move.file.diskPath)) === 'file') kept.push(move)
      return kept
    }

    /** Writes what a matching, or the settling of a lot of files read, came to. Answers false when the place went away before a record could be called missing. */
    const write = async (result: Pick<MatchResult<ScanFile>, 'missing' | 'moved' | 'back' | 'added'> & { changed?: Matched<ScanFile>[] }): Promise<boolean> => {
      if (result.missing.length > 0 && !(await ready())) return false
      for (const part of parts(await goneFromDisk(result.missing), WRITE_EVERY)) {
        db.transaction(() => {
          for (const row of part) {
            if (!index.markMissing(row.id, now)) continue
            counts.missing++
            touched.add(row.folderId)
          }
        })()
        await breathe()
      }
      waiting = writeMoves([...waiting, ...(await stillFound([...result.moved, ...result.back]))])
      for (const part of parts(result.changed ?? [], WRITE_EVERY)) {
        db.transaction(() => {
          for (const change of part) {
            if (!index.markChanged(change.row.id, change.file, now)) continue
            counts.changed++
            touched.add(change.row.folderId)
            if (change.file.size <= MAX_DOCUMENT_BYTES) toReadAgain.push(change)
          }
        })()
        await breathe()
      }
      for (const part of parts(result.added, WRITE_EVERY)) {
        db.transaction(() => {
          for (const { folderId, file } of part) {
            try {
              index.insertFound({ folderId, relPath: file.relPath }, file, file.sha256 ?? null, now)
              counts.added++
              touched.add(folderId)
            } catch (err) {
              if (!(err instanceof IndexRefusal)) throw err
              notWritten++
            }
          }
        })()
        await breathe()
      }
      return true
    }

    // What is left, across the folders: new, changed, moved and not found.
    /** New files this run has not read: the next run starts with them. */
    let unread = 0
    if (openRows.length > 0 || openFound.some((folder) => folder.files.length > 0)) {
      const known = new Set(openRows.map((row) => row.id))
      const alsoOpen = (row: IndexedFile): void => {
        if (known.has(row.id) || settled.has(row.id)) return
        known.add(row.id)
        openRows.push(row)
      }
      // A found file may be a record's from a folder this scan did not walk: its ID says so.
      let looked = 0
      for (const folder of openFound) {
        for (const file of folder.files) {
          if (file.fileId !== null) index.byFileId(file.fileId).forEach(alsoOpen)
          if (++looked % LOOK_UP_EVERY === 0) await breathe()
        }
      }
      if (looked > 0) index.missingRows().forEach(alsoOpen)

      const first = matchFound(openRows, openFound)
      if (!(await write(first))) return finish(false, GONE)
      // The new files are read a few at a time and each lot is settled as it is read, so a long first scan shows as it goes.
      const open = openRecords(openRows, first)
      const toRead = first.toRead
      unread = toRead.length
      let next = 0
      for (;;) {
        const lot: Placed<ScanFile>[] = []
        while (next < toRead.length && lot.length < SETTLE_EVERY && timeLeft()) {
          const found = toRead[next++]
          const sha256 = await fingerprintOf(found)
          // A file that can't be read now is left for the next run, and a record it could be stays held.
          if (sha256 === null) continue
          found.file.sha256 = sha256
          lot.push(found)
        }
        if (lot.length === 0) break
        unread -= lot.length
        if (!(await write(settleRead(open, lot)))) return finish(false, GONE)
      }
    }

    // With the time that is left: the content of the files that changed, and of those an earlier run left unread.
    let notReadAgain = 0
    const fingerprints: Array<[IndexedFile, string]> = []
    const writeFingerprints = (): void => {
      if (fingerprints.length === 0) return
      db.transaction(() => {
        // A fingerprint says which other files hold the same content, which a client's list of files shows.
        for (const [row, sha256] of fingerprints) if (index.setFingerprint(row.id, sha256, now)) touched.add(row.folderId)
      })()
      fingerprints.length = 0
    }
    for (const again of toReadAgain) {
      const sha256 = timeLeft() ? await fingerprintOf(again) : null
      if (sha256 === null) {
        notReadAgain++
        continue
      }
      fingerprints.push([again.row, sha256])
      if (fingerprints.length >= SETTLE_EVERY) writeFingerprints()
    }
    writeFingerprints()

    counts.leftOver = unread + notReadAgain
    const problems: string[] = []
    if (unreadPlaces > 0) problems.push(`${many(unreadPlaces, 'place', 'places')} in the client folders could not be read.`)
    if (tooMany) problems.push('A client folder holds more files than AETERNA CRM indexes.')
    if (notMade > 0) problems.push(`${many(notMade, 'client folder', 'client folders')} could not be made or matched to a client.`)
    // A move that waits on a file still to be read is not a problem: the next run carries on.
    const stuck = notWritten + (unread === 0 ? waiting.length : 0)
    if (stuck > 0) problems.push(`${many(stuck, 'file’s record', 'files’ records')} could not be written.`)
    return finish(counts.leftOver === 0 && problems.length === 0 && waiting.length === 0, problems.length > 0 ? problems.join(' ') : null)
  } catch (err) {
    // The run's record says it was cut short: no finish time, and why in words. What it wrote before then is still told.
    db.prepare('UPDATE file_scans SET problem = ?, updated_at = ? WHERE id = ?').run('The scan stopped on an error.', nowIso(now), scanId)
    tell()
    throw err
  }
}

let last: Promise<unknown> = Promise.resolve()

/**
 * Scans the practice's client folders at `root`, or only the folders named
 * in `request.only`, and records the run. Never throws for what the disk
 * does; a place that isn't ready answers `{ ran: false }` and records no run.
 */
export function scanLocation(db: Db, root: string, request: ScanRequest, now: Date = new Date(), deps: ScanDeps = {}): Promise<ScanOutcome> {
  const mine = last.then(() => run(db, root, request, now, deps))
  // The next scan waits for this one, whether it ends well or not.
  last = mine.catch(() => undefined)
  return mine
}
