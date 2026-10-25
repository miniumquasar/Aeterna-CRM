import { describe, expect, it } from 'vitest'
import { base32Encode } from '../../src/main/licence/format'
import { clock, codeOf, makeService, memorySink, vendor } from './helpers'

const v = vendor()
const trusted = { 0: v.publicKey }
function setup(start = '2026-10-02') {
  const c = clock(start)
  const sinks = [memorySink('file'), memorySink('database'), memorySink('shadow')]
  const svc = (machineId = 'machine-A', revoked?: Set<string>) => makeService({ sinks, trusted, clock: c, machineId, revoked })
  return { c, sinks, svc }
}

describe('trial', () => {
  it('starts 60 days on first run and remembers the start date', () => {
    const { c, svc } = setup()
    expect(svc().status()).toMatchObject({ state: 'trial', daysRemaining: 60, trialStartedOn: '2026-10-02' })
    c.days(10)
    expect(svc().status()).toMatchObject({ state: 'trial', daysRemaining: 50 })
  })
})

describe('activation and renewal', () => {
  it('activates a key naming the firm, and an early renewal adds a full year from the current end', () => {
    const { c, svc } = setup()
    const s = svc()
    expect(s.activate(v.key({ serial: 1, issuedOn: '2026-10-02', firm: 'Made Up Accountants Ltd' }))).toMatchObject({
      kind: 'term', added: '12 months', previousValidUntil: null, newValidUntil: '2027-10-01', licensedTo: 'Made Up Accountants Ltd',
      status: { state: 'licensed', licensedTo: 'Made Up Accountants Ltd' }
    })
    c.set('2027-08-15')
    // the vendor starts a renewal the day after the current licence ends
    expect(s.activate(v.key({ serial: 2, issuedOn: '2027-08-15', startsOn: '2027-10-02' })))
      .toMatchObject({ previousValidUntil: '2027-10-01', newValidUntil: '2028-10-01' })
    expect(s.status().periods.map((p) => [p.serial, p.firm, p.startsOn, p.validUntil])).toEqual([
      ['000001', 'Made Up Accountants Ltd', '2026-10-02', '2027-10-01'],
      ['000002', 'Made Up Accountants Ltd', '2027-10-02', '2028-10-01']
    ])
  })
  it('keeps working for 3 days after the licence ends, then is read-only until a new key', () => {
    const { c, svc } = setup()
    const s = svc()
    s.activate(v.key({ serial: 3, issuedOn: '2026-10-02' }))
    c.set('2027-10-03')
    expect(s.status()).toMatchObject({ state: 'grace', active: true, graceEndsOn: '2027-10-04', daysRemaining: 2 })
    expect(s.isActive()).toBe(true)
    c.set('2027-10-05')
    expect(s.status()).toMatchObject({ state: 'expired', active: false })
    expect(s.activate(v.key({ serial: 4, issuedOn: '2027-10-05', startsOn: '2027-10-02' }))).toMatchObject({ newValidUntil: '2028-10-01', status: { active: true } })
  })
  it('explains that a key in the older format needs replacing', () => {
    const { svc } = setup()
    const older = base32Encode(new Uint8Array([0x10, 0x11, 12, ...new Array(77).fill(7)]))
    expect(codeOf(() => svc().activate(older))).toBe('unsupported_version')
  })
  it('refuses repeats, serial clashes, altered keys, other signers and unconfigured builds', () => {
    const { svc } = setup()
    const s = svc()
    const k = v.key({ serial: 10, issuedOn: '2026-10-02' })
    s.activate(k)
    expect(codeOf(() => s.activate(k))).toBe('already_used')
    expect(codeOf(() => s.activate(v.key({ serial: 11, issuedOn: '2026-10-02', firm: 'Somebody Else Ltd' })))).toBe('ok') // keys are not tied to one name on a PC
    expect(codeOf(() => s.activate(v.key({ serial: 10, issuedOn: '2026-10-03' })))).toBe('serial_conflict')
    const plain = k.replace(/-/g, '')
    expect(codeOf(() => s.activate(plain.slice(0, 40) + (plain[40] === 'A' ? 'B' : 'A') + plain.slice(41)))).toBe('invalid')
    expect(codeOf(() => s.activate(k.slice(0, 100)))).toBe('format')
    expect(codeOf(() => s.activate(vendor(0).key({ serial: 50, issuedOn: '2026-10-02' })))).toBe('invalid')
    expect(codeOf(() => s.activate(vendor(5).key({ serial: 1, issuedOn: '2026-10-02' })))).toBe('untrusted_signer')
    const bare = makeService({ sinks: [memorySink('x')], trusted: {}, clock: clock('2026-10-02') })
    expect(codeOf(() => bare.activate(k))).toBe('not_configured')
    expect(bare.status().configured).toBe(false)
  })
  it('honours revocation, including for keys already applied', () => {
    const { svc } = setup()
    const k = v.key({ serial: 7, issuedOn: '2026-10-02' })
    svc().activate(k)
    const after = svc('machine-A', new Set(['0:7']))
    expect(after.status().state).toBe('trial')
    expect(codeOf(() => after.activate(k))).toBe('revoked')
  })
  it('accepts machine-locked keys only on their own computer', () => {
    const { svc } = setup()
    const s = svc('machine-A')
    expect(codeOf(() => s.activate(v.key({ serial: 20, issuedOn: '2026-10-02', machineId: 'machine-B' })))).toBe('other_machine')
    expect(s.activate(v.key({ serial: 21, issuedOn: '2026-10-02', machineId: 'machine-A' })).status.periods[0].machineBound).toBe(true)
  })
  it('fails loudly when the licence cannot be saved anywhere', () => {
    const broken = { name: 'broken', read: () => null, write: () => { throw new Error('disk full') } }
    const s = makeService({ sinks: [broken], trusted, clock: clock('2026-10-02') })
    expect(codeOf(() => s.activate(v.key({ serial: 80, issuedOn: '2026-10-02' })))).toBe('storage')
  })
})

