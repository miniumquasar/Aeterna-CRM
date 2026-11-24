/**
 * Risk (records/analytics/risk.ts): each client's score is the sum of reasons
 * a person can check, from the deadlines, fees, AML standing, onboarding
 * gaps, data issues and the client record's Companies House status; another
 * domain's source plugs in through the registry. Made-up clients only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RISK_POINTS } from '@shared/contracts/analytics'
import { riskBandFor } from '@shared/domain/risk'
import { raiseIssue } from '@main/access/issues'
import { registerRiskReasonSource, riskReport } from '@main/records/analytics'
import { day, fakePlatform, manager, NOW, partner, practice, resetPlatform, staff, type Practice } from './helpers'

/** Everything in order for a client: AML done, engagement letter recorded, the 64-8 marked provided. */
async function tidy(p: Practice, id: number): Promise<void> {
  await p.aml(id)
  await p.ok('partner', 'clients.update', { id, values: { engagementLetterOn: day(-30), email: 'made.up@example.com', phone: '07000 000000' } })
  await p.ok('partner', 'onboarding.mark', { clientId: id, requirement: 'signed_64_8', status: 'provided' })
}

describe('the risk list', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(resetPlatform)

  it('scores each reason, says where to deal with it, and ranks clients highest first', async () => {
    // Alder: accounts and CT payment overdue (the accounts by over 90 days), no AML check, no engagement letter,
    // no 64-8, an error-level data issue, fees overdue for over 90 days.
    p.setNow(new Date('2026-06-29T10:00:00Z'))
    const alder = await p.client('Alder Ltd', { yearEnd: { month: 12, day: 31 }, assignedToId: staff.id }, ['accounts', 'ct600'])
    p.setNow(new Date('2027-01-28T10:00:00Z'))
    raiseIssue(p.db, { dedupeKey: 'test:alder:utr', source: 'reference_check', kind: 'utr_check', severity: 'error', title: 'UTR fails its check', clientId: alder })
    raiseIssue(p.db, { dedupeKey: 'test:alder:vat', source: 'reference_check', kind: 'vat_check', severity: 'warning', title: 'VAT number looks odd', clientId: alder })
    p.setNow(NOW)
    await p.invoice('partner', alder, 60_000, { invoiceDate: day(-130), dueDate: day(-100) })
    const birch = await p.client('Birch LLP', {}, [], 'llp')
    await tidy(p, birch)
    const cedar = await p.client('Cedar Trust', {}, [], 'trust')
    await tidy(p, cedar)
    p.setNow(new Date('2027-01-28T10:00:00Z'))

    const report = riskReport(p.db, partner, p.now())
    expect(report.scope).toBe('practice')
    expect(report.rows.map((r) => [r.client.name, r.band])).toEqual([
      ['Alder Ltd', 'high'],
      ['Birch LLP', 'clear'],
      ['Cedar Trust', 'clear']
    ])
    const a = report.rows[0]
    // Three deadlines are overdue by 28 Jan 2027: the accounts (by 120 days), the CT payment and the CT600.
    expect(a.reasons.map((f) => [f.code, f.points])).toEqual([
      ['deadlines', RISK_POINTS.overdueFirst + 2 * RISK_POINTS.overdueMore],
      ['fees_overdue', RISK_POINTS.feesOverdue],
      ['deadlines_long', RISK_POINTS.overdueLong],
      ['aml_missing', RISK_POINTS.amlMissing],
      ['fees_long', RISK_POINTS.feesLong],
      ['engagement_letter', RISK_POINTS.engagementLetter],
      ['data_issues', RISK_POINTS.issueError + RISK_POINTS.issueWarning],
      ['authorisation_missing', RISK_POINTS.noAuthorisation]
    ])
    expect(a.score).toBe(25 + 10 + 10 + 8 + 6 + 5 + 4 + 3)
    expect(a.assignee).toEqual({ id: staff.id, name: staff.name })
    expect(a.reasons.find((f) => f.code === 'deadlines')).toMatchObject({ label: '3 deadlines overdue, the oldest by 120 days', target: { route: 'clientFile', params: { clientId: alder, tab: 'deadlines' } }, source: 'deadlines' })
    expect(a.reasons.find((f) => f.code === 'fees_overdue')?.label).toBe('£600.00 of fees overdue')
    expect(a.reasons.find((f) => f.code === 'data_issues')?.label).toBe('2 data issues open (1 marked error)')
    expect(a.reasons.find((f) => f.code === 'data_issues')?.target).toMatchObject({ route: 'issues', params: { clientId: alder } })
    expect(report.counts).toEqual({ high: 1, medium: 0, low: 0, clear: 2 })
    expect(report.reasons.find((r) => r.code === 'aml_missing')).toEqual({ code: 'aml_missing', label: 'No AML check', clients: 1 })
    expect(report.people).toEqual([{ id: staff.id, name: staff.name }])
    expect(report.sources).toEqual(['deadlines', 'fees', 'aml', 'onboarding', 'issues', 'companyStatus', 'companiesHouse', 'authorisations', 'hmrc'])
    expect(report.practiceGaps).toEqual([])
  })

  it('reads the AML standing: due diligence not complete, reviews overdue and high risk', async () => {
    const alder = await p.client('Alder Ltd')
    await p.aml(alder, { checkedOn: day(-500) })
    await p.ok('partner', 'aml.save', { values: { clientId: alder, kind: 'review', checkedOn: day(-400), riskLevel: 'high', eddDone: true, eddNotes: 'Source of funds checked', outcome: 'verified', reviewDueOn: day(-10) } })
    const amlCodes = (): string[] => riskReport(p.db, partner, NOW).rows[0].reasons.filter((f) => f.source === 'aml').map((f) => f.code)
    const overdue = riskReport(p.db, partner, NOW).rows[0]
    expect(amlCodes()).toEqual(['high_risk', 'aml_review'])
    expect(overdue.reasons.find((f) => f.code === 'aml_review')?.label).toBe('AML review overdue since 17 October 2026')
    expect(overdue.band).toBe('low') // paperwork alone keeps a client low
    await p.ok('partner', 'aml.save', { values: { clientId: alder, kind: 'review', checkedOn: day(-300), riskLevel: 'medium', outcome: 'pending' } })
    expect(amlCodes()).toEqual(['aml_incomplete'])
    expect(riskReport(p.db, partner, NOW).rows[0].reasons.find((f) => f.code === 'aml_incomplete')?.label).toBe('Customer due diligence not complete: evidence awaited')
  })

  it('reads the Companies House status on the client record, and lets a richer source supersede it', async () => {
    const alder = await p.client('Alder Ltd')
    await tidy(p, alder)
    p.db.prepare("UPDATE clients SET company_status = 'liquidation' WHERE id = ?").run(alder)
    const before = riskReport(p.db, partner, NOW).rows[0]
    expect(before.reasons.map((f) => [f.code, f.points, f.label])).toEqual([['ch_status', 30, 'Companies House status: in liquidation, on the client record']])
    expect(before.band).toBe('medium')
    // The integrations domain's daily check knows more: the same code with more points wins, and strike-off is new.
    registerRiskReasonSource({
      id: 'companiesHouse',
      reasons: (_db, clientIds) => clientIds.flatMap((clientId) => [
        { clientId, code: 'ch_status', points: 30, label: 'Companies House status: in liquidation' },
        { clientId, code: 'ch_strike_off', points: RISK_POINTS.strikeOff, label: 'Strike-off proposed at Companies House', target: { route: 'clientFile', params: { clientId, tab: 'companiesHouse' }, label: 'Open Companies House' } },
        { clientId: 9999, code: 'ch_status', points: 30, label: 'A client the person can’t see' },
        { clientId, code: '', points: 5, label: 'No code: ignored' },
        { clientId, code: 'odd', points: -3, label: 'No points: ignored' }
      ])
    })
    const after = riskReport(p.db, partner, NOW)
    expect(after.sources).toContain('companiesHouse')
    expect(after.rows[0].reasons.map((f) => [f.code, f.points, f.source])).toEqual([
      ['ch_strike_off', 35, 'companiesHouse'],
      ['ch_status', 30, 'companyStatus']
    ])
    expect(after.rows[0]).toMatchObject({ score: 65, band: 'high' })
    expect(after.reasons.map((r) => r.label)).toEqual(['Companies House status', 'Strike-off proposed'])
  })

  it('scores what HMRC last said, through the HMRC source, and names it in the filter', async () => {
    const alder = await p.client('Alder Ltd')
    const birch = await p.client('Birch Ltd')
    for (const id of [alder, birch]) await tidy(p, id)
    // Made-up figures HMRC's sync would have stored: points at the threshold and VAT overdue, in the sandbox in use.
    p.db.prepare("INSERT INTO vat_penalties (environment, client_id, active_points, threshold) VALUES ('sandbox', ?, 4, 4)").run(alder)
    p.db
      .prepare("INSERT INTO vat_liabilities (environment, client_id, charge_type, original_pence, outstanding_pence, due_date) VALUES ('sandbox', ?, 'VAT Return Debit Charge', 40000, 40000, ?)")
      .run(alder, day(-20))
    const report = riskReport(p.db, partner, NOW)
    const a = report.rows.find((r) => r.client.id === alder)
    expect(a?.reasons.map((f) => [f.code, f.points, f.source])).toEqual([
      ['vat_penalty_points', 15, 'hmrc'],
      ['vat_overdue', 12, 'hmrc']
    ])
    expect(a?.reasons.find((f) => f.code === 'vat_overdue')).toMatchObject({
      label: '£400.00 of VAT overdue at HMRC, due 7 October 2026',
      target: { route: 'clientFile', params: { clientId: alder, tab: 'hmrc' }, label: 'Open the client’s HMRC tab' }
    })
    expect(a).toMatchObject({ score: 27, band: 'medium' })
    expect(report.rows.find((r) => r.client.id === birch)?.reasons).toEqual([])
    expect(report.reasons.map((r) => r.label)).toEqual(['VAT overdue at HMRC', 'VAT penalty points'])
  })

  it('shows staff their own clients, and leaves out clients the practice no longer acts for', async () => {
    const mine = await p.client('Mine Ltd', { assignedToId: staff.id })
    await p.client('Theirs Ltd', { assignedToId: manager.id })
    const gone = await p.client('Gone Ltd', { assignedToId: staff.id })
    await p.ok('partner', 'clients.setStatus', { ids: [gone], status: 'former_client' })
    const own = riskReport(p.db, staff, NOW)
    expect(own.scope).toBe('own')
    expect(own.rows.map((r) => r.client.id)).toEqual([mine])
    expect(riskReport(p.db, partner, NOW).rows.map((r) => r.client.name)).toEqual(['Mine Ltd', 'Theirs Ltd'])
  })

  it('keeps counting a winding-down client’s overdue deadlines until they are closed, and never a former client’s', async () => {
    // Each made-up company has its accounts, CT payment and CT600 overdue by 28 Jan 2027 (07 §36.5).
    p.setNow(new Date('2026-06-29T10:00:00Z'))
    const ceased = await p.client('Ceased Ltd', { yearEnd: { month: 12, day: 31 } }, ['accounts', 'ct600'])
    const dissolved = await p.client('Dissolved Ltd', { yearEnd: { month: 12, day: 31 } }, ['accounts', 'ct600'])
    const gone = await p.client('Gone Ltd', { yearEnd: { month: 12, day: 31 } }, ['accounts', 'ct600'])
    const quiet = await p.client('Quiet Ltd')
    await p.ok('partner', 'clients.setStatus', { ids: [ceased, quiet], status: 'ceased' })
    await p.ok('partner', 'clients.setStatus', { ids: [dissolved], status: 'dissolved' })
    await p.ok('partner', 'clients.setStatus', { ids: [gone], status: 'former_client' })
    p.setNow(new Date('2027-01-28T10:00:00Z'))

    const report = riskReport(p.db, partner, p.now())
    // Scored on the deadlines alone: no AML, onboarding or other reasons for a client the practice is winding down.
    expect(report.rows.map((r) => [r.client.name, r.reasons.map((f) => f.code)])).toEqual([
      ['Ceased Ltd', ['deadlines', 'deadlines_long']],
      ['Dissolved Ltd', ['deadlines', 'deadlines_long']]
    ])
    expect(report.rows[0].reasons[0]).toMatchObject({ label: '3 deadlines overdue, the oldest by 120 days', source: 'deadlines' })
    expect(report.rows.map((r) => r.client.id)).not.toContain(gone)
    expect(report.rows.map((r) => r.client.id)).not.toContain(quiet) // winding down with nothing overdue: not listed

    // Closed, the final returns stop counting, and the client leaves the list.
    p.db.prepare("UPDATE deadlines SET status = 'not_needed', not_needed_reason = 'Final returns dealt with', done_at = '2027-01-28T10:00:00.000Z' WHERE client_id = ? AND status = 'open'").run(ceased)
    expect(riskReport(p.db, partner, p.now()).rows.map((r) => r.client.name)).toEqual(['Dissolved Ltd'])
  })

  it('reports paperwork missing for nearly every client once, as a practice-wide gap', async () => {
    const ids: number[] = []
    for (let i = 1; i <= 12; i++) ids.push(await p.client(`Client ${String(i).padStart(2, '0')}`, {}, [], 'individual'))
    await tidy(p, ids[0])
    const gaps = riskReport(p.db, partner, NOW).practiceGaps
    expect(gaps.map((g) => [g.code, g.clients])).toEqual([
      ['aml_missing', 11],
      ['engagement_letter', 11],
      ['authorisation_missing', 11]
    ])
    expect(gaps[0].text).toBe('11 of 12 clients have no record of an AML check.')
    expect(gaps[0].target).toEqual({ route: 'aml', label: 'Open AML' })
    await tidy(p, ids[1])
    expect(riskReport(p.db, partner, NOW).practiceGaps).toEqual([])
  })

  it('puts scores in bands', () => {
    expect([0, 1, 24, 25, 44, 45, 100].map(riskBandFor)).toEqual(['clear', 'low', 'low', 'medium', 'medium', 'high', 'high'])
  })

  it('answers through the registry, and saves the list as a CSV that is recorded in the audit log', async () => {
    const alder = await p.client('Alder "Quotes" Ltd')
    const report = await p.ok('manager', 'risk.report', undefined)
    expect(report.rows.map((r) => r.client.id)).toEqual([alder])
    expect(report.rows[0].reasons.map((r) => r.code)).toEqual(['aml_missing', 'engagement_letter', 'authorisation_missing'])
    fakePlatform(null)
    expect(await p.ok('manager', 'risk.exportCsv', undefined)).toEqual({ saved: false, path: null, clients: 0 })
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
    const dir = mkdtempSync(join(tmpdir(), 'aeterna-risk-'))
    try {
      const target = join(dir, 'risk')
      fakePlatform(target)
      const r = await p.ok('manager', 'risk.exportCsv', undefined)
      expect(r).toEqual({ saved: true, path: `${target}.csv`, clients: 1 })
      const text = readFileSync(`${target}.csv`, 'utf8')
      expect(text.startsWith('﻿')).toBe(true)
      expect(text).toContain('Client,Client code,Score,Band,Looked after by,Reasons')
      expect(text).toContain('"Alder ""Quotes"" Ltd",CL0001,16,Low,,No AML check recorded (8); No engagement letter recorded (5); No agent authorisation (64-8) recorded (3)')
      expect(p.audit('risk.exportCsv')[0].summary).toBe('Saved the risk list (1 client) as CSV')
      // An export stays open while the app is read-only.
      const ro = practice({ readOnly: true })
      fakePlatform(null)
      expect(await ro.ok('manager', 'risk.exportCsv', undefined)).toEqual({ saved: false, path: null, clients: 0 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
