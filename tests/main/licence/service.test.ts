/**
 * The licence service: the trial from the first run, the copies that keep
 * it (healed when one is deleted, ignored when one is edited), the latest
 * time seen, every reason a key is refused, renewals, grace, read-only and
 * its end, the key history, the reminder once a day, the hash of the key
 * that applies now (for HMRC's Gov-Vendor-License-IDs header) and the key
 * itself, for main's HMRC settings to open the HMRC block against.
 */
import { createHash, createPublicKey } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { DEVELOPMENT_KEY_ID } from '@main/licence/dev-key'
import { base32Encode, formatMachineCode, openHmrcBlock, splitKey } from '@main/licence/format'
import { currentLicenceHash, currentLicenceKey } from '@main/licence/gate'
import { setLicenceService } from '@main/licence/runtime'
import { TRIAL_FORFEITED, memorySink, open, seal, stateKey } from '@main/licence/store'
import { actorFor, createTestDb } from '../../helpers/db'
import { issueHmrcSecret } from '../../../tools/licence-generator/issue'
import { PC_1, PC_2, clock, codeOf, machineOf, makeService, messageOf, vendor } from './helpers'

const partner = actorFor('partner')
const manager = actorFor('manager')
const auditRows = (db: ReturnType<typeof createTestDb>['db'], action: string) =>
  db.prepare('SELECT summary, actor_id FROM audit_log WHERE action = ? ORDER BY id').all(action) as Array<{ summary: string; actor_id: number }>

describe('the trial', () => {
  it('starts on the first run on a PC and lasts 60 days, with every feature', () => {
    const { service, clock: c } = makeService()
    expect(service.status()).toMatchObject({ state: 'trial', readOnly: false, trialStartedOn: '2026-10-02', validUntil: '2026-11-30', daysRemaining: 60, licensedTo: null, configured: false })
    c.days(59)
    expect(service.status()).toMatchObject({ state: 'trial', daysRemaining: 1, remind: true })
    c.days(1)
    expect(service.status()).toMatchObject({ state: 'trial_expired', readOnly: true, daysRemaining: 0 })
    expect(service.isReadOnly()).toBe(true)
  })

  it('is remembered when the data folder and the database are gone: the copy outside them brings it back', () => {
    const outside = memorySink('outside')
    const c = clock('2026-10-02')
    makeService({ sinks: [memorySink('data folder'), memorySink('beside'), outside], clock: c })
    c.days(45)
    const fresh = makeService({ db: createTestDb().db, sinks: [memorySink('data folder'), memorySink('beside'), outside], clock: c })
    expect(fresh.service.status()).toMatchObject({ state: 'trial', trialStartedOn: '2026-10-02', daysRemaining: 15 })
    // …and the missing copies are written again.
    for (const sink of fresh.sinks) expect(open((sink as ReturnType<typeof memorySink>).text, stateKey(PC_1.id), sink.name)?.valid).toBe(true)
    expect(fresh.db.prepare('SELECT count(*) AS n FROM licence_state').get()).toEqual({ n: 1 })
  })

  it('counts as used up when every copy was edited by hand, though entered keys still count', () => {
    const v = vendor()
    const a = makeService({ trusted: { 0: v.publicKey } })
    a.service.activate(v.key({ serial: 1, issuedOn: '2026-10-02' }), partner)
    const tamper = (s: ReturnType<typeof memorySink>): void => {
      s.text = (s.text ?? '').replace('"trialStartedOn":"2026-10-02"', '"trialStartedOn":"2026-12-25"')
    }
    for (const s of a.sinks) tamper(s as ReturnType<typeof memorySink>)
    a.db.prepare('UPDATE licence_state SET sealed = replace(sealed, ?, ?)').run('"trialStartedOn":"2026-10-02"', '"trialStartedOn":"2026-12-25"')
    const b = makeService({ db: a.db, sinks: a.sinks, trusted: { 0: v.publicKey }, clock: a.clock })
    expect(b.service.status()).toMatchObject({ state: 'licensed', trialForfeited: true, trialStartedOn: null })
    a.clock.days(400)
    expect(b.service.status()).toMatchObject({ state: 'expired', readOnly: true })
  })

  it('doesn’t count copies moved from another PC', () => {
    const a = makeService({ machine: PC_2 })
    const b = makeService({ sinks: a.sinks, machine: PC_1, clock: clock('2026-12-20') })
    expect(b.service.status()).toMatchObject({ state: 'trial_expired', trialForfeited: true })
  })

  it('doesn’t call copies tampered with when this PC’s identity couldn’t be read, and leaves them as they are', () => {
    const a = makeService()
    const before = a.sinks.map((s) => (s as ReturnType<typeof memorySink>).text)
    const b = makeService({ db: a.db, sinks: a.sinks, machine: { id: 'linux:fallback:host:user', source: 'fallback' }, clock: clock('2026-10-10') })
    expect(b.service.status()).toMatchObject({ state: 'trial', trialStartedOn: '2026-10-02', trialForfeited: false })
    expect(a.sinks.map((s) => (s as ReturnType<typeof memorySink>).text)).toEqual(before)
  })

  it('is chosen in the setup wizard, recorded once, and refused once it has ended', () => {
    const { service, db, clock: c } = makeService()
    expect(service.chooseTrial(partner).trialChosenAt).toBe(c.now.toISOString())
    service.chooseTrial(partner)
    expect(auditRows(db, 'licence.chooseTrial')).toEqual([{ summary: 'Chose the free trial, which runs until 30 Nov 2026', actor_id: partner.id }])
    c.days(61)
    expect(() => service.chooseTrial(partner)).toThrow(/ended on 30 Nov 2026/)
  })
})

