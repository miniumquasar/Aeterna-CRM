import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { VAULT_IDLE_MINUTES } from '@shared/domain/reference-types'
import { setBackupPlatform } from '@main/backup/platform'
import { personLinks } from '@main/auth'
import { peekSecretForTest } from '@main/references/vault'
import { TEST_PASSWORD } from '../../helpers/db'
import { createTestIpc } from '../../helpers/ipc'
import { PASSPHRASE, fakePlatform, manager, partner, practice, staff, type Practice } from './helpers'

afterEach(() => setBackupPlatform(null))

describe('the vault', () => {
  let p: Practice
  let alder: number
  let ann: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    ann = await p.client('Ann Alder', { assignedToId: manager.id }, 'individual')
  })

  it('starts not set up, with storing government sign-ins off, and a partner sets the passphrase', async () => {
    const fresh = await p.ok('partner', 'vault.status', undefined)
    expect(fresh).toMatchObject({ setUp: false, unlocked: false, keyVersion: 0, governmentSignIn: { allowed: false }, sheet: { availableUntil: null, last: null, outOfDate: false }, counts: { logins: 0, clientsWithPermission: 0, toFollowUp: 0 }, can: { manage: true, setUp: true, administer: true } })
    expect((await p.ok('staff', 'vault.status', undefined)).can).toEqual({ manage: false, setUp: false, administer: false })
    expect((await p.refused('manager', 'vault.setUp', { passphrase: PASSPHRASE, confirm: PASSPHRASE })).code).toBe('forbidden')
    expect((await p.refused('partner', 'vault.setUp', { passphrase: 'too short', confirm: 'too short' })).message).toContain('at least 12 characters')
    expect((await p.refused('partner', 'vault.setUp', { passphrase: PASSPHRASE, confirm: 'something else entirely' })).field).toBe('confirm')
    const set = await p.ok('partner', 'vault.setUp', { passphrase: PASSPHRASE, confirm: PASSPHRASE })
    expect(set).toMatchObject({ setUp: true, unlocked: true, keyVersion: 1, locksAt: '2026-10-27T10:15:00.000Z', can: { setUp: false } })
    expect(set.sheet.availableUntil).toBe('2026-10-27T10:30:00.000Z')
    expect((await p.refused('partner', 'vault.setUp', { passphrase: PASSPHRASE, confirm: PASSPHRASE })).code).toBe('conflict')
    expect(p.ipc.events.filter((e) => e.event === 'vault.changed')).toEqual([{ event: 'vault.changed', payload: { unlocked: true } }])
    // Only the verifier is stored: never the passphrase or the key.
    const row = p.db.prepare('SELECT * FROM vault_keys').get() as Record<string, unknown>
    expect(JSON.stringify(row)).not.toContain('horse')
    expect(p.auditText()).not.toContain('horse')
    expect(p.audit('vault.setUp')[0].summary).toBe('Set up the vault with its first passphrase')
    // The wizard's probe.
    expect((await p.ok('partner', 'setup.status', undefined)).steps.find((s) => s.id === 'vault')?.state).toBe('done')
  })

  it('unlocks for managers and partners, pauses after five wrong passphrases, and locks itself after 15 idle minutes', async () => {
    await p.setUpVault()
    await p.ok('partner', 'vault.lock', undefined)
    expect((await p.ok('partner', 'vault.status', undefined)).unlocked).toBe(false)
    expect((await p.refused('staff', 'vault.unlock', { passphrase: PASSPHRASE })).code).toBe('forbidden')
    for (let i = 0; i < 5; i++) expect((await p.refused('manager', 'vault.unlock', { passphrase: 'not it at all' })).message).toBe('That passphrase isn’t right.')
    expect((await p.refused('manager', 'vault.unlock', { passphrase: PASSPHRASE })).message).toMatch(/^Too many wrong passphrases\. Try again in 30 seconds\.$/)
    expect((await p.ok('manager', 'vault.status', undefined)).pausedUntil).toBe('2026-10-27T10:00:30.000Z')
    expect(p.audit('vault.unlockFailed')).toHaveLength(5)
    p.advance(31_000)
    const open = await p.ok('manager', 'vault.unlock', { passphrase: PASSPHRASE })
    expect(open.unlocked).toBe(true)
    expect(open.locksAt).toBe('2026-10-27T10:15:31.000Z')
    // Idle: the key is wiped and the lock recorded as the app's own doing.
    p.advance(16 * 60_000)
    expect((await p.ok('manager', 'vault.status', undefined)).unlocked).toBe(false)
    expect(p.audit('vault.lock').at(-1)).toMatchObject({ actor_name: 'AETERNA CRM', summary: 'The vault locked itself after 15 minutes without use' })
    expect((await p.refused('manager', 'vault.unlock', { passphrase: '' })).field).toBe('passphrase')
  })

  it('keeps the vault open while the first-run wizard is open, and locks it after the idle time once setup.finish resumes the lock', async () => {
    const idle = VAULT_IDLE_MINUTES * 60_000
    const idleSummary = `The vault locked itself after ${VAULT_IDLE_MINUTES} minutes without use`
    // The partner stays signed in through a long import (the window reports activity); nothing touches the vault.
    const wait = async (ms: number): Promise<void> => {
      p.advance(ms)
      await p.ok('partner', 'auth.activity', undefined)
    }
    await p.setUpVault()
    // A key already past its idle time is not kept by the wizard opening.
    await wait(idle + 60_000)
    expect((await p.ok('partner', 'setup.status', undefined)).complete).toBe(false)
    expect((await p.ok('partner', 'vault.status', undefined)).unlocked).toBe(false)
    expect(p.audit('vault.lock').map((a) => a.summary)).toEqual([idleSummary])

    // Unlocked while the wizard is open: no lock after more than VAULT_IDLE_MINUTES, and the lock time keeps moving.
    await p.ok('partner', 'vault.unlock', { passphrase: PASSPHRASE })
    for (let i = 0; i < 4; i++) await wait(10 * 60_000)
    expect(await p.ok('partner', 'vault.status', undefined)).toMatchObject({ unlocked: true, locksAt: new Date(p.now().getTime() + idle).toISOString() })
    expect((await p.ok('partner', 'setup.progress', { at: 'import' })).complete).toBe(false)
    await wait(idle + 60_000)
    expect((await p.ok('partner', 'vault.status', undefined)).unlocked).toBe(true)
    expect(p.audit('vault.lock')).toHaveLength(1)

    // setup.finish resumes the lock, with the idle time counted from then.
    await p.ok('partner', 'setup.finish', undefined)
    const resumedAt = p.now().getTime()
    expect((await p.ok('partner', 'setup.status', undefined)).complete).toBe(true)
    await wait(idle - 60_000)
    expect(await p.ok('partner', 'vault.status', undefined)).toMatchObject({ unlocked: true, locksAt: new Date(resumedAt + idle).toISOString() })
    await wait(2 * 60_000)
    expect((await p.ok('partner', 'vault.status', undefined)).unlocked).toBe(false)
    expect(p.audit('vault.lock').map((a) => a.summary)).toEqual([idleSummary, idleSummary])
  })

  it('stores a client’s government sign-in only with the switch on and the client’s permission on record', async () => {
    await p.setUpVault()
    const gateway = { owner: 'client' as const, clientId: ann, platform: 'HMRC Government Gateway', loginId: '112233445566', secrets: [{ field: 'password' as const, value: 'anns-gateway-password' }] }
    expect((await p.refused('manager', 'vault.saveLogin', { values: gateway })).message).toContain('switched off for this practice')
    expect((await p.refused('manager', 'vault.setGovernmentSignIn', { allowed: true })).code).toBe('forbidden')
    await p.switchOn()
    expect((await p.ok('partner', 'vault.status', undefined)).governmentSignIn).toMatchObject({ allowed: true, changedBy: 'Pat Partner' })
    expect((await p.refused('manager', 'vault.saveLogin', { values: gateway })).message).toMatch(/^Record the client’s permission first/)
    // A login that isn't a government sign-in needs neither.
    const xero = await p.ok('manager', 'vault.saveLogin', { values: { owner: 'client', clientId: ann, platform: 'Xero', loginId: 'ann@alder.example', url: 'https://login.xero.com', secrets: [{ field: 'password', value: 'xero-secret' }] } })
    expect(xero).toMatchObject({ kind: 'other', kindLabel: 'Other login', platform: 'Xero', flags: [], secrets: [expect.objectContaining({ field: 'password', fieldLabel: 'Password', revealCount: 0, current: true })] })
    // A login to follow up: no user ID, or no password stored. The same password elsewhere is never flagged.
    const bare = await p.ok('manager', 'vault.saveLogin', { values: { owner: 'client', clientId: ann, platform: 'NEST', secrets: [{ field: 'pin', value: '4321' }] } })
    expect(bare.flags).toEqual(['no_user_id', 'no_password'])
    // Permission: managers and partners record it, dated, with how it was given.
    expect((await p.refused('staff', 'vault.recordConsent', { clientId: alder, givenOn: '2026-10-20', method: 'signed_agreement' })).code).toBe('forbidden')
    expect((await p.refused('manager', 'vault.recordConsent', { clientId: ann, givenOn: '2026-10-28', method: 'signed_agreement' })).field).toBe('givenOn')
    const consent = await p.ok('manager', 'vault.recordConsent', { clientId: ann, givenOn: '2026-10-20', method: 'signed_agreement', evidence: 'Permissions file, 2026' })
    expect(consent).toMatchObject({ clientId: ann, givenOn: '2026-10-20', methodLabel: 'Signed agreement', recordedBy: { name: 'Morgan Manager' }, active: true })
    expect((await p.refused('manager', 'vault.recordConsent', { clientId: ann, givenOn: '2026-10-21', method: 'email' })).code).toBe('conflict')
    const stored = await p.ok('manager', 'vault.saveLogin', { values: { ...gateway, secrets: [...gateway.secrets, { field: 'recovery_word', value: 'apple banana cherry' }, { field: 'backup_codes', value: '1111 2222 3333' }] } })
    expect(stored.kind).toBe('government_sign_in')
    expect(stored.secrets.map((s) => s.field)).toEqual(['backup_codes', 'password', 'recovery_word'])
    // The secrets are sealed; the audit log never holds them.
    const secrets = p.db.prepare('SELECT secret_enc FROM credential_secrets').all() as Array<{ secret_enc: string }>
    expect(secrets.every((s) => s.secret_enc.startsWith('vault1:'))).toBe(true)
    expect(p.auditText()).not.toMatch(/anns-gateway-password|xero-secret|banana|2222/)
    expect(p.audit('vault.saveLogin')[2].after).toMatchObject({ platform: 'HMRC Government Gateway', kind: 'government_sign_in', fields: ['password', 'recovery_word', 'backup_codes'] })
    const sheet = await p.ok('manager', 'references.forClient', { clientId: ann })
    expect(sheet.logins.map((l) => l.platform)).toEqual(['HMRC Government Gateway', 'NEST', 'Xero'])
    expect(sheet.consent.active?.id).toBe(consent.id)
    expect((await p.ok('partner', 'vault.status', undefined)).counts).toEqual({ logins: 3, clientsWithPermission: 1, toFollowUp: 1 })
    // The practice's own agent sign-in needs the switch, not a client's permission.
    const own = await p.ok('partner', 'vault.saveLogin', { values: { owner: 'practice', platform: 'Agent services account', loginId: 'practice@example.co.uk', secrets: [{ field: 'password', value: 'asa-shared' }] } })
    expect(own).toMatchObject({ owner: 'practice', clientId: null, kind: 'government_sign_in' })
    expect((await p.ok('manager', 'practice.overview', undefined)).logins.map((l) => l.platform)).toEqual(['Agent services account'])
    expect((await p.ok('staff', 'practice.overview', undefined)).logins).toEqual([])
    expect((await p.refused('manager', 'vault.saveLogin', { values: { owner: 'client', clientId: ann, platform: 'Dext', url: 'http://dext.example' } })).field).toBe('url')
    expect((await p.refused('staff', 'vault.saveLogin', { values: { owner: 'client', clientId: alder, platform: 'Dext' } })).code).toBe('forbidden')
  })

  it('shows a secret only to managers and partners while unlocked, recording each look with whether the client was present', async () => {
    await p.setUpVault()
    await p.switchOn()
    await p.ok('manager', 'vault.recordConsent', { clientId: ann, givenOn: '2026-10-20', method: 'in_person' })
    const gateway = await p.ok('manager', 'vault.saveLogin', { values: { owner: 'client', clientId: ann, platform: 'Government Gateway', loginId: '112233445566', secrets: [{ field: 'password', value: 'anns-gateway-password' }] } })
    const secretId = gateway.secrets[0].id
    expect((await p.refused('staff', 'vault.reveal', { secretId })).code).toBe('forbidden')
    const shown = await p.ok('manager', 'vault.reveal', { secretId, clientPresent: true })
    expect(shown).toEqual({ value: 'anns-gateway-password', field: 'password', fieldLabel: 'Password', clientPresent: true })
    const again = await p.ok('partner', 'vault.reveal', { secretId })
    expect(again.clientPresent).toBe(false)
    expect(p.audit('vault.reveal').map((a) => [a.actor_name, a.summary, (a.after as { client_present: boolean }).client_present])).toEqual([
      ['Morgan Manager', 'Looked at the password stored for Government Gateway with the client present', true],
      ['Pat Partner', 'Looked at the password stored for Government Gateway without the client present', false]
    ])
    expect(p.auditText()).not.toContain('anns-gateway-password')
    const after = await p.ok('manager', 'references.forClient', { clientId: ann })
    expect(after.logins[0].secrets[0]).toMatchObject({ revealCount: 2, lastRevealedBy: 'Pat Partner', lastRevealedAt: '2026-10-27T10:00:00.000Z' })
    // Locked: nothing opens, and what is held is still listed.
    await p.ok('manager', 'vault.lock', undefined)
    expect((await p.refused('manager', 'vault.reveal', { secretId })).code).toBe('locked')
    expect((await p.ok('manager', 'references.forClient', { clientId: ann })).logins[0].secrets).toHaveLength(1)
    // A ciphertext changed outside the app fails to open, and that is recorded.
    await p.ok('manager', 'vault.unlock', { passphrase: PASSPHRASE })
    p.db.prepare("UPDATE credential_secrets SET secret_enc = 'vault1:' || substr(secret_enc, 8, 20) || 'AAAA' || substr(secret_enc, 32) WHERE id = ?").run(secretId)
    expect((await p.refused('manager', 'vault.reveal', { secretId })).message).toContain('changed or damaged')
    expect(p.audit('vault.revealFailed')).toHaveLength(1)
    // Re-entering it replaces the damaged copy; removing a secret or a login is recorded without the value.
    await p.ok('manager', 'vault.saveLogin', { id: gateway.id, values: { secrets: [{ field: 'password', value: 'a new password' }] } })
    expect(peekSecretForTest(p.db, secretId, p.now())).toBe('a new password')
    await p.ok('manager', 'vault.removeSecret', { id: secretId })
    expect((await p.ok('manager', 'references.forClient', { clientId: ann })).logins[0].secrets).toEqual([])
    await p.ok('manager', 'vault.removeLogin', { id: gateway.id })
    expect((await p.ok('manager', 'references.forClient', { clientId: ann })).logins).toEqual([])
    expect(p.auditText()).not.toContain('a new password')
  })

  it('still unlocks and shows stored logins and posted codes once the licence has lapsed, recording each look', async () => {
    await p.setUpVault()
    const xero = await p.ok('manager', 'vault.saveLogin', { values: { owner: 'client', clientId: ann, platform: 'Xero', loginId: 'ann', secrets: [{ field: 'password', value: 'xero-secret' }] } })
    const auth = (await p.ok('manager', 'references.saveAuthorisation', { values: { clientId: ann, service: 'self_assessment', method: 'online_code', status: 'code_posted', codePostedOn: '2026-10-20' } })).authorisation
    await p.ok('manager', 'references.setAuthorisationCode', { id: auth.id, code: 'AB12CD' })
    await p.ok('manager', 'vault.lock', undefined)

    // Read-only: everything can still be viewed, the vault's sealed values included.
    const ro = createTestIpc(p.db, { readOnly: true, now: () => p.now() })
    ro.signInAs('manager')
    expect((await ro.ok('vault.unlock', { passphrase: PASSPHRASE })).unlocked).toBe(true)
    expect((await ro.ok('vault.reveal', { secretId: xero.secrets[0].id })).value).toBe('xero-secret')
    // A posted code is shown to a manager who has just entered their password again (OD-7), read-only or not.
    await ro.ok('auth.reauth', { password: TEST_PASSWORD })
    expect((await ro.ok('references.revealAuthorisationCode', { id: auth.id })).code).toBe('AB12CD')
    expect(p.audit('vault.unlock')).toHaveLength(1)
    expect(p.audit('vault.reveal')).toHaveLength(1)
    expect(p.audit('references.revealAuthorisationCode')).toHaveLength(1)
    // Staff are still refused, and storing anything new is still read-only.
    ro.signInAs('staff')
    expect(await ro.call('vault.reveal', { secretId: xero.secrets[0].id })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    ro.signInAs('manager')
    expect(await ro.call('vault.saveLogin', { id: xero.id, values: { secrets: [{ field: 'password', value: 'changed' }] } })).toMatchObject({ ok: false, error: { code: 'read_only' } })
    expect(await ro.call('references.setAuthorisationCode', { id: auth.id, code: 'ZZ99ZZ' })).toMatchObject({ ok: false, error: { code: 'read_only' } })
  })

  it('withdraws a client’s permission and deletes their government sign-ins at once, locked or read-only', async () => {
    await p.setUpVault()
    await p.switchOn()
    await p.ok('manager', 'vault.recordConsent', { clientId: ann, givenOn: '2026-10-20', method: 'engagement_letter' })
    // Permission in one step for several clients: a partner only; those with one already are left alone.
    expect((await p.refused('manager', 'vault.recordConsents', { clientIds: [alder], givenOn: '2026-10-20', method: 'signed_agreement' })).code).toBe('forbidden')
    expect((await p.refused('partner', 'vault.recordConsents', { clientIds: [], givenOn: '2026-10-20', method: 'signed_agreement' })).message).toBe('Choose the clients first.')
    expect((await p.refused('partner', 'vault.recordConsents', { clientIds: [alder, 999], givenOn: '2026-10-20', method: 'signed_agreement' })).code).toBe('not_found')
    expect((await p.ok('manager', 'references.forClient', { clientId: alder })).consent.active).toBeNull()
    expect(await p.ok('partner', 'vault.recordConsents', { clientIds: [alder, ann, alder], givenOn: '2026-10-20', method: 'signed_agreement', evidence: 'Engagement pack' })).toEqual({ recorded: 1, alreadyOnRecord: 1 })
    expect((await p.ok('manager', 'references.forClient', { clientId: alder })).consent.active).toMatchObject({ evidence: 'Engagement pack', recordedBy: { name: 'Pat Partner' } })
    expect(p.audit('vault.recordConsents')).toHaveLength(1)
    await p.ok('manager', 'vault.saveLogin', { values: { owner: 'client', clientId: ann, platform: 'GOV.UK One Login', loginId: 'ann@alder.example', secrets: [{ field: 'password', value: 'one-login-secret' }] } })
    await p.ok('manager', 'vault.saveLogin', { values: { owner: 'client', clientId: ann, platform: 'Xero', loginId: 'ann', secrets: [{ field: 'password', value: 'xero-secret' }] } })
    await p.ok('manager', 'vault.lock', undefined)
    // The permission record blocks the client's deletion, and names the person who recorded it.
    const check = await p.ok('partner', 'clients.deleteCheck', { id: ann })
    expect(check.blockers.map((b) => b.label)).toContain('1 record of permission to hold a government sign-in')
    expect(personLinks(p.db, manager.id).map((l) => l.label)).toContain('1 client permission record they signed')

    // The same database, now read-only: everything else is refused, the withdrawal goes through.
    const ro = createTestIpc(p.db, { readOnly: true, now: () => p.now() })
    ro.signInAs('manager')
    expect((await ro.call('vault.recordConsent', { clientId: alder, givenOn: '2026-10-20', method: 'email' })).ok).toBe(false)
    const withdrawn = await ro.ok('vault.withdrawConsent', { clientId: ann })
    expect(withdrawn).toMatchObject({ removedLogins: 1, consent: { active: false, withdrawnOn: '2026-10-27', withdrawnBy: { name: 'Morgan Manager' } } })
    const sheet = await p.ok('manager', 'references.forClient', { clientId: ann })
    expect(sheet.logins.map((l) => l.platform)).toEqual(['Xero'])
    expect(sheet.consent.active).toBeNull()
    expect(sheet.consent.history).toHaveLength(1)
    expect(p.audit('vault.withdrawConsent')[0].summary).toBe('Withdrew Ann Alder’s permission and deleted 1 stored government sign-in')
    expect((await p.refused('manager', 'vault.withdrawConsent', { clientId: ann })).code).toBe('not_found')
    // A new permission can be recorded afterwards.
    await p.ok('manager', 'vault.recordConsent', { clientId: ann, givenOn: '2026-10-27', method: 'signed_agreement' })
    expect((await p.ok('manager', 'references.forClient', { clientId: ann })).consent.history).toHaveLength(2)
  })

  it('prints the passphrase sheet once, just after the passphrase is chosen, with the password confirmed', async () => {
    const sheetPath = join(mkdtempSync(join(tmpdir(), 'vault-sheet-')), 'sheet.pdf')
    const platform = fakePlatform({ savePath: sheetPath })
    await p.setUpVault()
    expect((await p.refused('partner', 'vault.printSheet', undefined)).field).toBe('reauth')
    await p.reauth('partner')
    expect((await p.refused('manager', 'vault.printSheet', undefined)).code).toBe('forbidden')
    const printed = await p.ok('partner', 'vault.printSheet', undefined)
    expect(printed.done).toBe(true)
    expect(platform.printed).toHaveLength(1)
    expect(platform.printed[0]).toContain('corr</span><span>ect␣')
    expect(platform.printed[0]).toContain('Test Practice LLP')
    expect(printed.status.sheet).toMatchObject({ availableUntil: null, last: { by: 'Pat Partner', method: 'print', keyVersion: 1 }, outOfDate: false })
    // Once: the passphrase is gone from memory. Printing again means typing it, checked first so a slip never reaches paper.
    expect((await p.refused('partner', 'vault.printSheet', undefined)).field).toBe('passphrase')
    expect((await p.refused('partner', 'vault.printSheet', { passphrase: 'not the passphrase' })).message).toBe('That passphrase isn’t right.')
    expect(p.audit('vault.passphraseCheckFailed')).toHaveLength(1)
    expect((await p.ok('partner', 'vault.printSheet', { passphrase: PASSPHRASE })).done).toBe(true)
    expect(platform.printed).toHaveLength(2)
    expect(p.auditText()).not.toContain('horse')
    // After a change, the new passphrase can be saved as a PDF (once), and the old sheet is out of date until then.
    await p.ok('partner', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: 'a brand new passphrase', confirm: 'a brand new passphrase' })
    expect((await p.ok('partner', 'vault.status', undefined)).sheet).toMatchObject({ outOfDate: true, availableUntil: '2026-10-27T10:30:00.000Z' })
    const saved = await p.ok('partner', 'vault.saveSheetPdf', undefined)
    expect(saved.done).toBe(true)
    expect(existsSync(sheetPath)).toBe(true)
    expect(readFileSync(sheetPath, 'utf8')).toBe('%PDF-1.4 fake')
    expect(platform.rendered[0]).toContain('a␣br</span><span>and␣</span><span>new␣')
    expect(saved.status.sheet).toMatchObject({ outOfDate: false, last: { method: 'pdf', keyVersion: 2 } })
  })

  it('cancels quietly when the print or save dialog is dismissed, keeping the one chance', async () => {
    fakePlatform({ printOk: false })
    await p.setUpVault()
    await p.reauth('partner')
    expect((await p.ok('partner', 'vault.printSheet', undefined)).done).toBe(false)
    expect((await p.ok('partner', 'vault.saveSheetPdf', undefined)).done).toBe(false)
    expect((await p.ok('partner', 'vault.status', undefined)).sheet.availableUntil).not.toBeNull()
    // The chance passes after 30 minutes.
    p.advance(31 * 60_000)
    expect((await p.ok('partner', 'vault.status', undefined)).sheet.availableUntil).toBeNull()
  })

  it('keeps the practice partner-only on the switch and the passphrase', async () => {
    await p.setUpVault()
    await p.reauth('manager')
    expect((await p.refused('manager', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: 'another long passphrase', confirm: 'another long passphrase' })).code).toBe('forbidden')
    expect((await p.refused('manager', 'vault.setGovernmentSignIn', { allowed: false })).code).toBe('forbidden')
    expect(partner.role).toBe('partner')
  })
})
