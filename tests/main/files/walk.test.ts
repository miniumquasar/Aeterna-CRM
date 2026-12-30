/**
 * P11.21: the walk of one client folder (src/main/files/walk.ts; 08 §5.2).
 *
 * The walk gives every regular file under a folder, never leaves it, passes
 * over what is not a document, and never takes a read that failed for a file
 * that has gone. Real files in a scratch folder; stand-ins for the two reads
 * only where this disk can't be made to fail, or to answer as Windows does.
 * What NTFS, APFS and a share give is the owner's check on real PCs (A26).
 * Made-up names and content.
 */
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fileIdOf } from '@main/files/file-id'
import { MARKER_FILE } from '@main/files/location'
import {
  filesUnder,
  isPassedOver,
  isShortcut,
  MAX_DEPTH,
  modifiedInstant,
  MOST_FAILURES_IN_A_ROW,
  MOST_UNREAD,
  walkFolder,
  type Listed,
  type WalkReport,
  type WalkStat
} from '@main/files/walk'

let scratch = ''
let folder = ''

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-walk-'))
  folder = join(scratch, 'CL0042 Harbour Lights Ltd')
  mkdirSync(folder)
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** Writes made-up files under the client's folder, by place with `/` between parts. */
function put(...places: string[]): void {
  for (const place of places) {
    const path = join(folder, ...place.split('/'))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `made-up: ${place}`)
  }
}

const realList = (path: string): Promise<Listed[]> => readdir(path, { withFileTypes: true })
const realStat = (path: string): Promise<WalkStat> => lstat(path, { bigint: true })
const refusal = (code: string): Error => Object.assign(new Error(`made-up refusal ${code}`), { code })

/** A listing as Windows gives one: nothing but a plain folder is called a folder, and here not even that. */
const asNotFolders = async (path: string): Promise<Listed[]> => (await realList(path)).map((entry) => ({ name: entry.name, isDirectory: () => false }))

const places = async (dir = folder): Promise<string[]> => (await filesUnder(dir)).files.map((file) => file.relPath)

const CLEAN: WalkReport = { folders: 1, files: 0, links: 0, tooDeep: 0, notIndexable: 0, unread: [], stopped: null }

/** Whether this account may make a link to a file (Windows asks for a privilege). */
const CAN_LINK_FILES = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-walk-probe-'))
  try {
    writeFileSync(join(dir, 'a'), '')
    symlinkSync(join(dir, 'a'), join(dir, 'b'), 'file')
    return true
  } catch {
    return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})()

/** Whether this disk keeps a name in NFC and the same name in NFD as two files. */
const TELLS_FORMS_APART = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-walk-probe-'))
  try {
    writeFileSync(join(dir, 'e\u0301'), '')
    return !existsSync(join(dir, '\u00e9')) && readdirSync(dir)[0] === 'e\u0301'
  } catch {
    return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})()

