import { describe, expect, it } from 'vitest'
import { dashboardStats } from '../../src/main/records/dashboard'
import { openDeadlines } from '../../src/main/records/deadlines'
import { partner, practice, staffA, staffB } from './helpers'

const TODAY = '2026-10-12'

/** A made-up practice: C1 with Staff A, C2 with Staff B, C3 with nobody. */
function withDeadlines() {
  const db = practice()
  const period = db.prepare(`INSERT INTO compliance_periods (client_ref, obligation, period_key, period_end, tax_year, due_date, status, assigned_to, filed_date, archived)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  // C1: accounts in the register, overdue; a VAT return given to Staff B; one filed, one archived, one not applicable.
  period.run('C1', 'annual_accounts', '2025-12-31', '2025-12-31', null, '2026-09-30', 'in_progress', null, null, 0)
  period.run('C1', 'vat_return', '2026-08-31', '2026-08-31', null, '2026-10-07', 'not_started', 'Staff B', null, 0)
  period.run('C1', 'ct600', '2024-12-31', '2024-12-31', null, '2025-12-31', 'filed', null, '2025-11-01', 0)
  period.run('C1', 'confirmation_statement', '2025', null, null, '2026-10-20', 'not_started', null, null, 1)
  period.run('C1', 'p11d', '2025-26', null, '2025-26', '2026-07-06', 'not_applicable', null, null, 0)
  // C3: self assessment, nobody's.
  period.run('C3', 'self_assessment', '2025-26', null, '2025-26', '2027-01-31', 'not_started', null, null, 0)
  // Dates on the client records.
  db.exec(`UPDATE clients SET accounts_due = '2026-12-31', ct_next_due = '2025-12-31', conf_stmt_due = '2026-10-25T00:00:00' WHERE ref = 'C1'`)
  db.exec(`UPDATE clients SET accounts_due = '2026-10-31', vat_due = '31/10/2026' WHERE ref = 'C2'`)
  return db
}

describe('open deadlines', () => {
  it('merges the register with the client record’s own dates, never counting one twice', () => {
    const db = withDeadlines()
    const all = openDeadlines(db, partner, { withinDays: 365 }, TODAY)
    expect(all.map((d) => [d.client_ref, d.obligation, d.due_date, d.days, d.source, d.person])).toEqual([
      ['C1', 'annual_accounts', '2026-09-30', -12, 'register', 'Staff A'], // the client's person when the deadline has none
      ['C1', 'vat_return', '2026-10-07', -5, 'register', 'Staff B'], // the deadline's own person wins
      ['C1', 'confirmation_statement', '2026-10-25', 13, 'client', 'Staff A'], // the register's one is archived, so the record's date shows
      ['C2', 'annual_accounts', '2026-10-31', 19, 'client', 'Staff B'], // no register at all: the record's dates (a non-date "31/10/2026" is left out)
      ['C3', 'self_assessment', '2027-01-31', 111, 'register', null]
    ])
    // C1's accounts date on its record is skipped: the register has that obligation open.
    // C1's CT date on its record is skipped: the register has that very date, filed.
    expect(all[0]).toMatchObject({ key: expect.stringMatching(/^p\d+$/), status: 'in_progress', client_name: 'Alpha Ltd', client_id: expect.any(Number) })
    expect(all[2]).toMatchObject({ key: expect.stringMatching(/^c\d+-confirmation_statement$/), status: null })
  })

  it('filters by window, person and kind', () => {
    const db = withDeadlines()
    expect(openDeadlines(db, partner, { withinDays: 30 }, TODAY).map((d) => d.due_date)).toEqual(['2026-09-30', '2026-10-07', '2026-10-25', '2026-10-31'])
    expect(openDeadlines(db, partner, { withinDays: 30, includeOverdue: false }, TODAY).map((d) => d.due_date)).toEqual(['2026-10-25', '2026-10-31'])
    expect(openDeadlines(db, partner, { withinDays: 0 }, TODAY).map((d) => d.days)).toEqual([-12, -5])
    expect(openDeadlines(db, partner, { withinDays: 365, person: ' staff b ' }, TODAY).map((d) => [d.client_ref, d.obligation])).toEqual([['C1', 'vat_return'], ['C2', 'annual_accounts']])
    expect(openDeadlines(db, partner, { withinDays: 365, person: null }, TODAY).map((d) => d.client_ref)).toEqual(['C3'])
    expect(openDeadlines(db, partner, { withinDays: 365, obligation: 'annual_accounts' }, TODAY).map((d) => d.client_ref)).toEqual(['C1', 'C2'])
    for (const bad of [{ withinDays: -1 }, { withinDays: 4000 }, { withinDays: 1.5 }, { includeOverdue: 'no' }, { obligation: 'bogus' }, { person: 42 }]) {
      expect(() => openDeadlines(db, partner, bad, TODAY)).toThrow(/Choose/)
    }
  })

  it('shows staff the deadlines of their own clients, whoever each one is with', () => {
    const db = withDeadlines()
    expect(openDeadlines(db, staffA, { withinDays: 365 }, TODAY).map((d) => [d.client_ref, d.obligation])).toEqual([
      ['C1', 'annual_accounts'], ['C1', 'vat_return'], ['C1', 'confirmation_statement']
    ])
    expect(openDeadlines(db, staffB, { withinDays: 365 }, TODAY).map((d) => d.client_ref)).toEqual(['C2'])
  })

  it('leaves out clients that have left or been dissolved', () => {
    const db = withDeadlines()
    db.exec("UPDATE clients SET status = 'Former client' WHERE ref = 'C2'; UPDATE clients SET company_status = 'dissolved' WHERE ref = 'C3'")
    expect(openDeadlines(db, partner, { withinDays: 365 }, TODAY).map((d) => d.client_ref)).toEqual(['C1', 'C1', 'C1'])
  })

  it('gives Home the same figures', () => {
    const db = withDeadlines()
    const home = dashboardStats(db, partner, TODAY)
    expect(home).toMatchObject({ overdueCount: 2, dueSoonCount: 2 })
    expect(home.upcomingDeadlines.map((d) => [d.client_ref, d.type, d.days_remaining])).toEqual([
      ['C1', 'Confirmation statement', 13], ['C2', 'Annual accounts', 19]
    ])
    expect(dashboardStats(db, staffB, TODAY)).toMatchObject({ overdueCount: 0, dueSoonCount: 1 })
  })
})
