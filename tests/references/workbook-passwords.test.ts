import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { freshDb } from '../import/helpers'
import { CredentialVault } from '../../src/main/references/vault'
import { commitPasswordLoad, planPasswordLoad, readWorkbookCredentials } from '../../src/main/references/workbook-passwords'
import { commitPreviewed, describeFile, previewImport } from '../../src/main/import/pipeline'
import type { Actor } from '../../src/main/references/service'

const partner: Actor = { id: 1, name: 'Partner P', role: 'partner' }
const manager: Actor = { id: 2, name: 'Manager M', role: 'manager' }
const staff: Actor = { id: 3, name: 'Staff A', role: 'staff' }
const PASS = 'correct horse battery staple'
const FAST = { N: 2 ** 12, r: 8, p: 1 }
const TODAY = '2026-10-05'
const HEADERS = ['CRED_ID', 'CLIENT_ID', 'CLIENT_NAME', 'SYSTEM', 'USER_ID', 'PASSWORD', 'AUTH_CODE', 'LAST_VERIFIED', 'SOURCE', 'NOTES']

/** A made-up workbook shaped like the master workbook's Credentials sheet (banner row first). */
async function workbook(rows: Array<Array<string | null>>): Promise<string> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Credentials')
  ws.addRow(['SECURITY WARNING — this sheet holds passwords'])
  ws.addRow(HEADERS)
  for (const r of rows) ws.addRow(r)
  const path = join(mkdtempSync(join(tmpdir(), 'creds-')), 'master.xlsx')
  writeFileSync(path, Buffer.from(await wb.xlsx.writeBuffer()))
  return path
}

const row = (id: string, client: string, system: string, user: string | null, password: string | null, notes: string | null = null): Array<string | null> =>
  [id, client, 'Made-up name', system, user, password, null, '2025-03-01', 'test', notes]

function setup() {
  const db = freshDb()
  db.exec(`INSERT INTO clients (ref, client_name, client_category, status, assigned_to) VALUES
    ('A', 'Client A', 'individual', 'Active', 'Staff A'), ('B-NEW', 'Client B', 'company', 'Active', 'Staff B'), ('C', 'Client C', 'company', 'Active', 'Staff B')`)
  // B was imported as WB-B and renamed since: the importer's mapping still finds it
  const b = db.prepare("SELECT id FROM clients WHERE ref = 'B-NEW'").get() as { id: number }
  db.prepare("INSERT INTO external_ids (source_system, entity_table, external_key, entity_id) VALUES ('dynamic-master-workbook', 'clients', 'WB-B', ?)").run(b.id)
  const log: Array<{ action: string; newValue?: unknown }> = []
  const audit = (action: string, _t: string, _id: string | number, _o?: unknown, newValue?: unknown): void => {
    log.push({ action, newValue })
  }
  const vault = new CredentialVault(db, { kdf: FAST })
  vault.setUp(PASS, partner, audit)
  return { db, log, audit, vault }
}

