/**
 * P11.23: matching what a scan found to the index (src/main/files/match.ts;
 * 08 §5.2).
 *
 * A renamed or moved file keeps its record, a deleted one is shown as
 * missing, a copy is a new file, and nothing is called missing that the scan
 * could not look at. The function is pure, so every case here is rows and
 * found files written out: no disk and no database. Made-up names, IDs and
 * fingerprints.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { IndexedFile } from '@main/files/index-store'
import { matchFound, type FoundFile, type FoundFolder, type MatchResult } from '@main/files/match'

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

/** The file a record is of, as a walk would find it: at the record's place unless it has been renamed. */
const fileOf = (of: IndexedFile, over: Partial<FoundFile> = {}): FoundFile => ({ relPath: of.relPath, size: of.size, modifiedAt: of.modifiedAt, fileId: of.fileId, ...over })

/** A file the index has never seen. */
const fresh = (relPath: string, over: Partial<FoundFile> = {}): FoundFile => ({ relPath, size: 77_000, modifiedAt: EDITED, fileId: `2049:9${nextId++}`, ...over })

const folder = (folderId: number, files: FoundFile[], over: Partial<FoundFolder> = {}): FoundFolder => ({ folderId, files, unread: [], stopped: false, ...over })

/** What a result says, shortly: a row by its id, a file by its folder and place. */
function told(result: MatchResult): Record<string, unknown[]> {
  const matched = (list: MatchResult['seen']): unknown[] => list.map((m) => [m.row.id, m.folderId, m.file.relPath, m.how])
  const placed = (list: MatchResult['added']): unknown[] => list.map((p) => [p.folderId, p.file.relPath])
  const out: Record<string, unknown[]> = {
    seen: matched(result.seen),
    changed: matched(result.changed),
    moved: matched(result.moved),
    back: matched(result.back),
    added: placed(result.added),
    toRead: placed(result.toRead),
    missing: result.missing.map((r) => r.id),
    held: result.held.map((r) => r.id)
  }
  for (const name of Object.keys(out)) if (out[name].length === 0) delete out[name]
  return out
}

describe('a file at its record’s own place', () => {
  it('is seen when its size and time are the record’s', () => {
    const accounts = row(ALDER, 'Accounts/Accounts 2026.pdf')

    expect(told(matchFound([accounts], [folder(ALDER, [fileOf(accounts)])]))).toEqual({ seen: [[accounts.id, ALDER, 'Accounts/Accounts 2026.pdf', 'place']] })
  })

  it('is seen whatever ID it has now: another PC, or a drive connected again, may number it differently', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')

    for (const fileId of ['16777231:918273', null]) {
      expect(told(matchFound([accounts], [folder(ALDER, [fileOf(accounts, { fileId })])]))).toEqual({ seen: [[accounts.id, ALDER, 'Accounts 2026.pdf', 'place']] })
    }
  })

  it('is changed when it was edited in place: another size, or only another time', () => {
    const budget = row(ALDER, 'Budget.xlsx')
    const notes = row(ALDER, 'Notes.txt')
    const found = [fileOf(budget, { size: budget.size + 512, modifiedAt: EDITED }), fileOf(notes, { modifiedAt: EDITED })]

    expect(told(matchFound([budget, notes], [folder(ALDER, found)]))).toEqual({
      changed: [
        [budget.id, ALDER, 'Budget.xlsx', 'place'],
        [notes.id, ALDER, 'Notes.txt', 'place']
      ]
    })
  })

  it('is changed when a program saved it as a new file in the old one’s place, as Word and Excel do', () => {
    const budget = row(ALDER, 'Budget.xlsx')

    const result = matchFound([budget], [folder(ALDER, [fileOf(budget, { size: 2_048, modifiedAt: EDITED, fileId: '2049:777777' })])])

    expect(told(result)).toEqual({ changed: [[budget.id, ALDER, 'Budget.xlsx', 'place']] })
  })
})