describe('walking a client folder', () => {
  it('gives each regular file with its place, size, modified time and file ID', async () => {
    put('Accounts/Accounts 2026.pdf', 'Engagement letter.docx')
    // Whole seconds: a time is set on a file through a floating-point number of seconds.
    const when = new Date('2026-03-14T09:26:53.000Z')
    utimesSync(join(folder, 'Accounts', 'Accounts 2026.pdf'), when, when)
    const stats = statSync(join(folder, 'Accounts', 'Accounts 2026.pdf'), { bigint: true })

    const { files, report } = await filesUnder(folder)

    expect(files).toEqual([
      { relPath: 'Accounts/Accounts 2026.pdf', diskPath: 'Accounts/Accounts 2026.pdf', size: 'made-up: Accounts/Accounts 2026.pdf'.length, modifiedAt: '2026-03-14T09:26:53.000Z', fileId: fileIdOf(stats) },
      expect.objectContaining({ relPath: 'Engagement letter.docx', size: 'made-up: Engagement letter.docx'.length })
    ])
    expect(files[0].fileId).toMatch(/^\d+:\d+$/)
    expect(report).toEqual({ ...CLEAN, folders: 2, files: 2 })
  })

  it('goes through the sub-folders in the order of their names, with / between the parts whatever this system uses', async () => {
    put('b.txt', 'Tax/2025/SA100.pdf', 'Tax/2026/SA100.pdf', 'Tax/Notes.txt', 'a.txt', 'Accounts/Trial balance.xlsx')

    expect(await places()).toEqual(['Accounts/Trial balance.xlsx', 'Tax/2025/SA100.pdf', 'Tax/2026/SA100.pdf', 'Tax/Notes.txt', 'a.txt', 'b.txt'])
    expect((await places()).some((place) => sep !== '/' && place.includes(sep))).toBe(false)
  })

  it('gives nothing for an empty folder, and empty sub-folders are only counted', async () => {
    mkdirSync(join(folder, 'Accounts'))
    mkdirSync(join(folder, 'Tax'))

    expect(await filesUnder(folder)).toEqual({ files: [], report: { ...CLEAN, folders: 3 } })
  })

  it('gives a file with nothing in it, and two names for one file with the one ID', async () => {
    writeFileSync(join(folder, 'Empty.txt'), '')
    put('Accounts 2026.pdf')
    let linked = true
    try {
      linkSync(join(folder, 'Accounts 2026.pdf'), join(folder, 'The same accounts.pdf'))
    } catch {
      linked = false
    }

    const { files } = await filesUnder(folder)

    expect(files.find((file) => file.relPath === 'Empty.txt')?.size).toBe(0)
    if (linked) expect(files.find((file) => file.relPath === 'The same accounts.pdf')?.fileId).toBe(files.find((file) => file.relPath === 'Accounts 2026.pdf')?.fileId)
  })

  it('gives the files one at a time, and reads no further once the reader stops', async () => {
    put('a.txt', 'b.txt', 'c.txt', 'd.txt')
    const read: string[] = []
    const walk = walkFolder(folder, {
      lstat: (path) => {
        read.push(path)
        return realStat(path)
      }
    })

    const seen: string[] = []
    for await (const file of walk) {
      seen.push(file.relPath)
      if (seen.length === 2) break
    }

    expect(seen).toEqual(['a.txt', 'b.txt'])
    // The folder itself, then the two files: c.txt and d.txt were never looked at.
    expect(read).toEqual([folder, join(folder, 'a.txt'), join(folder, 'b.txt')])
  })

  it('gives a file once when a listing names it twice, as a share can while a folder is being changed', async () => {
    put('Accounts 2026.pdf', 'Tax/SA100.pdf')
    const twice = async (path: string): Promise<Listed[]> => {
      const entries = await realList(path)
      return [...entries, ...entries]
    }

    const { files, report } = await filesUnder(folder, { readdir: twice })

    expect(files.map((file) => file.relPath)).toEqual(['Accounts 2026.pdf', 'Tax/SA100.pdf'])
    expect(report.folders).toBe(2)
  })

  it('finds every file of a larger tree once', async () => {
    const made: string[] = []
    for (let f = 0; f < 60; f++) for (let n = 0; n < 25; n++) made.push(`Year ${String(f).padStart(2, '0')}/Document ${String(n).padStart(2, '0')}.pdf`)
    put(...made)

    const { files, report } = await filesUnder(folder)

    expect(files.map((file) => file.relPath)).toEqual(made)
    expect(new Set(files.map((file) => file.fileId)).size).toBe(made.length)
    expect(report).toEqual({ ...CLEAN, folders: 61, files: 1_500 })
  })
})