describe('the clock', () => {
  it('seals the latest time seen, so winding the clock back adds nothing, and says so', () => {
    const { service, clock: c, db, sinks } = makeService()
    c.days(50)
    service.tick()
    c.days(-40) // wound back
    expect(service.status()).toMatchObject({ daysRemaining: 10, clockWarning: true, today: '2026-11-21' })
    // A service opened afresh reads the same from its copies.
    expect(makeService({ db, sinks, clock: c }).service.status()).toMatchObject({ daysRemaining: 10, clockWarning: true })
  })

  it('doesn’t warn about a clock a few hours behind (a change of time zone)', () => {
    const { service, clock: c } = makeService()
    c.hours(30)
    service.tick()
    c.hours(-20)
    expect(service.status().clockWarning).toBe(false)
  })

  it('is reset for one PC by a clock reset key made for it, once', () => {
    const v = vendor()
    const { service, clock: c } = makeService({ trusted: { 0: v.publicKey } })
    c.set('2030-01-01')
    service.tick() // the clock ran far ahead…
    c.set('2026-10-05') // …and was put right
    expect(service.status()).toMatchObject({ state: 'trial_expired', clockWarning: true })
    const reset = v.key({ type: 'clock_reset', issuedOn: '2026-10-05', machine: machineOf(PC_1) })
    expect(service.check(reset)).toMatchObject({ kind: 'clock_reset', term: 'Clock reset', validUntilAfter: '2026-11-30' })
    expect(service.activate(reset, partner)).toMatchObject({ kind: 'clock_reset', added: 'Clock check reset', status: { state: 'trial', clockWarning: false } })
    expect(codeOf(() => service.activate(reset, partner))).toBe('already_entered')
    expect(codeOf(() => service.check(v.key({ type: 'clock_reset', issuedOn: '2026-10-05', machine: machineOf(PC_2) })))).toBe('other_pc')
    expect(codeOf(() => service.check(v.key({ type: 'clock_reset', issuedOn: '2026-10-05' })))).toBe('clock_reset_needs_pc')
  })
})

