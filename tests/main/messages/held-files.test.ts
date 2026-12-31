/**
 * The files of held messages (block 11C; src/main/messages/held-files.ts):
 * what is on the disk of one is encrypted and under a number alone; what is
 * taken in and why not; opening a copy, and never a program; giving one out
 * whole or not at all; clearing away what no record names. Files are made up.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import type { Db } from '@main/db/connection'
import { clearStray, heldPath, nameProgram, NEVER_OPENED, NOT_OPENED_HERE, openHeldFile, removeHeld, takeIn, writeHeldTo, type HeldFile, type TakenIn } from '@main/messages/held-files'
import type * as AtRest from '@main/records/comms/at-rest'
import { NOT_STORED, removeOpenedCopies, setDocumentsKey } from '@main/records/comms/documents'
import { createTestDb } from '../../helpers/db'

/** Whether each file taken in was asked to be read back once it was encrypted. */
const readBack: unknown[] = []
vi.mock('@main/records/comms/at-rest', async (original) => {
  const real = await original<typeof AtRest>()
  return { ...real, writeStored: (...given: Parameters<typeof real.writeStored>) => (readBack.push(given[3]), real.writeStored(...given)) }
})

const KEY = 'ab'.repeat(32)
const CONTENT = 'A made-up passport, page 31'
let dir: string
let deps: { heldRoot: string; dataRoot: string }
let db: Db
beforeEach(() => {
  readBack.length = 0
  dir = mkdtempSync(join(tmpdir(), 'aeterna-held-'))
  deps = { dataRoot: join(dir, 'data'), heldRoot: join(dir, 'data', 'documents', '.held') }
  mkdirSync(join(deps.dataRoot, 'documents'), { recursive: true })
  setDocumentsKey(KEY)
  db = createTestDb().db
})
afterEach(() => {
  removeOpenedCopies()
  setDocumentsKey(undefined)
  rmSync(dir, { recursive: true, force: true })
})

/** A file somewhere outside the app's data. */
function given(name: string, content = CONTENT): string {
  const path = join(dir, name)
  writeFileSync(path, content)
  return path
}
async function taken(source: string): Promise<TakenIn> {
  const got = await takeIn(db, source, deps)
  if ('skip' in got) throw new Error(got.skip)
  return got
}
/** A held file with a number, as its record would have it. */
async function held(name: string, id = 7, content = CONTENT): Promise<HeldFile> {
  const file = await taken(given(name, content))
  file.place(id)
  return { id, file_name: file.fileName, size_bytes: file.sizeBytes, sha256: file.sha256 }
}
const refusal = async (fails: Promise<unknown>): Promise<string> => fails.then(() => 'nothing was refused', (err: Error) => err.message)