describe('a file renamed or moved outside the app', () => {
  it('keeps its record after a rename, by its ID, with nothing to read', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')

    const result = matchFound([accounts], [folder(ALDER, [fileOf(accounts, { relPath: 'Accounts 2026 (signed).pdf' })])])

    expect(told(result)).toEqual({ moved: [[accounts.id, ALDER, 'Accounts 2026 (signed).pdf', 'id']] })
  })

  it('keeps its record after a move to another sub-folder', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')

    expect(told(matchFound([accounts], [folder(ALDER, [fileOf(accounts, { relPath: 'Accounts/2026/Accounts 2026.pdf' })])]))).toEqual({
      moved: [[accounts.id, ALDER, 'Accounts/2026/Accounts 2026.pdf', 'id']]
    })
  })

  it('keeps its record after a move to another client’s folder', () => {
    const misfiled = row(ALDER, 'Payroll summary.pdf')
    const stays = row(BIRCH, 'Engagement letter.pdf')

    const result = matchFound([misfiled, stays], [folder(ALDER, []), folder(BIRCH, [fileOf(stays), fileOf(misfiled, { relPath: 'Payroll/Payroll summary.pdf' })])])

    expect(told(result)).toEqual({ seen: [[stays.id, BIRCH, 'Engagement letter.pdf', 'place']], moved: [[misfiled.id, BIRCH, 'Payroll/Payroll summary.pdf', 'id']] })
  })

  it('is found by its fingerprint where the disk gives no ID: asked for first, then matched', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf', { fileId: null })
    const renamed = fileOf(accounts, { relPath: 'Accounts 2026 (signed).pdf' })

    expect(told(matchFound([accounts], [folder(ALDER, [renamed])]))).toEqual({ toRead: [[ALDER, 'Accounts 2026 (signed).pdf']], held: [accounts.id] })

    renamed.sha256 = accounts.sha256
    expect(told(matchFound([accounts], [folder(ALDER, [renamed])]))).toEqual({ moved: [[accounts.id, ALDER, 'Accounts 2026 (signed).pdf', 'fingerprint']] })
  })

  it('is found by its fingerprint when a copy was made elsewhere and the original deleted, so the ID is new', () => {
    const accounts = row(ALDER, 'Accounts 2026.pdf')
    const copy = fresh('Archive/Accounts 2026.pdf', { size: accounts.size, sha256: accounts.sha256 })

    expect(told(matchFound([accounts], [folder(ALDER, [copy])]))).toEqual({ moved: [[accounts.id, ALDER, 'Archive/Accounts 2026.pdf', 'fingerprint']] })
  })

  it('is one file missing and one new when it was renamed and edited between two scans', () => {
    const draft = row(ALDER, 'Draft.docx')
    const final = fileOf(draft, { relPath: 'Final.docx', size: draft.size + 90, modifiedAt: EDITED, sha256: fp(900) })

    expect(told(matchFound([draft], [folder(ALDER, [final])]))).toEqual({ added: [[ALDER, 'Final.docx']], missing: [draft.id] })
  })

  it('follows a rename that changed only the case of a letter', () => {
    const report = row(ALDER, 'report.pdf')

    expect(told(matchFound([report], [folder(ALDER, [fileOf(report, { relPath: 'Report.pdf' })])]))).toEqual({ moved: [[report.id, ALDER, 'Report.pdf', 'id']] })
  })
})

describe('a deleted file, and one put back', () => {
  it('is missing when no file is at its place and none is it', () => {
    const kept = row(ALDER, 'Kept.pdf')
    const gone = row(ALDER, 'Gone.pdf')

    expect(told(matchFound([kept, gone], [folder(ALDER, [fileOf(kept)])]))).toEqual({ seen: [[kept.id, ALDER, 'Kept.pdf', 'place']], missing: [gone.id] })
  })

  it('is back when it is found where it was, as it was, even as a new file with another ID', () => {
    const restored = missing(ALDER, 'Accounts 2026.pdf')

    for (const fileId of [restored.fileId, '2049:424242', null]) {
      expect(told(matchFound([restored], [folder(ALDER, [fileOf(restored, { fileId })])]))).toEqual({ back: [[restored.id, ALDER, 'Accounts 2026.pdf', fileId === restored.fileId ? 'id' : 'place']] })
    }
  })

  it('is back at another place, by its ID or by its fingerprint', () => {
    const byId = missing(ALDER, 'Moved away.pdf')
    const byContent = missing(ALDER, 'Copied back.pdf')
    const found = [fileOf(byId, { relPath: 'Tax/Moved away.pdf' }), fresh('Tax/Copied back.pdf', { size: byContent.size, sha256: byContent.sha256 })]

    expect(told(matchFound([byId, byContent], [folder(ALDER, found)]))).toEqual({
      back: [
        [byId.id, ALDER, 'Tax/Moved away.pdf', 'id'],
        [byContent.id, ALDER, 'Tax/Copied back.pdf', 'fingerprint']
      ]
    })
  })

  it('is a new file when something else is put where a missing one was', () => {
    const gone = missing(ALDER, 'Accounts 2026.pdf')
    const other = fresh('Accounts 2026.pdf', { sha256: fp(901) })

    expect(told(matchFound([gone], [folder(ALDER, [other])]))).toEqual({ added: [[ALDER, 'Accounts 2026.pdf']] })
  })

  it('takes the record that went missing last when two missing records have the place', () => {
    const first = missing(ALDER, 'Accounts 2026.pdf', { size: 5_000, missingSince: '2026-06-01T09:00:00.000Z', fileId: null })
    const second = missing(ALDER, 'Accounts 2026.pdf', { size: 5_000, missingSince: '2026-12-01T09:00:00.000Z', fileId: null })

    expect(told(matchFound([first, second], [folder(ALDER, [fileOf(second)])]))).toEqual({ back: [[second.id, ALDER, 'Accounts 2026.pdf', 'place']] })
  })
})