describe('the walk never leaves the folder', () => {
  it('follows no link to a folder, outside or inside, and gives nothing from one', async () => {
    put('Accounts/Accounts 2026.pdf')
    const elsewhere = join(scratch, 'Another practice')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'Not this client.pdf'), 'made-up')
    symlinkSync(elsewhere, join(folder, 'Linked out'), 'junction')
    symlinkSync(folder, join(folder, 'Accounts', 'Round again'), 'junction')

    const { files, report } = await filesUnder(folder)

    expect(files.map((file) => file.relPath)).toEqual(['Accounts/Accounts 2026.pdf'])
    expect(report).toEqual({ ...CLEAN, folders: 2, files: 1, links: 2 })
  })

  it.skipIf(!CAN_LINK_FILES)('gives no link to a file, whether what it points at is inside, outside or gone', async () => {
    put('Accounts 2026.pdf')
    writeFileSync(join(scratch, 'Outside.pdf'), 'made-up')
    symlinkSync(join(scratch, 'Outside.pdf'), join(folder, 'Link out.pdf'), 'file')
    symlinkSync(join(folder, 'Accounts 2026.pdf'), join(folder, 'Link in.pdf'), 'file')
    symlinkSync(join(scratch, 'Never there.pdf'), join(folder, 'Link to nothing.pdf'), 'file')

    const { files, report } = await filesUnder(folder)

    expect(files.map((file) => file.relPath)).toEqual(['Accounts 2026.pdf'])
    expect(report.links).toBe(3)
    expect(report.unread).toEqual([])
  })

  it('walks nothing when the folder itself is a link, a file, or not there', async () => {
    const real = join(scratch, 'Real folder')
    mkdirSync(real)
    writeFileSync(join(real, 'Accounts 2026.pdf'), 'made-up')
    const linked = join(scratch, 'Linked folder')
    symlinkSync(real, linked, 'junction')
    const file = join(scratch, 'A file.txt')
    writeFileSync(file, 'made-up')

    for (const dir of [linked, file, join(scratch, 'Never made')]) {
      expect(await filesUnder(dir)).toEqual({ files: [], report: { ...CLEAN, folders: 0, unread: [''] } })
    }
  })

  it('passes over a Windows shortcut, in any case, and counts it with the links', async () => {
    put('Accounts 2026.pdf', 'Accounts 2026.pdf - Shortcut.lnk', 'OLD CLIENT FOLDER.LNK', 'Blanket.lnk.pdf')
    mkdirSync(join(folder, 'A folder named like one.lnk'))
    put('A folder named like one.lnk/Inside.pdf')

    const { files, report } = await filesUnder(folder)

    expect(files.map((file) => file.relPath)).toEqual(['A folder named like one.lnk/Inside.pdf', 'Accounts 2026.pdf', 'Blanket.lnk.pdf'])
    expect(report.links).toBe(2)
    expect(isShortcut('Notes.LnK')).toBe(true)
    expect(isShortcut('lnk')).toBe(false)
  })

  it('tells a link by asking about the name, not by what the listing calls it, as a Windows listing calls more than links a link', async () => {
    put('Deduplicated by the server.pdf', 'Another volume/Kept there.pdf')
    const elsewhere = join(scratch, 'Elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'Not this client.pdf'), 'made-up')
    symlinkSync(elsewhere, join(folder, 'A junction'), 'junction')

    const { files, report } = await filesUnder(folder, { readdir: asNotFolders })

    expect(files.map((file) => file.relPath)).toEqual(['Another volume/Kept there.pdf', 'Deduplicated by the server.pdf'])
    expect(report).toEqual({ ...CLEAN, folders: 2, files: 2, links: 1 })
  })

  it('passes over what is neither a file nor a folder', async () => {
    put('Accounts 2026.pdf', 'A pipe')
    const neither = async (path: string): Promise<WalkStat> => {
      const stats = await realStat(path)
      return path.endsWith('A pipe') ? Object.assign(stats, { isFile: () => false }) : stats
    }

    const { files, report } = await filesUnder(folder, { lstat: neither })

    expect(files.map((file) => file.relPath)).toEqual(['Accounts 2026.pdf'])
    expect(report).toEqual({ ...CLEAN, files: 1 })
  })

  it(`reads ${MAX_DEPTH} levels of sub-folders and counts the folders below that it left out`, async () => {
    const levels = Array.from({ length: MAX_DEPTH + 1 }, (_unused, n) => `Level ${String(n + 1).padStart(2, '0')}`)
    const deepestRead = levels.slice(0, MAX_DEPTH).join('/')
    put(`${deepestRead}/Found.pdf`, `${levels.join('/')}/Left out.pdf`, `${deepestRead}/Also too deep/Left out.pdf`)

    const { files, report } = await filesUnder(folder)

    expect(files.map((file) => file.relPath)).toEqual([`${deepestRead}/Found.pdf`])
    expect(files[0].relPath.split('/')).toHaveLength(MAX_DEPTH + 1)
    expect(report).toEqual({ ...CLEAN, folders: MAX_DEPTH + 1, files: 1, tooDeep: 2 })
  })

  it('reads as many levels as it is told, for a walk that starts higher up', async () => {
    put('1/2/3/Found.pdf', '1/2/3/4/Left out.pdf')

    const { files, report } = await filesUnder(folder, { maxDepth: 3 })

    expect(files.map((file) => file.relPath)).toEqual(['1/2/3/Found.pdf'])
    expect(report).toEqual({ ...CLEAN, folders: 4, files: 1, tooDeep: 1 })
  })

  it('stops, and says so, at more files than one walk gives', async () => {
    put('a.txt', 'b.txt', 'c.txt', 'Sub/d.txt')

    const { files, report } = await filesUnder(folder, { mostFiles: 3 })

    expect(files.map((file) => file.relPath)).toEqual(['Sub/d.txt', 'a.txt', 'b.txt'])
    expect(report.stopped).toBe('too_many')
    expect((await filesUnder(folder, { mostFiles: 4 })).report.stopped).toBeNull()
  })
})

