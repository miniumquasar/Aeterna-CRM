/**
 * The licence channels through the real registry: who may do what (and that
 * People's role words say the same), the
 * read-only gate refusing every write channel centrally (and letting
 * licence entry through, which is how read-only ends), the audit entries,
 * the event that makes every screen re-read, the wizard's step, the Paste
 * key button, the person-link check and the title bar's licence holder.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { ROLE_DESCRIPTIONS } from '@shared/contracts/auth'
import { CHANNELS, type Channel } from '@shared/ipc/contract'
import type { Role } from '@shared/domain/roles'
import { personLinks, resetPersonLinkChecks } from '@main/auth/person-links'
import { createSession } from '@main/auth/service'
import { bindSession } from '@main/ipc/context'
import { clearSetupProbes } from '@main/auth/setup-state'
import { isReadOnly } from '@main/licence/gate'
import { setClipboardReader, setLicenceService } from '@main/licence/runtime'
import { createTestDb, actorFor } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { clock, makeService, vendor, type Clock, type Vendor } from './helpers'

afterEach(() => {
  setLicenceService(null)
  setClipboardReader(null)
  resetPersonLinkChecks()
  clearSetupProbes()
})

interface Kit {
  ipc: TestIpc
  db: ReturnType<typeof createTestDb>['db']
  clock: Clock
  v: Vendor
  /** Signs in on the test's clock (moving it weeks on ends a session, as idle sign-out does). */
  signIn(role: Role): void
}

/** A practice with the licence service running (as after start-up step 5) and the registry asking the real gate. */
function practice(date = '2026-10-02'): Kit {
  const v = vendor()
  const { db } = createTestDb()
  const c = clock(date)
  setLicenceService(makeService({ db, trusted: { 0: v.publicKey }, clock: c }).service)
  const ipc = createTestIpc(db, { now: c })
  ipc.deps.isReadOnly = isReadOnly
  return { ipc, db, clock: c, v, signIn: (role) => bindSession(ipc.senderId, createSession(db, actorFor(role).id, c.now)) }
}

const writeChannels = (Object.keys(CHANNELS) as Channel[]).filter((c) => CHANNELS[c].kind === 'write')

describe('the licence’s status', () => {
  it('is open before anyone signs in (sign-in and setup show it)', async () => {
    const { ipc } = practice()
    expect(await ipc.ok('licence.status', undefined)).toMatchObject({ state: 'trial', readOnly: false, daysRemaining: 60, configured: true, development: false })
  })

  it('says so plainly when the licence check hasn’t started', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    expect(await ipc.call('licence.status', undefined)).toMatchObject({ ok: false, error: { code: 'unavailable' } })
  })
})

describe('keys', () => {
  it('are seen by everyone; partners and managers check and enter them', async () => {
    const { ipc, v, signIn } = practice()
    signIn('staff')
    expect(await ipc.ok('licence.keys', undefined)).toMatchObject({ keys: [], canEnterKeys: false, machineCode: expect.stringMatching(/^.{5}-.{5}-.{4}$/) })
    const key = v.key({ serial: 1 })
    expect(await ipc.call('licence.check', { key })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(await ipc.call('licence.activate', { key })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    signIn('manager')
    expect((await ipc.ok('licence.keys', undefined)).canEnterKeys).toBe(true)
    expect(await ipc.ok('licence.check', { key })).toMatchObject({ firm: 'Made Up Accountants Ltd', firmNameDiffers: true, firmOnRecord: 'Test Practice LLP' })
  })

  it('are entered with an audit entry, and every screen is told to re-read', async () => {
    const { ipc, v, db, signIn } = practice()
    signIn('partner')
    const before = ipc.auditCount()
    const done = await ipc.ok('licence.activate', { key: v.key({ serial: 1 }) })
    expect(done).toMatchObject({ added: '12 months', newValidUntil: '2027-10-01', status: { state: 'licensed' } })
    expect(ipc.auditCount()).toBe(before + 1)
    expect(ipc.events).toContainEqual({ event: 'licence.changed', payload: { readOnly: false } })
    expect((await ipc.ok('licence.keys', undefined)).keys).toMatchObject([{ serial: '000001', standing: 'current', enteredBy: 'Pat Partner' }])
    expect(await ipc.ok('system.info', undefined)).toMatchObject({ licenceHolder: 'Made Up Accountants Ltd' })
    expect(db.prepare('SELECT entered_by_name FROM licence_keys').get()).toEqual({ entered_by_name: 'Pat Partner' })
  })

  it('are refused with a sentence for the key box', async () => {
    const { ipc, v, signIn } = practice()
    signIn('partner')
    expect(await ipc.call('licence.check', { key: '  ' })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'key', message: 'Paste the licence key from Bitopi’s email.' } })
    expect(await ipc.call('licence.check', { key: 'x'.repeat(20_001) })).toMatchObject({ ok: false, error: { field: 'key' } })
    expect(await ipc.call('licence.check', { key: vendor().key({ serial: 1 }) })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'key', message: expect.stringContaining('wasn’t issued by Bitopi') } })
    await ipc.ok('licence.activate', { key: v.key({ serial: 2 }) })
    expect(await ipc.call('licence.activate', { key: v.key({ serial: 2, firm: 'Other Ltd' }) })).toMatchObject({ ok: false, error: { code: 'conflict' } })
  })
})

