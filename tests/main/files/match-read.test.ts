/**
 * P11.24b: settling the files a scan reads after its one matching
 * (openRecords() and settleRead() in src/main/files/match.ts; 08 §5.2).
 *
 * A scan matches what it found once. The files it could not tell without
 * their content are then read a few at a time, and each lot is settled
 * against the records the matching left open: a file with a held record's
 * content is that record, moved; a held record is missing once the last file
 * of its size has been read and none was it, and never while one of them is
 * still unread; a copy is a new file. Lot by lot this comes to what matching
 * everything again after each lot gives, at a cost that grows with the
 * number of files and not with its square. Pure functions: rows and found
 * files written out, with made-up names, IDs and fingerprints.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { IndexedFile } from '@main/files/index-store'
import { matchFound, openRecords, settleRead, type FoundFile, type FoundFolder, type MatchResult, type OpenRecords, type Placed } from '@main/files/match'

const ALDER = 1
const BIRCH = 2
const SEEN = '2026-12-20T09:00:00.000Z'
const WRITTEN = '2026-11-02T16:40:12.000Z'
const EDITED = '2026-12-26T11:05:44.000Z'

let nextId = 1
beforeEach(() => {
  nextId = 1
})

/** A made-up fingerprint: 64 hex characters that say which content it is. */
const fp = (content: number): string => content.toString(16).padStart(64, '0')

/** A present record, with an ID and a fingerprint of its own unless told otherwise. */
function row(folderId: number, relPath: string, over: Partial<IndexedFile> = {}): IndexedFile {
  const id = nextId++
  return { id, folderId, relPath, size: 1_000 + id, modifiedAt: WRITTEN, fileId: `2049:${500 + id}`, sha256: fp(id), state: 'present', missingSince: null, lastSeenAt: SEEN, ...over }
}

const missing = (folderId: number, relPath: string, over: Partial<IndexedFile> = {}): IndexedFile => row(folderId, relPath, { state: 'missing', missingSince: '2026-12-21T09:00:00.000Z', ...over })

/** A file the index has never seen, of the size given. */
const fresh = (relPath: string, size: number): FoundFile => ({ relPath, size, modifiedAt: EDITED, fileId: `2049:9${nextId++}` })

const folder = (folderId: number, files: FoundFile[]): FoundFolder => ({ folderId, files, unread: [], stopped: false })

type Settled = ReturnType<typeof settleRead>

/** What a lot came to, shortly: a record by its id, a file by its folder and place. */
function told(result: Settled): Record<string, unknown[]> {
  const matched = (list: Settled['moved']): unknown[] => list.map((m) => [m.row.id, m.folderId, m.file.relPath, m.how])
  const out: Record<string, unknown[]> = {
    moved: matched(result.moved),
    back: matched(result.back),
    added: result.added.map((p) => [p.folderId, p.file.relPath]),
    missing: result.missing.map((r) => r.id)
  }
  for (const name of Object.keys(out)) if (out[name].length === 0) delete out[name]
  return out
}

/** One matching, and a way to read the files it asked for: each by its place, with the content the test says it has. */
function scanned(rows: IndexedFile[], found: FoundFolder[]): { first: MatchResult; open: OpenRecords; read: (...files: Array<[place: string, content: number]>) => Record<string, unknown[]> } {
  const first = matchFound(rows, found)
  const open = openRecords(rows, first)
  const read = (...files: Array<[string, number]>): Record<string, unknown[]> => {
    const lot = files.map(([place, content]) => {
      const at = first.toRead.find((p) => p.file.relPath === place)
      if (!at) throw new Error(`${place} is not among the files to read`)
      at.file.sha256 = fp(content)
      return at
    })
    return told(settleRead(open, lot))
  }
  return { first, open, read }
}