describe('what the walk passes over', () => {
  it('passes over what is not a document, as a file and as a folder', async () => {
    put(
      'Accounts 2026.pdf',
      '.DS_Store',
      '._Accounts 2026.pdf',
      '.hidden/Inside.pdf',
      '~$counts 2026.docx',
      'Thumbs.db',
      'DESKTOP.INI',
      'Accounts 2027.pdf.partial',
      'ACCOUNTS 2028.PDF.PARTIAL',
      '~WRL0003.tmp',
      'Unconfirmed 481516.crdownload',
      'Bank statement.pdf.part',
      'Bank statement.pdf.download/Bank statement.pdf',
      'Half copied.tmp/Inside.pdf',
      MARKER_FILE
    )

    const { files, report } = await filesUnder(folder)

    expect(files.map((file) => file.relPath)).toEqual(['Accounts 2026.pdf'])
    // Passed over, not refused: nothing is counted and nothing is unread.
    expect(report).toEqual({ ...CLEAN, files: 1 })
  })

  it('keeps a name that only looks like one of those', async () => {
    const kept = ['$ figures.csv', 'Partial refund.pdf', 'Thumbs.db.txt', 'desktop.ini.bak', 'my.tmp.pdf', 'part', 'tmp', '~ notes.txt', '~notes.txt']
    put(...kept)

    expect(await places()).toEqual(kept)
  })

  it('says which names are passed over', () => {
    for (const name of ['.DS_Store', '.git', '~$Budget.xlsx', 'Thumbs.db', 'thumbs.DB', 'desktop.ini', MARKER_FILE, 'a.partial', 'a.TMP', 'a.crdownload', 'a.part', 'a.download', '$RECYCLE.BIN']) {
      expect(isPassedOver(name), name).toBe(true)
    }
    for (const name of ['Accounts 2026.pdf', 'tmp', 'a.tmp.pdf', '~notes.txt', 'a.partial.pdf', 'Thumbs.db.txt', 'Shortcut.lnk']) {
      expect(isPassedOver(name), name).toBe(false)
    }
  })
})

