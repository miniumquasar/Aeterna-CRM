/**
 * Start-up's choices for this PC: where the copies live (a test or smoke
 * run keeps every one inside its own data folder; an installed copy always
 * uses the real places), which signing keys are trusted (an installed copy
 * never trusts the development key), and the gate the registry asks.
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { BESIDE_COPY, DATA_FOLDER_COPY, ISOLATED_FOLDER, bootLicence, isolatedRun, licenceCopies, trustedKeysFor } from '@main/licence/boot'
import { DEVELOPMENT_KEY_ID, DEVELOPMENT_PUBLIC_KEY } from '@main/licence/dev-key'
import { isReadOnly, licenceHolder, licensedFileName } from '@main/licence/gate'
import { readMachineIdentity } from '@main/licence/machine'
import { setLicenceService } from '@main/licence/runtime'
import { createTestDb, actorFor } from '../../helpers/db'
import { PC_1, clock, fakeRegistry, vendor } from './helpers'

afterEach(() => setLicenceService(null))

const folders = () => {
  const base = mkdtempSync(join(tmpdir(), 'licence-boot-'))
  return { home: join(base, 'home'), appData: join(base, 'appData'), dataRoot: join(base, 'appData', 'AETERNA CRM') }
}

describe('where the copies live', () => {
  it('keeps every copy inside the data folder for a run from source with AETERNA_DATA_DIR (tests and smoke runs)', () => {
    const f = folders()
    const env = { platform: 'linux' as const, ...f, packaged: false, dataDirOverridden: true }
    expect(isolatedRun(env)).toBe(true)
    const sinks = licenceCopies(env)
    for (const s of sinks) s.write(s.name)
    expect(readFileSync(join(f.dataRoot, DATA_FOLDER_COPY), 'utf8')).toBe('data folder')
    expect(readFileSync(join(f.dataRoot, ISOLATED_FOLDER, 'beside'), 'utf8')).toBe('file beside the data folder')
    expect(readFileSync(join(f.dataRoot, ISOLATED_FOLDER, 'outside'), 'utf8')).toBe('outside')
  })

  it('uses the real places in an installed copy, whatever AETERNA_DATA_DIR says, so a new data folder can’t restart the trial', () => {
    const f = folders()
    const reg = fakeRegistry()
    const env = { platform: 'win32' as const, ...f, packaged: true, dataDirOverridden: true, reg: reg.run }
    expect(isolatedRun(env)).toBe(false)
    const sinks = licenceCopies(env)
    expect(sinks.map((s) => s.name)).toEqual(['data folder', 'file beside the data folder', 'registry'])
    for (const s of sinks) s.write(s.name)
    expect(readFileSync(join(f.appData, BESIDE_COPY), 'utf8')).toBe('file beside the data folder')
    expect(reg.values.has('LicenceState')).toBe(true)
  })

  it('uses ~/.config on Linux for a run from source without AETERNA_DATA_DIR', () => {
    const f = folders()
    const sinks = licenceCopies({ platform: 'linux', ...f, packaged: false, dataDirOverridden: false })
    sinks[2].write('outside')
    expect(readFileSync(join(f.home, '.config', '.aeternacrm'), 'utf8')).toBe('outside')
  })
})

describe('trusted signing keys', () => {
  it('are only public-keys.ts in an installed copy, plus the development key when run from source', () => {
    const published = { 0: 'a-real-public-key', [DEVELOPMENT_KEY_ID]: 'smuggled-in' }
    expect(trustedKeysFor(true, published)).toEqual({ 0: 'a-real-public-key' })
    expect(trustedKeysFor(false, published)).toEqual({ 0: 'a-real-public-key', [DEVELOPMENT_KEY_ID]: DEVELOPMENT_PUBLIC_KEY })
    expect(trustedKeysFor(true, {})).toEqual({})
  })
})

describe('this PC’s identity', () => {
  it('comes from the operating system, with a fallback that says so', () => {
    expect(readMachineIdentity('linux', { readFile: () => 'ABCDEF0123456789abcdef0123456789\n' })).toEqual({ id: 'linux:abcdef0123456789abcdef0123456789', source: 'os' })
    expect(readMachineIdentity('win32', { reg: () => '    MachineGuid    REG_SZ    1234ABCD-1234-1234-1234-1234567890AB\r\n' })).toEqual({ id: 'win32:1234abcd-1234-1234-1234-1234567890ab', source: 'os' })
    expect(readMachineIdentity('darwin', { exec: () => '  "IOPlatformUUID" = "ABC-DEF-123"\n' })).toEqual({ id: 'darwin:abc-def-123', source: 'os' })
    const fallback = readMachineIdentity('linux', { readFile: () => { throw new Error('missing') }, names: () => ({ host: 'PC-1', user: 'Pat' }) })
    expect(fallback).toEqual({ id: 'linux:fallback:pc-1:pat', source: 'fallback' })
  })
})

describe('the gate', () => {
  it('lets everything through before start-up step 5, then answers from the licence', () => {
    expect(isReadOnly()).toBe(false)
    expect(licenceHolder()).toBeNull()
    const v = vendor()
    const c = clock('2026-10-02')
    const { db } = createTestDb()
    const f = folders()
    const service = bootLicence({
      db,
      env: { platform: 'linux', ...f, packaged: true, dataDirOverridden: false },
      log: createMemoryLogger(),
      now: c,
      machine: PC_1,
      trustedKeys: { 0: v.publicKey }
    })
    expect(isReadOnly()).toBe(false)
    service.activate(v.key({ serial: 1, firm: 'Alder & Birch LLP' }), actorFor('partner'))
    expect(licenceHolder()).toBe('Alder & Birch LLP')
    expect(licensedFileName('Practice report', 'pdf', 'Our Firm', c.now)).toBe('Practice report - Alder & Birch LLP - 2026-10-02.pdf')
    c.set('2027-12-01')
    expect(isReadOnly()).toBe(true)
    expect(licenceHolder()).toBe('Alder & Birch LLP')
  })

  it('names the firm’s own record on export files during the trial', () => {
    expect(licensedFileName('Clients', 'xlsx', 'Our Firm', new Date('2026-10-02T12:00:00Z'))).toBe('Clients - Our Firm - 2026-10-02.xlsx')
  })
})
