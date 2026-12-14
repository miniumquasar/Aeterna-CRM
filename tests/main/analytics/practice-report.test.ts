/**
 * The practice report (records/analytics/practice-report.ts): real figures
 * from the domains that own them, for the whole practice or a member of
 * staff's own clients, and the same figures as a PDF naming the licensed
 * firm, saved through the backup platform and recorded in the audit log.
 * Through the registry the report and its PDF are for managers and partners,
 * as the Reports route is, and a member of staff is refused (OD-3 (a)).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { licenceLine, practiceReport, practiceReportHtml } from '@main/records/analytics'
import { day, fakePlatform, manager, NOW, partner, practice, resetPlatform, staff, type Practice } from './helpers'

describe('the practice report', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    // Alder (Sam's): accounts overdue since 30 Sep 2026, CT600 due 31 Dec 2026; an overdue invoice; an open task.
    p.setNow(new Date('2026-09-20T10:00:00Z'))
    alder = await p.client('Alder Ltd', { yearEnd: { month: 12, day: 31 }, assignedToId: staff.id }, ['accounts', 'ct600'])
    p.setNow(NOW)
    cedar = await p.client('Cedar Ltd', { assignedToId: manager.id })
    await p.client('Birch LLP', {}, [], 'llp')
    const gone = await p.client('Gone Ltd')
    await p.ok('partner', 'clients.setStatus', { ids: [gone], status: 'former_client' })
    await p.invoice('partner', alder, 100_000, { invoiceDate: day(-70), dueDate: day(-40) })
    await p.invoice('partner', cedar, 50_000, { invoiceDate: day(-5), dueDate: day(10) })
    await p.ok('partner', 'receipts.save', { values: { clientId: alder, receivedOn: day(-1), amountPence: 20_000 } })
    await p.ok('partner', 'tasks.save', { values: { title: 'Chase', clientId: alder, dueDate: day(-2), assigneeId: staff.id } })
    await p.ok('partner', 'tasks.save', { values: { title: 'Other', clientId: cedar, dueDate: day(5), assigneeId: manager.id } })
    await p.ok('partner', 'wip.save', { values: { clientId: alder, entryDate: day(-3), kind: 'fee', description: 'Advice', valuePence: 15_000 } })
    await p.aml(cedar, { riskLevel: 'high', eddDone: true, eddNotes: 'Checked' })
  })
  afterEach(resetPlatform)

  it('counts real records for the whole practice, the same way the screens they link to do', () => {
    const r = practiceReport(p.db, partner, NOW)
    expect(r).toMatchObject({ scope: 'practice', practice: 'Test Practice LLP', licensedTo: null, preparedFor: 'Pat Partner', today: '2026-10-27' })
    expect(r.clients).toMatchObject({ live: 3, noLonger: 1 })
    expect(r.clients.byStatus).toEqual([
      { key: 'active', label: 'Active', count: 3 },
      { key: 'former_client', label: 'Former client', count: 1 }
    ])
    expect(r.clients.byType).toEqual([
      { key: 'company', label: 'Limited company', count: 3 },
      { key: 'llp', label: 'LLP', count: 1 }
    ])
    expect(r.deadlines).toMatchObject({ overdue: 2, within30: 0, within90: 1 })
    expect(r.deadlines.byKind.map((d) => [d.kind, d.overdue, d.within90])).toEqual([
      ['accounts', 1, 0],
      ['ct_payment', 1, 0],
      ['ct600', 0, 1]
    ])
    expect(r.money).toMatchObject({ invoicedPence: 150_000, receivedPence: 20_000, owedPence: 130_000, overduePence: 80_000, creditPence: 0, unbilledWipPence: 15_000, clientsOwing: 2 })
    expect(r.money.aged.map((b) => [b.key, b.pence])).toEqual([
      ['current', 50_000],
      ['days1to30', 0],
      ['days31to60', 80_000],
      ['days61to90', 0],
      ['over90', 0]
    ])
    expect(r.money.topOwing.map((o) => [o.client.name, o.owedPence, o.overduePence])).toEqual([
      ['Alder Ltd', 80_000, 80_000],
      ['Cedar Ltd', 50_000, 0]
    ])
    expect(r.work).toEqual({ openTasks: 2, overdueTasks: 1, unbilledEntries: 1 })
    expect(r.compliance).toMatchObject({ amlNoCheck: 2, amlReviewOverdue: 0, amlHighRisk: 1, openIssues: 0, issuesNeedFixing: 0 })
    expect(r.compliance.clientsWithGaps).toBe(3)
    expect(r.compliance.onboardingGaps).toBeGreaterThan(0)
  })

  it('covers only a member of staff’s own clients and work', () => {
    const r = practiceReport(p.db, staff, NOW)
    expect(r.scope).toBe('own')
    expect(r.clients).toMatchObject({ live: 1, noLonger: 0 })
    expect(r.deadlines).toMatchObject({ overdue: 2, within30: 0, within90: 1 })
    expect(r.money.topOwing.map((o) => o.client.name)).toEqual(['Alder Ltd'])
    expect(r.work).toEqual({ openTasks: 1, overdueTasks: 1, unbilledEntries: 1 })
  })

  it('prints the practice and the licence line on the page, with everything escaped', () => {
    p.db.prepare("UPDATE clients SET name = '<script>alert(1)</script> & Co' WHERE id = ?").run(alder)
    const r = practiceReport(p.db, partner, NOW)
    const html = practiceReportHtml({ ...r, practice: 'Made Up & Partners', licensedTo: 'Made Up Accountants Ltd' })
    expect(html).toContain('AETERNA CRM · Licensed to Made Up Accountants Ltd')
    expect(html).toContain('Made Up &amp; Partners — practice report')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co')
    expect(html).not.toContain('<script>')
    expect(html).toContain('27 October 2026 · prepared for Pat Partner · the whole practice')
    expect(html).toContain('<footer>')
    expect(html).toContain('£1,300.00')
    expect(licenceLine(null)).toBe('Free trial copy — not yet licensed')
    expect(practiceReportHtml({ ...r, scope: 'own' })).toContain('the clients assigned to you')
  })

  it('saves the PDF where the person chooses, named for the firm, and records it; a cancelled dialog saves nothing', async () => {
    fakePlatform(null)
    expect(await p.ok('manager', 'reports.exportPdf', undefined)).toEqual({ saved: false, path: null })
    expect(p.audit('reports.exportPdf')).toEqual([])
    const dir = mkdtempSync(join(tmpdir(), 'aeterna-report-'))
    try {
      const target = join(dir, 'Practice report - Test Practice LLP - 2026-10-27')
      const fake = fakePlatform(target)
      const r = await p.ok('manager', 'reports.exportPdf', undefined)
      expect(r).toEqual({ saved: true, path: `${target}.pdf` })
      expect(readFileSync(`${target}.pdf`, 'utf8')).toContain('Test Practice LLP — practice report')
      expect(fake.html[0]).toContain('Free trial copy — not yet licensed')
      expect(p.audit('reports.exportPdf')[0]).toMatchObject({ actor_name: 'Morgan Manager', summary: 'Saved the practice report as a PDF (the whole practice)' })
      // Reports is for managers and partners, as its route is (OD-3 (a)): staff are refused the report and its PDF.
      expect(await p.refused('staff', 'reports.practice', undefined)).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can see the practice report.' })
      expect(await p.refused('staff', 'reports.exportPdf', undefined)).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can save the practice report as a PDF.' })
      expect(p.audit('reports.exportPdf')).toHaveLength(1)
      // Exporting stays open while the app is read-only.
      const ro = practice({ readOnly: true })
      fakePlatform(null)
      expect(await ro.ok('partner', 'reports.exportPdf', undefined)).toEqual({ saved: false, path: null })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
