/**
 * What the clipboard holds that can be filed (P11.60; 08 §5.4). The two
 * parsers on made-up buffers, and the reader against a stand-in for the
 * clipboard: no test here touches the real one, and Electron's is a stand-in
 * too. A pasted picture's name, and the file it waits in, in a scratch folder.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fileNameFromClipboard,
  MAC_FILE_FORMAT,
  PASTED_LEFT_AFTER_MS,
  PASTED_PREFIX,
  pastedPictureName,
  pathFromFileUrl,
  readClipboardForFiling,
  setFilingClipboard,
  WINDOWS_FILE_FORMAT,
  withPastedPicture,
  type FilingClipboard
} from '@main/files/clipboard'

/** What Electron's own clipboard is made to hold for the one case that goes through it. */
const electron = vi.hoisted(() => ({ asked: [] as string[], buffer: null as Buffer | null, image: null as Buffer | null }))
vi.mock('electron', () => ({
  clipboard: {
    readBuffer: (format: string) => {
      electron.asked.push(format)
      return electron.buffer ?? Buffer.alloc(0)
    },
    readImage: () => ({ isEmpty: () => electron.image === null, toPNG: () => electron.image ?? Buffer.from('made of nothing') })
  }
}))

const utf16 = (text: string): Buffer => Buffer.from(text, 'utf16le')
const NOTHING = Buffer.alloc(0)
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

/** A stand-in clipboard: what it holds by format, a picture, and the files the system names by number. It notes what it was asked. */
function standIn(holds: { formats?: Record<string, Buffer>; png?: Buffer; byNumber?: Record<string, string>; fails?: boolean }): FilingClipboard & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    async buffer(format) {
      asked.push(format)
      if (holds.fails) throw new Error('the clipboard is held by another program')
      return holds.formats?.[format] ?? NOTHING
    },
    async png() {
      asked.push('png')
      if (holds.fails) throw new Error('the clipboard is held by another program')
      return holds.png ?? NOTHING
    },
    async realPath(path) {
      asked.push(`realPath ${path}`)
      const real = holds.byNumber?.[path]
      if (real === undefined) throw Object.assign(new Error('no such file'), { code: 'ENOENT' })
      return real
    }
  }
}

afterEach(() => setFilingClipboard(null))

describe('fileNameFromClipboard: the file File Explorer names', () => {
  it('reads a UTF-16 name up to its null', () => {
    expect(fileNameFromClipboard(utf16('C:\\Made up\\Letter one.pdf\0'))).toBe('C:\\Made up\\Letter one.pdf')
    expect(fileNameFromClipboard(utf16('D:\\Résumé – café.docx\0'))).toBe('D:\\Résumé – café.docx')
    // What follows the null is not part of the name.
    expect(fileNameFromClipboard(utf16('C:\\a\\b.txt\0C:\\a\\c.txt\0\0'))).toBe('C:\\a\\b.txt')
    // A name with no null after it is read whole, and a stray last byte is dropped.
    expect(fileNameFromClipboard(utf16('C:\\a\\b.txt'))).toBe('C:\\a\\b.txt')
    expect(fileNameFromClipboard(Buffer.concat([utf16('C:\\a\\b.txt\0'), Buffer.from([0x41])]))).toBe('C:\\a\\b.txt')
  })

  it('reads a file on a share, and a path written with forward slashes', () => {
    expect(fileNameFromClipboard(utf16('\\\\server\\share\\Made up\\Accounts.xlsx\0'))).toBe('\\\\server\\share\\Made up\\Accounts.xlsx')
    expect(fileNameFromClipboard(utf16('C:/Made up/Accounts.xlsx\0'))).toBe('C:/Made up/Accounts.xlsx')
  })

  it('gives nothing for anything that is not a whole path', () => {
    for (const text of ['', '\0', '\0\0C:\\a.txt', 'Letter.pdf\0', '\\Letter.pdf\0', 'C:Letter.pdf\0', 'C:\\\0', '\\\\server\\share\0', '\\\\server\\\0', 'made-up text\0', 'C:\\a\tb.txt\0', 'C:\\a\nb.txt\0', '/Users/made/a.pdf\0']) {
      expect(fileNameFromClipboard(utf16(text)), JSON.stringify(text)).toBeNull()
    }
    expect(fileNameFromClipboard(NOTHING)).toBeNull()
    expect(fileNameFromClipboard(Buffer.from([0x43]))).toBeNull()
    // The same path in UTF-8 is not a UTF-16 name.
    expect(fileNameFromClipboard(Buffer.from('C:\\Made up\\Letter one.pdf\0', 'utf8'))).toBeNull()
  })
})

