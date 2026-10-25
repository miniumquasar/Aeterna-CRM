/**
 * The Licence Desk (tools/licence-desk): setting up, locking, issuing,
 * renewing, replacing, withdrawing, showing and checking keys, the firms list
 * and the trust file — through the same service the window uses. Keys it makes
 * are accepted by the app, and the commands read the register it writes.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LicenceService } from '../../src/main/licence/service'
import { DESK_CHANNELS } from '../../tools/licence-desk/api'
import { DeskService } from '../../tools/licence-desk/service'
import { readRegister } from '../../tools/licence-generator/register'
import { codeOf, memorySink } from './helpers'

const ROOT = resolve(__dirname, '../..')
const PASS = 'a long desk passphrase'

function desk(today = { value: '2026-10-25' }) {
  const home = mkdtempSync(join(tmpdir(), 'desk-'))
  return { home, today, d: new DeskService({ home, version: '1.0.0', today: () => today.value }) }
}

const data = <T,>(r: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error)
  return r.data
}
const error = (r: { ok: boolean; error?: string }): string => (r.ok ? 'NO ERROR' : r.error!)

describe('the Licence Desk', () => {
  it('sets up a signing key only with a long, repeated passphrase, and starts unlocked', () => {
    const { d } = desk()
    expect(data(d.status())).toMatchObject({ keys: [], unlocked: false, registerLines: 0, registerProblem: null })
    expect(error(d.setUp({ passphrase: 'short', repeat: 'short', keyId: 0 }))).toMatch(/at least 12 characters/)
    expect(error(d.setUp({ passphrase: PASS, repeat: `${PASS}!`, keyId: 0 }))).toMatch(/don’t match/)
    const s = data(d.setUp({ passphrase: PASS, repeat: PASS, keyId: 0 }))
    expect(s.unlocked).toBe(true)
    expect(s.keys).toEqual([{ keyId: 0, publicKey: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), createdAt: expect.any(String) }])
    expect(error(d.setUp({ passphrase: PASS, repeat: PASS, keyId: 0 }))).toMatch(/already exists/)
  }, 60_000)

  it('issues nothing while locked, and unlocks only with the passphrase', () => {
    const { d } = desk()
    data(d.setUp({ passphrase: PASS, repeat: PASS, keyId: 0 }))
    d.lock()
    expect(error(d.issue({ firm: 'Made-Up Accountants Ltd', term: '12m', startsOn: null, machine: null, reference: null, newAccount: false }))).toMatch(/locked/)
    expect(error(d.firms(''))).toMatch(/locked/)
    expect(error(d.unlock('not the passphrase'))).toMatch(/Wrong passphrase/)
    expect(data(d.unlock(PASS)).unlocked).toBe(true)
  }, 60_000)

  it('issues, renews, replaces and withdraws; the app accepts the keys and honours the withdrawals', () => {
    const { d, home, today } = desk()
    data(d.setUp({ passphrase: PASS, repeat: PASS, keyId: 0 }))

    const first = data(d.issue({ firm: '  Made-Up   Accountants Ltd ', term: '12m', startsOn: null, machine: null, reference: 'INV-1', newAccount: false }))
    expect(first).toMatchObject({ label: '000001', firm: 'Made-Up Accountants Ltd', startsOn: '2026-10-25', validUntil: '2027-10-24', reference: 'INV-1' })
    expect(first.emailSubject).toBe('Your AETERNA CRM licence key')
    expect(first.emailBody).toContain('covers 25 October 2026 to 24 October 2027')
    expect(first.emailBody).toContain(first.key)
    expect(first.emailBody).not.toMatch(/--- (message for the firm|end) ---/)
    expect(first.emailBody).toContain('support@bitopi.co.uk or +44 7555 221010')
    expect(first.emailBody.endsWith('Bitopi Services Limited')).toBe(true)

    // The same firm again: renew it instead, or say it's another firm of the same name.
    expect(error(d.issue({ firm: 'made-up accountants ltd', term: '12m', startsOn: null, machine: null, reference: null, newAccount: false })))
      .toMatch(/already has licence 000001.*Renew it from Firms/)

    // Renewing early: the new year starts the day after the current one ends.
    today.value = '2027-09-01'
    const renewal = data(d.renew({ serial: 1, keyId: 0, term: '12m', startsOn: null, reference: 'INV-2' }))
    expect(renewal).toMatchObject({ label: '000002', startsOn: '2027-10-25', validUntil: '2028-10-24', endedOn: null })

    const replaced = data(d.replace({ serial: 2, keyId: 0, firm: 'Renamed Accountants LLP', reference: null }))
    expect(replaced).toMatchObject({ label: '000003', firm: 'Renamed Accountants LLP', startsOn: '2027-10-25', replaced: '000002' })

    expect(error(d.withdraw({ serial: 1, keyId: 0, reason: '  ' }))).toMatch(/Give the reason/)
    expect(data(d.withdraw({ serial: 1, keyId: 0, reason: 'refund requested' }))).toEqual({ label: '000001', firm: 'Made-Up Accountants Ltd' })
    expect(error(d.withdraw({ serial: 1, keyId: 0, reason: 'again' }))).toMatch(/already withdrawn/)
    expect(data(d.show({ serial: 2, keyId: 0 })).withdrawn).toBe('replaced by 000003')

    // One firm, its three keys, covered to the end of the replacement.
    const [firm] = data(d.firms(''))
    expect(firm).toMatchObject({ firm: 'Renamed Accountants LLP', coveredUntil: '2028-10-24', standing: 'current', current: { label: '000003' } })
    expect(firm.keys.map((k) => [k.label, k.withdrawn])).toEqual([['000001', 'refund requested'], ['000002', 'replaced by 000003'], ['000003', null]])
    expect(data(d.firms('renamed')).length).toBe(1)
    expect(data(d.firms('000003')).length).toBe(1)
    expect(data(d.firms('nobody'))).toEqual([])

    // The trust file, as the app's next release will carry it.
    const trust = data(d.trustFile())
    expect(trust).toMatchObject({ signingKeys: 1, withdrawn: 2 })
    const publicKey = /\n {2}0: '([A-Za-z0-9_-]{43})',\n/.exec(trust.text)![1]
    expect(trust.text).toContain("'0:1', // refund requested")

    const app = (date: string, revoked = new Set<string>()) =>
      new LicenceService({ sinks: [memorySink('m')], machineId: 'pc-1', trustedKeys: { 0: publicKey }, revoked, now: () => new Date(`${date}T10:00:00`), log: () => undefined })
    expect(app('2026-10-26').activate(first.key)).toMatchObject({ licensedTo: 'Made-Up Accountants Ltd', newValidUntil: '2027-10-24' })
    const withdrawn = app('2027-09-02', new Set(['0:1', '0:2']))
    expect(codeOf(() => withdrawn.activate(first.key))).toBe('revoked')
    expect(withdrawn.activate(replaced.key).status).toMatchObject({ licensedTo: 'Renamed Accountants LLP' })

    // The register the Desk wrote passes its integrity check, and the commands read it.
    expect(readRegister(join(home, 'register.jsonl')).length).toBe(5)
    const listed = execFileSync(process.execPath, [join(ROOT, 'node_modules/tsx/dist/cli.mjs'), join(ROOT, 'tools/licence-generator/cli.ts'), 'list'], {
      env: { ...process.env, LICENCE_HOME: home }, encoding: 'utf8'
    })
    expect(listed).toMatch(/000003 .*Renamed Accountants LLP/)
    expect(listed).toMatch(/5 register line\(s\) · integrity verified/)
  }, 120_000)

  it('checks a key: genuine, withdrawn, changed, older-format, or from another signing key', () => {
    const { d } = desk()
    data(d.setUp({ passphrase: PASS, repeat: PASS, keyId: 0 }))
    const k = data(d.issue({ firm: 'Check Firm Ltd', term: '12m', startsOn: '2026-11-01', machine: null, reference: null, newAccount: false }))
    expect(data(d.check({ key: k.key.toLowerCase(), machine: null }))).toMatchObject({
      ok: true, label: '000001', firm: 'Check Firm Ltd', startsOn: '2026-11-01', validUntil: '2027-10-31', withdrawn: null, machineCode: null
    })
    data(d.withdraw({ serial: 1, keyId: 0, reason: 'issued in error' }))
    expect(data(d.check({ key: k.key, machine: null }))).toMatchObject({ ok: true, withdrawn: 'issued in error' })
    const changed = k.key.slice(0, 20) + (k.key[20] === 'A' ? 'B' : 'A') + k.key.slice(21)
    expect(data(d.check({ key: changed, machine: null }))).toMatchObject({ ok: false, reason: 'invalid' })
    expect(data(d.check({ key: `2${'0'.repeat(127)}`, machine: null }))).toMatchObject({ ok: false, reason: 'legacy' })
    expect(data(d.check({ key: 'ABCD-1234', machine: null }))).toMatchObject({ ok: false, reason: 'incomplete' })
    const other = desk().d
    data(other.setUp({ passphrase: PASS, repeat: PASS, keyId: 3 }))
    const foreign = data(other.issue({ firm: 'Elsewhere Ltd', term: '12m', startsOn: null, machine: null, reference: null, newAccount: false }))
    expect(data(d.check({ key: foreign.key, machine: null }))).toMatchObject({ ok: false, reason: 'no_signing_key', message: expect.stringMatching(/signing key 3/) })
  }, 120_000)

  it('lists renewals due within a window, soonest first, and leaves out those renewed beyond it', () => {
    const today = { value: '2026-01-10' }
    const { d } = desk(today)
    data(d.setUp({ passphrase: PASS, repeat: PASS, keyId: 0 }))
    data(d.issue({ firm: 'Soon Ltd', term: '12m', startsOn: '2025-02-01', machine: null, reference: null, newAccount: false }))
    data(d.issue({ firm: 'Sooner Ltd', term: '12m', startsOn: '2025-01-20', machine: null, reference: null, newAccount: false }))
    data(d.issue({ firm: 'Later Ltd', term: '12m', startsOn: '2025-06-01', machine: null, reference: null, newAccount: false }))
    const renewed = data(d.issue({ firm: 'Renewed Ltd', term: '12m', startsOn: '2025-01-25', machine: null, reference: null, newAccount: false }))
    data(d.renew({ serial: renewed.serial, keyId: 0, term: '12m', startsOn: null, reference: null }))
    expect(data(d.dueForRenewal(30)).map((f) => [f.firm, f.coveredUntil])).toEqual([['Sooner Ltd', '2026-01-19'], ['Soon Ltd', '2026-01-31']])
    today.value = '2026-02-05'
    expect(data(d.firms('Sooner'))[0].standing).toBe('ended')
  }, 120_000)

  it('locks a key to one computer only when given a machine code, and issues clock resets for one computer', () => {
    const { d } = desk()
    data(d.setUp({ passphrase: PASS, repeat: PASS, keyId: 0 }))
    expect(error(d.issue({ firm: 'One PC Ltd', term: '12m', startsOn: null, machine: 'not a code', reference: null, newAccount: false }))).toMatch(/machine code is not valid/)
    expect(error(d.clockReset({ machine: '', serial: null, keyId: null, reference: null }))).toMatch(/give its machine code/)
  }, 60_000)

  it('notices a register that was edited, and reports it instead of issuing', () => {
    const { d, home } = desk()
    data(d.setUp({ passphrase: PASS, repeat: PASS, keyId: 0 }))
    data(d.issue({ firm: 'Edited Ltd', term: '12m', startsOn: null, machine: null, reference: null, newAccount: false }))
    const p = join(home, 'register.jsonl')
    writeFileSync(p, readFileSync(p, 'utf8').replace('Edited Ltd', 'Edited Limited'))
    expect(data(d.status()).registerProblem).toMatch(/integrity check/)
    expect(error(d.issue({ firm: 'Next Ltd', term: '12m', startsOn: null, machine: null, reference: null, newAccount: false }))).toMatch(/integrity check/)
  }, 60_000)

  it('offers the window exactly the requests the preload bridge sends', () => {
    const preload = readFileSync(join(ROOT, 'tools/licence-desk/preload.ts'), 'utf8')
    const sent = [...preload.matchAll(/call\('(desk:[a-z-]+)'\)/g)].map((m) => m[1]).sort()
    expect(sent).toEqual([...DESK_CHANNELS].sort())
    const main = readFileSync(join(ROOT, 'tools/licence-desk/main.ts'), 'utf8')
    for (const c of DESK_CHANNELS) expect(main).toContain(`'${c}':`)
  })
})
