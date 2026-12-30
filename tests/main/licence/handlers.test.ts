/**
 * The licence channels through the real registry: who may do what (and that
 * People's role words say the same), the
 * read-only gate refusing every write channel centrally (and letting
 * licence entry through, which is how read-only ends), the pinned list of
 * what stays open while read-only and 01_PRD.md §6.3's table read beside
 * it (OD-6 (b)), the audit entries,
 * the event that makes every screen re-read, the wizard's step, the Paste
 * key button, the person-link check and the title bar's licence holder.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ROLE_DESCRIPTIONS } from '@shared/domain/auth'
import { CHANNELS, type Channel } from '@shared/ipc/contract'
import type { Role } from '@shared/domain/roles'
import { personLinks, resetPersonLinkChecks } from '@main/auth/person-links'
import { createSession } from '@main/auth/service'
import { bindSession } from '@main/ipc/context'
import { clearHandlers, handle } from '@main/ipc/registry'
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

/**
 * Every channel flagged allowWhenReadOnly, by the row of 01_PRD.md §6.3's
 * table that names it (OD-6 (b): the policy lists exactly what stays open;
 * GAP-11). A flag added or taken away fails here until this list and that
 * table follow it; the same task changes the src/shared/contracts/licence.ts
 * header, and tools/licence-generator/README.md and docs/ADMIN-GUIDE.md §5,
 * which put it in the firm's words.
 */
const OPEN_WHEN_READ_ONLY: ReadonlyArray<{ row: string; channels: readonly Channel[] }> = [
  {
    row: 'Sign-in, sign-out, invitations, password changes, setup',
    channels: [
      'auth.signIn',
      'auth.completePasswordChange',
      'auth.signOut',
      'auth.activity',
      'auth.reauth',
      'auth.acceptInvite',
      'account.changePassword',
      'account.setIdle',
      'account.beginSecondFactor',
      'account.confirmSecondFactor',
      'account.turnOffSecondFactor',
      'setup.saveFirm',
      'setup.createFirstPartner',
      'setup.progress',
      'setup.finish',
      'data.chooseNetworkFolder'
    ]
  },
  {
    row: 'People management',
    channels: [
      'people.invite',
      'people.renewInvite',
      'people.cancelInvite',
      'people.update',
      'people.setRole',
      'people.setAccess',
      'people.unlock',
      'people.resetPassword',
      'people.remove',
      'people.setIdlePolicy',
      'people.turnOffSecondFactor'
    ]
  },
  { row: 'Firm details', channels: ['firm.update'] },
  {
    row: 'Backups and restore, recovery sheet, the start-up unlock window',
    channels: [
      'backup.create',
      'backup.test',
      'backup.delete',
      'backup.saveSettings',
      'backup.chooseFolder',
      'backup.restore',
      'backup.restoreFile',
      'backup.restoreClientFolders',
      'backup.cancelRestore',
      'backup.restartToRestore',
      'recovery.savePdf',
      'recovery.print',
      'unlock.submit',
      'unlock.quit'
    ]
  },
  { row: 'Licence entry and trial', channels: ['licence.activate', 'licence.chooseTrial'] },
  {
    row: 'Appearance, notifications and notification settings',
    channels: ['appearance.set', 'notifications.refresh', 'notifications.markRead', 'notifications.markDone', 'notifications.reopen', 'notifications.saveSettings']
  },
  {
    row: 'Exports and prints',
    channels: ['audit.exportCsv', 'risk.exportCsv', 'reports.exportPdf', 'invoices.print', 'invoices.savePdf', 'import.saveReport', 'hmrcApiLog.export']
  },
  {
    row: 'Reveals; vault unlock, passphrase change, permission withdrawal',
    channels: ['clients.reveal', 'aml.reveal', 'vault.reveal', 'references.revealAuthorisationCode', 'vault.unlock', 'vault.changePassphrase', 'vault.withdrawConsent']
  },
  { row: 'What the import held back: showing one held value, discarding held rows', channels: ['import.revealHeld', 'import.discardHeld'] },
  { row: 'HMRC: disconnecting', channels: ['hmrcConnection.disconnect'] },
  { row: 'Error reports from the window’s page', channels: ['system.reportRendererError'] },
  { row: 'Client folders: scanning them', channels: ['files.scanNow'] }
]