describe('the place a walked file has', () => {
  it.skipIf(!TELLS_FORMS_APART)('gives a name in NFC for the index, and as the disk spells it for opening', async () => {
    const nfd = 'Re\u0301sume\u0301'
    const nfc = 'R\u00e9sum\u00e9'
    mkdirSync(join(folder, nfd))
    writeFileSync(join(folder, nfd, `${nfd}.pdf`), 'made-up')

    const { files, report } = await filesUnder(folder)

    expect(files).toEqual([expect.objectContaining({ relPath: `${nfc}/${nfc}.pdf`, diskPath: `${nfd}/${nfd}.pdf` })])
    expect(existsSync(join(folder, ...files[0].diskPath.split('/')))).toBe(true)
    expect(existsSync(join(folder, ...files[0].relPath.split('/')))).toBe(false)
    expect(report.notIndexable).toBe(0)
  })

  it.skipIf(!TELLS_FORMS_APART)('gives one of two names that are the same in NFC, and counts the other', async () => {
    writeFileSync(join(folder, 'Re\u0301sume\u0301.pdf'), 'made-up: one')
    writeFileSync(join(folder, 'R\u00e9sum\u00e9.pdf'), 'made-up: the other')
    mkdirSync(join(folder, 'Cafe\u0301'))
    mkdirSync(join(folder, 'Caf\u00e9'))
    writeFileSync(join(folder, 'Cafe\u0301', 'Menu.pdf'), 'made-up')
    writeFileSync(join(folder, 'Caf\u00e9', 'Menu.pdf'), 'made-up')

    const { files, report } = await filesUnder(folder)

    expect(files.map((file) => file.relPath)).toEqual(['Caf\u00e9/Menu.pdf', 'R\u00e9sum\u00e9.pdf'])
    expect(new Set(files.map((file) => file.relPath)).size).toBe(files.length)
    expect(report.notIndexable).toBe(2)
    expect(report.folders).toBe(2)
  })

  it.skipIf(process.platform === 'win32')('leaves out a name that holds a backslash, which the index can’t hold', async () => {
    put('Accounts 2026.pdf', 'Tax\\2026.pdf', 'Old\\Server/Inside.pdf')

    const { files, report } = await filesUnder(folder)

    expect(files.map((file) => file.relPath)).toEqual(['Accounts 2026.pdf'])
    expect(report).toEqual({ ...CLEAN, files: 1, notIndexable: 2 })
  })

  it('writes a modified time as an instant, to the millisecond below it', () => {
    expect(modifiedInstant(0n)).toBe('1970-01-01T00:00:00.000Z')
    const ms = BigInt(Date.parse('2026-03-14T09:26:53.589Z'))
    expect(modifiedInstant(ms * 1_000_000n)).toBe('2026-03-14T09:26:53.589Z')
    expect(modifiedInstant(ms * 1_000_000n + 999_999n)).toBe('2026-03-14T09:26:53.589Z')
    expect(modifiedInstant(ms * 1_000_000n + 1_000_000n)).toBe('2026-03-14T09:26:53.590Z')
    // Before 1970 the millisecond below is the one further back.
    expect(modifiedInstant(-1n)).toBe('1969-12-31T23:59:59.999Z')
    expect(modifiedInstant(-1_000_000n)).toBe('1969-12-31T23:59:59.999Z')
    expect(modifiedInstant(-1_000_001n)).toBe('1969-12-31T23:59:59.998Z')
    // Windows counts from 1601, and a file can carry that.
    expect(modifiedInstant(-11_644_473_600_000_000_000n)).toBe('1601-01-01T00:00:00.000Z')
  })

  it('gives no modified time where no instant can hold it', async () => {
    expect(modifiedInstant(-62_167_219_200_000_000_000n)).toBe('0000-01-01T00:00:00.000Z')
    expect(modifiedInstant(-62_167_219_200_000_000_001n)).toBeNull()
    expect(modifiedInstant(253_402_300_799_999_999_999n)).toBe('9999-12-31T23:59:59.999Z')
    expect(modifiedInstant(253_402_300_800_000_000_000n)).toBeNull()

    put('From a broken clock.pdf')
    const broken = async (path: string): Promise<WalkStat> => {
      const stats = await realStat(path)
      return path.endsWith('.pdf') ? Object.assign(stats, { mtimeNs: 300_000_000_000_000_000_000n }) : stats
    }

    expect((await filesUnder(folder, { lstat: broken })).files).toEqual([expect.objectContaining({ relPath: 'From a broken clock.pdf', modifiedAt: null })])
  })
})

