import { describe, expect, it } from 'vitest'
import { commitPreviewed, describeFile, previewImport, rollbackImport } from '../../src/main/import/pipeline'
import { changes, freshDb } from './helpers'

/**
 * Full cycle on the real master workbook. Client data never lives in the repo:
 *   CRM_TEST_WORKBOOK=/path/to/DYNAMIC_ACCOUNTANTS_Master_Client_Database_v2.xlsx npx vitest run
 */
const WORKBOOK = process.env.CRM_TEST_WORKBOOK
const TODAY = '2026-10-02'

describe.skipIf(!WORKBOOK)('master workbook v2 — integration', () => {
  it('previews read-only, commits, re-imports idempotently and rolls back cleanly', async () => {
    const db = freshDb()
    const file = await describeFile(WORKBOOK!)

    const before = changes(db)
    const preview = await previewImport(db, file, { today: TODAY })
    expect(changes(db)).toBe(before)
    expect(preview.bundle.unmappedColumns).toEqual([])
    expect(preview.report.tables.clients.insert).toBe(preview.bundle.clients.length)
    // No password column can reach the database, by construction.
    expect(preview.projection.intents.every((i) => !Object.keys(i.values).some((k) => /pass/i.test(k)))).toBe(true)
    // Without a keyed database, no sensitive identifiers are planned.
    expect(preview.projection.intents.some((i) => 'auth_code' in i.values || 'ch_personal_code' in i.values || i.table === 'credential_vault')).toBe(false)

    const result = await commitPreviewed(db, file, preview.report.fingerprint, 'integration-test', { today: TODAY })
    expect(result.totals.insert).toBe(preview.report.totals.insert)
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')

    const again = await previewImport(db, file, { today: TODAY })
    expect(again.report.totals.insert + again.report.totals.update + again.report.totals.conflicts).toBe(0)

    rollbackImport(db, result.batchId, 'integration-test')
    expect(db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM compliance_periods').get()).toEqual({ n: 0 })
    expect(db.pragma('foreign_key_check')).toEqual([])
  }, 180_000)

  it('with a keyed database, puts the user IDs into stored logins — never a password — and rolls them back', async () => {
    const db = freshDb()
    const file = await describeFile(WORKBOOK!)
    const preview = await previewImport(db, file, { today: TODAY, includeSensitive: true })
    const logins = preview.projection.intents.filter((i) => i.table === 'credential_vault')
    expect(logins.length).toBeGreaterThan(0)
    expect(logins.every((i) => i.values.owner === 'client' && typeof i.values.login_id === 'string')).toBe(true)
    const result = await commitPreviewed(db, file, preview.report.fingerprint, 'integration-test', { today: TODAY, includeSensitive: true })
    expect(db.prepare('SELECT count(*) AS n FROM credential_vault').get()).toEqual({ n: logins.length })
    expect(db.prepare('SELECT count(*) AS n FROM credential_secrets').get()).toEqual({ n: 0 }) // each is flagged "No password"
    const again = await previewImport(db, file, { today: TODAY, includeSensitive: true })
    expect(again.report.totals.insert + again.report.totals.update + again.report.totals.conflicts).toBe(0)
    rollbackImport(db, result.batchId, 'integration-test')
    expect(db.prepare('SELECT count(*) AS n FROM credential_vault').get()).toEqual({ n: 0 })
    expect(db.pragma('foreign_key_check')).toEqual([])
  }, 180_000)
})
