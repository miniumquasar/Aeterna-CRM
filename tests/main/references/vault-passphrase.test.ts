/**
 * Changing the vault passphrase: every stored secret and posted
 * authorisation code is opened with the current passphrase and sealed again
 * under the new one, in one transaction with the new key settings —
 * everything moves or nothing does, and the old passphrase stops working at
 * once. Made-up logins only.
 */
import { createHmac, scryptSync } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { changePassphrase, peekSecretForTest, unlockVault, vaultUnlocked } from '@main/references/vault'
import { OTHER_PASSPHRASE, PASSPHRASE, manager, partner, practice, type Practice } from './helpers'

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
    await p.reauth('manager')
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

  it('derives the keys off the main thread, with the stored settings and key unchanged', async () => {
    await p.ok('partner', 'vault.lock', undefined)
    // The call returns while scrypt is still running on the thread pool.
    const unlocking = unlockVault(p.db, manager, { passphrase: PASSPHRASE }, p.now())
    expect(unlocking).toBeInstanceOf(Promise)
    expect(vaultUnlocked(p.db, p.now())).toBe(false)
    expect((await unlocking).unlocked).toBe(true)

    const changing = changePassphrase(p.db, partner, { current: PASSPHRASE, passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE }, p.now())
    expect(changing).toBeInstanceOf(Promise)
    expect(p.db.prepare('SELECT version FROM vault_keys').all()).toEqual([{ version: 1 }])
    expect((await changing).resealed).toBe(4)

    // The same scrypt settings and the same key as the synchronous derivation.
    const row = p.db.prepare('SELECT kdf, salt, n, r, p, verifier FROM vault_keys').get() as { kdf: string; salt: string; n: number; r: number; p: number; verifier: string }
    expect(row).toMatchObject({ kdf: 'scrypt', n: 2 ** 12, r: 8, p: 1 })
    expect(Buffer.from(row.salt, 'base64')).toHaveLength(16)
    const key = scryptSync(OTHER_PASSPHRASE.normalize('NFKC'), Buffer.from(row.salt, 'base64'), 32, { N: row.n, r: row.r, p: row.p })
    expect(createHmac('sha256', key).update('aeterna-vault-verifier-v1').digest('base64')).toBe(row.verifier)
    expect(peekSecretForTest(p.db, secret(xero, 'password'), p.now())).toBe('xero-secret')
  })

  it('lets only one of two changes made at once through, and seals nothing twice', async () => {
    const third = 'a third passphrase, quite long'
    const results = await Promise.allSettled([
      changePassphrase(p.db, partner, { current: PASSPHRASE, passphrase: OTHER_PASSPHRASE, confirm: OTHER_PASSPHRASE }, p.now()),
      changePassphrase(p.db, partner, { current: PASSPHRASE, passphrase: third, confirm: third }, p.now())
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect((refused.reason as Error).message).toBe('The vault passphrase was changed while this was being checked. Try again with the new passphrase.')
    expect(p.db.prepare('SELECT version FROM vault_keys').all()).toEqual([{ version: 2 }])
    expect(p.db.prepare('SELECT DISTINCT key_version FROM credential_secrets').all()).toEqual([{ key_version: 2 }])
    const winner = results[0].status === 'fulfilled' ? OTHER_PASSPHRASE : third
    await p.ok('partner', 'vault.lock', undefined)
    expect((await p.ok('manager', 'vault.unlock', { passphrase: winner })).unlocked).toBe(true)
    expect(peekSecretForTest(p.db, secret(dext, 'password'), p.now())).toBe('dext-secret')
    await p.reauth('manager')
    expect((await p.ok('manager', 'references.revealAuthorisationCode', { id: auth.id })).code).toBe('AB12CD')
  })
})