describe('loading the workbook passwords', () => {
  it('plans each row, waits for the switch and permission, loads exactly the preview, and never exposes a password', async () => {
    const { db, log, audit, vault } = setup()
    const path = await workbook([
      row('CR-1', 'A', 'HMRC Self Assessment online', '111111111111', 'pw-one!'),
      row('CR-2', 'WB-B', 'VAT online', '222222222222', 'pw-one!'), // the same password as CR-1: normal, not flagged
      row('CR-3', 'C', 'Xero', 'c@example.com', 'pw-three!', 'Shared with the bookkeeper'),
      row('CR-4', 'WB-ZZ', 'PAYE online (legacy)', '444444444444', 'pw-four!'),
      row('CR-5', 'A', 'HMRC Self Assessment online', '111111111111', 'pw-five!'),
      row('CR-6', 'A', 'VAT online', '666666666666', null),
      row('CR-7', 'C', 'PAYE online (legacy)', null, 'pw-seven!'),
      row('CR-8', 'C', 'VAT online', '888888888888', '888888888888')
    ])
    const source = await readWorkbookCredentials(path)
    expect(source.credentials.map((c) => c.credId)).toEqual(['CR-1', 'CR-2', 'CR-3', 'CR-4', 'CR-5', 'CR-6', 'CR-7', 'CR-8'])

    const outcomes = (p: ReturnType<typeof planPasswordLoad>) => Object.fromEntries(p.preview.rows.map((r) => [r.credId, r.outcome]))
    const off = planPasswordLoad(db, vault, source)
    expect(outcomes(off)).toEqual({ 'CR-1': 'switch_off', 'CR-2': 'switch_off', 'CR-3': 'load', 'CR-4': 'unknown_client', 'CR-5': 'duplicate', 'CR-6': 'switch_off', 'CR-7': 'switch_off', 'CR-8': 'switch_off' })
    // flags, not errors: a password with no user ID (CR-7), a user ID with no password (CR-6)
    expect(off.preview.flagged).toEqual({ no_user_id: 1, no_password: 1 })
    expect(Object.fromEntries(off.preview.rows.filter((r) => r.flags.length).map((r) => [r.credId, r.flags]))).toEqual({ 'CR-6': ['no_password'], 'CR-7': ['no_user_id'] })
    expect(off.preview.rowsRead).toBe(8)
    expect(off.preview.passwordRows).toBe(7)

    vault.setGovernmentSignIn(true, partner, audit)
    const waiting = planPasswordLoad(db, vault, source)
    expect(waiting.preview.counts).toEqual({ load: 1, stored: 0, needs_permission: 5, switch_off: 0, unknown_client: 1, duplicate: 1 })
    expect(waiting.preview.clientsNeedingPermission).toEqual([
      { clientRef: 'A', clientName: 'Client A', logins: 2 },
      { clientRef: 'B-NEW', clientName: 'Client B', logins: 1 },
      { clientRef: 'C', clientName: 'Client C', logins: 2 }
    ])
    expect(waiting.preview.rows.find((r) => r.credId === 'CR-2')).toMatchObject({ clientRef: 'B-NEW', government: true })

    vault.recordConsents(waiting.preview.clientsNeedingPermission.map((c) => c.clientRef), { givenOn: '2026-10-01', method: 'signed_agreement' }, partner, audit, TODAY)
    const ready = planPasswordLoad(db, vault, source)
    expect(ready.preview.counts.load).toBe(6)
    expect(ready.preview.fingerprint).not.toBe(waiting.preview.fingerprint)

    // no password reaches the preview, except one that is literally a user ID the preview shows anyway
    const shownIds = new Set(ready.preview.rows.map((r) => r.loginId))
    const previewJson = JSON.stringify(ready.preview)
    for (const c of source.credentials.filter((x) => x.password !== null && !shownIds.has(x.password))) expect(previewJson).not.toContain(c.password)

    expect(() => commitPasswordLoad(db, vault, ready, staff, audit, { name: 'master.xlsx', sha256: source.sha256 })).toThrow(/partners and managers/)
    vault.lock()
    expect(() => commitPasswordLoad(db, vault, ready, manager, audit, { name: 'master.xlsx', sha256: source.sha256 })).toThrow(/locked/)
    expect((db.prepare('SELECT COUNT(*) AS n FROM credential_vault').get() as { n: number }).n).toBe(0)
    vault.unlock(PASS, manager, audit)

    expect(commitPasswordLoad(db, vault, ready, manager, audit, { name: 'master.xlsx', sha256: source.sha256 })).toMatchObject({ loaded: 6, withPassword: 5 })
    const stored = db.prepare(`SELECT v.client_ref, v.platform, v.login_id, v.kind, v.notes, s.id AS secret_id FROM credential_vault v JOIN credential_secrets s ON s.credential_id = v.id ORDER BY v.id`).all() as Array<{ client_ref: string; platform: string; login_id: string | null; kind: string; notes: string; secret_id: number }>
    expect(stored.map((s) => [s.client_ref, s.platform, s.login_id, s.kind])).toEqual([
      ['A', 'HMRC Self Assessment online', '111111111111', 'government_sign_in'],
      ['B-NEW', 'VAT online', '222222222222', 'government_sign_in'],
      ['C', 'Xero', 'c@example.com', 'other'],
      ['C', 'PAYE online (legacy)', null, 'government_sign_in'],
      ['C', 'VAT online', '888888888888', 'government_sign_in']
    ])
    expect(stored[2].notes).toBe('Loaded from the master workbook (CR-3).\nLast verified there on 2025-03-01.\nShared with the bookkeeper')
    expect(stored.map((s) => vault.reveal(s.secret_id, {}, manager, audit))).toEqual(['pw-one!', 'pw-one!', 'pw-three!', 'pw-seven!', '888888888888'])
    // the user ID with no password came in as a login without a secret, flagged in the vault
    const idOnly = vault.list({ clientRef: 'A' }, manager).find((e) => e.loginId === '666666666666')
    expect(idOnly).toMatchObject({ platform: 'VAT online', kind: 'government_sign_in', secrets: [] })
    const logJson = JSON.stringify(log)
    for (const c of source.credentials.filter((x) => x.password !== null && !shownIds.has(x.password))) expect(logJson).not.toContain(c.password)
    expect(log.filter((l) => l.action === 'Loaded passwords from the master workbook')).toHaveLength(1)

    // a second run finds them already stored and has nothing to load
    const again = planPasswordLoad(db, vault, source)
    expect(again.preview.counts).toMatchObject({ load: 0, stored: 6 })
    expect(() => commitPasswordLoad(db, vault, again, manager, audit, { name: 'master.xlsx', sha256: source.sha256 })).toThrow(/nothing to load/)
  })

  it('adds the password to a login already stored without one, keeping its details, and notices a changed file', async () => {
    const { db, audit, vault } = setup()
    const existing = vault.save({ owner: 'client', clientRef: 'C', platform: 'Xero', loginId: 'C@example.com', url: 'https://login.xero.com', notes: 'Kept as it was' }, partner, audit)
    const path = await workbook([row('CR-3', 'C', 'xero', 'c@example.com', 'pw-three!')])
    const source = await readWorkbookCredentials(path)
    const plan = planPasswordLoad(db, vault, source)
    expect(plan.preview.counts.load).toBe(1)
    commitPasswordLoad(db, vault, plan, partner, audit, { name: 'master.xlsx', sha256: source.sha256 })
    const entry = vault.list({ clientRef: 'C' }, partner)
    expect(entry).toHaveLength(1)
    expect(entry[0]).toMatchObject({ id: existing.id, url: 'https://login.xero.com', notes: 'Kept as it was', loginId: 'C@example.com' })
    expect(vault.reveal(entry[0].secrets[0].id, {}, partner, audit)).toBe('pw-three!')

    const changed = await readWorkbookCredentials(await workbook([row('CR-3', 'C', 'xero', 'c@example.com', 'pw-changed!')]))
    expect(planPasswordLoad(db, vault, changed).preview.fingerprint).not.toBe(plan.preview.fingerprint)
  })

  it('loads user IDs that have no password without needing the vault key', async () => {
    const { db, audit, vault } = setup()
    vault.lock()
    const source = await readWorkbookCredentials(await workbook([row('CR-9', 'C', 'Xero', 'c@example.com', null)]))
    const plan = planPasswordLoad(db, vault, source)
    expect(plan.preview.rows[0]).toMatchObject({ outcome: 'load', flags: ['no_password'] })
    expect(commitPasswordLoad(db, vault, plan, partner, audit, { name: 'master.xlsx', sha256: source.sha256 })).toMatchObject({ loaded: 1, withPassword: 0 })
    expect(vault.list({ clientRef: 'C' }, partner)).toMatchObject([{ loginId: 'c@example.com', secrets: [] }])
    expect(planPasswordLoad(db, vault, source).preview.counts.stored).toBe(1)
  })

  it('refuses files that are not the master workbook', async () => {
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('Clients').addRow(['CLIENT_ID'])
    const path = join(mkdtempSync(join(tmpdir(), 'creds-')), 'other.xlsx')
    writeFileSync(path, Buffer.from(await wb.xlsx.writeBuffer()))
    await expect(readWorkbookCredentials(path)).rejects.toThrow(/no Credentials sheet/)
    const text = join(mkdtempSync(join(tmpdir(), 'creds-')), 'notes.xlsx')
    writeFileSync(text, 'not a workbook')
    await expect(readWorkbookCredentials(text)).rejects.toThrow(/can’t be read/)
  })
})

