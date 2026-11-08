/**
 * The import domain through the real registry: who may choose, preview,
 * import and undo (partners only, OD-4 (b)); the file held behind a token; the status the screens
 * and the setup wizard read; the report saved; the passwords previewed and
 * loaded through the vault; the commit held to the file its report was made
 * from; the data explorer's channels.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setBackupPlatform } from '@main/backup/platform'
import { setImportPlatform } from '@main/import/platform'
import { clearSelections } from '@main/import/selections'
import { setupProgressStates } from '@main/auth/setup-state'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { createTestDb } from '../../helpers/db'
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
