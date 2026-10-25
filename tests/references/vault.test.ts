import { describe, expect, it } from 'vitest'
import { freshDb } from '../import/helpers'
import { CredentialVault, DEFAULT_KDF } from '../../src/main/references/vault'
import { saveAuthorisation, clientSheet, type Actor } from '../../src/main/references/service'

const partner: Actor = { id: 1, name: 'Partner P', role: 'partner' }
const manager: Actor = { id: 2, name: 'Manager M', role: 'manager' }
const staffA: Actor = { id: 3, name: 'Staff A', role: 'staff' }
const PASS = 'correct horse battery staple'
const FAST = { N: 2 ** 12, r: 8, p: 1 }
const TODAY = '2026-10-05'

function setup(idleMinutes = 15) {
  const db = freshDb()
  db.exec(`INSERT INTO clients (ref, client_name, client_category, status, assigned_to) VALUES
    ('C1', 'Alpha Trading Ltd', 'company', 'Active', 'Staff A'), ('C2', 'Beta Ltd', 'company', 'Active', 'Staff B')`)
  let clock = Date.parse('2026-10-05T09:00:00Z')
  const log: Array<{ action: string; id: string | number; oldValue?: unknown; newValue?: unknown }> = []
  const audit = (action: string, _t: string, id: string | number, oldValue?: unknown, newValue?: unknown): void => {
    log.push({ action, id, oldValue, newValue })
  }
  const vault = new CredentialVault(db, { now: () => clock, idleMinutes, kdf: FAST })
  return { db, log, audit, vault, advance: (ms: number) => (clock += ms) }
}

const secretId = (entry: { secrets: Array<{ id: number; field: string }> }, field: string): number =>
  entry.secrets.find((s) => s.field === field)!.id

