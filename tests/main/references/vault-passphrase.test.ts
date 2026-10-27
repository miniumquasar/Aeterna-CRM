/**
 * Changing the vault passphrase: every stored secret and posted
 * authorisation code is opened with the current passphrase and sealed again
 * under the new one, in one transaction with the new key settings —
 * everything moves or nothing does, and the old passphrase stops working at
 * once. Made-up logins only.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { peekSecretForTest } from '@main/references/vault'
import { OTHER_PASSPHRASE, PASSPHRASE, manager, practice, type Practice } from './helpers'

describe('changing the vault passphrase', () => {
  let p: Practice
  let xero: { id: number; secrets: Array<{ id: number; field: string }> }
  let dext: { id: number; secrets: Array<{ id: number; field: string }> }
  let auth: { id: number }
  const secret = (entry: typeof xero, field: string): number => entry.secrets.find((s) => s.field === field)!.id
  beforeEach(async () => {
    p = practice()
    const alder = await p.client('Alder Bakeries Ltd', { assignedToId: manager.id })
    await p.setUpVault()
    await p.reauth('partner')
    xero = await p.ok('partner', 'vault.saveLogin', { values: { owner: 'client', clientId: alder, platform: 'Xero', loginId: 'alder', secrets: [{ field: 'password', value: 'xero-secret' }, { field: 'pin', value: '4321' }] } })
    dext = await p.ok('partner', 'vault.saveLogin', { values: { owner: 'practice', platform: 'Dext', loginId: 'firm', secrets: [{ field: 'password', value: 'dext-secret' }] } })
    auth = (await p.ok('partner', 'references.saveAuthorisation', { values: { clientId: alder, service: 'corporation_tax', method: 'online_code', status: 'code_posted', codePostedOn: '2026-10-05' } })).authorisation
    await p.ok('partner', 'references.setAuthorisationCode', { id: auth.id, code: 'AB12CD' })
  })

  it('seals every secret and code again under the new passphrase, and the old one stops working', async () => {
    await p.ok('partner', 'vault.lock', undefined)
    const result = await p.ok('partner', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE })
    expect(result).toMatchObject({ resealed: 4, status: { setUp: true, unlocked: true, keyVersion: 2 } })
    // Still open, under the new key: no need to unlock again.
    expect((await p.ok('partner', 'vault.reveal', { secretId: secret(xero, 'password') })).value).toBe('xero-secret')

    await p.ok('partner', 'vault.lock', undefined)
    expect((await p.refused('partner', 'vault.unlock', { passphrase: PASSPHRASE })).message).toBe('That passphrase isn’t right.')
    expect((await p.ok('manager', 'vault.unlock', { passphrase: OTHER_PASSPHRASE })).unlocked).toBe(true)
    expect((await p.ok('manager', 'vault.reveal', { secretId: secret(xero, 'pin') })).value).toBe('4321')
    expect((await p.ok('manager', 'vault.reveal', { secretId: secret(dext, 'password') })).value).toBe('dext-secret')
    expect((await p.ok('manager', 'references.revealAuthorisationCode', { id: auth.id })).code).toBe('AB12CD')

    // The old passphrase's settings go: nothing is sealed under them any more.
    expect(p.db.prepare('SELECT version FROM vault_keys ORDER BY version').all()).toEqual([{ version: 2 }])
    expect(p.db.prepare('SELECT DISTINCT key_version FROM credential_secrets').all()).toEqual([{ key_version: 2 }])
    expect(p.db.prepare('SELECT code_key_version FROM agent_authorisations WHERE code_enc IS NOT NULL').all()).toEqual([{ code_key_version: 2 }])
    expect(p.db.pragma('foreign_key_check')).toEqual([])
    expect(p.audit('vault.changePassphrase')).toEqual([expect.objectContaining({ summary: 'Changed the vault passphrase and sealed 4 stored items again', before: { version: 1 }, after: { version: 2, resealed: 4 } })])
    expect(p.auditText()).not.toMatch(/xero-secret|dext-secret|4321|AB12CD|horse|lantern/)

    // And again: each change is one more version.
    await p.reauth('partner')
    await p.ok('partner', 'vault.changePassphrase', { current: OTHER_PASSPHRASE, passphrase: 'a third passphrase, quite long', confirm: 'a third passphrase, quite long' })
    expect(p.db.prepare('SELECT version FROM vault_keys').all()).toEqual([{ version: 3 }])
    expect((await p.ok('partner', 'vault.reveal', { secretId: secret(dext, 'password') })).value).toBe('dext-secret')
  })

  it('is for a partner, with the current passphrase confirmed and a new one long enough and different', async () => {
    await p.reauth('manager')
    expect((await p.refused('manager', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE })).code).toBe('forbidden')
    await p.reauth('partner')
    expect((await p.refused('partner', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: 'too short', confirm: 'too short' })).field).toBe('passphrase')
    expect((await p.refused('partner', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: PASSPHRASE, confirm: PASSPHRASE })).message).toBe('Choose a passphrase different from the current one.')
    expect((await p.refused('partner', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: OTHER_PASSPHRASE, confirm: 'not the same' })).field).toBe('confirm')
    expect((await p.refused('partner', 'vault.changePassphrase', { current: 'not the passphrase', passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE })).message).toBe('That passphrase isn’t right.')
    expect(p.audit('vault.changePassphraseFailed')).toHaveLength(1)
    // Wrong passphrases here count towards the pause, as when unlocking.
    for (let i = 0; i < 4; i++) expect((await p.refused('partner', 'vault.changePassphrase', { current: 'still not it', passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE })).message).toBe('That passphrase isn’t right.')
    expect((await p.refused('partner', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE })).message).toMatch(/Too many wrong passphrases/)
    p.advance(31_000)
    expect((await p.ok('partner', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE })).resealed).toBe(4)
  })

  it('changes nothing when a stored item can’t be opened, and names it', async () => {
    // A ciphertext moved onto another secret no longer opens there.
    p.db.prepare('UPDATE credential_secrets SET secret_enc = (SELECT secret_enc FROM credential_secrets WHERE id = ?) WHERE id = ?').run(secret(xero, 'password'), secret(dext, 'password'))
    const snapshot = (): string => JSON.stringify([p.db.prepare('SELECT * FROM vault_keys').all(), p.db.prepare('SELECT * FROM credential_secrets ORDER BY id').all(), p.db.prepare('SELECT * FROM agent_authorisations').all()])
    const before = snapshot()
    expect((await p.refused('partner', 'vault.changePassphrase', { current: PASSPHRASE, passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE })).message).toBe(
      'Nothing was changed: one stored item can’t be opened with the current passphrase (the password for Dext). Remove or re-enter it, then change the passphrase.'
    )
    expect(snapshot()).toBe(before)
    await p.ok('partner', 'vault.lock', undefined)
    expect((await p.ok('partner', 'vault.unlock', { passphrase: PASSPHRASE })).unlocked).toBe(true)
    expect(peekSecretForTest(p.db, secret(xero, 'password'), p.now())).toBe('xero-secret')
  })
})
