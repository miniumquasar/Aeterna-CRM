/**
 * The import domain through the real registry: who may choose, preview,
 * import and undo (partners only, OD-4 (b)); the file held behind a token; the status the screens
 * and the setup wizard read; the report saved; the passwords previewed and
 * loaded through the vault; the commit held to the file its report was made
 * from; what a partner leaves out of an import (07 §5): refused when it
 * names a sheet the import needs, held to the preview at commit, and carried
 * by the result and the list of imports; the data explorer's channels; one
 * held value shown in clear through `import.revealHeld`, only to a partner
 * who has confirmed their password in the last REAUTH_MINUTES (07 §4.4), the
 * look recorded without the value (07 §7.5, P5.17b); and, with the licence
 * read-only, that look and a discard still served while an attachment is
 * refused (07 §10, P5.23).
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setBackupPlatform } from '@main/backup/platform'
import { REQUIRED_SHEETS } from '@main/import/adapters/master-workbook'
import { HELD_PAYLOAD_CONTEXT } from '@main/import/core/project'
import { setImportPlatform } from '@main/import/platform'
import { clearSelections } from '@main/import/selections'
import { OMIT_MAX_CLIENT_KEYS, OMIT_MAX_SHEETS } from '@main/import/service'
import { encryptField } from '@main/security/field-crypto'
import type { Db } from '@main/db/connection'
import { REAUTH_MINUTES, REAUTH_REQUIRED_FIELD } from '@shared/contracts/auth'
import { HELD_REVEAL_ACTIONS, type HeldRowKind, type ImportOmissionRequest, type ImportReport } from '@shared/contracts/import'
import { setupProgressStates } from '@main/auth/setup-state'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { addClient, createTestDb, TEST_PASSWORD } from '../../helpers/db'
import { fixtureSheets, writeFixtureWorkbook } from '../../fixtures/workbook'
import { changes, count, fixtureFile, NOW, tempDir } from './helpers'

let workbookPath: string | null = null
let savedTo: string | null = null

beforeEach(() => {
  clearSelections()
  setImportPlatform({ chooseWorkbook: async () => workbookPath })
  setBackupPlatform({
    chooseFolder: async () => null,
    chooseBackupFile: async () => null,
    chooseSavePath: async () => savedTo,
    openPath: async () => '',
    renderPdf: async () => Buffer.from(''),
    printHtml: async () => true,
    notify: () => undefined,
    relaunch: () => undefined
  })
})
afterEach(() => {
  setImportPlatform(null)
  setBackupPlatform(null)
})

function practice(): { ipc: TestIpc; db: ReturnType<typeof createTestDb>['db'] } {
  const { db } = createTestDb()
  const ipc = createTestIpc(db, { now: () => NOW })
  return { ipc, db }
}

describe('import handlers', () => {
  it('a partner chooses, previews, imports exactly the preview and sees it in the status; the setup wizard knows', async () => {
    const { ipc, db } = practice()
    ipc.signInAs('partner')
    expect(await ipc.ok('import.status', undefined)).toMatchObject({ imported: false, latest: null, batches: [], clients: { total: 0, imported: 0 }, can: { preview: true, commit: true } })
    expect(setupProgressStates(db).find((s) => s.id === 'import')?.state).not.toBe('done')
    workbookPath = (await fixtureFile()).path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    expect(chosen).toMatchObject({ fileName: 'master.xlsx', adapter: { id: 'master-workbook-v2' }, sheets: [] })
    const preview = await ipc.ok('import.preview', { token: chosen!.token })
    expect(preview.report.totals.insert).toBeGreaterThan(0)
    expect(preview.fingerprint).toBe(preview.report.fingerprint)
    expect(await ipc.call('import.commit', { token: chosen!.token, fingerprint: 'a'.repeat(64) })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    const done = await ipc.ok('import.commit', { token: chosen!.token, fingerprint: preview.fingerprint })
    expect(done.totals.insert).toBe(preview.report.totals.insert)
    const status = await ipc.ok('import.status', undefined)
    expect(status.imported).toBe(true)
    expect(status.latest).toMatchObject({ id: done.batchId, fileName: 'master.xlsx', status: 'committed', committedBy: { name: 'Pat Partner' }, canUndo: true })
    expect(status.clients).toEqual({ total: 7, imported: 7 })
    expect(setupProgressStates(db).find((s) => s.id === 'import')?.state).toBe('done')
    // A second commit of the same preview is refused: the preview was used.
    expect(await ipc.call('import.commit', { token: chosen!.token, fingerprint: preview.fingerprint })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    const undone = await ipc.ok('import.undo', { batchId: done.batchId })
    expect(undone.reverted).toBeGreaterThan(0)
    expect((await ipc.ok('import.status', undefined)).latest).toBeNull()
  }, 60_000)

  it('a manager or a member of staff can do nothing on Import: every channel refuses them before a dialog opens, and the status lists no imports (OD-4 (b))', async () => {
    const { ipc } = practice()
    let dialogs = 0
    setImportPlatform({
      chooseWorkbook: async () => {
        dialogs += 1
        return workbookPath
      }
    })
    ipc.signInAs('partner')
    workbookPath = (await fixtureFile()).path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    const preview = await ipc.ok('import.preview', { token: chosen!.token })
    const done = await ipc.ok('import.commit', { token: chosen!.token, fingerprint: preview.fingerprint })
    const again = await ipc.ok('import.chooseFile', undefined)
    const plan = await ipc.ok('import.preview', { token: again!.token })
    expect(dialogs).toBe(2)
    savedTo = join(tempDir(), 'refused.md')
    const before = ipc.auditCount()
    for (const role of ['manager', 'staff'] as const) {
      ipc.signInAs(role)
      expect(await ipc.ok('import.status', undefined)).toMatchObject({ imported: true, latest: null, batches: [], can: { preview: false, commit: false } })
      expect(await ipc.call('import.chooseFile', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can choose a workbook to import.' } })
      expect(await ipc.call('import.preview', { token: again!.token })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can preview an import.' } })
      expect(await ipc.call('import.saveReport', { token: again!.token })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can save the import report.' } })
      expect(await ipc.call('import.previewPasswords', { token: again!.token })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can load the workbook’s passwords.' } })
      expect(await ipc.call('import.loadPasswords', { token: again!.token, fingerprint: 'a'.repeat(64) })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can load the workbook’s passwords.' } })
      expect(await ipc.call('import.commit', { token: again!.token, fingerprint: plan.fingerprint })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can import the workbook.' } })
      expect(await ipc.call('import.undo', { batchId: done.batchId })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can undo an import.' } })
      // A token that was never handed out is refused for the role, not looked up.
      expect(await ipc.call('import.preview', { token: 'nope' })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    }
    expect(dialogs).toBe(2)
    expect(ipc.auditCount()).toBe(before)
    expect(existsSync(savedTo)).toBe(false)
    ipc.signInAs('partner')
    expect(await ipc.ok('import.status', undefined)).toMatchObject({ latest: { id: done.batchId, canUndo: true }, can: { preview: true, commit: true } })
  }, 60_000)

  it('a cancelled dialog gives null; a token that has lapsed is not found', async () => {
    const { ipc } = practice()
    ipc.signInAs('partner')
    workbookPath = null
    expect(await ipc.ok('import.chooseFile', undefined)).toBeNull()
    expect(await ipc.call('import.preview', { token: 'nope' })).toMatchObject({ ok: false, error: { code: 'not_found', message: expect.stringContaining('expired') } })
  })

  it('a file that is not the master workbook is recognised as such, with its sheets named', async () => {
    const { ipc } = practice()
    ipc.signInAs('partner')
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('Sheet1').addRow(['Name', 'Amount'])
    const path = join(tempDir(), 'other.xlsx')
    await wb.xlsx.writeFile(path)
    workbookPath = path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    expect(chosen).toMatchObject({ adapter: null, sheets: ['Sheet1'] })
    expect(await ipc.call('import.preview', { token: chosen!.token })).toMatchObject({ ok: false, error: { code: 'invalid', message: expect.stringContaining('isn’t laid out like the master workbook') } })
  })

  it('saves the report as Markdown through the save dialog, audited', async () => {
    const { ipc } = practice()
    ipc.signInAs('partner')
    workbookPath = (await fixtureFile()).path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    expect(await ipc.call('import.saveReport', { token: chosen!.token })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    await ipc.ok('import.preview', { token: chosen!.token })
    savedTo = null
    expect(await ipc.ok('import.saveReport', { token: chosen!.token })).toEqual({ saved: false, path: null })
    savedTo = join(tempDir(), 'report.md')
    const before = ipc.auditCount()
    expect(await ipc.ok('import.saveReport', { token: chosen!.token })).toEqual({ saved: true, path: savedTo })
    expect(readFileSync(savedTo, 'utf8')).toContain('# Import preview — master.xlsx')
    expect(ipc.auditCount()).toBe(before + 1)
  })

  it('previews and loads the workbook’s passwords through the vault, after permission in one step', async () => {
    const { ipc } = practice()
    ipc.signInAs('partner')
    workbookPath = (await fixtureFile()).path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    const preview = await ipc.ok('import.preview', { token: chosen!.token })
    await ipc.ok('import.commit', { token: chosen!.token, fingerprint: preview.fingerprint })
    await ipc.ok('vault.setUp', { passphrase: 'a made-up vault passphrase', confirm: 'a made-up vault passphrase' })
    await ipc.ok('vault.setGovernmentSignIn', { allowed: true })
    const first = await ipc.ok('import.previewPasswords', { token: chosen!.token })
    expect(first.preview.counts).toMatchObject({ needs_permission: 2, load: 2 })
    expect(first.unmatchedClientIds).toEqual([])
    expect(first.vault.unlocked).toBe(true)
    expect(JSON.stringify(first)).not.toContain('made-up-')
    await ipc.ok('vault.recordConsents', { clientIds: first.preview.clientsNeedingPermission.map((c) => c.id), givenOn: '2026-10-20', method: 'signed_agreement' })
    expect(await ipc.call('import.loadPasswords', { token: chosen!.token, fingerprint: first.preview.fingerprint })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    const second = await ipc.ok('import.previewPasswords', { token: chosen!.token })
    expect(second.preview.counts.load).toBe(4)
    const loaded = await ipc.ok('import.loadPasswords', { token: chosen!.token, fingerprint: second.preview.fingerprint })
    expect(loaded).toMatchObject({ loaded: 4, withPassword: 3 })
    const again = await ipc.ok('import.previewPasswords', { token: chosen!.token })
    expect(again.preview.counts).toMatchObject({ stored: 4, load: 0 })
  }, 60_000)

  it('holds the commit to the file its report was made from, whatever a passwords preview read since', async () => {
    const { ipc, db } = practice()
    ipc.signInAs('partner')
    const original = await fixtureFile()
    workbookPath = original.path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    const preview = await ipc.ok('import.preview', { token: chosen!.token })
    // Only a password changes, which the plan doesn't read, so the report's fingerprint still matches the file.
    const sheets = fixtureSheets()
    sheets.find((s) => s.name === 'Credentials')!.rows[0][4] = 'another-made-up-gateway-password'
    await writeFixtureWorkbook(original.path, { sheets })
    await ipc.ok('import.previewPasswords', { token: chosen!.token })
    savedTo = join(tempDir(), 'report.md')
    await ipc.ok('import.saveReport', { token: chosen!.token })
    const saved = db.prepare("SELECT after_json FROM audit_log WHERE action = 'import.saveReport'").get() as { after_json: string }
    expect(JSON.parse(saved.after_json)).toMatchObject({ sha256: original.sha256, fingerprint: preview.fingerprint })
    const before = changes(db)
    expect(await ipc.call('import.commit', { token: chosen!.token, fingerprint: preview.fingerprint })).toMatchObject({ ok: false, error: { code: 'conflict', message: 'The workbook has changed since it was previewed. Preview it again.' } })
    expect(changes(db)).toBe(before)
    expect(count(db, 'import_batches')).toBe(0)
    expect(count(db, 'clients')).toBe(0)
    // A new preview of the file as it is now can be imported, under the new file's hash.
    const again = await ipc.ok('import.preview', { token: chosen!.token })
    const done = await ipc.ok('import.commit', { token: chosen!.token, fingerprint: again.fingerprint })
    const batch = db.prepare('SELECT file_sha256 FROM import_batches WHERE id = ?').get(done.batchId) as { file_sha256: string }
    expect(batch.file_sha256).not.toBe(original.sha256)
  }, 60_000)

  it('refuses to leave out a sheet the import needs, a sheet the workbook has no place for, or more than a preview takes, naming the field (07 §5)', async () => {
    const { ipc } = practice()
    ipc.signInAs('partner')
    workbookPath = (await fixtureFile()).path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    const token = chosen!.token
    expect(REQUIRED_SHEETS).toEqual(['Clients', 'Contacts', 'Deadline_Calendar', 'Self_Assessment'])
    for (const sheet of REQUIRED_SHEETS) {
      expect(await ipc.call('import.preview', { token, omit: { sheets: [sheet] } })).toEqual({ ok: false, error: { code: 'invalid', message: `The ${sheet} sheet can’t be left out: the import needs it.`, field: 'sheets' } })
    }
    // Named among sheets that may be left out, and with clients too, it is still refused.
    expect(await ipc.call('import.preview', { token, omit: { clientKeys: ['C0003'], sheets: ['VAT', 'Contacts', 'Email_Directory'] } })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'sheets', message: expect.stringContaining('Contacts') } })
    expect(await ipc.call('import.preview', { token, omit: { sheets: ['No_Such_Sheet'] } })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'sheets', message: 'The workbook has no sheet called No_Such_Sheet.' } })
    // At most 20 sheets and 500 clients, each a name.
    const names = (n: number, prefix: string): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`)
    expect(OMIT_MAX_SHEETS).toBe(20)
    expect(OMIT_MAX_CLIENT_KEYS).toBe(500)
    expect(await ipc.call('import.preview', { token, omit: { sheets: names(OMIT_MAX_SHEETS + 1, 'Sheet_') } })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'sheets' } })
    expect(await ipc.call('import.preview', { token, omit: { clientKeys: names(OMIT_MAX_CLIENT_KEYS + 1, 'C') } })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'clientKeys' } })
    expect(await ipc.call('import.preview', { token, omit: { clientKeys: ['C0003', ' '] } })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'clientKeys' } })
    // None of them made a preview, so there is no report to save and nothing to import.
    expect(await ipc.call('import.saveReport', { token })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(await ipc.call('import.commit', { token, fingerprint: 'a'.repeat(64) })).toMatchObject({ ok: false, error: { code: 'conflict' } })
  })

  it('leaves a client and optional sheets out of a preview, holds the commit to that choice, and says what was left out in the result and in the list of imports (07 §5)', async () => {
    const { ipc, db } = practice()
    ipc.signInAs('partner')
    workbookPath = (await fixtureFile()).path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    const token = chosen!.token
    const nothing = { clientKeys: [], sheets: [], cascade: [] }
    const heldRows = (report: ImportReport): number => report.tables.find((t) => t.table === 'import_held_rows')?.stats.insert ?? 0
    const whole = await ipc.ok('import.preview', { token })
    expect(whole.report.leftOut).toEqual(nothing)
    // Named out of order and more than once: the set is what counts.
    const preview = await ipc.ok('import.preview', { token, omit: { clientKeys: ['C0003', ' C0003 '], sheets: ['Email_Directory', 'Data_Issues', 'Email_Directory'] } })
    const leftOut = preview.report.leftOut
    expect(leftOut).toMatchObject({ clientKeys: ['C0003'], sheets: ['Data_Issues', 'Email_Directory'] })
    expect(leftOut.cascade[0]).toEqual({ table: 'clients', label: 'Clients', count: 1 })
    expect(preview.fingerprint).not.toBe(whole.fingerprint)
    expect(preview.report.clientMatching.new).toBe(whole.report.clientMatching.new - 1)
    // A sheet left out is not read: the two addresses the email directory would have had held are not in the plan.
    expect(heldRows(whole.report) - heldRows(preview.report)).toBe(2)
    expect(preview.markdown).toContain('## Left out on purpose')

    // The last preview is the one that counts: the whole preview's fingerprint no longer imports anything.
    expect(await ipc.call('import.commit', { token, fingerprint: whole.fingerprint })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    // A commit that names another set is refused, however right its fingerprint.
    const others: ImportOmissionRequest[] = [{}, { clientKeys: ['C0003'] }, { sheets: ['Data_Issues', 'Email_Directory'] }, { clientKeys: ['C0004'], sheets: ['Data_Issues', 'Email_Directory'] }, { clientKeys: ['C0003'], sheets: ['Email_Directory'] }]
    for (const omit of others) {
      expect(await ipc.call('import.commit', { token, fingerprint: preview.fingerprint, omit })).toEqual({ ok: false, error: { code: 'conflict', message: 'What to leave out has changed since the preview. Preview the workbook again.' } })
    }
    // And one that names a sheet the import needs is refused as the preview would be.
    expect(await ipc.call('import.commit', { token, fingerprint: preview.fingerprint, omit: { clientKeys: ['C0003'], sheets: ['Clients'] } })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'sheets' } })
    expect(count(db, 'import_batches')).toBe(0)
    expect(count(db, 'clients')).toBe(0)

    // The same set, listed another way, is the preview's own: the import goes ahead and says what it left out.
    const done = await ipc.ok('import.commit', { token, fingerprint: preview.fingerprint, omit: { sheets: ['Email_Directory', 'Data_Issues'], clientKeys: ['C0003', 'C0003'] } })
    expect(done.omitted).toEqual(leftOut)
    expect(done.totals.insert).toBe(preview.report.totals.insert)
    expect(count(db, 'clients')).toBe(6)
    expect(count(db, 'clients', "legacy_ref = 'C0003'")).toBe(0)
    expect(count(db, 'import_held_rows', "kind = 'email'")).toBe(0)
    const first = await ipc.ok('import.status', undefined)
    expect(first.clients).toEqual({ total: 6, imported: 6 })
    expect(first.batches).toHaveLength(1)
    expect(first.batches[0]).toMatchObject({ id: done.batchId, status: 'committed', omitted: leftOut })
    expect(first.latest?.omitted).toEqual(leftOut)

    // Imported again later with nothing left out: each import in the list says what it left out, the newest first.
    const again = await ipc.ok('import.preview', { token })
    expect(again.report.leftOut).toEqual(nothing)
    expect(again.report.clientMatching).toMatchObject({ linked: 6, new: 1 })
    // No omission named: the commit replays the preview's own, which is none.
    const second = await ipc.ok('import.commit', { token, fingerprint: again.fingerprint })
    expect(second.omitted).toEqual(nothing)
    const later = await ipc.ok('import.status', undefined)
    expect(later.batches.map((b) => [b.id, b.omitted])).toEqual([
      [second.batchId, nothing],
      [done.batchId, leftOut]
    ])
    expect(later.latest).toMatchObject({ id: second.batchId, omitted: nothing })
    expect(later.clients).toEqual({ total: 7, imported: 7 })
    expect(count(db, 'import_held_rows', "kind = 'email'")).toBe(2)
  }, 60_000)

  /**
   * P5.9's entry was written while OD-4 was open ("a manager may preview with
   * an omission, only a partner commits it"). The owner chose (b) on 2 Nov
   * 2026: Import is for partners and the main process refuses everyone else
   * (07 §10: "partner (manager if OD-4 (a))"), so an omission gives a manager
   * no preview either.
   */
  it('only a partner previews or imports with something left out: a manager and a member of staff are refused both before the omission is read (OD-4 (b))', async () => {
    const { ipc, db } = practice()
    ipc.signInAs('partner')
    workbookPath = (await fixtureFile()).path
    const chosen = await ipc.ok('import.chooseFile', undefined)
    const token = chosen!.token
    const omit = { clientKeys: ['C0003'], sheets: ['Email_Directory'] }
    const preview = await ipc.ok('import.preview', { token, omit })
    const before = ipc.auditCount()
    for (const role of ['manager', 'staff'] as const) {
      ipc.signInAs(role)
      expect(await ipc.call('import.preview', { token, omit })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can preview an import.' } })
      // The role is refused first: a set that could never be left out is not looked at.
      expect(await ipc.call('import.preview', { token, omit: { sheets: ['Clients'] } })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can preview an import.' } })
      expect(await ipc.call('import.commit', { token, fingerprint: preview.fingerprint, omit })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can import the workbook.' } })
      expect(await ipc.call('import.commit', { token, fingerprint: preview.fingerprint })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can import the workbook.' } })
    }
    expect(ipc.auditCount()).toBe(before)
    expect(count(db, 'import_batches')).toBe(0)
    expect(count(db, 'clients')).toBe(0)
    // The partner's preview is still the one in place, and the partner imports it.
    ipc.signInAs('partner')
    const done = await ipc.ok('import.commit', { token, fingerprint: preview.fingerprint })
    expect(done.omitted).toMatchObject(omit)
    expect(count(db, 'clients', "legacy_ref = 'C0003'")).toBe(0)
    expect((await ipc.ok('import.status', undefined)).latest).toMatchObject({ id: done.batchId, omitted: omit })
    // What an import left out is in the list of imports, which only a partner is given.
    for (const role of ['manager', 'staff'] as const) {
      ipc.signInAs(role)
      expect(await ipc.ok('import.status', undefined)).toMatchObject({ imported: true, latest: null, batches: [], can: { preview: false, commit: false } })
    }
  }, 60_000)

  it('the data explorer answers the catalogue and a page', async () => {
    const { ipc } = practice()
    ipc.signInAs('manager')
    const cat = await ipc.ok('data.catalogue', undefined)
    expect(cat.domains.length).toBeGreaterThan(5)
    const page = await ipc.ok('data.rows', { table: 'users' })
    expect(page.total).toBe(3)
    expect(page.columns.map((c) => c.name)).not.toContain('password_hash')
    expect(await ipc.call('data.rows', { table: 'credential_secrets' })).toMatchObject({ ok: false, error: { code: 'not_found' } })
  })
})

/**
 * The reveal's recent-password rule, through the real registry (07 §4.4,
 * P5.17a's handler): actor, then partners only, then a proof from
 * `auth.reauth` (or signing in) no older than REAUTH_MINUTES, then the
 * service opens the value and records the look. The held rows are made by
 * hand, sealed as the import seals them; no real client data.
 */
describe('import.revealHeld: a held value shown only after a recent password (P5.17b)', () => {
  const ADDRESS = 'jane.made-up@example.org'
  const NAME = 'Jane Madeup'
  const LOGIN_ID = 'ab-made-up-77'

  function hold(db: Db, kind: HeldRowKind, sourceId: string, row: number, payload: Record<string, unknown>): number {
    const r = db
      .prepare(
        `INSERT INTO import_held_rows (source_system, external_key, kind, source_sheet, source_row, source_id, payload_enc, status, expires_on)
         VALUES ('test-source', ?, ?, ?, ?, ?, ?, 'held', '2027-01-18')`
      )
      .run(`${kind}:${sourceId}`, kind, kind === 'email' ? 'Email_Directory' : 'Credentials', row, sourceId, encryptField(JSON.stringify(payload), HELD_PAYLOAD_CONTEXT))
    return Number(r.lastInsertRowid)
  }

  /** A practice on a clock the test moves, with one held email address and one held user ID. */
  function heldPractice(): { ipc: TestIpc; db: Db; email: number; login: number; advance(ms: number): void } {
    const { db } = createTestDb()
    let at = NOW
    const ipc = createTestIpc(db, { now: () => at })
    const email = hold(db, 'email', 'EM-0457', 212, { address: ADDRESS, nameOnRecord: NAME, matchedTo: null, action: null, source: 'Inbox', notes: 'Met at the made-up fair' })
    const login = hold(db, 'login', 'CRED-0005', 6, { platform: 'HMRC', loginId: LOGIN_ID, lastVerified: null, notes: null })
    return { ipc, db, email, login, advance: (ms) => void (at = new Date(at.getTime() + ms)) }
  }

  const askedFor = (kind: HeldRowKind): { ok: false; error: { code: 'forbidden'; message: string; field: string } } => ({
    ok: false,
    error: { code: 'forbidden', message: `For your security, enter your password again to ${HELD_REVEAL_ACTIONS[kind]}.`, field: REAUTH_REQUIRED_FIELD }
  })
  const looks = (db: Db): number => count(db, 'audit_log', "action = 'import.revealHeld'")
  const stillSealed = (db: Db): number => count(db, 'import_held_rows', "status = 'held' AND payload_enc IS NOT NULL")

  it('refuses a partner without a proof with exactly forbidden, field reauth, naming what the row holds, and opens and records nothing', async () => {
    const { ipc, db, email, login } = heldPractice()
    ipc.signInAs('partner')
    const before = ipc.auditCount()
    const refused = await ipc.call('import.revealHeld', { id: email })
    expect(refused).toEqual(askedFor('email'))
    expect(await ipc.call('import.revealHeld', { id: login })).toEqual(askedFor('login'))
    expect(REAUTH_REQUIRED_FIELD).toBe('reauth')
    expect(HELD_REVEAL_ACTIONS).toEqual({ email: 'show a held email address', login: 'show a held user ID' })
    // Nothing of the value reached the refusal, the log or the rows.
    expect(JSON.stringify(refused)).not.toContain('made-up')
    expect(ipc.auditCount()).toBe(before)
    expect(looks(db)).toBe(0)
    expect(stillSealed(db)).toBe(2)
  })

  it('shows the value after auth.reauth, does not ask again while the proof lasts, and asks again once it has lapsed', async () => {
    const { ipc, db, email, login, advance } = heldPractice()
    ipc.signInAs('partner')
    expect(await ipc.call('import.revealHeld', { id: email })).toEqual(askedFor('email'))
    await ipc.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await ipc.ok('import.revealHeld', { id: email })).toEqual({
      id: email,
      sourceRef: 'Email_Directory row 212 (EM-0457)',
      value: { kind: 'email', address: ADDRESS, nameOnRecord: NAME, matchedTo: null, action: null, source: 'Inbox', notes: 'Met at the made-up fair' }
    })
    expect(looks(db)).toBe(1)
    // A further Show in the same window, inside REAUTH_MINUTES, does not ask again (07 §4.4).
    advance(REAUTH_MINUTES * 60_000 - 1_000)
    expect(await ipc.ok('import.revealHeld', { id: login })).toEqual({ id: login, sourceRef: 'Credentials row 6 (CRED-0005)', value: { kind: 'login', platform: 'HMRC', loginId: LOGIN_ID, lastVerified: null, notes: null } })
    expect(looks(db)).toBe(2)
    // Once the proof has lapsed the password is asked for again, and nothing more is recorded.
    advance(2_000)
    const before = ipc.auditCount()
    expect(await ipc.call('import.revealHeld', { id: email })).toEqual(askedFor('email'))
    expect(ipc.auditCount()).toBe(before)
    // Each look is recorded with where the row came from and the kind word, never the value (07 §7.5).
    const recorded = db.prepare("SELECT summary, before_json, after_json FROM audit_log WHERE action = 'import.revealHeld' ORDER BY id").all() as Array<{ summary: string; before_json: string | null; after_json: string }>
    expect(recorded.map((r) => r.summary)).toEqual(['Looked at the held email address from Email_Directory row 212 (EM-0457)', 'Looked at the held user ID from Credentials row 6 (CRED-0005)'])
    const logged = JSON.stringify(recorded)
    for (const value of [ADDRESS, 'jane.made-up', NAME, 'made-up fair', LOGIN_ID]) expect(logged).not.toContain(value)
    // A look changes nothing: both rows are still held, their values still sealed.
    expect(stillSealed(db)).toBe(2)
  })

  it('refuses staff and managers forbidden before the password is asked for, even with a fresh proof, and records nothing', async () => {
    const { ipc, db, email, login } = heldPractice()
    const partnersOnly = { ok: false, error: { code: 'forbidden', message: 'Only a partner can see what the import held back.' } }
    for (const role of ['staff', 'manager'] as const) {
      ipc.signInAs(role)
      // Without a proof the refusal is the role's, with no reauth field: the password dialog never opens.
      expect(await ipc.call('import.revealHeld', { id: email })).toEqual(partnersOnly)
      expect(await ipc.call('import.revealHeld', { id: login })).toEqual(partnersOnly)
      // A password confirmed does not open it either.
      await ipc.ok('auth.reauth', { password: TEST_PASSWORD })
      const before = ipc.auditCount()
      expect(await ipc.call('import.revealHeld', { id: email })).toEqual(partnersOnly)
      expect(await ipc.call('import.revealHeld', { id: login })).toEqual(partnersOnly)
      expect(ipc.auditCount()).toBe(before)
    }
    expect(looks(db)).toBe(0)
    expect(stillSealed(db)).toBe(2)
  })

  it('while read-only, still shows a value after auth.reauth and discards held rows, and refuses an attachment read_only (P5.23)', async () => {
    const { ipc, db, email, login } = heldPractice()
    ipc.deps.isReadOnly = () => true
    ipc.signInAs('partner')
    const client = addClient(db, { name: 'Made Up Trading Ltd' })
    // Attaching adds a contact to a client: the licence's gate refuses it before anything is looked up (07 §10).
    const before = ipc.auditCount()
    expect(await ipc.call('import.attributeHeld', { id: email, clientId: client })).toMatchObject({ ok: false, error: { code: 'read_only' } })
    expect(ipc.auditCount()).toBe(before)
    expect(count(db, 'client_contacts', 'client_id = ?', client)).toBe(0)
    expect(stillSealed(db)).toBe(2)
    // A look still asks for the password, which can be confirmed while read-only, and is recorded without the value.
    expect(await ipc.call('import.revealHeld', { id: email })).toEqual(askedFor('email'))
    await ipc.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await ipc.ok('import.revealHeld', { id: email })).toMatchObject({ id: email, sourceRef: 'Email_Directory row 212 (EM-0457)', value: { kind: 'email', address: ADDRESS } })
    expect(looks(db)).toBe(1)
    // Deleting held personal data works with a lapsed licence, as withdrawing a client's permission does (07 §7.3).
    expect(await ipc.ok('import.discardHeld', { ids: [email, login] })).toEqual({ discarded: 2, skipped: 0 })
    expect(count(db, 'import_held_rows', "status = 'discarded' AND payload_enc IS NULL")).toBe(2)
    expect(stillSealed(db)).toBe(0)
    // One entry per row and a summary, none with the value.
    const discards = JSON.stringify(db.prepare("SELECT summary, before_json, after_json FROM audit_log WHERE action = 'import.discardHeld'").all())
    expect(count(db, 'audit_log', "action = 'import.discardHeld'")).toBe(3)
    for (const value of [ADDRESS, NAME, LOGIN_ID]) expect(discards).not.toContain(value)
  })
})
