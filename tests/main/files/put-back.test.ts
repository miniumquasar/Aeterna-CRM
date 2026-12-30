/**
 * Putting a backup's files back into the client folders (block 11B; 08 §5.6;
 * src/main/files/put-back.ts): each at its place, with its date, never over
 * another file, never through a link and never outside the place. Real files
 * in scratch folders; names and content are made up.
 */
import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FileToPutBack, PutBackOutcome, WriteContent } from '@main/backup/client-folders'
import { MARKER_FILE } from '@main/files/location'
import { puttingBack, type PutBackDeps } from '@main/files/put-back'
import { filesUnder } from '@main/files/walk'

const FOLDER = 'CL0001 Made Up Trading Ltd'
const RETURN = `${FOLDER}/Tax/Return.pdf`
const CHANGED = '2025-04-06T08:15:30.123Z'

let root: string
let elsewhere: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'aeterna-place-'))
  elsewhere = mkdtempSync(join(tmpdir(), 'aeterna-elsewhere-'))
})
afterEach(() => {
  for (const dir of [root, elsewhere]) rmSync(dir, { recursive: true, force: true })
})

const put = (rel: string, content: string): void => {
  const path = join(root, ...rel.split('/'))
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}
const contentOf = (rel: string): string => readFileSync(join(root, ...rel.split('/')), 'utf8')
/** Everything in the place, working files and all. */
const everything = (dir = root, at = ''): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? everything(join(dir, entry.name), `${at}${entry.name}/`) : [`${at}${entry.name}`]))
    .sort()