describe('a copy, and a new file', () => {
  it('records a copy as a new file once its fingerprint is read, and leaves the original its record', () => {
    const original = row(ALDER, 'Accounts 2026.pdf')
    const copy = fresh('Accounts 2026 - Copy.pdf', { size: original.size, modifiedAt: original.modifiedAt })

    expect(told(matchFound([original], [folder(ALDER, [fileOf(original), copy])]))).toEqual({ seen: [[original.id, ALDER, 'Accounts 2026.pdf', 'place']], toRead: [[ALDER, 'Accounts 2026 - Copy.pdf']] })

    copy.sha256 = original.sha256
    expect(told(matchFound([original], [folder(ALDER, [fileOf(original), copy])]))).toEqual({ seen: [[original.id, ALDER, 'Accounts 2026.pdf', 'place']], added: [[ALDER, 'Accounts 2026 - Copy.pdf']] })
  })

  it('leaves the original its record when a copy is put in another client’s folder', () => {
    const original = row(ALDER, 'Engagement letter.pdf')
    const copy = fresh('Engagement letter.pdf', { size: original.size, sha256: original.sha256 })

    expect(told(matchFound([original], [folder(ALDER, [fileOf(original)]), folder(BIRCH, [copy])]))).toEqual({
      seen: [[original.id, ALDER, 'Engagement letter.pdf', 'place']],
      added: [[BIRCH, 'Engagement letter.pdf']]
    })
  })

  it('asks for a new file’s fingerprint before recording it, and records it once that is known', () => {
    const unread = fresh('Bank statement.pdf')

    expect(told(matchFound([], [folder(ALDER, [unread])]))).toEqual({ toRead: [[ALDER, 'Bank statement.pdf']] })
    expect(told(matchFound([], [folder(ALDER, [{ ...unread, sha256: fp(902) }])]))).toEqual({ added: [[ALDER, 'Bank statement.pdf']] })
  })

  it('records a file too large to read without a fingerprint, and never asks for one', () => {
    const large = fresh('Site survey.mov', { size: 200 * 1024 * 1024 + 1 })
    const justUnder = fresh('Site photos.zip', { size: 200 * 1024 * 1024 })

    expect(told(matchFound([], [folder(ALDER, [large, justUnder])]))).toEqual({ added: [[ALDER, 'Site survey.mov']], toRead: [[ALDER, 'Site photos.zip']] })
    expect(told(matchFound([], [folder(ALDER, [large, justUnder])], { maxReadBytes: 1_000 }))).toEqual({
      added: [
        [ALDER, 'Site survey.mov'],
        [ALDER, 'Site photos.zip']
      ]
    })
  })

  it('follows a large file’s rename by its ID alone, having no fingerprint to go by', () => {
    const large = row(ALDER, 'Site survey.mov', { size: 300 * 1024 * 1024, sha256: null })

    expect(told(matchFound([large], [folder(ALDER, [fileOf(large, { relPath: 'Survey/Site survey.mov' })])]))).toEqual({ moved: [[large.id, ALDER, 'Survey/Site survey.mov', 'id']] })
    // Without the ID it is one missing and one new, and nothing is held for a read that will never come.
    expect(told(matchFound([large], [folder(ALDER, [fileOf(large, { relPath: 'Survey/Site survey.mov', fileId: null })])]))).toEqual({ added: [[ALDER, 'Survey/Site survey.mov']], missing: [large.id] })
  })
})

