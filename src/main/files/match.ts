/**
 * Matches what a scan found to the index (block 11B; 08 §5.2). Owned by the
 * files domain.
 *
 * matchFound() is a pure function: it reads the index's rows and the files a
 * walk found, across as many folders as it is given, and says what to write.
 * It reads no disk and no database, so the scan can call it twice: once with
 * what the walk gave, and again once it has read the fingerprints the first
 * answer asked for (`toRead`).
 *
 * A file is matched to one row at most, and a row to one file, in this order:
 *
 *   1. Place. A file at a present row's own place is that row: seen when its
 *      size and time are the row's, changed when they are not.
 *   2. The operating system's ID, with the row's size and time. A file at a
 *      place the index doesn't know, with the ID, size and time of a row not
 *      found at its place, is that row, moved (or back, for a missing row).
 *      The ID alone is not proof: some file systems give a deleted file's
 *      number to the next new file (file-id.ts). With the size and time it
 *      is, so it is asked of every file that is not seen, the one at a
 *      changed row's place among them: a file renamed aside with another
 *      saved under its name, two files that swapped names, and a file
 *      renamed over a deleted one each keep their own records. A row whose
 *      place holds another row's file is then not found, like any other.
 *   3. A missing row's own place, with its size and time: the file was put
 *      back as it was.
 *   4. The content's fingerprint, with its size. A file whose fingerprint is
 *      that of a row known not to be at its place (not found, or missing) is
 *      that row. A row that is at its place is never taken this way, so a
 *      copy is a new file and the original keeps its record.
 *   5. Otherwise the file is new: added when its fingerprint is known or it
 *      is too large to read, and `toRead` until then.
 *
 * A present row nothing matched is missing, with two exceptions. One the scan
 * could not look at is left exactly as it is: its folder was not walked, the
 * walk stopped, or it lies at or under a place the walk could not read
 * (walk.ts). And one that a file still to be read could yet be (the same
 * size) is `held` until that file has been read.
 *
 * A sealed row is its stored document's and is never matched.
 */
import { MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import { fileNameOf, type FileFacts, type IndexedFile } from './index-store'

/** A file a walk found, with its fingerprint once the scan has read it. */
export interface FoundFile extends FileFacts {
  /** Its place under its folder: `/` between parts, each part in NFC. */
  relPath: string
  sha256?: string | null
}

/** What the walk of one client's folder gave. Each folder is given once. */
export interface FoundFolder<F extends FoundFile = FoundFile> {
  folderId: number
  files: readonly F[]
  /** Places the walk could not read; '' is the folder itself (WalkReport.unread). */
  unread: readonly string[]
  /** True when the walk stopped before its end. */
  stopped: boolean
}

/** A found file with the folder it was found in. */
export interface Placed<F extends FoundFile = FoundFile> {
  folderId: number
  file: F
}

/** A row and the file that is it, with what told them to be one. */
export interface Matched<F extends FoundFile = FoundFile> extends Placed<F> {
  row: IndexedFile
  how: 'place' | 'id' | 'fingerprint'
}

/** What to write. Every file given is in exactly one of the first six lists. */
export interface MatchResult<F extends FoundFile = FoundFile> {
  /** At its place, as it was. */
  seen: Matched<F>[]
  /** At its place, with another size or time. */
  changed: Matched<F>[]
  /** A present row whose file is now at another place. */
  moved: Matched<F>[]
  /** A missing row whose file was found. */
  back: Matched<F>[]
  /** New files to record. */
  added: Placed<F>[]
  /** New as far as can be told: the fingerprint will say whether one is a row's file. */
  toRead: Placed<F>[]
  /** Present rows the scan looked for and no file is. */
  missing: IndexedFile[]
  /** Present rows not found that a file in `toRead` could be. */
  held: IndexedFile[]
}

export interface MatchOptions {
  /** A file larger than this is never read: it is added without a fingerprint. */
  maxReadBytes?: number
}

type Kind = 'not_found' | 'changed' | 'missing' | 'unseen'

interface Candidate<F extends FoundFile> {
  row: IndexedFile
  kind: Kind
  /** For a row found changed: the file at its place. */
  atPlace?: Placed<F>
}

const key = (folderId: number, relPath: string): string => `${folderId}:${relPath}`
const sameFacts = (row: IndexedFile, file: FoundFile): boolean => row.size === file.size && row.modifiedAt === file.modifiedAt
const isUnder = (relPath: string, place: string): boolean => place === '' || relPath === place || relPath.startsWith(`${place}/`)

/** Which kind of row a file is likeliest to be: one just not found, before one found changed, before one long missing, before one nobody looked for. */
const BY_KIND: Record<Kind, number> = { not_found: 0, changed: 1, missing: 2, unseen: 3 }
/** Where every candidate is of one kind. */
const ANY_KIND: Record<Kind, number> = { not_found: 0, changed: 0, missing: 0, unseen: 0 }

/** Later is better: the row that went missing most recently. */
const since = (row: IndexedFile): string => row.missingSince ?? ''

/**
 * The likeliest of several rows for one file: by `order` first, then one in
 * the file's own folder, then one with the file's own name, then the one that
 * went missing last, then the oldest record.
 */
function best<F extends FoundFile>(candidates: readonly Candidate<F>[], at: Placed<F>, order: Record<Kind, number>): Candidate<F> | undefined {
  const name = fileNameOf(at.file.relPath)
  const rank = (c: Candidate<F>): [number, number, number] => [order[c.kind], c.row.folderId === at.folderId ? 0 : 1, fileNameOf(c.row.relPath) === name ? 0 : 1]
  let chosen: Candidate<F> | undefined
  for (const candidate of candidates) {
    if (chosen === undefined) {
      chosen = candidate
      continue
    }
    const [a, b] = [rank(candidate), rank(chosen)]
    const byRank = a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
    const better = byRank !== 0 ? byRank < 0 : since(candidate.row) !== since(chosen.row) ? since(candidate.row) > since(chosen.row) : candidate.row.id < chosen.row.id
    if (better) chosen = candidate
  }
  return chosen
}

const push = <K, V>(map: Map<K, V[]>, k: K, v: V): void => {
  const list = map.get(k)
  if (list) list.push(v)
  else map.set(k, [v])
}

export function matchFound<F extends FoundFile>(rows: readonly IndexedFile[], found: readonly FoundFolder<F>[], options: MatchOptions = {}): MatchResult<F> {
  const maxReadBytes = options.maxReadBytes ?? MAX_DOCUMENT_BYTES
  const result: MatchResult<F> = { seen: [], changed: [], moved: [], back: [], added: [], toRead: [], missing: [], held: [] }

  const walked = new Map<number, FoundFolder<F>>()
  const fileAt = new Map<string, Placed<F>>()
  const everyFile: Placed<F>[] = []
  for (const folder of found) {
    walked.set(folder.folderId, folder)
    for (const file of folder.files) {
      const placed = { folderId: folder.folderId, file }
      fileAt.set(key(folder.folderId, file.relPath), placed)
      everyFile.push(placed)
    }
  }
  /** True when a walk read the place this row has, so that no file there means the file has gone. */
  const lookedFor = (row: IndexedFile): boolean => {
    const folder = walked.get(row.folderId)
    return folder !== undefined && !folder.stopped && !folder.unread.some((place) => isUnder(row.relPath, place))
  }

  // 1. Place.
  const taken = new Set<number>()
  /** Files that a row has for good, by place or by ID. */
  const claimed = new Set<F>()
  const candidates: Candidate<F>[] = []
  for (const row of rows) {
    if (row.state === 'missing') {
      candidates.push({ row, kind: 'missing' })
      continue
    }
    if (row.state !== 'present') continue
    const atPlace = fileAt.get(key(row.folderId, row.relPath))
    if (atPlace === undefined) {
      candidates.push({ row, kind: lookedFor(row) ? 'not_found' : 'unseen' })
    } else if (sameFacts(row, atPlace.file)) {
      taken.add(row.id)
      claimed.add(atPlace.file)
      result.seen.push({ row, ...atPlace, how: 'place' })
    } else {
      candidates.push({ row, kind: 'changed', atPlace })
    }
  }
  const take = (candidate: Candidate<F>, at: Placed<F>, how: Matched<F>['how']): void => {
    taken.add(candidate.row.id)
    claimed.add(at.file)
    const list = candidate.kind === 'missing' ? result.back : result.moved
    list.push({ row: candidate.row, ...at, how })
  }
  const free = (list: readonly Candidate<F>[] | undefined, at: Placed<F>): Candidate<F>[] => (list ?? []).filter((c) => !taken.has(c.row.id) && sameFacts(c.row, at.file))

  // 2. The operating system's ID, with the row's size and time: for every file that is not seen, the one at a changed row's place among them.
  const byId = new Map<string, Candidate<F>[]>()
  for (const candidate of candidates) if (candidate.row.fileId !== null) push(byId, candidate.row.fileId, candidate)
  for (const at of everyFile) {
    if (claimed.has(at.file) || at.file.fileId === null) continue
    const candidate = best(free(byId.get(at.file.fileId), at), at, BY_KIND)
    if (candidate) take(candidate, at, 'id')
  }
  // A row found changed keeps the file at its place, unless that file turned out to be another row's: then its own file is not there.
  for (const candidate of candidates) {
    const { row, atPlace } = candidate
    if (atPlace === undefined || taken.has(row.id)) continue
    if (claimed.has(atPlace.file)) {
      candidate.kind = 'not_found'
    } else {
      taken.add(row.id)
      claimed.add(atPlace.file)
      result.changed.push({ row, ...atPlace, how: 'place' })
    }
  }

  // 3 to 5. A missing row's own place; the fingerprint; and what is left is new.
  const byPlace = new Map<string, Candidate<F>[]>()
  const byContent = new Map<string, Candidate<F>[]>()
  for (const candidate of candidates) {
    const { row, kind } = candidate
    if (taken.has(row.id)) continue
    if (kind === 'missing') push(byPlace, key(row.folderId, row.relPath), candidate)
    if (row.sha256 !== null && (kind === 'missing' || kind === 'not_found')) push(byContent, `${row.sha256}:${row.size}`, candidate)
  }
  const sizesToRead = new Set<number>()
  for (const at of everyFile) {
    if (claimed.has(at.file)) continue
    const backWhereItWas = best(free(byPlace.get(key(at.folderId, at.file.relPath)), at), at, ANY_KIND)
    if (backWhereItWas) {
      take(backWhereItWas, at, 'place')
      continue
    }
    const sha256 = at.file.sha256 ?? null
    if (sha256 !== null) {
      const sameContent = best((byContent.get(`${sha256}:${at.file.size}`) ?? []).filter((c) => !taken.has(c.row.id)), at, BY_KIND)
      if (sameContent) take(sameContent, at, 'fingerprint')
      else result.added.push(at)
    } else if (at.file.size > maxReadBytes) {
      result.added.push(at)
    } else {
      result.toRead.push(at)
      sizesToRead.add(at.file.size)
    }
  }

  // A row the scan looked for that no file is.
  for (const { row, kind } of candidates) {
    if (taken.has(row.id) || kind !== 'not_found') continue
    // A file still to be read could be this row's only when it has the row's size and the row has a fingerprint to compare.
    const list = row.sha256 !== null && sizesToRead.has(row.size) ? result.held : result.missing
    list.push(row)
  }
  return result
}
