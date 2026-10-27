/**
 * Loading the master workbook's passwords: each row gets one outcome, the
 * switch and each client's permission are waited for, exactly the preview
 * is loaded, and no password is ever shown or logged. Made-up rows shaped
 * like the Credentials sheet; the import domain reads the real one.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { WorkbookLoginRow } from '@shared/contracts/references'
import { loadWorkbookLogins, previewWorkbookLogins, type WorkbookLoginSource } from '@main/references/workbook'
import { peekSecretForTest } from '@main/references/vault'
import { PASSPHRASE, manager, partner, practice, staff, type Practice } from './helpers'

const row = (credId: string, clientId: number | null, clientRef: string, platform: string, loginId: string | null, password: string | null, notes: string | null = null): WorkbookLoginRow => ({
  credId,
  clientId,
  clientRef,
  platform,
  loginId,
  password,
  lastVerified: '2025-03-01',
  notes
})

describe('loading the workbook’s passwords', () => {
  let p: Practice
  let a: number
  let b: number
  let c: number
  let source: WorkbookLoginSource
  beforeEach(async () => {
    p = practice()
    a = await p.client('Client A', { assignedToId: staff.id }, 'individual')
    b = await p.client('Client B', { assignedToId: manager.id })
    c = await p.client('Client C', { assignedToId: manager.id })
    await p.setUpVault()
    source = {
      sha256: 'f'.repeat(64),
      rows: [
        row('CR-1', a, 'A', 'HMRC Self Assessment online', '111111111111', 'pw-one!'),
        row('CR-2', b, 'WB-B', 'VAT online', '222222222222', 'pw-one!'), // the same password as CR-1: normal, not flagged
        row('CR-3', c, 'C', 'Xero', 'c@example.com', 'pw-three!', 'Shared with the bookkeeper'),
        row('CR-4', null, 'WB-ZZ', 'PAYE online (legacy)', '444444444444', 'pw-four!'),
        row('CR-5', a, 'A', 'HMRC Self Assessment online', '111111111111', 'pw-five!'),
        row('CR-6', a, 'A', 'VAT online', '666666666666', null),
        row('CR-7', c, 'C', 'PAYE online (legacy)', null, 'pw-seven!'),
        row('CR-8', c, 'C', 'VAT online', '888888888888', '888888888888')
      ]
    }
  })

  it('plans each row, waits for the switch and permission, loads exactly the preview, and never exposes a password', async () => {
    const outcomes = (preview: ReturnType<typeof previewWorkbookLogins>): Record<string, string> => Object.fromEntries(preview.rows.map((r) => [r.credId, r.outcome]))
    const off = previewWorkbookLogins(p.db, partner, source, p.now())
    expect(outcomes(off)).toEqual({ 'CR-1': 'switch_off', 'CR-2': 'switch_off', 'CR-3': 'load', 'CR-4': 'unknown_client', 'CR-5': 'duplicate', 'CR-6': 'switch_off', 'CR-7': 'switch_off', 'CR-8': 'switch_off' })
    // Flags, not errors: a password with no user ID (CR-7), a user ID with no password (CR-6).
    expect(off.flagged).toEqual({ no_user_id: 1, no_password: 1 })
    expect(Object.fromEntries(off.rows.filter((r) => r.flags.length).map((r) => [r.credId, r.flags]))).toEqual({ 'CR-6': ['no_password'], 'CR-7': ['no_user_id'] })
    expect(off).toMatchObject({ rowsRead: 8, passwordRows: 7, switchOn: false })

    await p.switchOn()
    const waiting = previewWorkbookLogins(p.db, partner, source, p.now())
    expect(waiting.counts).toEqual({ load: 1, stored: 0, needs_permission: 5, switch_off: 0, unknown_client: 1, duplicate: 1 })
    expect(waiting.clientsNeedingPermission.map((w) => [w.name, w.logins])).toEqual([
      ['Client A', 2],
      ['Client B', 1],
      ['Client C', 2]
    ])
    expect(waiting.rows.find((r) => r.credId === 'CR-2')).toMatchObject({ client: { name: 'Client B' }, kind: 'government_sign_in' })

    // Permission in one step for the clients waiting on it.
    expect(await p.ok('partner', 'vault.recordConsents', { clientIds: waiting.clientsNeedingPermission.map((w) => w.id), givenOn: '2026-10-01', method: 'signed_agreement' })).toEqual({ recorded: 3, alreadyOnRecord: 0 })
    const ready = previewWorkbookLogins(p.db, partner, source, p.now())
    expect(ready.counts.load).toBe(6)
    expect(ready.fingerprint).not.toBe(waiting.fingerprint)

    // No password reaches the preview, except one that is literally a user ID the preview shows anyway.
    const shownIds = new Set(ready.rows.map((r) => r.loginId))
    const previewJson = JSON.stringify(ready)
    for (const r of source.rows.filter((x) => x.password !== null && !shownIds.has(x.password))) expect(previewJson).not.toContain(r.password)

    expect(() => loadWorkbookLogins(p.db, staff, source, ready.fingerprint, p.now())).toThrow('Only a manager or a partner')
    await p.ok('partner', 'vault.lock', undefined)
    expect(() => loadWorkbookLogins(p.db, manager, source, ready.fingerprint, p.now())).toThrow('The vault is locked')
    expect(p.db.prepare('SELECT count(*) AS n FROM credential_vault').get()).toEqual({ n: 0 })
    await p.ok('manager', 'vault.unlock', { passphrase: PASSPHRASE })
    expect(() => loadWorkbookLogins(p.db, manager, source, waiting.fingerprint, p.now())).toThrow('Something changed since the preview')

    expect(loadWorkbookLogins(p.db, manager, source, ready.fingerprint, p.now())).toMatchObject({ loaded: 6, withPassword: 5 })
    const stored = p.db
      .prepare('SELECT v.id, v.client_id, v.platform, v.login_id, v.kind, v.notes, s.id AS secret_id FROM credential_vault v LEFT JOIN credential_secrets s ON s.credential_id = v.id ORDER BY v.id')
      .all() as Array<{ id: number; client_id: number; platform: string; login_id: string | null; kind: string; notes: string; secret_id: number | null }>
    expect(stored.map((s) => [s.client_id, s.platform, s.login_id, s.kind])).toEqual([
      [a, 'HMRC Self Assessment online', '111111111111', 'government_sign_in'],
      [b, 'VAT online', '222222222222', 'government_sign_in'],
      [c, 'Xero', 'c@example.com', 'other'],
      [a, 'VAT online', '666666666666', 'government_sign_in'],
      [c, 'PAYE online (legacy)', null, 'government_sign_in'],
      [c, 'VAT online', '888888888888', 'government_sign_in']
    ])
    expect(stored[2].notes).toBe('Loaded from the master workbook (CR-3).\nLast verified there on 2025-03-01.\nShared with the bookkeeper')
    expect(stored.filter((s) => s.secret_id !== null).map((s) => peekSecretForTest(p.db, s.secret_id!, p.now()))).toEqual(['pw-one!', 'pw-one!', 'pw-three!', 'pw-seven!', '888888888888'])
    // The user ID with no password came in as a login without a secret, flagged in the vault.
    const idOnly = (await p.ok('manager', 'references.forClient', { clientId: a })).logins.find((e) => e.loginId === '666666666666')
    expect(idOnly).toMatchObject({ platform: 'VAT online', kind: 'government_sign_in', secrets: [], flags: ['no_password'] })
    const logJson = p.auditText()
    for (const r of source.rows.filter((x) => x.password !== null && !shownIds.has(x.password))) expect(logJson).not.toContain(r.password)
    expect(p.audit('vault.loadWorkbook')).toHaveLength(1)

    // A second run finds them already stored and has nothing to load; a password arriving later joins the login held without one.
    const again = previewWorkbookLogins(p.db, manager, source, p.now())
    expect(again.counts).toEqual({ load: 0, stored: 6, needs_permission: 0, switch_off: 0, unknown_client: 1, duplicate: 1 })
    expect(() => loadWorkbookLogins(p.db, manager, source, again.fingerprint, p.now())).toThrow('There is nothing to load.')
    const later: WorkbookLoginSource = { sha256: 'e'.repeat(64), rows: [row('CR-6', a, 'A', 'VAT online', '666666666666', 'pw-six!')] }
    const laterPreview = previewWorkbookLogins(p.db, manager, later, p.now())
    expect(laterPreview.counts.load).toBe(1)
    expect(loadWorkbookLogins(p.db, manager, later, laterPreview.fingerprint, p.now())).toMatchObject({ loaded: 1, withPassword: 1 })
    const joined = (await p.ok('manager', 'references.forClient', { clientId: a })).logins.find((e) => e.loginId === '666666666666')!
    expect(joined.flags).toEqual([])
    expect(peekSecretForTest(p.db, joined.secrets[0].id, p.now())).toBe('pw-six!')
    expect(p.db.prepare('SELECT count(*) AS n FROM credential_vault').get()).toEqual({ n: 6 })
  })
})