describe('entering a key', () => {
  it('names the firm and its days, and the licence counts from its start date', () => {
    const v = vendor()
    const { service, db } = makeService({ trusted: { 0: v.publicKey } })
    const k = v.key({ serial: 12, issuedOn: '2026-10-02', firm: 'Alder & Birch LLP' })
    expect(service.check(k, 'Alder and Birch LLP')).toMatchObject({
      serial: '000012',
      firm: 'Alder & Birch LLP',
      term: '12 months',
      startsOn: '2026-10-02',
      validUntil: '2027-10-01',
      validUntilAfter: '2027-10-01',
      startsLater: false,
      firmNameDiffers: false
    })
    expect(service.check(k, 'ALDER AND BIRCH L.L.P.').firmNameDiffers).toBe(false)
    expect(service.check(k, 'Test Practice LLP')).toMatchObject({ firmNameDiffers: true, firmOnRecord: 'Test Practice LLP' })
    const done = service.activate(k, manager, 'Test Practice LLP')
    expect(done).toMatchObject({ added: '12 months', newValidUntil: '2027-10-01', licensedTo: 'Alder & Birch LLP', firmNameDiffers: true, status: { state: 'licensed', readOnly: false } })
    expect(service.holder()).toBe('Alder & Birch LLP')
    expect(auditRows(db, 'licence.activate')).toEqual([{ summary: 'Entered licence key 000012 for Alder & Birch LLP, covering 2 Oct 2026 to 1 Oct 2027', actor_id: manager.id }])
  })

  it('takes the key however it was pasted: lower case, spaces, line breaks, O for 0', () => {
    const v = vendor()
    const { service } = makeService({ trusted: { 0: v.publicKey } })
    const k = v.key({ serial: 1 })
    const pasted = `\n  ${k.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o')}\n`
    expect(service.activate(pasted, partner).status.state).toBe('licensed')
  })

  it('stacks a renewal entered early, and says it starts later', () => {
    const v = vendor()
    const { service, clock: c } = makeService({ trusted: { 0: v.publicKey } })
    service.activate(v.key({ serial: 1, issuedOn: '2026-10-02' }), partner)
    c.set('2027-09-10')
    const renewal = v.key({ serial: 2, issuedOn: '2027-09-10', startsOn: '2027-10-02' })
    expect(service.check(renewal)).toMatchObject({ startsLater: true, validUntilAfter: '2028-10-01' })
    expect(service.activate(renewal, partner)).toMatchObject({ previousValidUntil: '2027-10-01', newValidUntil: '2028-10-01', status: { remind: false, pendingFrom: '2027-10-02' } })
  })

  it('keeps a key bought during the trial until its first day, naming the firm meanwhile', () => {
    const v = vendor()
    const { service } = makeService({ trusted: { 0: v.publicKey } })
    const s = service.activate(v.key({ serial: 1, issuedOn: '2026-10-02', startsOn: '2026-11-15' }), partner).status
    expect(s).toMatchObject({ state: 'trial', pendingFrom: '2026-11-15', licensedTo: 'Made Up Accountants Ltd' })
  })

  it('gives 3 days’ grace after a licence ends, then read-only, which a renewal ends at once', () => {
    const v = vendor()
    const { service, clock: c } = makeService({ trusted: { 0: v.publicKey } })
    service.activate(v.key({ serial: 1, issuedOn: '2026-10-02' }), partner)
    c.set('2027-10-02')
    expect(service.status()).toMatchObject({ state: 'grace', readOnly: false, graceEndsOn: '2027-10-04', daysRemaining: 3, remind: true })
    c.set('2027-10-05')
    expect(service.status()).toMatchObject({ state: 'expired', readOnly: true, validUntil: '2027-10-01', licensedTo: 'Made Up Accountants Ltd' })
    // Paid after a lapse: Bitopi starts the year on the day it is issued.
    c.set('2027-10-20')
    const late = service.activate(v.key({ serial: 2, issuedOn: '2027-10-20' }), partner)
    expect(late.status).toMatchObject({ state: 'licensed', readOnly: false, validUntil: '2028-10-19' })
  })

  it('works on the PC a key was locked to, and nowhere else', () => {
    const v = vendor()
    const locked = v.key({ serial: 5, machine: machineOf(PC_1) })
    expect(codeOf(() => makeService({ trusted: { 0: v.publicKey }, machine: PC_2 }).service.check(locked))).toBe('other_pc')
    const here = makeService({ trusted: { 0: v.publicKey }, machine: PC_1 }).service
    expect(here.check(locked)).toMatchObject({ machineBound: true })
    expect(messageOf(() => makeService({ trusted: { 0: v.publicKey }, machine: PC_2 }).service.check(locked))).toContain(formatMachineCode(machineOf(PC_2)))
  })

  it('refuses keys that aren’t Bitopi’s, or were changed, saying why in words', () => {
    const v = vendor()
    const { service } = makeService({ trusted: { 0: v.publicKey } })
    const k = v.key({ serial: 1, firm: 'Alder Ltd' })
    // One character changed: the firm's name, a date — the signature no longer matches.
    const plain = k.replace(/-/g, '')
    const changed = plain.slice(0, 60) + (plain[60] === 'A' ? 'B' : 'A') + plain.slice(61)
    expect(codeOf(() => service.check(changed))).toBe('not_bitopi')
    expect(codeOf(() => service.check(vendor().key({ serial: 1 })))).toBe('not_bitopi') // someone else's signing key, same id
    expect(codeOf(() => service.check(vendor(3).key({ serial: 1 })))).toBe('unknown_signer')
    expect(codeOf(() => service.check('not a key at all'))).toBe('format')
    expect(codeOf(() => service.check(k.slice(0, -9)))).toBe('format')
    expect(messageOf(() => service.check(changed))).toBe('This key wasn’t issued by Bitopi, or it has been changed since. Check it was copied exactly, or ask Bitopi to send it again.')
  })

  it('refuses a key in the older format, asking for a free replacement', () => {
    const { service } = makeService({ trusted: { 0: vendor().publicKey } })
    const older = base32Encode(new Uint8Array([0x10, 0x11, 12, ...new Array<number>(77).fill(7)]))
    expect(codeOf(() => service.check(older))).toBe('older_format')
    expect(messageOf(() => service.check(older))).toMatch(/older format that doesn’t name the firm/)
  })

  it('refuses a withdrawn key, and shows one already entered as withdrawn after a release lists it', () => {
    const v = vendor()
    const k = v.key({ serial: 7 })
    expect(codeOf(() => makeService({ trusted: { 0: v.publicKey }, revoked: new Set(['0:7']) }).service.check(k))).toBe('revoked')
    const a = makeService({ trusted: { 0: v.publicKey } })
    a.service.activate(k, partner)
    const b = makeService({ db: a.db, sinks: a.sinks, trusted: { 0: v.publicKey }, revoked: new Set(['0:7']), clock: a.clock })
    expect(b.service.status()).toMatchObject({ state: 'trial' })
    expect(b.service.keys()[0]).toMatchObject({ serial: '000007', standing: 'withdrawn', note: expect.stringContaining('withdrawn') })
  })

  it('refuses a key whose days were over before it was entered, naming them', () => {
    const v = vendor()
    const { service, clock: c } = makeService({ trusted: { 0: v.publicKey } })
    c.set('2027-12-01')
    const old = v.key({ serial: 3, issuedOn: '2026-10-02' })
    expect(codeOf(() => service.check(old))).toBe('ended')
    expect(messageOf(() => service.activate(old, partner))).toMatch(/^This key covered 2 Oct 2026 to 1 Oct 2027, so its days ended before it was entered here/)
  })

  it('refuses the same key twice, and a different key with the same licence number', () => {
    const v = vendor()
    const { service } = makeService({ trusted: { 0: v.publicKey } })
    const k = v.key({ serial: 9 })
    service.activate(k, partner)
    expect(codeOf(() => service.check(k))).toBe('already_entered')
    expect(codeOf(() => service.activate(v.key({ serial: 9, firm: 'Other Ltd' }), partner))).toBe('serial_conflict')
  })

  it('can’t check keys in a copy with no signing key, until the vendor runs init', () => {
    const { service } = makeService()
    expect(service.status().configured).toBe(false)
    expect(codeOf(() => service.check(vendor().key({ serial: 1 })))).toBe('not_configured')
  })

  it('accepts development keys only in a copy run from source', () => {
    const dev = vendor(DEVELOPMENT_KEY_ID)
    const k = dev.key({ serial: 1 })
    const developmentKey = { id: DEVELOPMENT_KEY_ID, publicKey: dev.publicKey }
    const installed = makeService({ trusted: { 0: vendor().publicKey }, developmentKey, development: false }).service
    expect(codeOf(() => installed.check(k))).toBe('development_key')
    const fromSource = makeService({ trusted: {}, developmentKey, development: true }).service
    expect(fromSource.status()).toMatchObject({ configured: true, development: true })
    expect(fromSource.activate(k, partner)).toMatchObject({ status: { state: 'licensed' } })
    expect(fromSource.keys()[0]).toMatchObject({ development: true, standing: 'current' })
  })

  it('rolls back and says so when the key can’t be saved', () => {
    const v = vendor()
    const { service, db } = makeService({ trusted: { 0: v.publicKey } })
    db.exec('DROP TABLE licence_keys')
    expect(codeOf(() => service.activate(v.key({ serial: 1 }), partner))).toBe('storage')
    expect(service.status().state).toBe('trial')
    expect(service.hasLicenceKey()).toBe(false)
  })
})

