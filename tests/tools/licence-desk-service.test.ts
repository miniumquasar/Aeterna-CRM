/**
 * The Licence Desk's service (tools/licence-desk/service.ts, P4.34): every
 * action goes through the vendor's licence tool, so the Desk gives what the
 * command line gives and refuses what it refuses. Each test works in a new,
 * empty folder with a signing key made there; nothing here is a real key.
 */
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatMachineCode } from '@main/licence/format'
import { runLicenceTool } from '../../tools/licence-generator/commands'
import { readRegister, type KeyRecord } from '../../tools/licence-generator/register'
import { MIN_PASSPHRASE_LENGTH } from '../../tools/licence-generator/vault'
import { ACTIONS, MIN_PASSPHRASE, type RunRequest, type RunResult } from '../../tools/licence-desk/contract'
import { deskStatus, licenceRows, runAction, saveTrustFile } from '../../tools/licence-desk/service'

const PASSPHRASE = 'a made-up passphrase for tests'
const NOW = (): Date => new Date('2026-12-29T10:00:00Z')
const TODAY = '2026-12-29'
const MACHINE = formatMachineCode(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))

const newFolder = (): string => mkdtempSync(join(tmpdir(), 'licence-desk-'))
const registerOf = (home: string): ReturnType<typeof readRegister> => readRegister(join(home, 'register.jsonl'))
const keysOf = (home: string): KeyRecord[] => registerOf(home).filter((r): r is KeyRecord => 'kind' in r && r.kind === 'key')

const run = (home: string, request: RunRequest): Promise<RunResult> => runAction(home, request, { now: NOW })

/** The output of a result that must have succeeded. */
function printed(result: RunResult): string {
  if (!result.ok) throw new Error(`refused: ${result.error}`)
  return result.output
}

/** The reason of a result that must have been refused. */
function reason(result: RunResult): string {
  if (result.ok) throw new Error(`not refused: ${result.output}`)
  return result.error
}

/** What the command line prints for the same arguments, on the same folder. */
async function commandLine(home: string, ...argv: string[]): Promise<string> {
  const out: string[] = []
  await runLicenceTool([...argv, '--home', home], { env: { LICENCE_PASSPHRASE: PASSPHRASE }, out: (t) => void out.push(t), now: NOW })
  return out.join('\n')
}

/** A folder with signing key 0 in it. */
async function folderWithKey(): Promise<string> {
  const home = newFolder()
  printed(await run(home, { action: 'setup', values: {}, passphrase: PASSPHRASE, passphraseAgain: PASSPHRASE }))
  return home
}