describe('pathFromFileUrl: the file Finder names', () => {
  it('reads a file:// address with its escapes', () => {
    expect(pathFromFileUrl('file:///Users/made/Letter%20one.pdf')).toBe('/Users/made/Letter one.pdf')
    expect(pathFromFileUrl('file:///Users/made/R%C3%A9sum%C3%A9%20%231.docx')).toBe('/Users/made/Résumé #1.docx')
    expect(pathFromFileUrl('FILE:///Users/made/a.pdf')).toBe('/Users/made/a.pdf')
    expect(pathFromFileUrl('file://localhost/Users/made/a.pdf')).toBe('/Users/made/a.pdf')
    // A file the system names by its number is read as it stands: the reader asks the system for its path.
    expect(pathFromFileUrl('file:///.file/id=6571367.2773272')).toBe('/.file/id=6571367.2773272')
  })

  it('reads the first address only, whatever ends it', () => {
    expect(pathFromFileUrl('  file:///Users/made/a.pdf\n')).toBe('/Users/made/a.pdf')
    expect(pathFromFileUrl('file:///Users/made/a.pdf\r\nfile:///Users/made/b.pdf')).toBe('/Users/made/a.pdf')
    expect(pathFromFileUrl('file:///Users/made/a.pdf\0')).toBe('/Users/made/a.pdf')
  })

  it('gives nothing for anything else', () => {
    const others = ['', '   ', 'made-up text', '/Users/made/a.pdf', 'https://example.test/a.pdf', 'file:/Users/made/a.pdf', 'file:///', 'file://', 'file://another-mac/Users/made/a.pdf', '\nfile:///Users/made/a.pdf']
    const badEscapes = ['file:///Users/made/a%2Fb.pdf', 'file:///Users/made/a%zz.pdf', 'file:///Users/made/a%00b.pdf', 'file:///Users/made/a%0Ab.pdf']
    for (const text of [...others, ...badEscapes]) expect(pathFromFileUrl(text), JSON.stringify(text)).toBeNull()
  })
})