describe('the key history on this PC', () => {
  it('lists every key, newest first, with who entered it and whether it counts today', () => {
    const v = vendor()
    const { service, clock: c } = makeService({ trusted: { 0: v.publicKey } })
    service.activate(v.key({ serial: 1, issuedOn: '2026-10-02' }), partner)
    c.set('2027-09-01')
    service.activate(v.key({ serial: 2, issuedOn: '2027-09-01', startsOn: '2027-10-02' }), manager)
    expect(service.keys().map((k) => [k.serial, k.standing, k.enteredBy])).toEqual([
      ['000002', 'upcoming', 'Morgan Manager'],
      ['000001', 'current', 'Pat Partner']
    ])
    c.set('2027-10-10')
    expect(service.keys().map((k) => k.standing)).toEqual(['current', 'ended'])
  })

  it('still names a key this PC held before the database was replaced, without who entered it', () => {
    const v = vendor()
    const a = makeService({ trusted: { 0: v.publicKey } })
    a.service.activate(v.key({ serial: 4 }), partner)
    const b = makeService({ db: createTestDb().db, sinks: a.sinks, trusted: { 0: v.publicKey }, clock: a.clock })
    expect(b.service.keys()).toMatchObject([{ serial: '000004', standing: 'current', enteredAt: null, enteredBy: null }])
    expect(b.service.status().state).toBe('licensed')
  })
})