describe('the ID is not proof on its own', () => {
  it('doesn’t give a deleted file’s record to a new file that was handed its number', () => {
    const old = row(ALDER, 'Old letter.pdf')
    const reused = fresh('New letter.pdf', { fileId: old.fileId })

    expect(told(matchFound([old], [folder(ALDER, [reused])]))).toEqual({ toRead: [[ALDER, 'New letter.pdf']], missing: [old.id] })
    expect(told(matchFound([old], [folder(ALDER, [{ ...reused, sha256: fp(903) }])]))).toEqual({ added: [[ALDER, 'New letter.pdf']], missing: [old.id] })
  })

  it('takes the ID over the fingerprint when they point at different records', () => {
    const renamed = row(ALDER, 'Template A.docx', { size: 4_000 })
    const twin = row(ALDER, 'Template B.docx', { size: 4_000, sha256: fp(77) })
    // Found: one file with A's ID, size and time, whose content is B's.
    const file = fileOf(renamed, { relPath: 'Templates/Template.docx', sha256: fp(77) })

    expect(told(matchFound([renamed, twin], [folder(ALDER, [file])]))).toEqual({ moved: [[renamed.id, ALDER, 'Templates/Template.docx', 'id']], missing: [twin.id] })
  })

  it('follows a file renamed aside when another was saved under its name', () => {
    const accounts = row(ALDER, 'Accounts.pdf')
    const aside = fileOf(accounts, { relPath: 'Accounts (old).pdf' })
    const replacement = fresh('Accounts.pdf', { sha256: fp(904) })

    expect(told(matchFound([accounts], [folder(ALDER, [aside, replacement])]))).toEqual({ moved: [[accounts.id, ALDER, 'Accounts (old).pdf', 'id']], added: [[ALDER, 'Accounts.pdf']] })
  })

  it('without IDs, keeps the record under the name: the file there is changed, and the one renamed aside is new', () => {
    const accounts = row(ALDER, 'Accounts.pdf', { fileId: null })
    const aside = fileOf(accounts, { relPath: 'Accounts (old).pdf', sha256: accounts.sha256 })
    const replacement = fresh('Accounts.pdf', { fileId: null, sha256: fp(904) })

    expect(told(matchFound([accounts], [folder(ALDER, [aside, replacement])]))).toEqual({ changed: [[accounts.id, ALDER, 'Accounts.pdf', 'place']], added: [[ALDER, 'Accounts (old).pdf']] })
  })

  it('doesn’t take a working file’s record for its backup copy when the file is then edited', () => {
    const budget = row(ALDER, 'Budget.xlsx')
    const edited = fileOf(budget, { size: budget.size + 300, modifiedAt: EDITED })
    const backup = fresh('Budget (backup).xlsx', { size: budget.size, modifiedAt: budget.modifiedAt, sha256: budget.sha256 })

    expect(told(matchFound([budget], [folder(ALDER, [edited, backup])]))).toEqual({ changed: [[budget.id, ALDER, 'Budget.xlsx', 'place']], added: [[ALDER, 'Budget (backup).xlsx']] })
  })

  it('follows names passed round: each record goes with its own file', () => {
    const a = row(ALDER, 'a.pdf')
    const b = row(ALDER, 'b.pdf')
    // a.pdf was renamed b.pdf after b.pdf was renamed c.pdf.
    const found = [fileOf(a, { relPath: 'b.pdf' }), fileOf(b, { relPath: 'c.pdf' })]

    expect(told(matchFound([a, b], [folder(ALDER, found)]))).toEqual({
      moved: [
        [a.id, ALDER, 'b.pdf', 'id'],
        [b.id, ALDER, 'c.pdf', 'id']
      ]
    })
  })

  it('calls a deleted file missing, not changed, when another file was renamed onto its name', () => {
    const deleted = row(ALDER, 'Accounts 2026.pdf')
    const renamed = row(ALDER, 'Accounts 2026 (final).pdf')

    const result = matchFound([deleted, renamed], [folder(ALDER, [fileOf(renamed, { relPath: 'Accounts 2026.pdf' })])])

    expect(told(result)).toEqual({ moved: [[renamed.id, ALDER, 'Accounts 2026.pdf', 'id']], missing: [deleted.id] })
  })

  it('finds by its fingerprint a file whose place another record’s file has taken', () => {
    const pushedOut = row(ALDER, 'Accounts 2026.pdf')
    const renamed = row(ALDER, 'Accounts 2026 (final).pdf')
    // The first was copied to an archive and deleted; the second was renamed onto its name.
    const found = [fileOf(renamed, { relPath: 'Accounts 2026.pdf' }), fresh('Archive/Accounts 2026.pdf', { size: pushedOut.size, sha256: pushedOut.sha256 })]

    expect(told(matchFound([pushedOut, renamed], [folder(ALDER, found)]))).toEqual({
      moved: [
        [renamed.id, ALDER, 'Accounts 2026.pdf', 'id'],
        [pushedOut.id, ALDER, 'Archive/Accounts 2026.pdf', 'fingerprint']
      ]
    })
  })

  it('follows two files that swapped names', () => {
    const a = row(ALDER, 'a.pdf')
    const b = row(ALDER, 'b.pdf')

    const result = matchFound([a, b], [folder(ALDER, [fileOf(b, { relPath: 'a.pdf' }), fileOf(a, { relPath: 'b.pdf' })])])

    expect(told(result).moved?.sort()).toEqual([
      [a.id, ALDER, 'b.pdf', 'id'],
      [b.id, ALDER, 'a.pdf', 'id']
    ])
    expect(Object.keys(told(result))).toEqual(['moved'])
  })
})