describe('a file read after the matching', () => {
  it('is the held record whose content it has, moved, and that record is never called missing', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const { first, read } = scanned([accounts], [folder(ALDER, [fresh('Signed/Accounts 2026 (signed).pdf', accounts.size)])])
    expect(first.held.map((r) => r.id)).toEqual([accounts.id])
    expect(first.missing).toEqual([])

    expect(read(['Signed/Accounts 2026 (signed).pdf', accounts.id])).toEqual({ moved: [[accounts.id, ALDER, 'Signed/Accounts 2026 (signed).pdf', 'fingerprint']] })
  })

  it('is new when no open record has its content, and the record held for it is then missing', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const { read } = scanned([accounts], [folder(ALDER, [fresh('Letter.pdf', accounts.size)])])

    expect(read(['Letter.pdf', 9_001])).toEqual({ added: [[ALDER, 'Letter.pdf']], missing: [accounts.id] })
  })

  it('leaves a record held until the last file of its size has been read', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const { read } = scanned([accounts], [folder(ALDER, [fresh('Letter.pdf', accounts.size), fresh('Invoice.pdf', accounts.size)]), folder(BIRCH, [fresh('Notes.pdf', accounts.size)])])

    expect(read(['Letter.pdf', 9_001])).toEqual({ added: [[ALDER, 'Letter.pdf']] })
    expect(read(['Invoice.pdf', 9_002])).toEqual({ added: [[ALDER, 'Invoice.pdf']] })
    // The third is in another client's folder, and is the file: it was moved there.
    expect(read(['Notes.pdf', accounts.id])).toEqual({ moved: [[accounts.id, BIRCH, 'Notes.pdf', 'fingerprint']] })
  })

  it('never calls a record missing while a file of its size could not be read', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const { open, read } = scanned([accounts], [folder(ALDER, [fresh('Letter.pdf', accounts.size), fresh('Open in Word.docx', accounts.size)])])

    // The second file is open in another program and is never read in this run.
    expect(read(['Letter.pdf', 9_001])).toEqual({ added: [[ALDER, 'Letter.pdf']] })
    expect(open.sizesLeft.get(accounts.size)).toBe(1)
    expect(open.heldBySize.get(accounts.size)?.map((r) => r.id)).toEqual([accounts.id])
  })

  it('releases only the records of the size that ran out', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const letter = row(ALDER, 'Letter.pdf')
    const { read } = scanned([accounts, letter], [folder(ALDER, [fresh('A.pdf', accounts.size), fresh('B.pdf', letter.size)])])

    expect(read(['A.pdf', 9_001])).toEqual({ added: [[ALDER, 'A.pdf']], missing: [accounts.id] })
    expect(read(['B.pdf', 9_002])).toEqual({ added: [[ALDER, 'B.pdf']], missing: [letter.id] })
  })

  it('puts a missing record back when it has that record’s content', () => {
    const old = missing(ALDER, 'Old/Accounts 2024.pdf')
    const { first, read } = scanned([old], [folder(BIRCH, [fresh('Accounts 2024.pdf', old.size)])])
    expect(first.held).toEqual([])

    expect(read(['Accounts 2024.pdf', old.id])).toEqual({ back: [[old.id, BIRCH, 'Accounts 2024.pdf', 'fingerprint']] })
  })

  it('takes no record that has no fingerprint to compare', () => {
    const old = missing(ALDER, 'Old/Accounts 2024.pdf', { sha256: null })
    const { read } = scanned([old], [folder(ALDER, [fresh('Accounts 2024.pdf', old.size)])])

    expect(read(['Accounts 2024.pdf', old.id])).toEqual({ added: [[ALDER, 'Accounts 2024.pdf']] })
  })

  it('takes no record that the matching itself found a file for', () => {
    const old = missing(ALDER, 'Old/Accounts 2024.pdf')
    const backWhereItWas: FoundFile = { relPath: old.relPath, size: old.size, modifiedAt: old.modifiedAt, fileId: null }
    const { first, read } = scanned([old], [folder(ALDER, [backWhereItWas, fresh('Copy of accounts 2024.pdf', old.size)])])
    expect(first.back.map((m) => [m.row.id, m.how])).toEqual([[old.id, 'place']])

    // The copy has the record's content, and the record already has its file.
    expect(read(['Copy of accounts 2024.pdf', old.id])).toEqual({ added: [[ALDER, 'Copy of accounts 2024.pdf']] })
  })

  it('settles a file given a second time as new, and calls no record missing twice', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const { first, open, read } = scanned([accounts], [folder(ALDER, [fresh('Letter.pdf', accounts.size)])])
    expect(read(['Letter.pdf', 9_001])).toEqual({ added: [[ALDER, 'Letter.pdf']], missing: [accounts.id] })

    expect(told(settleRead(open, first.toRead))).toEqual({ added: [[ALDER, 'Letter.pdf']] })
  })

  it('takes a record once: a second file with the same content is a copy, and new', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const { read } = scanned([accounts], [folder(ALDER, [fresh('Renamed.pdf', accounts.size), fresh('Copy of renamed.pdf', accounts.size)])])

    expect(read(['Renamed.pdf', accounts.id], ['Copy of renamed.pdf', accounts.id])).toEqual({
      moved: [[accounts.id, ALDER, 'Renamed.pdf', 'fingerprint']],
      added: [[ALDER, 'Copy of renamed.pdf']]
    })
  })

  it('takes the record just not found before one long missing, then the missing one', () => {
    const gone = missing(ALDER, 'Old/Template.docx', { size: 4_000, sha256: fp(77) })
    const template = row(ALDER, 'Template.docx', { size: 4_000, sha256: fp(77) })
    const { read } = scanned([gone, template], [folder(ALDER, [fresh('One.docx', 4_000), fresh('Two.docx', 4_000), fresh('Three.docx', 4_000)])])

    expect(read(['One.docx', 77])).toEqual({ moved: [[template.id, ALDER, 'One.docx', 'fingerprint']] })
    expect(read(['Two.docx', 77])).toEqual({ back: [[gone.id, ALDER, 'Two.docx', 'fingerprint']] })
    expect(read(['Three.docx', 77])).toEqual({ added: [[ALDER, 'Three.docx']] })
  })

  it('of several records with its content, takes the one in its own folder, then the one with its own name', () => {
    const inAlder = row(ALDER, 'Terms.pdf', { size: 5_000, sha256: fp(88) })
    const inBirch = row(BIRCH, 'Terms.pdf', { size: 5_000, sha256: fp(88) })
    const otherName = row(BIRCH, 'Conditions.pdf', { size: 5_000, sha256: fp(88) })
    const { read } = scanned(
      [inAlder, inBirch, otherName],
      [folder(ALDER, [fresh('2026/Our terms.pdf', 5_000)]), folder(BIRCH, [fresh('2026/Conditions.pdf', 5_000), fresh('2026/Something else.pdf', 5_000)])]
    )

    expect(read(['2026/Conditions.pdf', 88])).toEqual({ moved: [[otherName.id, BIRCH, '2026/Conditions.pdf', 'fingerprint']] })
    expect(read(['2026/Our terms.pdf', 88])).toEqual({ moved: [[inAlder.id, ALDER, '2026/Our terms.pdf', 'fingerprint']] })
    expect(read(['2026/Something else.pdf', 88])).toEqual({ moved: [[inBirch.id, BIRCH, '2026/Something else.pdf', 'fingerprint']] })
  })

  it('is new when it is given without a fingerprint, and nothing comes of nothing', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const { first, open } = scanned([accounts], [folder(ALDER, [fresh('Letter.pdf', accounts.size)])])

    expect(told(settleRead(open, []))).toEqual({})
    expect(told(settleRead(open, first.toRead))).toEqual({ added: [[ALDER, 'Letter.pdf']], missing: [accounts.id] })
  })
})