describe('readClipboardForFiling', () => {
  it('gives a file copied in File Explorer, and asks for no picture', async () => {
    const clipboard = standIn({ formats: { [WINDOWS_FILE_FORMAT]: utf16('C:\\Made up\\Letter one.pdf\0') }, png: PNG })
    setFilingClipboard(clipboard)
    expect(await readClipboardForFiling('win32')).toEqual({ kind: 'file', path: 'C:\\Made up\\Letter one.pdf' })
    expect(clipboard.asked).toEqual([WINDOWS_FILE_FORMAT])
  })

  it('gives a file copied in Finder, not the icon beside it', async () => {
    const clipboard = standIn({ formats: { [MAC_FILE_FORMAT]: Buffer.from('file:///Users/made/Letter%20one.pdf', 'utf8') }, png: PNG })
    setFilingClipboard(clipboard)
    expect(await readClipboardForFiling('darwin')).toEqual({ kind: 'file', path: '/Users/made/Letter one.pdf' })
    expect(clipboard.asked).toEqual([MAC_FILE_FORMAT])
  })

  it('asks the system for the path of a file Finder names by its number', async () => {
    const byNumber = Buffer.from('file:///.file/id=6571367.2773272', 'utf8')
    const clipboard = standIn({ formats: { [MAC_FILE_FORMAT]: byNumber }, png: PNG, byNumber: { '/.file/id=6571367.2773272': '/Users/made/Letter one.pdf' } })
    setFilingClipboard(clipboard)
    expect(await readClipboardForFiling('darwin')).toEqual({ kind: 'file', path: '/Users/made/Letter one.pdf' })
    expect(clipboard.asked).toEqual([MAC_FILE_FORMAT, 'realPath /.file/id=6571367.2773272'])
    // A number the system can't place, or places by number again, names no file: nothing, and never the icon.
    const wrong: Array<Record<string, string>> = [{}, { '/.file/id=6571367.2773272': '/.file/id=6571367.2773272' }, { '/.file/id=6571367.2773272': 'Letter one.pdf' }]
    for (const answers of wrong) {
      setFilingClipboard(standIn({ formats: { [MAC_FILE_FORMAT]: byNumber }, png: PNG, byNumber: answers }))
      expect(await readClipboardForFiling('darwin')).toBeNull()
    }
  })

  it('gives nothing when the file’s format is there and names no usable file, never the picture', async () => {
    setFilingClipboard(standIn({ formats: { [WINDOWS_FILE_FORMAT]: utf16('Letter.pdf\0') }, png: PNG }))
    expect(await readClipboardForFiling('win32')).toBeNull()
    setFilingClipboard(standIn({ formats: { [MAC_FILE_FORMAT]: Buffer.from('https://example.test/a.pdf', 'utf8') }, png: PNG }))
    expect(await readClipboardForFiling('darwin')).toBeNull()
  })

  it('gives a picture as a PNG when no file was copied', async () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const clipboard = standIn({ png: PNG })
      setFilingClipboard(clipboard)
      expect(await readClipboardForFiling(platform), platform).toEqual({ kind: 'picture', png: PNG })
      expect(clipboard.asked, platform).toEqual(platform === 'win32' ? [WINDOWS_FILE_FORMAT, 'png'] : platform === 'darwin' ? [MAC_FILE_FORMAT, 'png'] : ['png'])
    }
  })

  it('reads each computer’s own format only', async () => {
    // A Mac's format on Windows, and Windows' on a Mac, are not read: the picture is what is there.
    setFilingClipboard(standIn({ formats: { [MAC_FILE_FORMAT]: Buffer.from('file:///Users/made/a.pdf', 'utf8') }, png: PNG }))
    expect(await readClipboardForFiling('win32')).toEqual({ kind: 'picture', png: PNG })
    setFilingClipboard(standIn({ formats: { [WINDOWS_FILE_FORMAT]: utf16('C:\\a\\b.txt\0') }, png: PNG }))
    expect(await readClipboardForFiling('darwin')).toEqual({ kind: 'picture', png: PNG })
    setFilingClipboard(standIn({ formats: { [WINDOWS_FILE_FORMAT]: utf16('C:\\a\\b.txt\0'), [MAC_FILE_FORMAT]: Buffer.from('file:///Users/made/a.pdf', 'utf8') } }))
    expect(await readClipboardForFiling('linux')).toBeNull()
  })

  it('reads Electron’s clipboard when no stand-in is installed', async () => {
    setFilingClipboard(standIn({ png: PNG }))
    setFilingClipboard(null)
    electron.asked.length = 0
    expect(await readClipboardForFiling('linux')).toBeNull()
    electron.image = PNG
    expect(await readClipboardForFiling('win32')).toEqual({ kind: 'picture', png: PNG })
    electron.buffer = utf16('C:\\Made up\\Letter one.pdf\0')
    expect(await readClipboardForFiling('win32')).toEqual({ kind: 'file', path: 'C:\\Made up\\Letter one.pdf' })
    expect(electron.asked).toEqual([WINDOWS_FILE_FORMAT, WINDOWS_FILE_FORMAT])
  })

  it('gives nothing for text, an empty clipboard, and a clipboard that can’t be read', async () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      setFilingClipboard(standIn({ formats: { 'text/plain': Buffer.from('made-up text') } }))
      expect(await readClipboardForFiling(platform), platform).toBeNull()
      setFilingClipboard(standIn({}))
      expect(await readClipboardForFiling(platform), platform).toBeNull()
      setFilingClipboard(standIn({ formats: { [WINDOWS_FILE_FORMAT]: utf16('C:\\a\\b.txt\0'), [MAC_FILE_FORMAT]: Buffer.from('file:///Users/made/a.pdf', 'utf8') }, png: PNG, fails: true }))
      expect(await readClipboardForFiling(platform), platform).toBeNull()
    }
  })
})