describe('one record, one file', () => {
  it('gives each of two moved files with the same content a record of its own', () => {
    const one = row(ALDER, 'Letter of engagement.pdf', { size: 9_000, sha256: fp(50), fileId: null })
    const two = row(BIRCH, 'Letter of engagement.pdf', { size: 9_000, sha256: fp(50), fileId: null })
    const inAlder = fresh('Signed/Letter of engagement.pdf', { size: 9_000, sha256: fp(50), fileId: null })
    const inBirch = fresh('Signed/Letter of engagement.pdf', { size: 9_000, sha256: fp(50), fileId: null })

    const result = matchFound([one, two], [folder(BIRCH, [inBirch]), folder(ALDER, [inAlder])])

    // Each stays with its own client: a file is likelier to have moved within its folder.
    expect(told(result)).toEqual({
      moved: [
        [two.id, BIRCH, 'Signed/Letter of engagement.pdf', 'fingerprint'],
        [one.id, ALDER, 'Signed/Letter of engagement.pdf', 'fingerprint']
      ]
    })
  })

  it('gives one record to one of three files with its content, and records the others as new', () => {
    const lost = row(ALDER, 'Form.pdf', { fileId: null })
    const copies = ['Copy 1.pdf', 'Copy 2.pdf', 'Copy 3.pdf'].map((name) => fresh(name, { size: lost.size, sha256: lost.sha256, fileId: null }))

    expect(told(matchFound([lost], [folder(ALDER, copies)]))).toEqual({
      moved: [[lost.id, ALDER, 'Copy 1.pdf', 'fingerprint']],
      added: [
        [ALDER, 'Copy 2.pdf'],
        [ALDER, 'Copy 3.pdf']
      ]
    })
  })

  it('gives one file to one of two records it could be, and the other is missing', () => {
    const older = row(ALDER, 'Form (1).pdf', { size: 9_000, sha256: fp(60), fileId: null })
    const newer = row(ALDER, 'Form (2).pdf', { size: 9_000, sha256: fp(60), fileId: null })
    const file = fresh('Forms/Form (2).pdf', { size: 9_000, sha256: fp(60), fileId: null })

    // The one whose name the file has.
    expect(told(matchFound([older, newer], [folder(ALDER, [file])]))).toEqual({ moved: [[newer.id, ALDER, 'Forms/Form (2).pdf', 'fingerprint']], missing: [older.id] })
  })

  it('takes a record just not found before one long missing, and among missing ones the last to go', () => {
    const longGone = missing(ALDER, 'Form.pdf', { size: 9_000, sha256: fp(60), fileId: null, missingSince: '2026-01-05T09:00:00.000Z' })
    const lastGone = missing(ALDER, 'Form.pdf', { size: 9_000, sha256: fp(60), fileId: null, missingSince: '2026-12-05T09:00:00.000Z' })
    const justNow = row(BIRCH, 'Other name.pdf', { size: 9_000, sha256: fp(60), fileId: null })
    const file = (): FoundFile => fresh('Elsewhere/Form.pdf', { size: 9_000, sha256: fp(60), fileId: null })

    expect(told(matchFound([longGone, lastGone, justNow], [folder(ALDER, [file()]), folder(BIRCH, [])]))).toEqual({ moved: [[justNow.id, ALDER, 'Elsewhere/Form.pdf', 'fingerprint']] })
    expect(told(matchFound([longGone, lastGone], [folder(ALDER, [file()])]))).toEqual({ back: [[lastGone.id, ALDER, 'Elsewhere/Form.pdf', 'fingerprint']] })
  })

  it('takes the older record when nothing else tells two apart, in whatever order the records come', () => {
    const older = row(ALDER, 'Form (1).pdf', { size: 9_000, sha256: fp(60), fileId: null })
    const newer = row(ALDER, 'Form (2).pdf', { size: 9_000, sha256: fp(60), fileId: null })
    const file = (): FoundFile => fresh('Forms/Blank form.pdf', { size: 9_000, sha256: fp(60), fileId: null })

    for (const rows of [
      [older, newer],
      [newer, older]
    ]) {
      const result = matchFound(rows, [folder(ALDER, [file()])])
      expect(told(result).moved).toEqual([[older.id, ALDER, 'Forms/Blank form.pdf', 'fingerprint']])
      expect(told(result).missing).toEqual([newer.id])
    }
  })

  it('needs the size as well as the fingerprint', () => {
    const lost = row(ALDER, 'Form.pdf', { fileId: null })
    const file = fresh('Form again.pdf', { size: lost.size + 1, sha256: lost.sha256, fileId: null })

    expect(told(matchFound([lost], [folder(ALDER, [file])]))).toEqual({ added: [[ALDER, 'Form again.pdf']], missing: [lost.id] })
  })

  it('never matches a sealed record, and a file put where one was is new', () => {
    const sealed = row(ALDER, 'Passport.pdf', { state: 'sealed' })
    const again = fileOf(sealed, { sha256: sealed.sha256 })
    const elsewhere = fileOf(sealed, { relPath: 'Identity/Passport.pdf', sha256: sealed.sha256 })

    expect(told(matchFound([sealed], [folder(ALDER, [again, elsewhere])]))).toEqual({
      added: [
        [ALDER, 'Passport.pdf'],
        [ALDER, 'Identity/Passport.pdf']
      ]
    })
    expect(told(matchFound([sealed], [folder(ALDER, [])]))).toEqual({})
  })
})

