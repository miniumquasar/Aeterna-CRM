import { describe, expect, it } from 'vitest'
import { buildWorklist, scanAll } from '../../src/main/onboarding/worklist'
import { freshDb } from '../import/helpers'

describe('practice-wide onboarding gaps', () => {
  it('lists live clients only, clears stale gaps, scopes staff, and counts by requirement', () => {
    const db = freshDb()
    db.exec(`INSERT INTO clients (ref, client_name, client_category, status, assigned_to) VALUES
      ('K1', 'Alpha Trading Ltd', 'company', 'Active', 'Staff B'),
      ('K2', 'Ms Example', 'individual', 'Active', 'Staff A'),
      ('K3', 'Gone Ltd', 'company', 'Former client', NULL),
      ('K4', 'Closed Ltd', 'company', 'Active', NULL)`)
    db.exec("UPDATE clients SET company_status = 'dissolved' WHERE ref = 'K4'")
    db.exec("INSERT INTO onboarding_observations (client_ref, field_name, label, status) VALUES ('K3', 'reg_no', 'Company number', 'missing')")

    const summary = scanAll(db)
    expect(summary).toMatchObject({ clients: 4, removed: 1 })
    const w = buildWorklist(db)
    expect(w.rows.map((r) => r.clientRef)).toEqual(['K1', 'K2'])
    expect(w.rows[1].gaps.map((g) => g.field).sort()).toEqual(['aml_check', 'email', 'engagement_letter', 'nino', 'phone', 'signed_64_8', 'utr'])
    expect(w.byRequirement.find((r) => r.field === 'aml_check')).toMatchObject({ clients: 2, label: 'AML customer due diligence' })
    expect(w.byRequirement.find((r) => r.field === 'reg_no')).toMatchObject({ clients: 1 })
    expect(w.totals).toEqual({ clients: 2, gaps: summary.gaps })
    expect(w.scannedAt).not.toBeNull()
    expect(buildWorklist(db, { assignedTo: 'Staff A' }).rows.map((r) => r.clientRef)).toEqual(['K2'])

    // a mark made in the panel (as onboarding:update-observation does it) takes the item off the list and survives a recheck
    const aml = w.rows[1].gaps.find((g) => g.field === 'aml_check')!
    db.prepare("UPDATE onboarding_observations SET status = 'provided', resolved_at = datetime('now') WHERE id = ?").run(aml.observationId)
    scanAll(db)
    expect(buildWorklist(db).rows[1].gaps.some((g) => g.field === 'aml_check')).toBe(false)
  })

  it('reports never-checked as scannedAt null', () => {
    expect(buildWorklist(freshDb())).toMatchObject({ rows: [], totals: { clients: 0, gaps: 0 }, scannedAt: null })
  })
})
