/**
 * P9.76d: whether FileVault is on (app/filevault.ts), for the Mac's
 * disk-encryption tile (M-026, with M-024's advice). On a Mac it runs
 * `/usr/bin/fdesetup status` once, with a 2-second timeout, and keeps the
 * answer for the run; its output is read by a pure function fed fixtures
 * here. fdesetup itself never runs in these tests: a stand-in answers. Off a
 * Mac nothing is run and the answer is 'not-mac'.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FDESETUP, FDESETUP_ARGS, FDESETUP_TIMEOUT_MS, fileVaultState, parseFileVaultStatus, resetFileVaultState, type FdesetupOptions, type RunFile } from '@main/app/filevault'

/**
 * What fdesetup may print. The code relies on two lines only, 'FileVault is
 * On.' and 'FileVault is Off.' (catalogue M-026 gives the command); the
 * keychain, in-progress and deferred forms below are assumed, not taken from a
 * source here, until P9.69 line (70) checks them on the owner's Mac (P9.76q,
 * pass 361). Whatever their exact words, anything without one of the two
 * lines is 'unknown'.
 */
const ON = 'FileVault is On.\n'
const OFF = 'FileVault is Off.\n'
const ON_WITH_KEYCHAIN = 'FileVault is On.\nFileVault master keychain appears to be installed.\n'
const ENCRYPTING = 'Encryption in progress: Percent completed = 34\n'
const DECRYPTING = 'Decryption in progress: Percent completed = 12\n'
const DEFERRED = 'FileVault is Off, but will be enabled after the next restart.\n'
/** An 'On.' line above an in-progress line (assumed): the 'On.' line wins. */
const ON_ENCRYPTING = 'FileVault is On.\nEncryption in progress: Percent completed = 34\n'

/** A stand-in for execFileSync: records each run and answers with the given output, or throws. */
function stub(answer: string | Error): { run: RunFile; runs: Array<[string, readonly string[], FdesetupOptions]> } {
  const runs: Array<[string, readonly string[], FdesetupOptions]> = []
  return {
    runs,
    run: (file, args, options) => {
      runs.push([file, args, options])
      if (answer instanceof Error) throw answer
      return answer
    }
  }
}

beforeEach(() => resetFileVaultState())
afterEach(() => resetFileVaultState())

describe('reading fdesetup’s answer (parseFileVaultStatus)', () => {
  it('reads on and off', () => {
    expect(parseFileVaultStatus(ON)).toBe('on')
    expect(parseFileVaultStatus(ON_WITH_KEYCHAIN)).toBe('on')
    expect(parseFileVaultStatus('FileVault is On.\r\n')).toBe('on')
    expect(parseFileVaultStatus(OFF)).toBe('off')
  })

  it('reads an On. line as on even with encryption still in progress below it (P9.76q)', () => {
    expect(parseFileVaultStatus(ON_ENCRYPTING)).toBe('on')
    expect(parseFileVaultStatus(ENCRYPTING)).toBe('unknown')
  })

  it('calls anything else unknown: in progress, off until a restart, empty, or something unexpected', () => {
    for (const output of [ENCRYPTING, DECRYPTING, DEFERRED, '', '\n', 'FileVault is on', 'FileVault is Onward.', 'Error: something went wrong']) {
      expect(parseFileVaultStatus(output), JSON.stringify(output)).toBe('unknown')
    }
  })
})

describe('whether FileVault is on (fileVaultState)', () => {
  it('on a Mac runs /usr/bin/fdesetup status once, with a 2-second timeout and fixed arguments', () => {
    const s = stub(ON)
    expect(fileVaultState(s.run, 'darwin')).toBe('on')
    expect(s.runs).toEqual([['/usr/bin/fdesetup', ['status'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }]])
    expect([FDESETUP, FDESETUP_ARGS, FDESETUP_TIMEOUT_MS]).toEqual(['/usr/bin/fdesetup', ['status'], 2000])
  })

  it('on a Mac keeps the answer for the run', () => {
    const s = stub(OFF)
    expect(fileVaultState(s.run, 'darwin')).toBe('off')
    expect(fileVaultState(s.run, 'darwin')).toBe('off')
    // A later stand-in is never asked: the first answer stands until the run ends.
    const later = stub(ON)
    expect(fileVaultState(later.run, 'darwin')).toBe('off')
    expect(s.runs).toHaveLength(1)
    expect(later.runs).toEqual([])
  })

  it('on a Mac is unknown when fdesetup fails, times out or gives no answer (a standard account), and keeps that too', () => {
    for (const answer of [new Error('spawnSync /usr/bin/fdesetup ETIMEDOUT'), new Error('Command failed: /usr/bin/fdesetup status'), '', ENCRYPTING]) {
      resetFileVaultState()
      const s = stub(answer)
      expect(fileVaultState(s.run, 'darwin')).toBe('unknown')
      expect(fileVaultState(s.run, 'darwin')).toBe('unknown')
      expect(s.runs).toHaveLength(1)
    }
  })

  it('on Windows (and Linux) runs nothing and says not-mac', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const s = stub(ON)
      expect(fileVaultState(s.run, platform)).toBe('not-mac')
      expect(s.runs).toEqual([])
    }
    // Nothing was kept either: a Mac's first call still runs fdesetup.
    const mac = stub(ON)
    expect(fileVaultState(mac.run, 'darwin')).toBe('on')
    expect(mac.runs).toHaveLength(1)
  })

  it('with the real execFileSync, still runs nothing on Windows', () => {
    expect(fileVaultState(undefined, 'win32')).toBe('not-mac')
  })
})