describe('pastedPictureName', () => {
  it('names the minute it was pasted, in the UK', () => {
    expect(pastedPictureName(new Date('2026-12-25T14:32:59Z'))).toBe('Pasted picture 2026-12-25 1432.png')
    // Summer time: an hour ahead of UTC, and over midnight into the next day.
    expect(pastedPictureName(new Date('2026-06-30T23:30:00Z'))).toBe('Pasted picture 2026-07-01 0030.png')
    expect(pastedPictureName(new Date('2027-01-01T00:05:00Z'))).toBe('Pasted picture 2027-01-01 0005.png')
  })
})

describe('withPastedPicture', () => {
  const roots: string[] = []
  const scratch = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'paste-test-'))
    roots.push(root)
    return root
  }
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  it('hands on a file of the name given that holds the picture, in a folder of its own, and removes it afterwards', async () => {
    const root = scratch()
    let seen = ''
    const answer = await withPastedPicture(PNG, 'Pasted picture 2026-12-25 1432.png', async (path) => {
      seen = path
      expect(basename(path)).toBe('Pasted picture 2026-12-25 1432.png')
      expect(dirname(dirname(path))).toBe(root)
      expect(basename(dirname(path)).startsWith(PASTED_PREFIX)).toBe(true)
      expect(readFileSync(path).equals(PNG)).toBe(true)
      expect(readdirSync(dirname(path))).toEqual(['Pasted picture 2026-12-25 1432.png'])
      if (process.platform !== 'win32') {
        // This account's alone: the folder, and the file in it.
        expect(statSync(dirname(path)).mode & 0o777).toBe(0o700)
        expect(statSync(path).mode & 0o777).toBe(0o600)
      }
      return 'added'
    }, root)
    expect(answer).toBe('added')
    expect(existsSync(dirname(seen))).toBe(false)
    expect(readdirSync(root)).toEqual([])
  })

  it('removes the folder when the add throws, and passes the fault on', async () => {
    const root = scratch()
    await expect(withPastedPicture(PNG, 'a.png', async () => Promise.reject(new Error('the add failed')), root)).rejects.toThrow('the add failed')
    expect(readdirSync(root)).toEqual([])
  })

  it('removes a folder a stopped run left, and leaves a fresh one and anything else alone', async () => {
    const root = scratch()
    const now = Date.now()
    const folder = (name: string, ageMs: number): string => {
      const dir = join(root, name)
      mkdirSync(dir)
      writeFileSync(join(dir, 'made-up.png'), PNG)
      utimesSync(dir, new Date(now - ageMs), new Date(now - ageMs))
      return dir
    }
    const left = folder(`${PASTED_PREFIX}left01`, PASTED_LEFT_AFTER_MS)
    const fresh = folder(`${PASTED_PREFIX}fresh1`, PASTED_LEFT_AFTER_MS - 60_000)
    const other = folder('another-program-old', 10 * PASTED_LEFT_AFTER_MS)
    await withPastedPicture(PNG, 'a.png', async () => undefined, root, now)
    expect(existsSync(left)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
    expect(existsSync(other)).toBe(true)
    expect(readdirSync(root).sort()).toEqual([basename(fresh), basename(other)].sort())
  })
})