describe('what the scan could not look at is never missing', () => {
  it('leaves alone a record at or under a place the walk could not read', () => {
    const inside = row(ALDER, 'Private/Payroll.pdf')
    const deeper = row(ALDER, 'Private/2026/March.pdf')
    const itself = row(ALDER, 'Locked.xlsx')
    const alike = row(ALDER, 'Private notes.txt')
    const alikeToo = row(ALDER, 'Privateer/Letter.pdf')

    const result = matchFound([inside, deeper, itself, alike, alikeToo], [folder(ALDER, [], { unread: ['Private', 'Locked.xlsx'] })])

    // Only the two whose places were read and hold nothing.
    expect(told(result)).toEqual({ missing: [alike.id, alikeToo.id] })
  })

  it('leaves the whole folder alone when the folder itself could not be read', () => {
    const one = row(ALDER, 'Accounts 2026.pdf')
    const two = row(ALDER, 'Tax/SA100.pdf')

    expect(told(matchFound([one, two], [folder(ALDER, [], { unread: [''] })]))).toEqual({})
  })

  it('calls nothing missing in a folder whose walk stopped, and still matches what it did find', () => {
    const found = row(ALDER, 'Accounts 2026.pdf')
    const edited = row(ALDER, 'Budget.xlsx')
    const notReached = row(ALDER, 'Tax/SA100.pdf')
    const files = [fileOf(found), fileOf(edited, { modifiedAt: EDITED })]

    expect(told(matchFound([found, edited, notReached], [folder(ALDER, files, { stopped: true })]))).toEqual({
      seen: [[found.id, ALDER, 'Accounts 2026.pdf', 'place']],
      changed: [[edited.id, ALDER, 'Budget.xlsx', 'place']]
    })
  })

  it('leaves alone the records of a folder that was not walked', () => {
    const elsewhere = row(BIRCH, 'Payroll.pdf')
    const here = row(ALDER, 'Accounts 2026.pdf')

    expect(told(matchFound([elsewhere, here], [folder(ALDER, [fileOf(here)])]))).toEqual({ seen: [[here.id, ALDER, 'Accounts 2026.pdf', 'place']] })
  })

  it('follows a file out of a folder that was not walked by its ID, which says it is that very file', () => {
    const moved = row(BIRCH, 'Payroll.pdf')

    expect(told(matchFound([moved], [folder(ALDER, [fileOf(moved, { relPath: 'Misfiled/Payroll.pdf' })])]))).toEqual({ moved: [[moved.id, ALDER, 'Misfiled/Payroll.pdf', 'id']] })
  })

  it('doesn’t take a record nobody looked for by its fingerprint: the file may be a copy', () => {
    const original = row(BIRCH, 'Payroll.pdf')
    const unreadable = row(ALDER, 'Private/Payroll.pdf', { size: original.size, sha256: original.sha256 })
    const copy = fresh('Payroll.pdf', { size: original.size, sha256: original.sha256 })

    expect(told(matchFound([original, unreadable], [folder(ALDER, [copy], { unread: ['Private'] })]))).toEqual({ added: [[ALDER, 'Payroll.pdf']] })
  })
})