describe('tamper resistance', () => {
  it('winding the clock back gains nothing', () => {
    const { c, svc } = setup()
    const s = svc()
    s.activate(v.key({ serial: 30, issuedOn: '2026-10-02' }))
    c.set('2027-09-20')
    const before = s.status()
    c.set('2027-01-01')
    expect(s.status()).toMatchObject({ daysRemaining: before.daysRemaining, clockWarning: true, today: '2027-09-20' })
  })
  it('a machine-locked clock reset key undoes an accidental jump forward', () => {
    const { c, svc } = setup()
    const s = svc('machine-A')
    s.activate(v.key({ serial: 40, issuedOn: '2026-10-02' }))
    c.set('2031-01-01')
    expect(s.status().active).toBe(false)
    c.set('2026-10-05')
    expect(s.status().active).toBe(false)
    const r = s.activate(v.key({ serial: 41, issuedOn: '2026-10-05', type: 'clock_reset', machineId: 'machine-A' }))
    expect(r).toMatchObject({ kind: 'clock_reset', status: { state: 'licensed', today: '2026-10-05', clockWarning: false } })
  })
  it('editing one copy changes nothing, and the copy is repaired', () => {
    const { sinks, svc } = setup()
    svc().status()
    sinks[0].text = sinks[0].text!.replace(/"trialStartedOn":"[^"]+"/, '"trialStartedOn":"2026-12-25"')
    expect(svc().status()).toMatchObject({ state: 'trial', trialStartedOn: '2026-10-02', stateTampered: false })
    expect(sinks[0].text).toContain('"trialStartedOn":"2026-10-02"')
  })
  it('editing every copy ends the trial', () => {
    const { sinks, svc } = setup()
    svc().status()
    for (const s of sinks) s.text = s.text!.replace(/"trialStartedOn":"[^"]+"/, '"trialStartedOn":"2026-12-25"')
    expect(svc().status()).toMatchObject({ state: 'trial_expired', active: false, stateTampered: true })
  })
  it('state copied to another computer voids the trial, but unlocked keys still count', () => {
    const { svc } = setup()
    svc('machine-A').activate(v.key({ serial: 60, issuedOn: '2026-10-02' }))
    expect(svc('machine-B').status()).toMatchObject({ state: 'licensed', validUntil: '2027-10-01', stateTampered: true })
  })
  it('writes a copy only when what it holds would change', () => {
    const { c, sinks, svc } = setup()
    const writes: string[] = []
    for (const sk of sinks) {
      const write = sk.write
      sk.write = (t: string): void => {
        writes.push(sk.name)
        write(t)
      }
    }
    const s = svc()
    s.status()
    expect(writes).toEqual(['file', 'database', 'shadow'])
    s.status()
    c.days(0.01) // a quarter of an hour later: nothing to save
    s.status()
    expect(writes).toHaveLength(3)
    c.days(0.5)
    s.status()
    expect(writes).toHaveLength(6) // the latest time seen, kept to the hour
  })
  it('rebuilds a deleted copy from the others', () => {
    const { c, sinks, svc } = setup()
    svc().status()
    sinks[1].text = null
    c.days(5)
    expect(svc().status().daysRemaining).toBe(55)
    expect(sinks[1].text).not.toBeNull()
  })
})

describe('renewal reminders', () => {
  it('fire once a day from 30 days out', () => {
    const { c, svc } = setup()
    const s = svc()
    s.activate(v.key({ serial: 70, issuedOn: '2026-10-02' }))
    c.set('2027-08-31')
    expect(s.takeReminder()).toBeNull()
    c.set('2027-09-02')
    expect(s.takeReminder()).toMatchObject({ daysRemaining: 30, remind: true })
    expect(s.takeReminder()).toBeNull()
    c.set('2027-09-03')
    expect(s.takeReminder()?.daysRemaining).toBe(29)
  })
})