const ROOT = resolve(__dirname, '../../..')
/** A channel (`area.name`) or a channel family (`area.*`), as the policy table writes them in code spans. */
const CHANNEL_NAME = /^[a-z][a-zA-Z0-9]*\.(?:\*|[a-z][a-zA-Z0-9]*)$/

/** 01_PRD.md §6.3's table, row by row: the channels and families each column names in code spans. */
function policyRows(): Array<{ open: string[]; refused: string[] }> {
  const doc = readFileSync(join(ROOT, 'docs/01_PRD.md'), 'utf8')
  const start = doc.indexOf('\n### 6.3 ')
  const end = doc.indexOf('\n### ', start + 1)
  if (start < 0 || end < 0) throw new Error('01_PRD.md has no §6.3 to read the read-only policy from.')
  const names = (cell = ''): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((span) => CHANNEL_NAME.test(span))
  return doc
    .slice(start, end)
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((row) => {
      const [, open, refused] = row.split('|')
      return { open: names(open), refused: names(refused) }
    })
}

/** The write channels a name in the policy stands for: the channel itself, or every write of its area. */
function writesNamed(name: string): Channel[] {
  return name.endsWith('.*') ? writeChannels.filter((c) => c.startsWith(name.slice(0, -1))) : writeChannels.filter((c) => c === name)
}

const sorted = (channels: readonly string[]): string[] => [...channels].sort()

describe('what stays open while read-only (OD-6 (b); 01_PRD.md §6.3)', () => {
  const pinned = OPEN_WHEN_READ_ONLY.flatMap((r) => r.channels)
  const change = 'change 01_PRD.md §6.3, this list and the licence.ts header together (OD-6 (b))'

  it('is the pinned list: every channel flagged allowWhenReadOnly, and no other', () => {
    expect(new Set(pinned).size, 'a channel is pinned twice').toBe(pinned.length)
    const flagged = (Object.keys(CHANNELS) as Channel[]).filter((c) => CHANNELS[c].allowWhenReadOnly)
    expect(sorted(flagged), `the flags and the pinned list differ: ${change}`).toEqual(sorted(pinned))
  })

  it('is what 01_PRD.md §6.3 lists as still allowed, row by row', () => {
    const rows = policyRows()
    expect(rows.length, 'the table’s rows and the pinned list’s rows differ').toBe(OPEN_WHEN_READ_ONLY.length)
    rows.forEach((row, i) => {
      const { row: words, channels } = OPEN_WHEN_READ_ONLY[i]
      for (const name of row.open) expect(writesNamed(name), `§6.3 names ${name}, which is no write channel`).not.toEqual([])
      expect(sorted(row.open.flatMap(writesNamed)), `§6.3's row “${words}”: ${change}`).toEqual(sorted(channels))
    })
  })

  it('leaves refused what 01_PRD.md §6.3 lists as refused', () => {
    const named = policyRows().flatMap((r) => r.refused)
    // Email, Companies House, the assistant, billing numbering, practice identifiers, the vault's set-up and the import.
    expect(named.length).toBeGreaterThanOrEqual(7)
    for (const name of named) {
      const writes = writesNamed(name)
      expect(writes, `§6.3 names ${name} as refused, which is no write channel`).not.toEqual([])
      expect(writes.filter((c) => CHANNELS[c].allowWhenReadOnly), `§6.3 names ${name} as refused, but it is flagged allowWhenReadOnly`).toEqual([])
    }
  })

  it('is what the gate lets past after the trial, and every other write is refused', async () => {
    const { ipc, clock: c, signIn } = practice()
    c.days(61)
    signIn('partner')
    expect(isReadOnly()).toBe(true)
    // A stand-in behind every write, so only the gate decides and nothing real runs (a restart, a sign-out).
    clearHandlers()
    for (const channel of writeChannels) handle(channel, () => ({ reached: true }) as never)
    const open = new Set<string>(pinned)
    for (const channel of writeChannels) {
      const r = await ipc.call(channel, {} as never)
      expect(r.ok ? 'reached' : r.error.code, channel).toBe(open.has(channel) ? 'reached' : 'read_only')
    }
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