describe('writing the copies', () => {
  it('writes only when something changed: the latest time seen moves on by the hour', () => {
    const data = memorySink('data folder')
    const { service, clock: c } = makeService({ sinks: [data] })
    const first = data.writes
    expect(first).toBe(1)
    service.status()
    service.tick()
    c.hours(0.5)
    service.tick()
    expect(data.writes).toBe(first)
    c.hours(1)
    service.tick()
    expect(data.writes).toBe(first + 1)
  })

  it('keeps going when one copy can’t be written', () => {
    const broken = { name: 'outside', read: () => null, write: () => { throw new Error('denied') } }
    const { service } = makeService({ sinks: [memorySink('data folder'), broken] })
    expect(service.status().state).toBe('trial')
  })
})

describe('changes the screens hear about, and reminders', () => {
  it('notices a new day, read-only beginning, and nothing in between', () => {
    const { service, clock: c } = makeService()
    expect(service.tick().changed).toBe(false)
    c.hours(1)
    expect(service.tick().changed).toBe(false)
    c.days(1)
    expect(service.tick().changed).toBe(true)
    c.days(60)
    expect(service.tick()).toMatchObject({ changed: true, status: { readOnly: true } })
  })

  it('gives a reminder once a day from 30 days, never before, and never once read-only', () => {
    const { service, clock: c } = makeService()
    expect(service.takeReminder()).toBeNull()
    c.days(30) // 30 days left
    expect(service.takeReminder()).toMatchObject({ state: 'trial', daysRemaining: 30 })
    expect(service.takeReminder()).toBeNull()
    c.hours(23)
    expect(service.takeReminder()).not.toBeNull()
    c.days(40)
    expect(service.takeReminder()).toBeNull()
  })

  it('remembers the day of the last reminder across a restart', () => {
    const a = makeService()
    a.clock.days(31)
    a.service.takeReminder()
    const b = makeService({ db: a.db, sinks: a.sinks, clock: a.clock })
    expect(b.service.takeReminder()).toBeNull()
  })
})