describe('taking a file in', () => {
  it('keeps it encrypted, under its number alone, and leaves the original', async () => {
    const source = given('Ann’s passport.jpg')
    const file = await taken(source)
    expect(file).toMatchObject({ fileName: 'Ann’s passport.jpg', sizeBytes: Buffer.byteLength(CONTENT) })
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    // It was read back whole before anything counts on it.
    expect(readBack).toEqual([true])
    file.place(7)
    expect(readdirSync(deps.heldRoot)).toEqual(['7'])
    const stored = readFileSync(heldPath(deps.heldRoot, 7))
    expect(stored.includes('passport')).toBe(false)
    expect(readFileSync(source, 'utf8')).toBe(CONTENT)
  })

  it('takes one the app was given itself, which comes out as it was and as from the disk', async () => {
    const MIB = 1024 * 1024
    for (const size of [0, 1, MIB - 1, MIB, MIB + 1, 2 * MIB]) {
      const content = Buffer.alloc(size, 'made up ')
      const name = `../${size}.pdf`
      const got = await takeIn(db, { name, content }, deps)
      if ('skip' in got) throw new Error(got.skip)
      expect([got.fileName, got.sizeBytes, got.sha256]).toEqual([(await taken(given(`${size}.pdf`, content.toString()))).fileName, size, createHash('sha256').update(content).digest('hex')])
      got.place(size + 1)
      const out = join(dir, `out ${size}`)
      await writeHeldTo(db, { id: size + 1, file_name: 'x.pdf', size_bytes: size, sha256: got.sha256 }, out, deps)
      expect(readFileSync(out).equals(content)).toBe(true)
    }
    expect(await nameProgram({ name: 'run.exe', content: Buffer.from('x') }, deps)).toEqual({ fileName: 'run.exe', sizeBytes: 1, sha256: createHash('sha256').update('x').digest('hex') })
  })

  it('doesn’t take one the app was given that is larger than any file may be, a program’s name included', async () => {
    const content = { length: MAX_DOCUMENT_BYTES + 1 } as Buffer
    expect(await takeIn(db, { name: 'huge.pdf', content }, deps)).toEqual({ skip: NOT_STORED.tooLarge })
    expect(await nameProgram({ name: 'huge.exe', content }, deps)).toEqual({ skip: NOT_STORED.tooLarge })
  })

  it('leaves nothing of one that isn’t recorded after all, before or after it has its number', async () => {
    const before = await taken(given('a.pdf'))
    before.discard()
    const after = await taken(given('b.pdf'))
    after.place(8)
    after.discard()
    expect(readdirSync(deps.heldRoot)).toEqual([])
  })

  it('replaces what the disk still had under a number used again', async () => {
    await held('old.txt', 7, 'of a message that has gone')
    const file = await held('new.txt', 7)
    const out = join(dir, 'out.txt')
    await writeHeldTo(db, file, out, deps)
    expect(readFileSync(out, 'utf8')).toBe(CONTENT)
  })

  it('makes a name safe, and takes only the last part of it', async () => {
    expect((await taken(given('CON.txt'))).fileName).not.toBe('CON.txt')
    expect((await taken(given('  Résumé .pdf '))).fileName).toBe('Résumé .pdf')
  })

  it('says why one can’t be taken: gone, a folder, a link, too large, the app’s own', async () => {
    const why = async (source: string): Promise<unknown> => takeIn(db, source, deps)
    expect(await why(join(dir, 'gone.pdf'))).toEqual({ skip: 'The file can’t be found.' })
    mkdirSync(join(dir, 'folder.pdf'))
    expect(await why(join(dir, 'folder.pdf'))).toEqual({ skip: 'Only files can be stored, not folders or shortcuts.' })
    symlinkSync(given('real.pdf'), join(dir, 'link.pdf'))
    expect(await why(join(dir, 'link.pdf'))).toEqual({ skip: 'Only files can be stored, not folders or shortcuts.' })
    const large = given('large.zip', '')
    truncateSync(large, 200 * 1024 * 1024 + 1)
    expect(await why(large)).toEqual({ skip: 'The file is larger than 200 MB.' })
    writeFileSync(join(deps.dataRoot, 'database-key.json'), '{}')
    expect(await why(join(deps.dataRoot, 'database-key.json'))).toMatchObject({ skip: expect.stringContaining('the app’s own data') })
    expect(existsSync(deps.heldRoot) ? readdirSync(deps.heldRoot) : []).toEqual([])
  })

  it('names a program and keeps nothing of it', async () => {
    expect(await nameProgram(given('invoice.pdf.exe'), deps)).toEqual({ fileName: 'invoice.pdf.exe', sizeBytes: Buffer.byteLength(CONTENT), sha256: createHash('sha256').update(CONTENT).digest('hex') })
    expect(await nameProgram(join(dir, 'gone.exe'), deps)).toEqual({ skip: 'The file can’t be found.' })
    expect(existsSync(deps.heldRoot)).toBe(false)
  })

  it('never keeps one plain: without a key nothing is taken', async () => {
    setDocumentsKey(null)
    expect(await refusal(takeIn(db, given('a.pdf'), deps))).toContain('the database key file can’t be read')
  })
})