describe('settling lot by lot', () => {
  /** A small generator with a seed, so a failure can be run again. */
  function random(seed: number): () => number {
    let state = seed >>> 0
    return () => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
      return state / 2 ** 32
    }
  }

  /**
   * An index and a disk that has moved on from it, with few sizes and few contents, so that many files could be
   * many records: renamed and moved files, copies, new files, deleted ones, and records already missing.
   */
  function scenario(seed: number, withIds: boolean): { rows: IndexedFile[]; found: FoundFolder[]; content: Map<FoundFile, number> } {
    const rand = random(seed)
    const pick = (n: number): number => Math.floor(rand() * n)
    const folders = [ALDER, BIRCH, 3]
    const files = new Map<number, FoundFile[]>(folders.map((id) => [id, []]))
    const content = new Map<FoundFile, number>()
    const rows: IndexedFile[] = []
    let serial = 0
    const put = (folderId: number, relPath: string, size: number, fileId: string | null, modifiedAt: string | null, holds: number): void => {
      const file: FoundFile = { relPath, size, modifiedAt, fileId }
      files.get(folderId)?.push(file)
      content.set(file, holds)
    }
    for (let id = 1; id <= 120; id++) {
      const folderId = folders[pick(3)]
      const holds = 1 + pick(30)
      const record: IndexedFile = {
        id,
        folderId,
        relPath: `Sub ${pick(3)}/File ${id}.pdf`,
        size: 100 + (holds % 6),
        modifiedAt: WRITTEN,
        fileId: withIds ? `2049:${id}` : null,
        sha256: pick(12) === 0 ? null : fp(holds),
        state: pick(6) === 0 ? 'missing' : 'present',
        missingSince: null,
        lastSeenAt: SEEN
      }
      if (record.state === 'missing') record.missingSince = `2026-12-0${1 + pick(9)}T09:00:00.000Z`
      rows.push(record)
      const fate = pick(6)
      // Stays where it was, as it was.
      if (fate <= 1 && record.state === 'present') put(folderId, record.relPath, record.size, record.fileId, record.modifiedAt, holds)
      // Renamed or moved, and saved again on the way, so that only its content says whose it is.
      else if (fate === 2) put(folders[pick(3)], `Moved/File ${id} (${++serial}).pdf`, record.size, withIds ? `2049:m${serial}` : null, EDITED, holds)
      // Copied, perhaps twice, and the original gone.
      else if (fate === 3) for (let n = 0; n <= pick(2); n++) put(folders[pick(3)], `Copies/File ${id} (${++serial}).pdf`, record.size, null, EDITED, holds)
      // Otherwise it has gone, or stays missing.
    }
    for (let n = 0; n < 60; n++) {
      const holds = 1 + pick(60)
      put(folders[pick(3)], `New/New ${++serial}.pdf`, 100 + (holds % 6), withIds ? `2049:n${serial}` : null, EDITED, holds)
    }
    return { rows, found: folders.map((folderId) => folder(folderId, files.get(folderId) ?? [])), content }
  }

  interface Outcome {
    moved: string[]
    back: string[]
    added: string[]
    missing: number[]
    held: number[]
    unread: string[]
  }
  const matchedAs = (list: MatchResult['moved']): string[] => list.map((m) => `${m.row.id}@${m.folderId}:${m.file.relPath}`)
  const placedAs = (list: Array<Placed>): string[] => list.map((p) => `${p.folderId}:${p.file.relPath}`)
  const inOrder = (o: Outcome): Outcome => ({ moved: [...o.moved].sort(), back: [...o.back].sort(), added: [...o.added].sort(), missing: [...o.missing].sort((a, b) => a - b), held: [...o.held].sort((a, b) => a - b), unread: [...o.unread].sort() })

  /** Which of the files to read are read, and in which lots: the same for both ways, from the seed. */
  function lotsOf(seed: number, toRead: readonly Placed[]): string[][] {
    const rand = random(seed * 7919)
    const lots: string[][] = []
    let lot: string[] = []
    let size = 1 + Math.floor(rand() * 6)
    for (const at of toRead) {
      // About one file in seven can't be read in this run.
      if (rand() < 0.15) continue
      lot.push(`${at.folderId}:${at.file.relPath}`)
      if (lot.length === size) {
        lots.push(lot)
        lot = []
        size = 1 + Math.floor(rand() * 6)
      }
    }
    if (lot.length > 0) lots.push(lot)
    return lots
  }

  /** The slow way: after each lot, everything still open is matched again, the files in the order the walks gave them. */
  function byMatchingAgain(seed: number, withIds: boolean): Outcome {
    const { rows, found, content } = scenario(seed, withIds)
    let result = matchFound(rows, found)
    const out: Outcome = { moved: matchedAs(result.moved), back: matchedAs(result.back), added: placedAs(result.added), missing: result.missing.map((r) => r.id), held: [], unread: [] }
    const lots = lotsOf(seed, result.toRead)
    let open: IndexedFile[] = rows
    for (const lot of lots) {
      const wanted = new Set(lot)
      const unread = new Set(result.toRead.map((p) => p.file))
      for (const p of result.toRead) if (wanted.has(`${p.folderId}:${p.file.relPath}`)) p.file.sha256 = fp(content.get(p.file) as number)
      const backNow = new Set(result.back.map((m) => m.row.id))
      open = [...result.held, ...open.filter((r) => r.state === 'missing' && !backNow.has(r.id))]
      result = matchFound(
        open,
        found.map((f) => ({ ...f, files: f.files.filter((file) => unread.has(file)) }))
      )
      out.moved.push(...matchedAs(result.moved))
      out.back.push(...matchedAs(result.back))
      out.added.push(...placedAs(result.added))
      out.missing.push(...result.missing.map((r) => r.id))
    }
    return inOrder({ ...out, held: result.held.map((r) => r.id), unread: placedAs(result.toRead) })
  }

  /** The way the scan does it: one matching, then each lot settled against the records still open. */
  function lotByLot(seed: number, withIds: boolean): Outcome {
    const { rows, found, content } = scenario(seed, withIds)
    const first = matchFound(rows, found)
    const out: Outcome = { moved: matchedAs(first.moved), back: matchedAs(first.back), added: placedAs(first.added), missing: first.missing.map((r) => r.id), held: [], unread: [] }
    const open = openRecords(rows, first)
    const at = new Map(first.toRead.map((p) => [`${p.folderId}:${p.file.relPath}`, p]))
    const read = new Set<string>()
    for (const lot of lotsOf(seed, first.toRead)) {
      const files = lot.map((place) => at.get(place) as Placed)
      for (const p of files) p.file.sha256 = fp(content.get(p.file) as number)
      lot.forEach((place) => read.add(place))
      const result = settleRead(open, files)
      // Every file of the lot is one thing, and one only.
      expect(result.moved.length + result.back.length + result.added.length, `seed ${seed}: each file of a lot once`).toBe(files.length)
      out.moved.push(...matchedAs(result.moved))
      out.back.push(...matchedAs(result.back))
      out.added.push(...placedAs(result.added))
      out.missing.push(...result.missing.map((r) => r.id))
    }
    const settled = new Set([...out.moved.map((m) => Number(m.split('@')[0])), ...out.missing])
    return inOrder({ ...out, held: first.held.map((r) => r.id).filter((id) => !settled.has(id)), unread: [...at.keys()].filter((place) => !read.has(place)) })
  }

  for (const withIds of [true, false]) {
    it(`comes to what matching everything again after each lot gives, ${withIds ? 'with IDs' : 'on a disk that gives no IDs'}`, () => {
      let moved = 0
      let held = 0
      for (let seed = 1; seed <= 150; seed++) {
        const slow = byMatchingAgain(seed, withIds)
        const quick = lotByLot(seed, withIds)
        expect(quick, `seed ${seed}`).toEqual(slow)
        // No record is said twice.
        const records = [...quick.moved, ...quick.back].map((m) => m.split('@')[0])
        expect(new Set(records).size, `seed ${seed}: no record twice`).toBe(records.length)
        moved += quick.moved.length + quick.back.length
        held += quick.held.length
      }
      // The made-up disks do exercise what is compared: records followed by their content, and records left held by files not read.
      expect(moved).toBeGreaterThan(500)
      expect(held).toBeGreaterThan(50)
    })
  }

  it('settles sixty thousand files in lots of fifty against twenty thousand held records without matching them all again', () => {
    const rows: IndexedFile[] = []
    const files: FoundFile[] = []
    for (let id = 1; id <= 20_000; id++) {
      rows.push({ id, folderId: ALDER, relPath: `Old place/File ${id}.pdf`, size: 10_000 + (id % 500), modifiedAt: WRITTEN, fileId: null, sha256: fp(id), state: 'present', missingSince: null, lastSeenAt: SEEN })
    }
    // Every record's file was moved and saved again; twice as many files are new.
    for (let n = 1; n <= 60_000; n++) files.push({ relPath: `New place/File ${n}.pdf`, size: 10_000 + (n % 500), modifiedAt: EDITED, fileId: null })
    const first = matchFound(rows, [folder(ALDER, files)])
    expect(first.held).toHaveLength(20_000)
    expect(first.toRead).toHaveLength(60_000)
    const open = openRecords(rows, first)

    const started = performance.now()
    const total = { moved: 0, added: 0, missing: 0 }
    for (let from = 0; from < first.toRead.length; from += 50) {
      const lot = first.toRead.slice(from, from + 50)
      // The first twenty thousand files hold the records' content, each the record of its own number; the rest hold content no record has.
      lot.forEach((p, i) => (p.file.sha256 = fp(from + i < 20_000 ? from + i + 1 : 100_000 + from + i)))
      const result = settleRead(open, lot)
      total.moved += result.moved.length
      total.added += result.added.length
      total.missing += result.missing.length
    }
    const took = performance.now() - started

    expect(total).toEqual({ moved: 20_000, added: 40_000, missing: 0 })
    // Matching everything again after each of the twelve hundred lots took minutes; this takes a fraction of a second.
    expect(took).toBeLessThan(3_000)
  })
})