describe('a record a file still to be read could be', () => {
  it('is held, not missing, while a new file of its size is unread', () => {
    const lost = row(ALDER, 'Accounts 2026.pdf', { fileId: null })
    const gone = row(ALDER, 'Gone for good.pdf', { fileId: null })
    const unread = fresh('Accounts 2026 (signed).pdf', { size: lost.size, fileId: null })

    expect(told(matchFound([lost, gone], [folder(ALDER, [unread])]))).toEqual({ toRead: [[ALDER, 'Accounts 2026 (signed).pdf']], missing: [gone.id], held: [lost.id] })
  })

  it('is missing once that file is read and is not it', () => {
    const lost = row(ALDER, 'Accounts 2026.pdf', { fileId: null })
    const other = fresh('Something else.pdf', { size: lost.size, fileId: null, sha256: fp(905) })

    expect(told(matchFound([lost], [folder(ALDER, [other])]))).toEqual({ added: [[ALDER, 'Something else.pdf']], missing: [lost.id] })
  })

  it('is missing at once when it has no fingerprint for a file to match', () => {
    const neverRead = row(ALDER, 'Accounts 2026.pdf', { fileId: null, sha256: null })
    const unread = fresh('Accounts 2026 (signed).pdf', { size: neverRead.size, fileId: null })

    expect(told(matchFound([neverRead], [folder(ALDER, [unread])]))).toEqual({ toRead: [[ALDER, 'Accounts 2026 (signed).pdf']], missing: [neverRead.id] })
  })
})