describe('a read that fails is never a file gone', () => {
  it('reports a folder that can’t be read and carries on', async () => {
    put('Accounts/Accounts 2026.pdf', 'Private/Payroll.pdf', 'Tax/SA100.pdf')
    const locked = (path: string): Promise<Listed[]> => (path.endsWith('Private') ? Promise.reject(refusal('EACCES')) : realList(path))

    const { files, report } = await filesUnder(folder, { readdir: locked })

    expect(files.map((file) => file.relPath)).toEqual(['Accounts/Accounts 2026.pdf', 'Tax/SA100.pdf'])
    expect(report).toEqual({ ...CLEAN, folders: 3, files: 2, unread: ['Private'] })
  })

  it('reports a file that can’t be read and carries on', async () => {
    put('Accounts/Accounts 2026.pdf', 'Accounts/Locked by another program.xlsx', 'Tax/SA100.pdf')
    const busy = (path: string): Promise<WalkStat> => (path.endsWith('.xlsx') ? Promise.reject(refusal('EBUSY')) : realStat(path))

    const { files, report } = await filesUnder(folder, { lstat: busy })

    expect(files.map((file) => file.relPath)).toEqual(['Accounts/Accounts 2026.pdf', 'Tax/SA100.pdf'])
    expect(report.unread).toEqual(['Accounts/Locked by another program.xlsx'])
    expect(report.stopped).toBeNull()
  })

  it('reports, and does not drop, a name that was listed and is not there when it is looked at', async () => {
    put('Accounts 2026.pdf', 'Gone meanwhile.pdf', 'Gone too/Inside.pdf')
    const vanishing = {
      readdir: (path: string): Promise<Listed[]> => (path.endsWith('Gone too') ? Promise.reject(refusal('ENOENT')) : realList(path)),
      lstat: (path: string): Promise<WalkStat> => (path.endsWith('Gone meanwhile.pdf') ? Promise.reject(refusal('ENOENT')) : realStat(path))
    }

    const { files, report } = await filesUnder(folder, vanishing)

    expect(files.map((file) => file.relPath)).toEqual(['Accounts 2026.pdf'])
    // A drive pulled out half way gives this for every name, so it can't mean deleted.
    expect(report.unread).toEqual(['Gone meanwhile.pdf', 'Gone too'])
  })

  it('gives up on a read that doesn’t answer in time, and carries on', async () => {
    put('Accounts/Accounts 2026.pdf', 'Slow share/Inside.pdf', 'Tax/SA100.pdf', 'Tax/Slow file.pdf')
    const never = new Promise<never>(() => undefined)
    const slow = {
      limitMs: 40,
      readdir: (path: string): Promise<Listed[]> => (path.endsWith('Slow share') ? never : realList(path)),
      lstat: (path: string): Promise<WalkStat> => (path.endsWith('Slow file.pdf') ? never : realStat(path))
    }

    const { files, report } = await filesUnder(folder, slow)

    expect(files.map((file) => file.relPath)).toEqual(['Accounts/Accounts 2026.pdf', 'Tax/SA100.pdf'])
    expect(report.unread).toEqual(['Slow share', 'Tax/Slow file.pdf'])
  })

  it('doesn’t give the other spelling of a name it couldn’t read', async () => {
    const listed = async (path: string): Promise<Listed[]> => (path === folder ? [{ name: 'Re\u0301sume\u0301.pdf', isDirectory: () => false }, { name: 'R\u00e9sum\u00e9.pdf', isDirectory: () => false }] : realList(path))
    put('Accounts 2026.pdf')
    const first = (path: string): Promise<WalkStat> => (path.endsWith('Re\u0301sume\u0301.pdf') ? Promise.reject(refusal('EACCES')) : realStat(join(folder, 'Accounts 2026.pdf')))

    const { files, report } = await filesUnder(folder, { readdir: listed, lstat: (path) => (path === folder ? realStat(path) : first(path)) })

    expect(files).toEqual([])
    expect(report).toEqual({ ...CLEAN, notIndexable: 1, unread: ['R\u00e9sum\u00e9.pdf'] })
  })

  it(`stops after ${MOST_FAILURES_IN_A_ROW} reads in a row have failed, as when the drive has gone`, async () => {
    const names = Array.from({ length: 30 }, (_unused, n) => `Document ${String(n).padStart(2, '0')}.pdf`)
    put(...names)
    const asked: string[] = []
    const goneAfterFive = (path: string): Promise<WalkStat> => {
      asked.push(path)
      return path === folder || /Document 0[0-4]\.pdf$/.test(path) ? realStat(path) : Promise.reject(refusal('EIO'))
    }

    const { files, report } = await filesUnder(folder, { lstat: goneAfterFive })

    expect(files.map((file) => file.relPath)).toEqual(names.slice(0, 5))
    expect(report.unread).toEqual(names.slice(5, 5 + MOST_FAILURES_IN_A_ROW))
    expect(report.stopped).toBe('failures')
    // The folder, five that answered, ten that didn't: the other fifteen were never asked about.
    expect(asked).toHaveLength(1 + 5 + MOST_FAILURES_IN_A_ROW)
  })

  it('doesn’t stop for failures that aren’t one after another', async () => {
    const names = Array.from({ length: 40 }, (_unused, n) => `Document ${String(n).padStart(2, '0')}.pdf`)
    put(...names)
    const everyOther = (path: string): Promise<WalkStat> => (/Document \d[13579]\.pdf$/.test(path) ? Promise.reject(refusal('EACCES')) : realStat(path))

    const { files, report } = await filesUnder(folder, { lstat: everyOther })

    expect(files).toHaveLength(20)
    expect(report.unread).toHaveLength(20)
    expect(report.stopped).toBeNull()
  })

  it('stops once the list of what it couldn’t read is as long as it keeps', async () => {
    const count = MOST_UNREAD + 40
    const listed = async (path: string): Promise<Listed[]> => (path === folder ? Array.from({ length: count * 2 }, (_unused, n) => ({ name: `Document ${String(n).padStart(5, '0')}.pdf`, isDirectory: () => false })) : [])
    put('Accounts 2026.pdf')
    const everyOther = (path: string): Promise<WalkStat> => {
      if (path === folder) return realStat(path)
      return Number(/(\d{5})\.pdf$/.exec(path)?.[1]) % 2 === 1 ? Promise.reject(refusal('EACCES')) : realStat(join(folder, 'Accounts 2026.pdf'))
    }

    const { report } = await filesUnder(folder, { readdir: listed, lstat: everyOther })

    expect(report.unread).toHaveLength(MOST_UNREAD)
    expect(report.stopped).toBe('failures')
    expect(report.files).toBe(MOST_UNREAD)
  })

  it('stops the whole walk, not only the folder it was in', async () => {
    const twentyFive = Array.from({ length: 25 }, (_unused, n) => ({ name: `Folder ${String(n).padStart(2, '0')}`, isDirectory: () => true }))
    const lots = (path: string): Promise<Listed[]> => (path === folder ? Promise.resolve(twentyFive) : Promise.reject(refusal('ESTALE')))

    const { files, report } = await filesUnder(folder, { readdir: lots })

    expect(files).toEqual([])
    expect(report.unread).toHaveLength(MOST_FAILURES_IN_A_ROW)
    expect(report.stopped).toBe('failures')
  })
})