describe('who enters keys (OD-5 (a))', () => {
  /** How each way of entering a key answers one role, on a fresh trial: 'served', or the refusal's code. */
  async function answers(role: Role): Promise<Record<string, unknown>> {
    const { ipc, v, signIn } = practice()
    signIn(role)
    setClipboardReader(() => 'a shopping list')
    const outcome = (r: { ok: boolean; error?: { code: string } }): string => (r.ok ? 'served' : (r.error?.code ?? 'refused'))
    const key = v.key({ serial: 1 })
    return {
      canEnterKeys: (await ipc.ok('licence.keys', undefined)).canEnterKeys,
      chooseTrial: outcome(await ipc.call('licence.chooseTrial', undefined)),
      clipboardKey: outcome(await ipc.call('licence.clipboardKey', undefined)),
      check: outcome(await ipc.call('licence.check', { key })),
      activate: outcome(await ipc.call('licence.activate', { key }))
    }
  }

  it('is partners and managers, every way a key is entered, and the role words say the same', async () => {
    expect(await answers('staff')).toEqual({ canEnterKeys: false, chooseTrial: 'forbidden', clipboardKey: 'forbidden', check: 'forbidden', activate: 'forbidden' })
    for (const role of ['manager', 'partner'] as const) {
      expect(await answers(role), role).toEqual({ canEnterKeys: true, chooseTrial: 'served', clipboardKey: 'served', check: 'served', activate: 'served' })
    }
    // People's dialogs show these: a manager's enters keys and uses the vault; a partner's claims neither as theirs alone.
    expect(ROLE_DESCRIPTIONS.manager).toContain('enters licence keys and uses the vault')
    expect(ROLE_DESCRIPTIONS.partner).not.toMatch(/licence/i)
    expect(ROLE_DESCRIPTIONS.partner).toContain('setting up the vault')
    expect(ROLE_DESCRIPTIONS.staff).not.toMatch(/licence|vault/i)
  })
})

describe('read-only', () => {
  const refusedWhenReadOnly = writeChannels.filter((ch) => !CHANNELS[ch].allowWhenReadOnly)

  // Runs once a domain with ordinary writes (clients, deadlines…) is in the build.
  it.runIf(refusedWhenReadOnly.length > 0)('refuses every write channel in one place, unless the channel is allowed when read-only', async () => {
    const { ipc, clock: c, signIn } = practice()
    signIn('partner')
    c.days(61) // the trial has ended
    signIn('partner')
    expect(isReadOnly()).toBe(true)
    const refused = writeChannels.filter((ch) => !CHANNELS[ch].allowWhenReadOnly)
    expect(refused.length).toBeGreaterThan(0)
    for (const channel of refused) {
      const r = await ipc.call(channel, {} as never)
      expect(r, channel).toMatchObject({ ok: false, error: { code: 'read_only' } })
      if (!r.ok) expect(r.error.message).toContain('enter a licence key in Settings → Licence')
    }
  })

  it('still lets a key be entered, which ends it at once', async () => {
    const { ipc, clock: c, v, signIn } = practice()
    c.days(61)
    signIn('manager')
    expect((await ipc.ok('licence.status', undefined)).readOnly).toBe(true)
    const done = await ipc.ok('licence.activate', { key: v.key({ serial: 1, issuedOn: '2026-12-02' }) })
    expect(done.status).toMatchObject({ state: 'licensed', readOnly: false })
    expect(ipc.events.at(-1)).toEqual({ event: 'licence.changed', payload: { readOnly: false } })
    expect(isReadOnly()).toBe(false)
  })

  it('answers the trial choice with why, not with read-only', async () => {
    const { ipc, clock: c, signIn } = practice()
    c.days(61)
    signIn('partner')
    expect(await ipc.call('licence.chooseTrial', undefined)).toMatchObject({ ok: false, error: { code: 'conflict', message: expect.stringContaining('ended on 30 Nov 2026') } })
  })
})

describe('the setup wizard’s step', () => {
  it('is done once someone chooses the trial, or enters a key', async () => {
    const { ipc, signIn } = practice()
    signIn('partner')
    const state = async (): Promise<string | undefined> => (await ipc.ok('setup.status', undefined)).steps.find((s) => s.id === 'licence')?.state
    expect(await state()).toBe('todo')
    expect(await ipc.ok('licence.chooseTrial', undefined)).toMatchObject({ state: 'trial', trialChosenAt: expect.any(String) })
    expect(await state()).toBe('done')
    signIn('staff')
    expect(await ipc.call('licence.chooseTrial', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })
})

describe('the Paste key button', () => {
  it('finds the key in what was copied (a whole email, say) and sends nothing else', async () => {
    const { ipc, v, signIn } = practice()
    signIn('manager')
    expect(await ipc.call('licence.clipboardKey', undefined)).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    const key = v.key({ serial: 3 })
    setClipboardReader(() => `Dear Pat,\n\nYour key is below.\n\n${key}\n--- end ---\nBitopi`)
    expect(await ipc.ok('licence.clipboardKey', undefined)).toEqual({ key })
    setClipboardReader(() => 'a shopping list')
    expect(await ipc.ok('licence.clipboardKey', undefined)).toEqual({ key: null })
    signIn('staff')
    expect(await ipc.call('licence.clipboardKey', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })
})

describe('people who entered a key', () => {
  it('can’t be removed while the key history names them (their access is turned off instead)', async () => {
    const { ipc, v, db, signIn } = practice()
    signIn('manager')
    await ipc.ok('licence.activate', { key: v.key({ serial: 1 }) })
    expect(personLinks(db, actorFor('manager').id)).toContainEqual({ label: '1 licence key they entered', count: 1 })
    expect(personLinks(db, actorFor('staff').id)).toEqual([])
  })
})