describe('the sealed state', () => {
  it('holds the trial start, the latest time seen and the keys, and nothing about the people', () => {
    const v = vendor()
    const { service, db } = makeService({ trusted: { 0: v.publicKey } })
    service.activate(v.key({ serial: 1 }), partner)
    const sealed = (db.prepare('SELECT sealed FROM licence_state').get() as { sealed: string }).sealed
    expect(Object.keys(JSON.parse(sealed).data).sort()).toEqual(['highWater', 'keys', 'lastReminderOn', 'trialStartedOn'])
    expect(open(sealed, stateKey(PC_1.id), 'database')?.valid).toBe(true)
    expect(seal({ trialStartedOn: TRIAL_FORFEITED, highWater: null, keys: [], lastReminderOn: null }, stateKey(PC_1.id))).toContain(TRIAL_FORFEITED)
  })
})

describe('the hash of the key that applies now (Gov-Vendor-License-IDs)', () => {
  const sha256 = (key: string): string => createHash('sha256').update(splitKey(key)?.canonical ?? '', 'utf8').digest('hex')
  afterEach(() => setLicenceService(null))

  it('is nothing on the trial, before any key is entered, and nothing before the service starts', () => {
    const { service } = makeService()
    expect(service.activeKeyHash()).toBeNull()
    expect(currentLicenceHash()).toBeNull()
    setLicenceService(service)
    expect(currentLicenceHash()).toBeNull()
  })

  it('is the SHA-256 hex of the canonical key, however it was pasted, and never the key itself', () => {
    const v = vendor()
    const { service } = makeService({ trusted: { 0: v.publicKey } })
    const k = v.key({ serial: 31 })
    service.activate(`  ${k.toLowerCase().replace(/-/g, ' ')}\n`, partner)
    const hash = service.activeKeyHash()
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).toBe(sha256(k))
    const canonical = splitKey(k)?.canonical ?? ''
    expect(hash).not.toContain(canonical)
    setLicenceService(service)
    expect(currentLicenceHash()).toBe(hash)
  })

  it('follows the key that applies: a renewal from its first day, the last key in grace and once read-only', () => {
    const v = vendor()
    const { service, clock: c } = makeService({ trusted: { 0: v.publicKey } })
    const first = v.key({ serial: 41, issuedOn: '2026-10-02' })
    service.activate(first, partner)
    c.set('2027-09-10')
    const renewal = v.key({ serial: 42, issuedOn: '2027-09-10', startsOn: '2027-10-02' })
    service.activate(renewal, partner)
    expect(service.activeKeyHash()).toBe(sha256(first))
    c.set('2027-10-02')
    expect(service.activeKeyHash()).toBe(sha256(renewal))
    c.set('2028-10-02')
    expect(service.status().state).toBe('grace')
    expect(service.activeKeyHash()).toBe(sha256(renewal))
    c.set('2028-11-01')
    expect(service.status().state).toBe('expired')
    expect(service.activeKeyHash()).toBe(sha256(renewal))
  })

  it('names a key bought during the trial before its first day, and a replacement key over the one it replaces', () => {
    const v = vendor()
    const { service, clock: c } = makeService({ trusted: { 0: v.publicKey } })
    const bought = v.key({ serial: 51, issuedOn: '2026-10-02', startsOn: '2026-11-15' })
    service.activate(bought, partner)
    expect(service.status().state).toBe('trial')
    expect(service.activeKeyHash()).toBe(sha256(bought))
    c.set('2026-12-01')
    const renamed = v.key({ serial: 52, issuedOn: '2026-12-01', startsOn: '2026-11-15', firm: 'Alder & Birch LLP' })
    service.activate(renamed, partner)
    expect(service.holder()).toBe('Alder & Birch LLP')
    expect(service.activeKeyHash()).toBe(sha256(renamed))
  })

  it('leaves a clock reset key out: it is not a licence', () => {
    const v = vendor()
    const { service } = makeService({ trusted: { 0: v.publicKey } })
    service.activate(v.key({ serial: 61, type: 'clock_reset', machine: machineOf(PC_1) }), partner)
    expect(service.activeKeyHash()).toBeNull()
  })
})