describe('the Licence Desk: one round through the tool', () => {
  it('sets up a key, issues, renews, renames, sends again, checks and withdraws, as the command line does', async () => {
    const home = newFolder()
    expect(deskStatus(home, '1.0.0')).toEqual({ home, signingKeys: [], register: { ok: true, lines: 0 }, version: '1.0.0' })

    const setup = await run(home, { action: 'setup', values: {}, passphrase: PASSPHRASE, passphraseAgain: PASSPHRASE })
    expect(printed(setup)).toContain('Signing key 0 created')
    expect(readdirSync(home)).toContain('signing-key-0.json')
    expect(deskStatus(home, '1.0.0').signingKeys).toEqual([0])

    const issued = await run(home, { action: 'issue', values: { firm: 'Made Up & Co Ltd', term: '12m', starts: '2027-01-01', reference: 'INV-1', 'new-account': false }, passphrase: PASSPHRASE })
    const first = keysOf(home)[0]
    expect(first).toMatchObject({ serial: 1, firm: 'Made Up & Co Ltd', startsOn: '2027-01-01', validUntil: '2027-12-31', reference: 'INV-1', machineCode: null })
    expect(issued).toMatchObject({ ok: true, key: first.key })
    expect(printed(issued)).toBe(await commandLine(home, 'show', '--serial', '1'))
    if (issued.ok) {
      expect(issued.message).toContain('Your AETERNA CRM licence key for Made Up & Co Ltd covers 1 January 2027 to 31 December 2027.')
      expect(issued.message?.endsWith(first.key)).toBe(true)
      expect(issued.message).not.toContain('---')
    }

    const renewed = await run(home, { action: 'renew', values: { serial: '1', reference: 'INV-2' }, passphrase: PASSPHRASE })
    expect(printed(renewed)).toContain('1 January 2028')
    expect(keysOf(home)[1]).toMatchObject({ serial: 2, startsOn: '2028-01-01', validUntil: '2028-12-31', account: first.account })

    const renamed = await run(home, { action: 'replace', values: { serial: '2', firm: 'Made Up Partners LLP' }, passphrase: PASSPHRASE })
    expect(printed(renamed)).toContain('Replaces licence')
    expect(keysOf(home)[2]).toMatchObject({ serial: 3, firm: 'Made Up Partners LLP', startsOn: '2028-01-01', replaces: 2 })

    const again = await run(home, { action: 'show', values: { serial: '3' } })
    expect(again).toMatchObject({ ok: true, key: keysOf(home)[2].key })

    const checked = await run(home, { action: 'check', values: { key: first.key.replace(/-/g, ' \n') } })
    expect(printed(checked)).toBe(await commandLine(home, 'verify', first.key))
    expect(printed(checked)).toContain('Made Up & Co Ltd')

    const withdrawn = await run(home, { action: 'withdraw', values: { serial: '1', reason: 'refund' } })
    expect(printed(withdrawn)).toContain('Withdrew')

    const list = licenceRows(home, TODAY)
    expect(list.ok && list.rows.map((r) => [r.label, r.kind, r.firm, r.state, r.withdrawn])).toEqual([
      [keysLabel(home, 3), 'licence', 'Made Up Partners LLP', 'starts-later', null],
      [keysLabel(home, 2), 'licence', 'Made Up & Co Ltd', 'withdrawn', expect.stringContaining('replaced by')],
      [keysLabel(home, 1), 'licence', 'Made Up & Co Ltd', 'withdrawn', 'refund']
    ])
    expect(list.ok && list.rows[0].covers).toBe('1 January 2028 to 31 December 2028')
    expect(deskStatus(home, '1.0.0').register).toEqual({ ok: true, lines: registerOf(home).length })
  })

  it('says current, ended and starts later by the day it is asked', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd', starts: '2026-01-01' }, passphrase: PASSPHRASE }))
    const stateOn = (day: string): unknown => {
      const list = licenceRows(home, day)
      return list.ok && list.rows[0].state
    }
    expect([stateOn('2025-12-31'), stateOn('2026-01-01'), stateOn('2026-12-31'), stateOn('2027-01-01')]).toEqual(['starts-later', 'current', 'current', 'ended'])
  })

  it('issues a key for one computer, a clock reset key and an HMRC block', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd', machine: MACHINE }, passphrase: PASSPHRASE }))
    expect(keysOf(home)[0].machineCode).toBe(MACHINE)

    const reset = await run(home, { action: 'clock-reset', values: { machine: MACHINE, serial: '1', reference: 'CALL-7' }, passphrase: PASSPHRASE })
    expect(reset).toMatchObject({ ok: true, key: keysOf(home)[1].key })
    expect(keysOf(home)[1]).toMatchObject({ type: 'clock_reset', firm: 'Made Up Ltd', machineCode: MACHINE, reference: 'CALL-7' })

    const block = await run(home, { action: 'hmrc-block', values: { serial: '1', generation: '1' }, passphrase: PASSPHRASE, hmrcSecret: ' a-made-up-client-secret ', hmrcSecretAgain: 'a-made-up-client-secret' })
    expect(block).toMatchObject({ ok: true, key: null })
    if (block.ok) {
      expect(block.message).toContain('HMRC block:')
      expect(block.message).toContain(keysOf(home)[0].key)
    }
    // The register names the licence and the generation, never the secret.
    const register = readFileSync(join(home, 'register.jsonl'), 'utf8')
    expect(register).toContain('"kind":"hmrc-secret"')
    expect(register).not.toContain('a-made-up-client-secret')

    const list = licenceRows(home, TODAY)
    expect(list.ok && list.rows.map((r) => [r.kind, r.firm, r.covers])).toEqual([
      ['hmrc-block', 'Made Up Ltd', 'HMRC block, generation 1, issued 29 December 2026'],
      ['clock-reset', 'Made Up Ltd', 'Clock reset, issued 29 December 2026'],
      ['licence', 'Made Up Ltd', '29 December 2026 to 28 December 2027']
    ])
  })

  it('signs with the newest signing key once a second one is set up', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE }))
    printed(await run(home, { action: 'setup', values: { 'key-id': '1' }, passphrase: PASSPHRASE, passphraseAgain: PASSPHRASE }))
    expect(deskStatus(home, '1.0.0').signingKeys).toEqual([0, 1])
    printed(await run(home, { action: 'renew', values: { serial: '1' }, passphrase: PASSPHRASE }))
    expect(keysOf(home).map((k) => [k.keyId, k.serial, k.firm])).toEqual([
      [0, 1, 'Made Up Ltd'],
      [1, 1, 'Made Up Ltd']
    ])
    // The Desk doesn't offer the tool's option for moving a firm to another signing key (P4.34a).
    expect(reason(await run(home, { action: 'replace', values: { serial: '1', firm: 'Made Up Two Ltd', 'key-id': '1' }, passphrase: PASSPHRASE }))).toMatch(/has no field called “key-id”/)
  })

  it('takes a licence number as the list writes it, signing key included', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE }))
    printed(await run(home, { action: 'setup', values: { 'key-id': '1' }, passphrase: PASSPHRASE, passphraseAgain: PASSPHRASE }))
    printed(await run(home, { action: 'issue', values: { firm: 'Another Made Up Ltd' }, passphrase: PASSPHRASE }))
    const [underKey0, underKey1] = keysOf(home)
    expect([underKey0.keyId, underKey0.serial, underKey1.keyId, underKey1.serial]).toEqual([0, 1, 1, 1])
    const list = licenceRows(home, TODAY)
    expect(list.ok && list.rows.map((r) => r.label)).toEqual(['1/000001', '000001'])

    const show = (serial: string): Promise<RunResult> => run(home, { action: 'show', values: { serial } })
    expect(reason(await show('1'))).toBe('More than one signing key issued serial 1: add --key-id.')
    expect(await show('0/000001')).toMatchObject({ ok: true, key: underKey0.key })
    expect(await show('1/000001')).toMatchObject({ ok: true, key: underKey1.key })
    expect(await show(' 1/1 ')).toMatchObject({ ok: true, key: underKey1.key })
    // Anything else is the tool's to refuse, unchanged.
    for (const odd of ['1/', '/1', '100/1', '1/x']) expect(reason(await show(odd))).toMatch(/--serial is required/)

    // Only a Licence number box is read that way: a reference written 12/2027 stays a reference.
    printed(await run(home, { action: 'renew', values: { serial: '1/1', reference: '12/2027' }, passphrase: PASSPHRASE }))
    expect(keysOf(home).at(-1)).toMatchObject({ keyId: 1, serial: 2, reference: '12/2027' })

    printed(await run(home, { action: 'withdraw', values: { serial: '1/1', reason: 'issued in error' } }))
    const after = licenceRows(home, TODAY)
    expect(after.ok && after.rows.map((r) => [r.label, r.state])).toEqual([
      ['1/000002', 'starts-later'],
      ['1/000001', 'withdrawn'],
      ['000001', 'current']
    ])
  })

  it('gives the summary apart from the message for the firm, and loses nothing but the two marker lines', async () => {
    const home = await folderWithKey()
    const issued = await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE })
    const replaced = await run(home, { action: 'replace', values: { serial: '1', firm: 'Made Up Two Ltd' }, passphrase: PASSPHRASE })
    const checked = await run(home, { action: 'check', values: { key: keysOf(home)[1].key } })
    const withdrawn = await run(home, { action: 'withdraw', values: { serial: '2', reason: 'issued in error' } })
    if (!issued.ok || !replaced.ok || !checked.ok || !withdrawn.ok) throw new Error('one of the four was refused')

    expect(issued.summary).toMatch(/^Licence 000001 for Made Up Ltd · 12 months · covers /)
    expect(replaced.summary).toMatch(/^Licence 000002 for Made Up Two Ltd/)
    expect(replaced.summary).toContain('Replaces licence 000001: same dates, no extra time.')
    for (const result of [issued, replaced]) {
      expect(result.summary).not.toContain('---')
      expect(result.summary).not.toContain(result.key)
      const squashed = (text: string): string => text.replace(/\s+/g, '')
      expect(squashed(`${result.summary}--- message for the firm ---${result.message}--- end ---`)).toBe(squashed(result.output))
    }
    expect(checked).toMatchObject({ summary: checked.output, message: null, key: null })
    expect(withdrawn).toMatchObject({ summary: withdrawn.output, message: null, key: null })
    const saved = await saveTrustFile(home, join(newFolder(), 'public-keys.ts'))
    expect(saved).toMatchObject({ ok: true, message: null, key: null })
    expect(saved.ok && saved.summary).toBe(saved.ok && saved.output)
  })

  it('lists only the files the tool would take as signing keys', async () => {
    const home = await folderWithKey()
    for (const name of ['signing-key-15.json', 'signing-key-16.json', 'signing-key-x.json', 'signing-key-3.json.bak', 'notes.txt']) writeFileSync(join(home, name), '{}')
    writeFileSync(join(home, 'signing-key-4.json'), '{}')
    // 15 is the development key's number, which the tool never reads from this folder.
    expect(deskStatus(home, '1.0.0').signingKeys).toEqual([0, 4])
  })

  it('writes the trust file the tool prints', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE }))
    printed(await run(home, { action: 'withdraw', values: { serial: '1', reason: 'issued in error' } }))
    const target = join(newFolder(), 'public-keys.ts')
    const saved = await saveTrustFile(home, target)
    expect(printed(saved)).toContain(`Wrote ${resolve(target)}: 1 signing key, 1 withdrawn key`)
    expect(readFileSync(target, 'utf8')).toBe(`${await commandLine(home, 'trust-file')}`)
    expect(reason(await saveTrustFile(home, ''))).toMatch(/Choose where/)
    expect(reason(await run(home, { action: 'trust-file', values: {} }))).toMatch(/Save trust file/)
  })
})

