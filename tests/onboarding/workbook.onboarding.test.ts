import { describe, expect, it } from 'vitest'
import { commitPreviewed, describeFile, previewImport } from '../../src/main/import/pipeline'
import { isLive, scanClient } from '../../src/main/onboarding/requirements'
import { buildWorklist, scanAll } from '../../src/main/onboarding/worklist'
import { freshDb } from '../import/helpers'

const WORKBOOK = process.env.CRM_TEST_WORKBOOK
/** The 11 fields the old scan asked of every client. */
const OLD = ['email', 'phone', 'contact_name', 'director', 'utr', 'vat_no', 'ct_ref', 'auth_code', 'year_end_month', 'engagement_letter', 'signed_64_8']
const has = (v: unknown): boolean => v !== null && v !== undefined && v !== '' && v !== 0
const COMPANY_ONLY = ['reg_no', 'director', 'auth_code', 'ct_ref', 'year_end_month']

describe.skipIf(!WORKBOOK)('onboarding gaps on the real master workbook', () => {
  it('drops the false gaps and keeps the real ones', async () => {
    const db = freshDb()
    const file = await describeFile(WORKBOOK!)
    const p = await previewImport(db, file, { today: '2026-10-02' })
    await commitPreviewed(db, file, p.report.fingerprint, 'test', { today: '2026-10-02' })
    const clients = db.prepare('SELECT * FROM clients').all() as Array<Record<string, unknown>>
    const live = clients.filter(isLive)
    const oldGaps = clients.reduce((n, c) => n + OLD.filter((f) => !has(c[f])).length, 0)
    for (const c of live) scanClient(db, String(c.ref))
    const byField = db.prepare(`SELECT o.field_name AS field, count(*) AS n FROM onboarding_observations o
      WHERE o.status = 'missing' GROUP BY o.field_name ORDER BY n DESC`).all() as Array<{ field: string; n: number }>
    const newGaps = byField.reduce((n, r) => n + r.n, 0)
    const individualCompanyGaps = (db.prepare(`SELECT count(*) AS n FROM onboarding_observations o JOIN clients c ON c.ref = o.client_ref
      WHERE c.client_category IN ('individual', 'sole_trader') AND o.status = 'missing'
      AND o.field_name IN (${COMPANY_ONLY.map(() => '?').join(',')})`).get(...COMPANY_ONLY) as { n: number }).n
    console.log(`[onboarding] old rule: ${oldGaps} gaps across ${clients.length} clients · new rule: ${newGaps} gaps across ${live.length} live clients`)
    console.log(`[onboarding] new gaps by field: ${byField.map((r) => `${r.field} ${r.n}`).join(', ')}`)
    expect(individualCompanyGaps).toBe(0)
    expect(newGaps).toBeLessThan(oldGaps)
    expect(db.prepare("SELECT count(*) AS n FROM onboarding_observations o JOIN clients c ON c.ref = o.client_ref WHERE c.status = 'Former client'").get()).toEqual({ n: 0 })
    const recheck = scanAll(db)
    const w = buildWorklist(db)
    console.log(`[onboarding] practice-wide recheck of ${recheck.clients} clients took ${recheck.ms} ms; worklist: ${w.totals.gaps} gaps across ${w.totals.clients} clients`)
    expect(w.totals.gaps).toBe(newGaps)
    expect(w.byRequirement[0].clients).toBeLessThanOrEqual(live.length)
  }, 180_000)
})