const WORKBOOK = process.env.CRM_TEST_WORKBOOK

describe.skipIf(!WORKBOOK)('loading the real master workbook’s passwords', () => {
  it('imports, records permission, loads every password, and every one opens to the workbook value', async () => {
    const db = freshDb()
    const file = await describeFile(WORKBOOK!)
    const imported = await previewImport(db, file, { today: TODAY })
    await commitPreviewed(db, file, imported.report.fingerprint, 'integration-test', { today: TODAY })

    const log: Array<unknown> = []
    const audit = (...args: unknown[]): void => {
      log.push(args)
    }
    const vault = new CredentialVault(db, { kdf: FAST })
    vault.setUp(PASS, partner, audit)
    vault.setGovernmentSignIn(true, partner, audit)

    const source = await readWorkbookCredentials(WORKBOOK!)
    const first = planPasswordLoad(db, vault, source)
    const shownIds = new Set(first.preview.rows.map((r) => r.loginId))
    const firstJson = JSON.stringify(first.preview)
    for (const c of source.credentials.filter((x) => x.password !== null && !shownIds.has(x.password))) expect(firstJson.includes(JSON.stringify(c.password))).toBe(false)

    vault.recordConsents(first.preview.clientsNeedingPermission.map((c) => c.clientRef), { givenOn: TODAY, method: 'signed_agreement' }, partner, audit, TODAY)
    const ready = planPasswordLoad(db, vault, source)
    const result = commitPasswordLoad(db, vault, ready, partner, audit, { name: file.name, sha256: source.sha256 })

    const byCred = new Map(source.credentials.map((c) => [c.credId, c.password]))
    const secrets = db.prepare(`SELECT s.id, v.notes FROM credential_secrets s JOIN credential_vault v ON v.id = s.credential_id`).all() as Array<{ id: number; notes: string }>
    let opened = 0
    for (const s of secrets) {
      const credId = /\(([^)]+)\)/.exec(s.notes)?.[1] ?? ''
      if (vault.reveal(s.id, {}, partner, audit) === byCred.get(credId)) opened += 1
    }
    const logJson = JSON.stringify(log)
    for (const c of source.credentials.filter((x) => x.password !== null && !shownIds.has(x.password))) expect(logJson.includes(JSON.stringify(c.password))).toBe(false)

    const again = planPasswordLoad(db, vault, source)
    console.log('[real workbook]', JSON.stringify({
      rowsRead: first.preview.rowsRead,
      passwordRows: first.preview.passwordRows,
      flagged: first.preview.flagged,
      reusedPasswords: source.credentials.filter((c) => c.password !== null).length - new Set(source.credentials.filter((c) => c.password !== null).map((c) => c.password)).size,
      before: first.preview.counts,
      clientsNeedingPermission: first.preview.clientsNeedingPermission.length,
      government: first.preview.rows.filter((r) => r.government).length,
      loaded: result.loaded,
      withPassword: result.withPassword,
      opened,
      secondRun: again.preview.counts
    }))
    expect(first.preview.passwordRows).toBe(225)
    expect(first.preview.rowsRead).toBe(first.preview.passwordRows + first.preview.flagged.no_password)
    expect(first.preview.counts.unknown_client).toBe(0)
    expect(result.withPassword).toBe(225)
    expect(result.loaded).toBe(first.preview.rowsRead)
    expect(opened).toBe(225)
    expect(again.preview.counts.stored).toBe(first.preview.rowsRead)
    expect(db.pragma('foreign_key_check')).toEqual([])
  }, 240_000)
})
