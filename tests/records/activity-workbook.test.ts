/**
 * Activity, notifications and Risk on the real master workbook (skipped unless
 * CRM_TEST_WORKBOOK points at it): every live client is ranked, the first
 * check of a partner's notifications comes as summaries rather than hundreds
 * of notices, and nothing is announced twice.
 */
import { describe, expect, it } from 'vitest'
import { commitPreviewed, describeFile, previewImport } from '../../src/main/import/pipeline'
import { companyNumber, watchedCompanies } from '../../src/main/records/ch-watch'
import { localDate } from '../../src/main/records/common'
import { listNotifications, refreshNotifications } from '../../src/main/records/notifications'
import { pulseDay } from '../../src/main/records/pulse'
import { riskReport } from '../../src/main/records/risk'
import { freshDb } from '../import/helpers'
import { partner } from './helpers'
import { currentClientSql } from '../../src/main/records/current'

const WORKBOOK = process.env.CRM_TEST_WORKBOOK

describe.skipIf(!WORKBOOK)('activity on the real master workbook', () => {
  it('ranks every live client, and announces many deadlines as one summary', async () => {
    const db = freshDb()
    db.prepare("INSERT INTO users (id, username, name, role, active, password_hash) VALUES (1, 'partner', 'Partner P', 'partner', 1, 'x')").run()
    const file = await describeFile(WORKBOOK!)
    const p = await previewImport(db, file, { today: localDate() })
    await commitPreviewed(db, file, p.report.fingerprint, 'Partner P', { today: localDate() })

    const started = Date.now()
    const report = riskReport(db, partner)
    const riskMs = Date.now() - started
    const live = (db.prepare(`SELECT COUNT(*) AS n FROM clients c WHERE ${currentClientSql('c')}`).get() as { n: number }).n
    expect(report.rows).toHaveLength(live)
    expect(Object.values(report.counts).reduce((a, b) => a + b, 0)).toBe(live)
    expect(report.rows.every((r, i) => i === 0 || report.rows[i - 1].score >= r.score)).toBe(true)
    expect(riskMs).toBeLessThan(15_000)
    // Paperwork missing for everyone doesn't put everyone at the top: overdue filings and red flags do.
    expect(report.counts.high).toBeLessThan(live / 2)

    const first = refreshNotifications(db, partner)
    const deadlineNotices = first.created.filter((n) => n.kind === 'deadline')
    // Hundreds of open deadlines arrive as one summary, not one notice each.
    expect(deadlineNotices.length).toBeLessThanOrEqual(5)
    expect(refreshNotifications(db, partner).created).toEqual([])
    expect(listNotifications(db, partner).length).toBe(first.open)

    // Shortening the alert window takes nothing away; the check itself is quick on a whole practice.
    const t = Date.now()
    expect(refreshNotifications(db, partner, { alertDays: 7 })).toMatchObject({ created: [], resolved: 0 })
    const refreshMs = Date.now() - t
    expect(refreshMs).toBeLessThan(5_000)

    // The busiest person in the workbook, signed in as staff: their own clients only.
    const busiest = db.prepare("SELECT assigned_to AS name, COUNT(*) AS n FROM clients WHERE trim(COALESCE(assigned_to, '')) <> '' GROUP BY assigned_to ORDER BY n DESC LIMIT 1").get() as { name: string; n: number } | undefined
    let staffSummary: unknown = 'no one is assigned clients in the workbook'
    if (busiest) {
      db.prepare("INSERT INTO users (id, username, name, role, active, password_hash) VALUES (9, 'staff', ?, 'staff', 1, 'x')").run(busiest.name)
      const staff = { id: 9, name: busiest.name, role: 'staff' as const }
      const theirs = riskReport(db, staff)
      expect(theirs.rows.every((r) => r.person === busiest.name)).toBe(true)
      expect(theirs.rows.length).toBeLessThanOrEqual(report.rows.length)
      const told = refreshNotifications(db, staff)
      expect(listNotifications(db, staff).every((n) => n.client_ref === null || theirs.rows.some((r) => r.client_ref === n.client_ref) || n.kind === 'deadline')).toBe(true)
      staffSummary = { clients: theirs.rows.length, bands: theirs.counts, notifications: told.created.map((n) => n.title) }
    }

    const regNos = (db.prepare("SELECT reg_no FROM clients WHERE reg_no IS NOT NULL AND trim(reg_no) <> ''").all() as Array<{ reg_no: string }>).map((r) => r.reg_no)
    const unreadable = regNos.filter((r) => !companyNumber(r)).length
    const today = pulseDay(db, partner)
    expect(today.items.length).toBeGreaterThan(0) // the import itself is today's change
    console.log('[real workbook activity]', JSON.stringify({
      clients: live, riskMs, bands: report.counts, practiceGaps: report.practiceGaps, topFactors: Object.entries(report.factorCounts).sort((a, b) => b[1] - a[1]).slice(0, 6),
      firstNotifications: first.created.map((n) => n.title), refreshMs, staff: staffSummary, watchedCompanies: watchedCompanies(db).size, companyNumbersUnreadable: unreadable, todaysChanges: today.counts
    }))
  }, 240_000)
})
