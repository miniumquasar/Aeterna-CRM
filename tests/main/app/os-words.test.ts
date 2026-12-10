import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { otherAccount, thisComputer } from '@main/app/os-words'
import { KeyFileError, createDatabaseKey, lockedKeyMessage, readDatabaseKey, useKeyProtector, type KeyProtector } from '@main/db/key-file'

/**
 * The words that name the computer and its accounts in the main process's
 * messages (block 9G, OD-132). A Mac gets its own; every other platform keeps
 * the sentences it had before the Mac build, which are written out here in
 * full so a change to what a Windows user reads fails a test.
 */

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-os-words-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  useKeyProtector(null)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A key store that opens only what the same account sealed, as the real ones do. */
function fakeKeyStore(account: string): KeyProtector {
  const mark = `sealed-for-${account}:`
  return {
    available: () => true,
    protect: (plain) => Buffer.from(mark + [...plain].reverse().join(''), 'utf8'),
    unprotect: (sealed) => {
      const text = sealed.toString('utf8')
      if (!text.startsWith(mark)) throw new Error('The key store did not seal this.')
      return [...text.slice(mark.length)].reverse().join('')
    }
  }
}

const NOT_A_MAC: NodeJS.Platform[] = ['win32', 'linux', 'freebsd']

describe('the operating system’s own words', () => {
  it('names a Mac’s account and computer on a Mac', () => {
    expect(otherAccount('darwin')).toBe('another Mac user account')
    expect(thisComputer('darwin')).toBe('this Mac')
  })

  it('keeps the Windows words on every other platform', () => {
    for (const platform of NOT_A_MAC) {
      expect(otherAccount(platform)).toBe('another Windows account')
      expect(thisComputer(platform)).toBe('this PC')
    }
  })

  it('answers for the running platform when none is given', () => {
    expect(otherAccount()).toBe(otherAccount(process.platform))
    expect(thisComputer()).toBe(thisComputer(process.platform))
  })
})

/** The sentence src/main/db/key-file.ts held before the Mac build (to 28392e8), byte for byte. */
function windowsLockedKeyMessage(path: string): string {
  return (
    `The database key file (${path}) was protected by another Windows account or another computer, so it can’t be opened here. It has not been changed. ` +
    'Unlock the database with its recovery sheet.'
  )
}

describe('the locked database key’s message', () => {
  const winPath = 'C:\\ProgramData\\AETERNA CRM\\database-key.json'
  const macPath = '/Users/Shared/AETERNA CRM/database-key.json'

  it('is today’s sentence, byte for byte, on Windows and every platform but a Mac', () => {
    for (const platform of NOT_A_MAC) {
      expect(lockedKeyMessage(winPath, platform)).toBe(windowsLockedKeyMessage(winPath))
    }
    expect(lockedKeyMessage(winPath, 'win32')).toBe(
      'The database key file (C:\\ProgramData\\AETERNA CRM\\database-key.json) was protected by another Windows account or another computer, ' +
        'so it can’t be opened here. It has not been changed. Unlock the database with its recovery sheet.'
    )
  })

  it('names the Mac’s account and its Keychain on a Mac', () => {
    expect(lockedKeyMessage(macPath, 'darwin')).toBe(
      'The database key file (/Users/Shared/AETERNA CRM/database-key.json) was protected by another Mac user account or another computer, ' +
        'or the Mac’s Keychain didn’t let this copy of the app read it, so it can’t be opened here. ' +
        'It has not been changed. Unlock the database with its recovery sheet.'
    )
    expect(lockedKeyMessage(macPath, 'darwin')).not.toMatch(/Windows|\bPC\b/)
  })

  it('still sends every platform to the recovery sheet, and says the file is unchanged', () => {
    for (const platform of [...NOT_A_MAC, 'darwin'] as NodeJS.Platform[]) {
      const message = lockedKeyMessage(macPath, platform)
      expect(message).toContain(`(${macPath})`)
      expect(message).toContain('It has not been changed.')
      expect(message.endsWith('Unlock the database with its recovery sheet.')).toBe(true)
    }
  })

  it('is what a key file sealed by another account says when it is read, and the file is left alone', () => {
    const file = join(tempDir(), 'database-key.json')
    useKeyProtector(fakeKeyStore('anna'))
    createDatabaseKey(file)
    const before = readFileSync(file)

    const thrown: unknown[] = []
    const read = (): void => {
      try {
        readDatabaseKey(file)
      } catch (err) {
        thrown.push(err)
      }
    }
    useKeyProtector(fakeKeyStore('ben')) // another account's key store
    read()
    useKeyProtector(null) // no key store at all
    read()

    expect(thrown).toHaveLength(2)
    for (const err of thrown) {
      expect(err).toBeInstanceOf(KeyFileError)
      expect((err as KeyFileError).reason).toBe('locked')
      expect((err as KeyFileError).message).toBe(lockedKeyMessage(file, process.platform))
      // Off a Mac (where the tests run for the Windows build) that is the sentence from before the Mac build.
      if (process.platform !== 'darwin') expect((err as KeyFileError).message).toBe(windowsLockedKeyMessage(file))
    }
    expect(readFileSync(file).equals(before)).toBe(true)
  })
})