const file = (rel: string, content: string, modifiedAt: string | null = CHANGED): FileToPutBack => ({ rel, size: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex'), modifiedAt })
const writes =
  (content: string): WriteContent =>
  async (path) => {
    writeFileSync(path, content, { flag: 'wx' })
    return 'written'
  }
const back = (rel: string, content: string, deps?: PutBackDeps, modifiedAt?: string | null): Promise<PutBackOutcome> => puttingBack(root, deps)(file(rel, content, modifiedAt), writes(content))

describe('puttingBack()', () => {
  it('puts a file back at its place, with the date it had, making the folders on the way', async () => {
    const one = puttingBack(root)
    expect(await one(file(RETURN, 'the return'), writes('the return'))).toBe('put')
    expect(await one(file(`${FOLDER}/Tax/Notes.txt`, 'notes', null), writes('notes'))).toBe('put')
    expect(await one(file('Loose letter.pdf', 'a letter'), writes('a letter'))).toBe('put')
    expect(everything()).toEqual([`${FOLDER}/Tax/Notes.txt`, RETURN, 'Loose letter.pdf'])
    expect(contentOf(RETURN)).toBe('the return')
    const { files } = await filesUnder(root)
    expect(files.find((found) => found.relPath === RETURN)?.modifiedAt).toBe(CHANGED)
    expect(statSync(join(root, RETURN)).mtime.toISOString()).toBe(CHANGED)
    // To the millisecond, whichever it is: a time given in seconds is easily a millisecond early.
    for (let ms = 0; ms < 1_000; ms += 7) {
      const changed = `2026-01-31T23:59:59.${String(ms).padStart(3, '0')}Z`
      await one(file(`Times/${ms}.txt`, String(ms), changed), writes(String(ms)))
      expect((await filesUnder(join(root, 'Times'))).files.find((found) => found.relPath === `${ms}.txt`)?.modifiedAt).toBe(changed)
    }
    expect(Date.now() - statSync(join(root, FOLDER, 'Tax', 'Notes.txt')).mtimeMs).toBeLessThan(60_000)
  })

  it('leaves a file that is there with the same content, and doesn’t ask for it', async () => {
    put(RETURN, 'the return')
    const never: WriteContent = () => Promise.reject(new Error('asked for'))
    expect(await puttingBack(root)(file(RETURN, 'the return'), never)).toBe('already')
    expect(everything()).toEqual([RETURN])
    expect(statSync(join(root, RETURN)).mtime.toISOString()).not.toBe(CHANGED)
  })

  it('gives a number to one whose name a different file has, and finds it by its content the next time', async () => {
    put(RETURN, 'changed since')
    put(`${FOLDER}/Tax/RETURN (2).PDF`, 'another again')
    expect(await back(RETURN, 'the return')).toBe('numbered')
    expect(contentOf(RETURN)).toBe('changed since')
    expect(contentOf(`${FOLDER}/Tax/RETURN (2).PDF`)).toBe('another again')
    expect(contentOf(`${FOLDER}/Tax/Return (3).pdf`)).toBe('the return')
    expect(await back(RETURN, 'the return')).toBe('already')
    // The same length is not the same content.
    expect(await back(RETURN, 'the retorn')).toBe('numbered')
    expect(everything()).toEqual([`${FOLDER}/Tax/RETURN (2).PDF`, `${FOLDER}/Tax/Return (3).pdf`, `${FOLDER}/Tax/Return (4).pdf`, RETURN])
  })

  it('sees the files it has put back itself, however their names are written', async () => {
    const one = puttingBack(root)
    expect(await one(file(RETURN, 'the return'), writes('the return'))).toBe('put')
    expect(await one(file(RETURN.replace('Return', 'RETURN'), 'another'), writes('another'))).toBe('numbered')
    expect(await one(file(RETURN.replace('Return', 'return'), 'another'), writes('another'))).toBe('already')
    expect(everything()).toHaveLength(2)
  })

  it('uses a folder or a file as the disk spells it', async () => {
    put('CL0001 MADE UP TRADING LTD/Tax/Resume\u0301.pdf', 'the résumé')
    expect(await back(`${FOLDER}/tax/Resum\u00e9.pdf`, 'the résumé')).toBe('already')
    expect(await back(RETURN, 'the return')).toBe('put')
    expect(readdirSync(root)).toEqual(['CL0001 MADE UP TRADING LTD'])
    // Where the disk has both spellings, the one asked for.
    for (const name of ['General', 'GENERAL']) put(`CL0001 MADE UP TRADING LTD/${name}/Here.txt`, name)
    for (const name of ['General', 'GENERAL']) expect(await back(`${FOLDER}/${name}/In ${name}.txt`, name)).toBe('put')
    for (const name of ['General', 'GENERAL']) expect(contentOf(`CL0001 MADE UP TRADING LTD/${name}/In ${name}.txt`)).toBe(name)
  })

  it('makes one folder for a name written two ways, and writes a name in one form', async () => {
    const one = puttingBack(root)
    expect(await one(file(`${FOLDER}/Tax/a.pdf`, 'a'), writes('a'))).toBe('put')
    expect(await one(file(`${FOLDER}/TAX/Resume\u0301.pdf`, 'b'), writes('b'))).toBe('put')
    expect(everything()).toEqual([`${FOLDER}/Tax/Resum\u00e9.pdf`, `${FOLDER}/Tax/a.pdf`])
  })

  it('refuses a place that no file of the client folders can have', async () => {
    for (const rel of ['', '../Out.pdf', `${FOLDER}/../../Out.pdf`, `/${FOLDER}/a.pdf`, `${FOLDER}//a.pdf`, `${FOLDER}/a\\b.pdf`, `${FOLDER}/a\0.pdf`, MARKER_FILE, `.hidden/a.pdf`, `${FOLDER}/~$a.docx`, `${FOLDER}/a.partial`, `${FOLDER}/a.lnk`]) {
      expect(await back(rel, 'x'), JSON.stringify(rel)).toBe('refused')
    }
    expect(everything()).toEqual([])
    expect(existsSync(join(dirname(root), 'Out.pdf'))).toBe(false)
  })

  it('goes through no link and replaces nothing that stands in the way', async () => {
    symlinkSync(elsewhere, join(root, 'Linked'))
    mkdirSync(join(root, FOLDER))
    writeFileSync(join(root, FOLDER, 'Tax'), 'a file by that name')
    expect(await back('Linked/a.pdf', 'x')).toBe('refused')
    expect(await back(RETURN, 'x')).toBe('refused')
    expect(readdirSync(elsewhere)).toEqual([])
    // A link or a folder with the file's own name keeps it too.
    const target = join(elsewhere, 'secret.txt')
    // As long as the link's own path, which is the size the disk gives for it.
    const content = 'x'.repeat(target.length)
    writeFileSync(target, content)
    symlinkSync(target, join(root, 'a.pdf'))
    mkdirSync(join(root, 'b.pdf'))
    expect(await back('a.pdf', content)).toBe('numbered')
    expect(await back('b.pdf', 'x')).toBe('numbered')
    expect(contentOf('a (2).pdf')).toBe(content)
  })

  it('leaves nothing behind when the backup folder can’t give the file', async () => {
    const one = puttingBack(root)
    expect(await one(file(RETURN, 'x'), async () => 'missing')).toBe('missing')
    const damaged: WriteContent = async (path) => {
      writeFileSync(path, 'half of it')
      return 'damaged'
    }
    expect(await one(file(RETURN, 'x'), damaged)).toBe('damaged')
    expect(everything()).toEqual([])
  })

  it('throws what the disk refuses as the disk said it, and leaves nothing behind', async () => {
    const full = Object.assign(new Error('full'), { code: 'ENOSPC' })
    const half: WriteContent = async (path) => {
      writeFileSync(path, 'half of it')
      throw full
    }
    await expect(puttingBack(root)(file(RETURN, 'x'), half)).rejects.toBe(full)
    // The name can't be given: a disk with no links, and a rename it refuses.
    const no = (code: string) => () => Promise.reject(Object.assign(new Error('no'), { code }))
    await expect(back(RETURN, 'x', { steps: { link: no('ENOTSUP'), rename: no('EIO') } })).rejects.toMatchObject({ code: 'EIO' })
    expect(everything()).toEqual([])
    // A working name that another program has is that program's file.
    const theirs: WriteContent = async (path) => {
      writeFileSync(path, 'theirs')
      return writes('x')(path)
    }
    await expect(puttingBack(root)(file(RETURN, 'x'), theirs)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(everything()).toEqual([expect.stringMatching(/\/Tax\/[0-9a-f]{16}\.partial$/)])
    rmSync(root, { recursive: true })
    await expect(back(RETURN, 'x')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('looks again when another PC takes the name as it is given', async () => {
    let first = true
    const link = async (from: string, to: string): Promise<void> => {
      if (first) writeFileSync(to, 'another PC’s')
      first = false
      linkSync(from, to)
    }
    expect(await back(RETURN, 'the return', { steps: { link } })).toBe('numbered')
    expect(contentOf(RETURN)).toBe('another PC’s')
    expect(contentOf(`${FOLDER}/Tax/Return (2).pdf`)).toBe('the return')
    // The other PC put back the very same file: it is there, and the one written goes.
    first = true
    const same = async (from: string, to: string): Promise<void> => {
      if (first) writeFileSync(to, 'a note')
      first = false
      linkSync(from, to)
    }
    expect(await back(`${FOLDER}/Note.txt`, 'a note', { steps: { link: same } })).toBe('already')
    expect(everything()).toEqual([`${FOLDER}/Note.txt`, `${FOLDER}/Tax/Return (2).pdf`, RETURN])
  })

  it('gives a name on a disk with no links by a rename', async () => {
    const link = () => Promise.reject(Object.assign(new Error('no links'), { code: 'EPERM' }))
    expect(await back(RETURN, 'the return', { steps: { link } })).toBe('put')
    expect(everything()).toEqual([RETURN])
  })

  it('gives a file from a Mac a name Windows can hold, and only on Windows', async () => {
    const names = ['Who: what?.pdf', 'Con.txt', 'Ends with a dot.', 'Tab\there.txt']
    for (const name of names) expect(await back(`${FOLDER}/a|b /${name}`, name, { windows: true })).toBe('put')
    expect(everything()).toEqual([`${FOLDER}/a_b_/Ends with a dot_`, `${FOLDER}/a_b_/Tab_here.txt`, `${FOLDER}/a_b_/Who_ what_.pdf`, `${FOLDER}/a_b_/_Con.txt`])
    renameSync(join(root, FOLDER), join(elsewhere, 'aside'))
    for (const name of names) expect(await back(`${FOLDER}/a|b /${name}`, name, { windows: false })).toBe('put')
    expect(everything()).toEqual(names.map((name) => `${FOLDER}/a|b /${name}`).sort())
  })

  it('takes a time no instant can be for none', async () => {
    expect(await back(RETURN, 'x', {}, 'not a time')).toBe('put')
    expect(Date.now() - statSync(join(root, RETURN)).mtimeMs).toBeLessThan(60_000)
  })
})
