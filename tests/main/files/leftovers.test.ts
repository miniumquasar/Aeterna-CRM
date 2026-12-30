/**
 * P11.70c: the app's own working files that a stopped PC left in a client's
 * folder (src/main/files/leftovers.ts; docs/04_TRD.md §9.19), and the walk
 * that tells of them.
 *
 * Real files in a scratch folder; stand-ins only for a file a program holds.
 * Names and content are made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asideName, forgetLeftoversSeen, LEFT_FOR_MS, settleLeftovers } from '@main/files/leftovers'
import { filesUnder, isPassedOver } from '@main/files/walk'

let dir = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aeterna-leftovers-'))
  forgetLeftoversSeen()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const NOTHING = { givenBack: 0, cleared: 0 }
const put = (name: string, content = `made-up: ${name}`): string => {
  writeFileSync(join(dir, name), content)
  return join(dir, name)
}
const names = (): string[] => readdirSync(dir).sort()

describe('the working name of a file put aside', () => {
  it('starts with the file’s own name, is another each time, and is one a scan passes over', () => {
    const [one, other] = [asideName('Passport.pdf'), asideName('Passport.pdf')]
    expect(one).toMatch(/^Passport\.pdf\.[0-9a-f]{8}\.aside\.partial$/)
    expect(other).not.toBe(one)
    expect(isPassedOver(one)).toBe(true)
  })
})

describe('what the app was stopped in the middle of', () => {
  it('is left alone until two looks half an hour apart have both seen it', async () => {
    const paths = [put('Passport.pdf.0a1b2c3d.aside.partial'), put('Letter.pdf.0a1b2c3d.partial')]
    expect(await settleLeftovers(paths, 1_000)).toEqual(NOTHING)
    expect(await settleLeftovers(paths, 1_000 + LEFT_FOR_MS - 1)).toEqual(NOTHING)
    expect(names()).toHaveLength(2)
    expect(await settleLeftovers(paths, 1_000 + LEFT_FOR_MS)).toEqual({ givenBack: 1, cleared: 1 })
    expect(names()).toEqual(['Passport.pdf'])
  })

  it('starts being counted again when a look in between doesn’t see it', async () => {
    const path = put('Passport.pdf.0a1b2c3d.aside.partial')
    await settleLeftovers([path], 0)
    await settleLeftovers([], LEFT_FOR_MS)
    expect(await settleLeftovers([path], 2 * LEFT_FOR_MS)).toEqual(NOTHING)
    expect(names()).toEqual(['Passport.pdf.0a1b2c3d.aside.partial'])
  })

  /** Two looks, the second long after the first. */
  const twice = async (paths: string[], deps = {}): Promise<unknown> => {
    await settleLeftovers(paths, 0)
    return settleLeftovers(paths, LEFT_FOR_MS, deps)
  }

  it('is a file put aside, given its name back whole, or the first numbered one that is free', async () => {
    const path = put('Passport.pdf.0a1b2c3d.aside.partial', 'The only copy.')
    put('passport.PDF', 'Another.')
    put('Passport (2).pdf', 'And another.')
    expect(await twice([path])).toEqual({ givenBack: 1, cleared: 0 })
    expect(names()).toEqual(['Passport (2).pdf', 'Passport (3).pdf', 'passport.PDF'])
    expect(readFileSync(join(dir, 'Passport (3).pdf'), 'utf8')).toBe('The only copy.')
  })

  it('is an unfinished copy, of an add, an unsealing or a backup’s, which goes', async () => {
    const paths = [put('Letter.pdf.0a1b2c3d.partial'), put('0a1b2c3d4e5f6071.partial')]
    expect(await twice(paths)).toEqual({ givenBack: 0, cleared: 2 })
    expect(names()).toEqual([])
  })

  it('is no file of another program’s, no folder and no link, whatever its name ends with', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'aeterna-elsewhere-'))
    writeFileSync(join(outside, 'Kept.pdf'), 'made up')
    symlinkSync(join(outside, 'Kept.pdf'), join(dir, 'Link.pdf.0a1b2c3d.partial'))
    mkdirSync(join(dir, 'Folder.0a1b2c3d.partial'))
    const paths = [put('Download.partial'), put('Setup.exe.partial'), put('Letter.pdf.0A1B2C3D.partial'), put('0a1b2c3d.partial'), join(dir, 'Link.pdf.0a1b2c3d.partial'), join(dir, 'Folder.0a1b2c3d.partial')]
    expect(await twice(paths)).toEqual(NOTHING)
    expect(names()).toHaveLength(6)
    expect(existsSync(join(outside, 'Kept.pdf'))).toBe(true)
    rmSync(outside, { recursive: true })
  })

  it('is tried again at the next look when a program holds it, and the rest go on', async () => {
    const [held, free] = [put('Held.pdf.0a1b2c3d.aside.partial'), put('Free.pdf.0a1b2c3d.aside.partial')]
    const refuse = { rename: async (from: string, to: string): Promise<void> => (from === held ? Promise.reject(Object.assign(new Error('no'), { code: 'EROFS' })) : import('node:fs/promises').then((fs) => fs.rename(from, to))) }
    expect(await twice([held, free], { steps: refuse })).toEqual({ givenBack: 1, cleared: 0 })
    expect(names()).toEqual(['Free.pdf', 'Held.pdf.0a1b2c3d.aside.partial'])
    // It was seen long ago: the next look needs no other.
    expect(await settleLeftovers([held], LEFT_FOR_MS + 1)).toEqual({ givenBack: 1, cleared: 0 })
  })

  it('is nothing when it has gone meanwhile', async () => {
    const path = put('Letter.pdf.0a1b2c3d.partial')
    await settleLeftovers([path], 0)
    rmSync(path)
    expect(await settleLeftovers([path], LEFT_FOR_MS)).toEqual(NOTHING)
  })
})

describe('the walk of a client’s folder', () => {
  it('tells of the unfinished files it passes over, by their place as the disk spells it, and gives none', async () => {
    mkdirSync(join(dir, 'Accounts', '2026'), { recursive: true })
    put('Letter.pdf')
    put('Top.pdf.0a1b2c3d.partial')
    put('Half.crdownload')
    writeFileSync(join(dir, 'Accounts', '2026', 'Cafe\u0301.pdf.0a1b2c3d.aside.partial'), 'made up')
    const told: string[] = []
    const { files } = await filesUnder(dir, { unfinished: (path) => void told.push(path) })
    expect(told).toEqual(['Accounts/2026/Cafe\u0301.pdf.0a1b2c3d.aside.partial', 'Top.pdf.0a1b2c3d.partial'])
    expect(files.map((file) => file.relPath)).toEqual(['Letter.pdf'])
  })
})