describe('opening a held file', () => {
  const platform = (answer = ''): { openPath: ReturnType<typeof vi.fn<(path: string) => Promise<string>>> } => ({ openPath: vi.fn(async (_path: string) => answer) })

  it('hands its own program a read-only copy under its own name', async () => {
    const file = await held('Letter.pdf')
    const { openPath } = platform()
    await openHeldFile(db, file, { ...deps, platform: { openPath } })
    const copy = openPath.mock.calls[0][0]
    expect(basename(copy)).toBe('Letter.pdf')
    expect(dirname(copy)).not.toContain(deps.dataRoot)
    expect(readFileSync(copy, 'utf8')).toBe(CONTENT)
    expect(statSync(copy).mode & 0o222).toBe(0)
  })

  it('opens no program, no script and no kind of file it doesn’t know, not even as a copy', async () => {
    const p = platform()
    for (const name of ['invoice.pdf.exe', 'run.js', 'Statement.lnk']) expect(await refusal(openHeldFile(db, await held(name), { ...deps, platform: p }))).toBe(NEVER_OPENED)
    for (const name of ['page.html', 'no ending', 'drawing.svg']) expect(await refusal(openHeldFile(db, await held(name), { ...deps, platform: p }))).toBe(NOT_OPENED_HERE)
    expect(p.openPath).not.toHaveBeenCalled()
  })

  it('says so when it is gone, damaged, or its program won’t open it', async () => {
    const file = await held('Letter.pdf')
    expect(await refusal(openHeldFile(db, file, { ...deps, platform: platform('no program for it') }))).toBe('“Letter.pdf” couldn’t be opened: no program for it')
    writeFileSync(heldPath(deps.heldRoot, 7), Buffer.concat([readFileSync(heldPath(deps.heldRoot, 7)).subarray(0, 60), Buffer.from('changed')]))
    expect(await refusal(openHeldFile(db, file, { ...deps, platform: platform() }))).toMatch(/changed or damaged/)
    // Nor is a plain file somebody put in its place: none is ever kept plain.
    const p = platform()
    writeFileSync(heldPath(deps.heldRoot, 7), CONTENT)
    expect(await refusal(openHeldFile(db, file, { ...deps, platform: p }))).toMatch(/changed or damaged/)
    expect(p.openPath).not.toHaveBeenCalled()
    rmSync(heldPath(deps.heldRoot, 7))
    expect(await refusal(openHeldFile(db, file, { ...deps, platform: platform() }))).toBe('“Letter.pdf” is missing from the app’s data folder. It may have been moved or deleted outside the app.')
  })
})

describe('giving a held file out', () => {
  it('writes it whole, and never over anything', async () => {
    const file = await held('Letter.pdf')
    const out = join(dir, 'Letter.pdf.1a.partial')
    await writeHeldTo(db, file, out, deps)
    expect(readFileSync(out, 'utf8')).toBe(CONTENT)
    await expect(writeHeldTo(db, file, out, deps)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(out, 'utf8')).toBe(CONTENT)
    expect(existsSync(heldPath(deps.heldRoot, 7))).toBe(true)
  })

  it('leaves nothing of one that isn’t what was taken in, and gives out no program', async () => {
    const file = await held('Letter.pdf')
    const out = join(dir, 'out.pdf')
    expect(await refusal(writeHeldTo(db, { ...file, sha256: '0'.repeat(64) }, out, deps))).toMatch(/changed or damaged/)
    expect(await refusal(writeHeldTo(db, { ...file, size_bytes: 3 }, out, deps))).toMatch(/changed or damaged/)
    expect(await refusal(writeHeldTo(db, { ...file, file_name: 'Letter.exe' }, out, deps))).toBe(NEVER_OPENED)
    expect(await refusal(writeHeldTo(db, { ...file, id: 99 }, out, deps))).toMatch(/is missing/)
    expect(existsSync(out)).toBe(false)
  })
})

describe('removing and clearing away', () => {
  const HOUR = 60 * 60_000
  const age = (name: string, hours: number): void => {
    const then = new Date(Date.now() - hours * HOUR)
    utimesSync(join(deps.heldRoot, name), then, then)
  }

  it('removes the ones named, and is content when one has gone already', async () => {
    await held('a.pdf', 1)
    await held('b.pdf', 2)
    removeHeld(deps.heldRoot, [1, 5])
    expect(readdirSync(deps.heldRoot)).toEqual(['2'])
  })

  it('clears away what no record names once it is a day old, and nothing else', async () => {
    expect(clearStray(deps.heldRoot, () => false, Date.now())).toBe(0)
    for (const [name, id] of [['kept.pdf', 1], ['gone.pdf', 2], ['just.pdf', 3]] as const) await held(name, id)
    await taken(given('never recorded.pdf'))
    const [waiting] = readdirSync(deps.heldRoot).filter((name) => name.endsWith('.partial'))
    writeFileSync(join(deps.heldRoot, 'desktop.ini'), 'not the app’s')
    for (const name of ['1', '2', waiting, 'desktop.ini']) age(name, 25)
    expect(clearStray(deps.heldRoot, (id) => id === 1, Date.now())).toBe(2)
    expect(readdirSync(deps.heldRoot).sort()).toEqual(['1', '3', 'desktop.ini'])
  })
})