describe('every file and every record is accounted for once', () => {
  /** A small generator with a seed, so a failure can be run again. */
  function random(seed: number): () => number {
    let state = seed >>> 0
    return () => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
      return state / 2 ** 32
    }
  }

  interface Truth {
    /** What should become of each record, by its id. */
    rows: Map<number, 'seen' | 'changed' | 'moved' | 'missing' | 'back' | 'stays missing'>
    /** The record each found file is, or null for a new file. */
    files: Map<FoundFile, number | null>
    /** The content of each found file. */
    content: Map<FoundFile, string>
  }

  /** Makes an index and a disk that has moved on from it, and what the right answer is. */
  function scenario(seed: number, withIds: boolean): { rows: IndexedFile[]; found: FoundFolder[]; truth: Truth } {
    const rand = random(seed)
    const pick = (n: number): number => Math.floor(rand() * n)
    const rows: IndexedFile[] = []
    const files = new Map<number, FoundFile[]>([
      [ALDER, []],
      [BIRCH, []],
      [3, []]
    ])
    const truth: Truth = { rows: new Map(), files: new Map(), content: new Map() }
    const folders = [ALDER, BIRCH, 3]
    let serial = 0
    const put = (folderId: number, file: FoundFile, rowId: number | null, content: string): void => {
      files.get(folderId)?.push(file)
      truth.files.set(file, rowId)
      truth.content.set(file, content)
    }
    for (let n = 0; n < 240; n++) {
      const folderId = folders[pick(3)]
      const id = n + 1
      const mine = { id, folderId, relPath: `Sub ${pick(4)}/File ${id}.pdf`, size: 10_000 + id, modifiedAt: WRITTEN, fileId: withIds ? `2049:${id}` : null, sha256: fp(id), lastSeenAt: SEEN }
      const fate = pick(8)
      if (fate === 7) {
        // Already missing. Half of them are put back, some of those somewhere else.
        const record: IndexedFile = { ...mine, state: 'missing', missingSince: '2026-12-01T09:00:00.000Z' }
        rows.push(record)
        if (pick(2) === 0) {
          truth.rows.set(id, 'stays missing')
        } else {
          const relPath = pick(2) === 0 ? record.relPath : `Restored/File ${id} (${++serial}).pdf`
          put(folders[pick(3)] === folderId || relPath === record.relPath ? folderId : folders[pick(3)], { relPath, size: record.size, modifiedAt: record.modifiedAt, fileId: record.fileId }, id, fp(id))
          truth.rows.set(id, 'back')
        }
        continue
      }
      const record: IndexedFile = { ...mine, state: 'present', missingSince: null }
      rows.push(record)
      const asItWas = { relPath: record.relPath, size: record.size, modifiedAt: record.modifiedAt, fileId: record.fileId }
      if (fate <= 2) {
        put(folderId, asItWas, id, fp(id))
        truth.rows.set(id, 'seen')
        // Now and then a copy is made of a file that stays.
        if (pick(5) === 0) put(folders[pick(3)], { relPath: `Copies/File ${id} (${++serial}).pdf`, size: record.size, modifiedAt: EDITED, fileId: withIds ? `2049:c${serial}` : null }, null, fp(id))
      } else if (fate === 3) {
        put(folderId, { ...asItWas, size: record.size + 1 + pick(500), modifiedAt: EDITED }, id, fp(10_000 + id))
        truth.rows.set(id, 'changed')
      } else if (fate === 4) {
        put(folderId, { ...asItWas, relPath: `Sub ${pick(4)}/Renamed ${id} (${++serial}).pdf` }, id, fp(id))
        truth.rows.set(id, 'moved')
      } else if (fate === 5) {
        put(folders[pick(3)], { ...asItWas, relPath: `Moved/File ${id} (${++serial}).pdf` }, id, fp(id))
        truth.rows.set(id, 'moved')
      } else {
        truth.rows.set(id, 'missing')
      }
    }
    for (let n = 0; n < 40; n++) put(folders[pick(3)], { relPath: `New/New ${++serial}.pdf`, size: 50_000 + serial, modifiedAt: EDITED, fileId: withIds ? `2049:n${serial}` : null }, null, fp(20_000 + serial))
    return { rows, found: folders.map((folderId) => folder(folderId, files.get(folderId) ?? [])), truth }
  }

  const everyFile = (result: MatchResult): FoundFile[] => [...result.seen, ...result.changed, ...result.moved, ...result.back, ...result.added, ...result.toRead].map((p) => p.file)
  const everyRow = (result: MatchResult): number[] => [...[...result.seen, ...result.changed, ...result.moved, ...result.back].map((m) => m.row.id), ...result.missing.map((r) => r.id), ...result.held.map((r) => r.id)]

  for (const withIds of [true, false]) {
    it(`over made-up indexes and disks that have moved on, ${withIds ? 'with IDs' : 'on a disk that gives no IDs'}`, () => {
      for (let seed = 1; seed <= 25; seed++) {
        const { rows, found, truth } = scenario(seed, withIds)
        const given = found.flatMap((f) => f.files)

        const first = matchFound(rows, found)
        expect(new Set(everyFile(first)).size, `seed ${seed}: each file once`).toBe(given.length)
        expect(everyFile(first)).toHaveLength(given.length)
        expect(new Set(everyRow(first)).size, `seed ${seed}: no record twice`).toBe(everyRow(first).length)
        // With IDs a rename is settled without a read: nothing asked for is a record's own file.
        if (withIds) expect(first.toRead.every((p) => truth.files.get(p.file) === null)).toBe(true)

        // The scan reads what was asked for, and asks again.
        for (const { file } of first.toRead) file.sha256 = truth.content.get(file)
        const second = matchFound(rows, found)
        expect(second.toRead).toEqual([])
        expect(second.held).toEqual([])
        expect(everyFile(second)).toHaveLength(given.length)
        expect(new Set(everyRow(second)).size).toBe(everyRow(second).length)

        const became = new Map<number, string>()
        for (const [name, list] of [['seen', second.seen], ['changed', second.changed], ['moved', second.moved], ['back', second.back]] as const) {
          for (const m of list) {
            became.set(m.row.id, name)
            expect(truth.files.get(m.file), `seed ${seed}: record ${m.row.id} got its own file`).toBe(m.row.id)
          }
        }
        for (const r of second.missing) became.set(r.id, 'missing')
        for (const p of second.added) expect(truth.files.get(p.file), `seed ${seed}: ${p.file.relPath} is new`).toBeNull()
        for (const [id, fate] of truth.rows) expect(became.get(id) ?? 'stays missing', `seed ${seed}: record ${id}`).toBe(fate)
      }
    })
  }

  it('matches a large index quickly', () => {
    const rows: IndexedFile[] = []
    const byFolder = new Map<number, FoundFile[]>()
    for (let n = 1; n <= 60_000; n++) {
      const record: IndexedFile = { id: n, folderId: 1 + (n % 400), relPath: `Year ${n % 7}/Document ${n}.pdf`, size: 10_000 + n, modifiedAt: WRITTEN, fileId: `2049:${n}`, sha256: fp(n), state: 'present', missingSince: null, lastSeenAt: SEEN }
      rows.push(record)
      // One in fifty is deleted; of the rest, one in forty is renamed.
      if (n % 50 === 0) continue
      const list = byFolder.get(record.folderId) ?? []
      list.push({ relPath: n % 40 === 0 ? `Renamed/Document ${n}.pdf` : record.relPath, size: record.size, modifiedAt: record.modifiedAt, fileId: record.fileId })
      byFolder.set(record.folderId, list)
    }
    // Every folder was walked, the eight that now hold nothing among them.
    const found = Array.from({ length: 400 }, (_unused, n) => folder(n + 1, byFolder.get(n + 1) ?? []))

    const started = performance.now()
    const result = matchFound(rows, found)
    const took = performance.now() - started

    expect(result.missing).toHaveLength(1_200)
    expect(result.moved).toHaveLength(1_200)
    expect(result.seen).toHaveLength(60_000 - 1_200 - 1_200)
    expect(found).toHaveLength(400)
    // Far inside what a scan may hold the app's one thread for; the bound is loose so a busy machine doesn't fail it.
    expect(took).toBeLessThan(2_000)
  })
})
