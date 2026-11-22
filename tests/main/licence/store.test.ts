/**
 * The licence state's copies: sealed per PC, merged so tampering never
 * helps, and kept outside the app's folders — the Windows registry through
 * reg.exe (a stand-in here, so the real registry is never touched), the
 * macOS Library, and ~/.config on Linux.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  EMPTY_MARKERS,
  REGISTRY_KEY,
  REGISTRY_VALUE,
  TRIAL_FORFEITED,
  fileSink,
  merge,
  open,
  outsideCopy,
  registrySink,
  seal,
  stateKey,
  type Markers
} from '@main/licence/store'
import { fakeRegistry } from './helpers'

const KEY = stateKey('linux:pc-one')
const markers = (o: Partial<Markers> = {}): Markers => ({ ...EMPTY_MARKERS, keys: [], ...o })

describe('a sealed copy', () => {
  it('opens on the PC that sealed it, and fails its check when edited or moved to another PC', () => {
    const text = seal(markers({ trialStartedOn: '2026-10-02', highWater: '2026-10-02T12:00:00.000Z', keys: ['B', 'A'] }), KEY)
    expect(open(text, KEY, 'file')).toEqual({ sink: 'file', valid: true, markers: { trialStartedOn: '2026-10-02', highWater: '2026-10-02T12:00:00.000Z', keys: ['A', 'B'], lastReminderOn: null } })
    expect(open(text.replace('2026-10-02', '2026-12-25'), KEY, 'file')?.valid).toBe(false)
    expect(open(text, stateKey('linux:pc-two'), 'file')?.valid).toBe(false)
    expect(open('not json', KEY, 'file')).toMatchObject({ valid: false })
    expect(open(null, KEY, 'file')).toBeNull()
    expect(open('  ', KEY, 'file')).toBeNull()
  })
})

describe('merging the copies', () => {
  const valid = (m: Partial<Markers>) => open(seal(markers(m), KEY), KEY, 'v')
  const edited = (m: Partial<Markers>) => open(seal(markers(m), KEY).replace('"mac":"', '"mac":"x'), KEY, 'e')

  it('keeps the earliest trial start and the latest time seen, so neither deleting nor winding back helps', () => {
    const m = merge([valid({ trialStartedOn: '2026-10-02', highWater: '2026-11-01T10:00:00.000Z' }), valid({ trialStartedOn: '2026-10-20', highWater: '2026-10-21T10:00:00.000Z' }), null])
    expect(m).toMatchObject({ tampered: false, present: 2, valid: 2, markers: { trialStartedOn: '2026-10-02', highWater: '2026-11-01T10:00:00.000Z' } })
  })

  it('ignores an edited copy, and counts the trial as used up when every copy was edited', () => {
    const some = merge([valid({ trialStartedOn: '2026-10-02' }), edited({ trialStartedOn: '2026-12-01' })])
    expect(some).toMatchObject({ tampered: true, markers: { trialStartedOn: '2026-10-02' } })
    const all = merge([edited({ trialStartedOn: '2026-12-01' }), edited({ trialStartedOn: '2026-12-01' })])
    expect(all).toMatchObject({ tampered: true, markers: { trialStartedOn: TRIAL_FORFEITED } })
  })

  it('keeps every copy’s keys, edited or not: each key proves itself by its signature', () => {
    expect(merge([valid({ keys: ['A'] }), edited({ keys: ['B'] })]).markers.keys).toEqual(['A', 'B'])
  })

  it('trusts unsealed copies when this PC’s identity couldn’t be read, rather than calling them tampered', () => {
    const m = merge([edited({ trialStartedOn: '2026-10-02' })], { trustUnsealed: true })
    expect(m).toMatchObject({ tampered: false, markers: { trialStartedOn: '2026-10-02' } })
  })

  it('starts afresh when there are no copies at all', () => {
    expect(merge([null, null]).markers).toEqual({ trialStartedOn: null, highWater: null, keys: [], lastReminderOn: null })
  })
})

describe('copies outside the app’s folders', () => {
  it('keeps one in the Windows registry under Bitopi’s key, and reads it back', () => {
    const reg = fakeRegistry()
    const sink = registrySink(REGISTRY_KEY, REGISTRY_VALUE, reg.run)
    expect(sink.read()).toBeNull() // nothing yet
    sink.write('{"v":1,"data":{"keys":["A"]},"mac":"x"}')
    expect(reg.calls.at(-1)?.slice(0, 4)).toEqual(['add', 'HKCU\\Software\\Bitopi\\AETERNA CRM', '/v', 'LicenceState'])
    expect(reg.values.get('LicenceState')).toMatch(/^[A-Za-z0-9+/=]+$/) // base64: nothing for reg.exe to misread
    expect(sink.read()).toBe('{"v":1,"data":{"keys":["A"]},"mac":"x"}')
    expect(outsideCopy('win32', 'C:\\Users\\a', reg.run).name).toBe('registry')
  })

  it('keeps one in the macOS Library and in ~/.config on Linux', () => {
    const home = mkdtempSync(join(tmpdir(), 'licence-home-'))
    outsideCopy('darwin', home).write('mac copy')
    expect(readFileSync(join(home, 'Library', 'Application Support', '.uk.co.bitopi.aeternacrm'), 'utf8')).toBe('mac copy')
    const linux = outsideCopy('linux', home)
    linux.write('linux copy')
    expect(readFileSync(join(home, '.config', '.aeternacrm'), 'utf8')).toBe('linux copy')
    expect(linux.read()).toBe('linux copy')
  })
})

describe('a copy in a file', () => {
  it('is written whole (a temporary file, then a rename), and reads as absent when missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'licence-file-'))
    const sink = fileSink(join(dir, 'nested', 'licence-state.json'), 'data folder')
    expect(sink.read()).toBeNull()
    sink.write('one')
    sink.write('two')
    expect(sink.read()).toBe('two')
    expect(readdirSync(join(dir, 'nested'))).toEqual(['licence-state.json'])
  })

  it('says so when a copy exists but can’t be read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'licence-file-'))
    // A folder where the copy file should be: reading it fails with EISDIR on
    // Linux, macOS and Windows alike, and only ENOENT means "no copy".
    mkdirSync(join(dir, 'state'))
    expect(() => fileSink(join(dir, 'state'), 'data folder').read()).toThrow(/EISDIR/)
  })
})