describe('the key that applies now, for main\'s HMRC settings (OD-32 (a))', () => {
  const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
  const canonical = (key: string): string => splitKey(key)?.canonical ?? ''
  afterEach(() => setLicenceService(null))

  it('is nothing on the trial before any key is entered, and nothing before the service starts', () => {
    const { service } = makeService()
    expect(service.activeKeyText()).toBeNull()
    expect(currentLicenceKey()).toBeNull()
    setLicenceService(service)
    expect(currentLicenceKey()).toBeNull()
  })

  it('is the canonical key that activeKeyHash hashes, however it was pasted', () => {
    const v = vendor()
    const { service } = makeService({ trusted: { 0: v.publicKey } })
    const k = v.key({ serial: 71 })
    service.activate(`  ${k.toLowerCase().replace(/-/g, ' ')}\n`, partner)
    const text = service.activeKeyText()
    expect(text).toBe(canonical(k))
    expect(sha256(text ?? '')).toBe(service.activeKeyHash())
    setLicenceService(service)
    expect(currentLicenceKey()).toBe(text)
  })

  it('opens the HMRC block the vendor issued with the key', () => {
    const v = vendor()
    const { service } = makeService({ trusted: { 0: v.publicKey } })
    const k = v.key({ serial: 72 })
    service.activate(k, partner)
    const block = issueHmrcSecret({ privateKey: v.privateKey, licenceKey: k, generation: 3, issuedOn: '2026-10-02', secret: 'made-up-client-secret-0123456789' })
    const pub = createPublicKey(v.privateKey)
    const opened = openHmrcBlock(block, service.activeKeyText() ?? '', (id) => (id === 0 ? pub : null))
    expect(opened).toMatchObject({ block: { generation: 3, serial: 72, secret: 'made-up-client-secret-0123456789' } })
  })

  it('follows the key that applies as keys are added: the newest covering today; on the trial, the next to start', () => {
    const v = vendor()
    const { service, clock: c } = makeService({ trusted: { 0: v.publicKey } })
    const bought = v.key({ serial: 81, issuedOn: '2026-10-02', startsOn: '2026-11-15' })
    service.activate(bought, partner)
    expect(service.status().state).toBe('trial')
    expect(service.activeKeyText()).toBe(canonical(bought))
    c.set('2026-11-20')
    const replacement = v.key({ serial: 82, issuedOn: '2026-11-20', startsOn: '2026-11-15', firm: 'Alder & Birch LLP' })
    service.activate(replacement, partner)
    expect(service.activeKeyText()).toBe(canonical(replacement))
    c.set('2027-10-20')
    const renewal = v.key({ serial: 83, issuedOn: '2027-10-20', startsOn: '2027-11-15' })
    service.activate(renewal, partner)
    expect(service.activeKeyText()).toBe(canonical(replacement))
    c.set('2027-11-15')
    expect(service.activeKeyText()).toBe(canonical(renewal))
    for (const date of ['2026-10-02', '2027-11-15']) expect(sha256(service.activeKeyText(new Date(`${date}T12:00:00Z`)) ?? '')).toBe(service.activeKeyHash(new Date(`${date}T12:00:00Z`)))
  })
})