/** The label the tool gives a serial under the folder's key 0. */
function keysLabel(home: string, serial: number): string {
  const list = licenceRows(home, TODAY)
  const row = list.ok ? list.rows.find((r) => r.serial === serial) : undefined
  expect(row?.label).toMatch(new RegExp(`${serial}$`))
  return row?.label ?? ''
}

describe('the Licence Desk: what it refuses', () => {
  it('refuses a wrong passphrase in the tool’s words and adds nothing to the register', async () => {
    const home = await folderWithKey()
    const refused = reason(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: 'not the passphrase at all' }))
    expect(refused).toMatch(/Nothing was issued\.$/)
    expect(registerOf(home)).toEqual([])
    expect(reason(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' } }))).toBe('Type the signing key’s passphrase.')
    expect(reason(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: '' }))).toBe('Type the signing key’s passphrase.')
  })

  it('refuses a new passphrase that is short or typed two ways, and makes no key file', async () => {
    const home = newFolder()
    expect(MIN_PASSPHRASE).toBe(MIN_PASSPHRASE_LENGTH)
    expect(reason(await run(home, { action: 'setup', values: {}, passphrase: 'elevenchars', passphraseAgain: 'elevenchars' }))).toMatch(/12 or more characters/)
    expect(reason(await run(home, { action: 'setup', values: {}, passphrase: PASSPHRASE, passphraseAgain: `${PASSPHRASE}.` }))).toBe('The two passphrases didn’t match. Nothing was created.')
    expect(reason(await run(home, { action: 'setup', values: {}, passphrase: PASSPHRASE }))).toBe('The two passphrases didn’t match. Nothing was created.')
    expect(readdirSync(home)).toEqual([])
  })

  it('refuses the HMRC secret when it is missing or typed two ways', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE }))
    const values = { serial: '1', generation: '1' }
    expect(reason(await run(home, { action: 'hmrc-block', values, passphrase: PASSPHRASE }))).toMatch(/Type the production client secret/)
    expect(reason(await run(home, { action: 'hmrc-block', values, passphrase: PASSPHRASE, hmrcSecret: 'one-made-up-secret', hmrcSecretAgain: 'another' }))).toBe('The two secrets didn’t match. Nothing was issued.')
    expect(registerOf(home)).toHaveLength(1)
  })

  it('takes a secret that isn’t text as not typed', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE }))
    const notText: unknown[] = [123456789012, { length: 20 }, [PASSPHRASE], true, null]
    for (const value of notText) {
      const as = value as never
      expect(reason(await run(home, { action: 'renew', values: { serial: '1' }, passphrase: as }))).toBe('Type the signing key’s passphrase.')
      expect(reason(await run(newFolder(), { action: 'setup', values: {}, passphrase: as, passphraseAgain: as }))).toMatch(/12 or more characters/)
      expect(reason(await run(home, { action: 'setup', values: { 'key-id': '1' }, passphrase: PASSPHRASE, passphraseAgain: as }))).toBe('The two passphrases didn’t match. Nothing was created.')
      const block = { action: 'hmrc-block', values: { serial: '1', generation: '1' }, passphrase: PASSPHRASE } as const
      expect(reason(await run(home, { ...block, hmrcSecret: as, hmrcSecretAgain: as }))).toMatch(/Type the production client secret/)
      expect(reason(await run(home, { ...block, hmrcSecret: 'a-made-up-client-secret', hmrcSecretAgain: as }))).toBe('The two secrets didn’t match. Nothing was issued.')
    }
    expect(registerOf(home)).toHaveLength(1)
    expect(readdirSync(home).filter((f) => f.startsWith('signing-key-'))).toEqual(['signing-key-0.json'])
  })

  it('refuses a value the tool would read as an option, and a field or action it doesn’t have', async () => {
    const home = await folderWithKey()
    for (const firm of ['--dev', '--new-account', '--home /tmp/elsewhere', '  --dev']) {
      expect(reason(await run(home, { action: 'issue', values: { firm }, passphrase: PASSPHRASE }))).toBe('Firm’s name can’t start with two dashes.')
    }
    expect(reason(await run(home, { action: 'check', values: { key: '--dev' } }))).toBe('Key or HMRC block can’t start with two dashes.')
    expect(reason(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd', dev: true }, passphrase: PASSPHRASE }))).toMatch(/has no field called “dev”/)
    expect(reason(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd', home: '/tmp/elsewhere' }, passphrase: PASSPHRASE }))).toMatch(/has no field called “home”/)
    expect(reason(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd', 'new-account': 'yes' }, passphrase: PASSPHRASE }))).toMatch(/either on or off/)
    expect(reason(await run(home, { action: 'issue', values: { firm: true }, passphrase: PASSPHRASE }))).toBe('Firm’s name must be text.')
    expect(reason(await run(home, { action: 'issue', values: {}, passphrase: PASSPHRASE }))).toBe('Firm’s name is needed.')
    expect(reason(await run(home, { action: 'dev' as never, values: {} }))).toBe('The Licence Desk has no such action.')
    expect(reason(await run(home, { action: 'issue', values: ['firm'] as never, passphrase: PASSPHRASE }))).toMatch(/weren’t sent as the Licence Desk expects/)
    expect(registerOf(home)).toEqual([])
  })

  it('passes on what the tool refuses: a firm that has a licence, a bad date, an altered key', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE }))
    expect(reason(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE }))).toMatch(/already has licence .* renew --serial 1/)
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd', 'new-account': true }, passphrase: PASSPHRASE }))
    expect(reason(await run(home, { action: 'renew', values: { serial: '1', starts: '1 Jan 2027' }, passphrase: PASSPHRASE }))).toBe('--starts must be a date written YYYY-MM-DD.')
    expect(reason(await run(home, { action: 'renew', values: { serial: '9' }, passphrase: PASSPHRASE }))).toBe('There is no licence 9 in the register.')
    const key = keysOf(home)[0].key
    // One character in the middle changed: still a whole key, no longer the one that was signed.
    const at = key.length - 40
    const altered = key.slice(0, at) + (key[at] === '0' ? '1' : '0') + key.slice(at + 1)
    expect(reason(await run(home, { action: 'check', values: { key: altered } }))).toMatch(/^INVALID/)
    expect(keysOf(home)).toHaveLength(2)
  })

  it('issues nothing from a register with an edited line, and says so', async () => {
    const home = await folderWithKey()
    printed(await run(home, { action: 'issue', values: { firm: 'Made Up Ltd' }, passphrase: PASSPHRASE }))
    const path = join(home, 'register.jsonl')
    const before = readFileSync(path, 'utf8')
    writeFileSync(path, before.replace('Made Up Ltd', 'Made Up Ltd.'))
    const damaged = /Register line 1 fails its integrity check/
    expect(deskStatus(home, '1.0.0').register).toEqual({ ok: false, error: expect.stringMatching(damaged) })
    expect(licenceRows(home, TODAY)).toEqual({ ok: false, error: expect.stringMatching(damaged) })
    expect(reason(await run(home, { action: 'renew', values: { serial: '1' }, passphrase: PASSPHRASE }))).toMatch(damaged)
    expect(reason(await run(home, { action: 'issue', values: { firm: 'Another Made Up Ltd' }, passphrase: PASSPHRASE }))).toMatch(damaged)
    expect(readFileSync(path, 'utf8')).toBe(before.replace('Made Up Ltd', 'Made Up Ltd.'))
  })
})

describe('the Licence Desk: its contract', () => {
  it('imports nothing, so the window can import it', () => {
    const source = readFileSync(resolve(__dirname, '../../tools/licence-desk/contract.ts'), 'utf8')
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('names each action once, with a button that says what it does', () => {
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length)
    expect(new Set(ACTIONS.map((a) => a.nav)).size).toBe(ACTIONS.length)
    for (const action of ACTIONS) {
      expect(action.submit.length).toBeGreaterThan(3)
      expect(new Set(action.fields.map((f) => f.name)).size).toBe(action.fields.length)
      expect(action.fields.filter((f) => f.kind === 'key').length).toBeLessThanOrEqual(1)
    }
  })
})
