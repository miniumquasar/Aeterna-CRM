import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { useAuditKey } from '@main/access/audit'
import { AUDIT_KEY_FILE, lockedNotice, startAuditKey, type AuditKeyStartup } from '@main/access/audit-key'
import { otherAccount, thisComputer } from '@main/app/os-words'
import { KeyFileError, createDatabaseKey, lockedKeyMessage, readDatabaseKey, useKeyProtector, type KeyProtector } from '@main/db/key-file'
import { createTestDb } from '../../helpers/db'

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
  useAuditKey(null)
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

/** The notice src/main/access/audit-key.ts held as LOCKED_NOTICE before the Mac build (to 28392e8), byte for byte. */
const WINDOWS_LOCKED_NOTICE =
  'The audit log’s key couldn’t be opened on this PC (it was protected by another Windows account or another computer, or its file is damaged). ' +
  'The audit log still works, but its keyed entries can’t be checked here. The key file has not been changed.'

describe('the audit key’s locked notice', () => {
  it('is today’s sentence, byte for byte, on Windows and every platform but a Mac', () => {
    for (const platform of NOT_A_MAC) expect(lockedNotice(platform)).toBe(WINDOWS_LOCKED_NOTICE)
  })

  it('names the Mac, its account and its Keychain on a Mac', () => {
    expect(lockedNotice('darwin')).toBe(
      'The audit log’s key couldn’t be opened on this Mac (it was protected by another Mac user account or another computer, ' +
        'or the Mac’s Keychain didn’t let this copy of the app read it, or its file is damaged). ' +
        'The audit log still works, but its keyed entries can’t be checked here. The key file has not been changed.'
    )
    expect(lockedNotice('darwin')).not.toMatch(/Windows|\bPC\b/)
  })

  it('answers for the running platform when none is given', () => {
    expect(lockedNotice()).toBe(lockedNotice(process.platform))
  })

  it('is the warning start-up gives for a key file another account sealed, in a local data folder and on a network folder', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    const notices: Array<[string, string]> = []
    const deps: AuditKeyStartup = {
      db,
      file,
      protector: fakeKeyStore('anna'),
      now: new Date('2026-12-10T10:00:00Z'),
      notice: (level, message) => notices.push([level, message]),
      line: () => {}
    }
    expect(startAuditKey(deps)).toMatchObject({ state: 'keyed', created: true })
    expect(notices).toEqual([])
    const before = readFileSync(file)

    const ben = fakeKeyStore('ben') // another account's key store
    expect(startAuditKey({ ...deps, protector: ben })).toEqual({ state: 'locked' })
    expect(startAuditKey({ ...deps, protector: ben, network: { pc: { pcId: 'A'.repeat(26), pc: 'PC-A' }, newLease: true } })).toEqual({ state: 'locked' })

    expect(notices).toEqual([
      ['warning', lockedNotice(process.platform)],
      ['warning', lockedNotice(process.platform)]
    ])
    // Off a Mac (where the tests run for the Windows build) that is the notice from before the Mac build.
    if (process.platform !== 'darwin') expect(notices.map(([, message]) => message)).toEqual([WINDOWS_LOCKED_NOTICE, WINDOWS_LOCKED_NOTICE])
    expect(readFileSync(file).equals(before)).toBe(true)
  })
})

/**
 * The two messages as a Mac's start-up gives them (pass 350, C2): the cases
 * above compare with process.platform, which is not darwin where these tests
 * run, so a call site pinned to the Windows words would pass them. Here the
 * running platform is darwin for one case at a time, and the real descriptor
 * goes back afterwards.
 */
describe('the locked messages from their call sites, with darwin as the running platform', () => {
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
  afterEach(() => {
    Object.defineProperty(process, 'platform', realPlatform)
  })
  const runOnAMac = (): void => {
    Object.defineProperty(process, 'platform', { ...realPlatform, value: 'darwin' })
  }

  it('throws the Mac’s sentence for a database key file another account sealed', () => {
    const file = join(tempDir(), 'database-key.json')
    useKeyProtector(fakeKeyStore('anna'))
    createDatabaseKey(file)
    useKeyProtector(fakeKeyStore('ben')) // another account's key store
    runOnAMac()

    let thrown: unknown = null
    try {
      readDatabaseKey(file)
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(KeyFileError)
    expect((thrown as KeyFileError).reason).toBe('locked')
    expect((thrown as KeyFileError).message).toBe(lockedKeyMessage(file, 'darwin'))
    expect((thrown as KeyFileError).message).not.toBe(windowsLockedKeyMessage(file))
  })

  it('warns with the Mac’s notice for an audit key another account sealed, in a local data folder and on a network folder', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    const notices: Array<[string, string]> = []
    const deps: AuditKeyStartup = {
      db,
      file,
      protector: fakeKeyStore('anna'),
      now: new Date('2026-12-10T10:00:00Z'),
      notice: (level, message) => notices.push([level, message]),
      line: () => {}
    }
    expect(startAuditKey(deps)).toMatchObject({ state: 'keyed', created: true })
    runOnAMac()

    const ben = fakeKeyStore('ben') // another account's key store
    expect(startAuditKey({ ...deps, protector: ben })).toEqual({ state: 'locked' })
    expect(startAuditKey({ ...deps, protector: ben, network: { pc: { pcId: 'A'.repeat(26), pc: 'PC-A' }, newLease: true } })).toEqual({ state: 'locked' })

    expect(notices).toEqual([
      ['warning', lockedNotice('darwin')],
      ['warning', lockedNotice('darwin')]
    ])
    expect(lockedNotice('darwin')).not.toBe(WINDOWS_LOCKED_NOTICE)
  })
})