describe('credential vault', () => {
  it('is set up once, by a partner, with a long enough passphrase, storing a verifier and never the key', () => {
    const { db, audit, vault } = setup()
    expect(vault.status(partner)).toMatchObject({ setUp: false, unlocked: false, canSetUp: true, canManage: true, governmentSignIn: { allowed: false } })
    expect(vault.status(manager).canSetUp).toBe(false)
    expect(() => vault.setUp(PASS, manager, audit)).toThrow(/Only a partner/)
    expect(() => vault.setUp('short', partner, audit)).toThrow(/at least 12/)
    expect(vault.setUp(PASS, partner, audit)).toMatchObject({ setUp: true, unlocked: true })
    expect(() => vault.setUp(PASS, partner, audit)).toThrow(/already set up/)
    const row = db.prepare('SELECT * FROM vault_keys').get() as Record<string, unknown>
    expect(row).toMatchObject({ version: 1, kdf: 'scrypt', n: FAST.N, r: 8, p: 1, created_by: 'Partner P' })
    expect(Object.keys(row).sort()).toEqual(['created_at', 'created_by', 'kdf', 'n', 'p', 'r', 'salt', 'verifier', 'version'])
  })

  it('keeps several secrets per login, each encrypted on its own, revealed to partners and managers only, audited without values', () => {
    const { db, log, audit, vault } = setup()
    vault.setUp(PASS, partner, audit)
    const entry = vault.save({
      owner: 'client', clientRef: 'C1', platform: 'NEST employer portal', loginId: 'alpha-admin', url: 'https://www.nestpensions.org.uk',
      secrets: [{ field: 'password', value: 'S3cret!pension' }, { field: 'memorable_info', value: 'teal-kettle' }]
    }, manager, audit)
    expect(entry).toMatchObject({ kind: 'other', clientRef: 'C1' })
    expect(entry.secrets.map((s) => s.field)).toEqual(['memorable_info', 'password'])

    const dump = JSON.stringify([db.prepare('SELECT * FROM credential_vault').all(), db.prepare('SELECT * FROM credential_secrets').all()])
    expect(dump).not.toContain('S3cret!pension')
    expect(dump).not.toContain('teal-kettle')

    expect(vault.reveal(secretId(entry, 'password'), {}, manager, audit)).toBe('S3cret!pension')
    expect(vault.reveal(secretId(entry, 'memorable_info'), {}, partner, audit)).toBe('teal-kettle')
    expect(() => vault.reveal(secretId(entry, 'password'), {}, staffA, audit)).toThrow(/Only partners and managers/)
    expect(vault.list({ clientRef: 'C1' }, staffA)[0].secrets.find((s) => s.field === 'password')).toMatchObject({ revealCount: 1, lastRevealedBy: 'Manager M' })
    expect(() => vault.list({ clientRef: 'C2' }, staffA)).toThrow(/assigned to you/)

    // replacing one secret keeps the other
    const again = vault.save({ id: entry.id, owner: 'client', clientRef: 'C1', platform: 'NEST employer portal', secrets: [{ field: 'password', value: 'N3w!' }] }, manager, audit)
    expect(again.secrets).toHaveLength(2)
    expect(vault.reveal(secretId(again, 'password'), {}, manager, audit)).toBe('N3w!')
    vault.removeSecret(secretId(again, 'memorable_info'), manager, audit)
    expect(vault.list({ clientRef: 'C1' }, manager)[0].secrets.map((s) => s.field)).toEqual(['password'])

    expect(JSON.stringify(log)).not.toMatch(/S3cret|teal-kettle|N3w!/)
    expect(log.map((l) => l.action)).toEqual([
      'Vault set up', 'Added stored login', 'Revealed stored secret', 'Revealed stored secret',
      'Updated stored login', 'Revealed stored secret', 'Removed stored secret'
    ])
  })

  it('stores HMRC and GOV.UK sign-in once a partner switches it on, and for a client only with permission on record', () => {
    const { log, audit, vault } = setup()
    vault.setUp(PASS, partner, audit)
    const gateway = { owner: 'client' as const, clientRef: 'C1', platform: 'HMRC Government Gateway', loginId: '112233445566', secrets: [
      { field: 'password' as const, value: 'gg-pass' }, { field: 'recovery_word' as const, value: 'harbour' }, { field: 'backup_codes' as const, value: '1111 2222 3333' }
    ] }
    expect(() => vault.save(gateway, partner, audit)).toThrow(/switched off/)
    expect(() => vault.setGovernmentSignIn(true, manager, audit)).toThrow(/Only a partner/)
    expect(vault.setGovernmentSignIn(true, partner, audit).governmentSignIn).toMatchObject({ allowed: true, changedBy: 'Partner P' })

    expect(() => vault.save(gateway, partner, audit)).toThrow(/permission first/)
    expect(() => vault.recordConsent({ clientRef: 'C1', givenOn: '2026-10-06', method: 'signed_agreement' }, partner, audit, TODAY)).toThrow(/future/)
    const consent = vault.recordConsent({ clientRef: 'C1', givenOn: '2026-10-01', method: 'signed_agreement', evidence: 'Signed authority, Documents › Engagement', scope: 'HMRC Government Gateway' }, manager, audit, TODAY)
    expect(consent).toMatchObject({ clientRef: 'C1', recordedBy: 'Manager M', withdrawnOn: null })
    expect(() => vault.recordConsent({ clientRef: 'C1', givenOn: '2026-10-02', method: 'in_person' }, manager, audit, TODAY)).toThrow(/already on record/)

    const stored = vault.save(gateway, partner, audit)
    expect(stored.kind).toBe('government_sign_in')
    expect(stored.secrets.map((s) => s.field)).toEqual(['backup_codes', 'password', 'recovery_word'])

    // the reveal is not blocked either way; the log says whether the client was present
    expect(vault.reveal(secretId(stored, 'password'), { clientPresent: true }, partner, audit)).toBe('gg-pass')
    expect(vault.reveal(secretId(stored, 'recovery_word'), {}, partner, audit)).toBe('harbour')
    const reveals = log.filter((l) => l.action === 'Revealed stored secret').map((l) => (l.newValue as { client_present: boolean }).client_present)
    expect(reveals).toEqual([true, false])

    // the agent's own sign-in needs the switch only
    const own = vault.save({ owner: 'practice', platform: 'Agent services account', loginId: '665544332211', secrets: [{ field: 'password', value: 'agent-pass' }] }, partner, audit)
    expect(own.kind).toBe('government_sign_in')
    const ownReveal = vault.reveal(secretId(own, 'password'), {}, partner, audit)
    expect(ownReveal).toBe('agent-pass')
    expect((log.at(-1)!.newValue as Record<string, unknown>).client_present).toBeUndefined()
    expect(vault.list({ practice: true }, staffA)).toEqual([])

    // the classification also follows the web address
    expect(vault.save({ owner: 'client', clientRef: 'C1', platform: 'Tax portal', url: 'https://www.tax.service.gov.uk/', loginId: 'x' }, partner, audit).kind).toBe('government_sign_in')
  })

  it('deletes a client’s government sign-ins when permission is withdrawn — even while locked — and keeps the history', () => {
    const { db, audit, vault, advance } = setup()
    vault.setUp(PASS, partner, audit)
    vault.setGovernmentSignIn(true, partner, audit)
    vault.recordConsent({ clientRef: 'C1', givenOn: '2026-09-30', method: 'in_person' }, partner, audit, TODAY)
    vault.save({ owner: 'client', clientRef: 'C1', platform: 'GOV.UK One Login', loginId: 'client@example.com', secrets: [{ field: 'password', value: 'one' }] }, partner, audit)
    vault.save({ owner: 'client', clientRef: 'C1', platform: 'Xero', loginId: 'alpha', secrets: [{ field: 'password', value: 'two' }] }, partner, audit)
    advance(60 * 60_000)
    expect(vault.status(partner).unlocked).toBe(false)

    expect(() => vault.withdrawConsent('C1', staffA, audit, TODAY)).toThrow(/Only partners and managers/)
    expect(vault.withdrawConsent('C1', manager, audit, TODAY)).toEqual({ removedEntries: 1 })
    expect(vault.list({ clientRef: 'C1' }, partner).map((e) => e.platform)).toEqual(['Xero'])
    expect((db.prepare('SELECT COUNT(*) AS n FROM credential_secrets').get() as { n: number }).n).toBe(1)
    expect(vault.activeConsent('C1')).toBeNull()
    expect(vault.consentHistory('C1')[0]).toMatchObject({ withdrawnOn: TODAY, withdrawnBy: 'Manager M' })
    expect(() => vault.withdrawConsent('C1', manager, audit, TODAY)).toThrow(/No permission/)
    // and a fresh permission can be recorded afterwards
    expect(vault.recordConsent({ clientRef: 'C1', givenOn: TODAY, method: 'email' }, manager, audit, TODAY).withdrawnOn).toBeNull()
    expect(vault.consentHistory('C1')).toHaveLength(2)
  })

  it('needs unlocking to store or reveal, locks itself when idle, and pauses after repeated wrong passphrases', () => {
    const { audit, vault, advance, log } = setup(15)
    vault.setUp(PASS, partner, audit)
    const entry = vault.save({ owner: 'practice', platform: 'Payroll bureau portal', loginId: 'firm', secrets: [{ field: 'password', value: 'abc' }] }, partner, audit)
    const pw = secretId(entry, 'password')
    advance(16 * 60_000)
    expect(vault.status(partner).unlocked).toBe(false)
    expect(() => vault.reveal(pw, {}, partner, audit)).toThrow(/locked/)
    expect(() => vault.save({ owner: 'practice', platform: 'Other', secrets: [{ field: 'pin', value: '1234' }] }, partner, audit)).toThrow(/locked/)
    expect(vault.save({ id: entry.id, owner: 'practice', platform: 'Payroll bureau portal', loginId: 'firm-2' }, partner, audit).loginId).toBe('firm-2')

    expect(() => vault.unlock(PASS, staffA, audit)).toThrow(/Only partners and managers/)
    for (let i = 0; i < 5; i++) expect(() => vault.unlock('wrong passphrase!', manager, audit)).toThrow(/isn’t right/)
    expect(() => vault.unlock(PASS, manager, audit)).toThrow(/Try again in 30 seconds/)
    advance(31_000)
    expect(vault.unlock(PASS, manager, audit).unlocked).toBe(true)
    expect(vault.reveal(pw, {}, manager, audit)).toBe('abc')
    expect(log.filter((l) => l.action === 'Vault unlock failed')).toHaveLength(5)

    advance(14 * 60_000)
    vault.reveal(pw, {}, manager, audit)
    advance(14 * 60_000)
    expect(vault.status(manager).unlocked).toBe(true)
    vault.lock()
    expect(vault.status(manager).unlocked).toBe(false)
  })

  it('detects a ciphertext moved to another secret, and keeps secrets readable after a client rename', () => {
    const { db, audit, vault } = setup()
    vault.setUp(PASS, partner, audit)
    const a = vault.save({ owner: 'client', clientRef: 'C1', platform: 'Xero', loginId: 'a', secrets: [{ field: 'password', value: 'alpha-secret' }] }, partner, audit)
    const b = vault.save({ owner: 'client', clientRef: 'C1', platform: 'Dext', loginId: 'b', secrets: [{ field: 'password', value: 'beta-secret' }] }, partner, audit)
    db.exec("UPDATE clients SET ref = 'C1-NEW' WHERE ref = 'C1'")
    expect(vault.reveal(secretId(a, 'password'), {}, partner, audit)).toBe('alpha-secret')
    db.prepare(`UPDATE credential_secrets SET secret_ct = (SELECT secret_ct FROM credential_secrets WHERE id = ?),
      secret_iv = (SELECT secret_iv FROM credential_secrets WHERE id = ?), secret_tag = (SELECT secret_tag FROM credential_secrets WHERE id = ?) WHERE id = ?`)
      .run(secretId(a, 'password'), secretId(a, 'password'), secretId(a, 'password'), secretId(b, 'password'))
    expect(() => vault.reveal(secretId(b, 'password'), {}, partner, audit)).toThrow(/changed or damaged/)
  })

  it('stores the postal authorisation code encrypted, for staff on their own clients while the vault is open', () => {
    const { db, log, audit, vault } = setup()
    vault.setUp(PASS, partner, audit)
    const auth = saveAuthorisation(db, { clientRef: 'C1', service: 'corporation_tax', method: 'online_code', status: 'code_posted', requestedOn: '2026-09-28', expiresOn: '2026-10-28' }, staffA, audit, TODAY)
    expect(auth.hasCode).toBe(false)
    expect(vault.setAuthorisationCode(auth.id, ' AB12CD ', staffA, audit)).toEqual({ hasCode: true })
    expect(JSON.stringify(db.prepare('SELECT * FROM agent_authorisations').all())).not.toContain('AB12CD')
    expect(vault.revealAuthorisationCode(auth.id, staffA, audit)).toBe('AB12CD')
    expect(clientSheet(db, 'C1', staffA).authorisations[0].hasCode).toBe(true)
    // later status changes keep the code
    saveAuthorisation(db, { clientRef: 'C1', service: 'corporation_tax', method: 'online_code', status: 'active' }, staffA, audit, TODAY)
    expect(vault.revealAuthorisationCode(auth.id, partner, audit)).toBe('AB12CD')
    const other = saveAuthorisation(db, { clientRef: 'C2', service: 'vat', method: 'asa_request', status: 'requested' }, partner, audit, TODAY)
    expect(() => vault.setAuthorisationCode(other.id, 'ZZ99', staffA, audit)).toThrow(/assigned to you/)
    expect(vault.setAuthorisationCode(auth.id, null, staffA, audit)).toEqual({ hasCode: false })
    expect(() => vault.revealAuthorisationCode(auth.id, staffA, audit)).toThrow(/No code/)
    vault.lock()
    expect(() => vault.setAuthorisationCode(auth.id, 'AB12CD', staffA, audit)).toThrow(/locked/)
    expect(JSON.stringify(log)).not.toContain('AB12CD')
  })

  it('records one permission for several clients at once (partner only), and re-checks stored logins against the current rule', () => {
    const { db, log, audit, vault } = setup()
    vault.setUp(PASS, partner, audit)
    vault.recordConsent({ clientRef: 'C2', givenOn: '2026-09-01', method: 'in_person' }, partner, audit, TODAY)
    const details = { givenOn: '2026-10-01', method: 'signed_agreement' as const, evidence: 'Engagement pack', scope: 'HMRC online services' }
    expect(() => vault.recordConsents(['C1', 'C2'], details, manager, audit, TODAY)).toThrow(/Only a partner/)
    expect(() => vault.recordConsents([], details, partner, audit, TODAY)).toThrow(/Choose the clients/)
    expect(() => vault.recordConsents(['C1', 'NOPE'], details, partner, audit, TODAY)).toThrow(/no longer exists/)
    expect(vault.activeConsent('C1')).toBeNull() // the failed batch recorded nothing
    expect(vault.recordConsents(['C1', 'C2', 'C1'], details, partner, audit, TODAY)).toEqual({ recorded: 1, alreadyOnRecord: 1 })
    expect(vault.activeConsent('C1')).toMatchObject({ givenOn: '2026-10-01', evidence: 'Engagement pack', recordedBy: 'Partner P' })
    expect(vault.activeConsent('C2')?.givenOn).toBe('2026-09-01')
    expect(log.filter((l) => l.action === 'Recorded permission for several clients')).toHaveLength(1)

    // a login saved under an older rule is moved to government sign-in, and only that one
    db.prepare("INSERT INTO credential_vault (owner, client_ref, kind, platform, login_id) VALUES ('client', 'C1', 'other', 'VAT online (legacy)', '1')").run()
    db.prepare("INSERT INTO credential_vault (owner, client_ref, kind, platform, login_id) VALUES ('client', 'C1', 'other', 'Xero', '2')").run()
    expect(vault.reclassifyAll(audit)).toBe(1)
    expect(vault.reclassifyAll(audit)).toBe(0)
    expect((db.prepare("SELECT kind FROM credential_vault WHERE platform = 'VAT online (legacy)'").get() as { kind: string }).kind).toBe('government_sign_in')
    expect(log.filter((l) => l.action === 'Reclassified stored login')).toHaveLength(1)
  })

  it('uses the full-strength key derivation by default', () => {
    const db = freshDb()
    const vault = new CredentialVault(db)
    vault.setUp(PASS, partner, () => {})
    expect(db.prepare('SELECT n, r, p FROM vault_keys').get()).toEqual({ n: DEFAULT_KDF.N, r: DEFAULT_KDF.r, p: DEFAULT_KDF.p })
  })
})
