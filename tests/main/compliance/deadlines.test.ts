import { beforeEach, describe, expect, it, vi } from 'vitest'
import { personLinks } from '@main/auth/person-links'
import { registeredJobs } from '@main/jobs'
import {
  clearDeadlineFiledListeners,
  clearDeadlineLinkSources,
  countOpenDeadlines,
  deadlineSubjectKey,
  deadlineSummary,
  openDeadlines,
  recordApiSubmission,
  regenerateAllDeadlines,
  regenerateDeadlines,
  registerDeadlineFiledListener,
  type ClosedDeadline
} from '@main/records/compliance'
import { notify } from '@main/access/notify'
import { afterDeadlineClosed, deadlineClientsSql, isDeadlineClient, isWindingDown, setHistoric } from '@main/records/compliance/deadlines'
import { DEADLINE_FIELDS } from '@main/records/compliance/listeners'
import { setStopDates } from '@main/records/clients'
import { deadlineHealth } from '@main/records/compliance/health'
import { searchWords } from '@main/db/sql'
import { refreshNotifications } from '@main/services/scheduler'
import { DEFAULT_DUE_WINDOW, DUE_WINDOWS, DUE_WINDOW_DAYS, LATER_AFTER_DAYS, type DeadlineAssigneeFilter, type DeadlineFacets, type DeadlineRow, type DueWindow } from '@shared/contracts/compliance'
import { addDays, daysBetween } from '@shared/domain/dates'
import { DEADLINE_KINDS, DEADLINE_KIND_INFO, DEADLINE_RULES_VERSION, type DeadlineKind } from '@shared/domain/deadlines'
import type { Actor } from '@shared/domain/roles'
import { registerAllForTest } from '../../helpers/ipc'
import { NOW, TODAY, manager, partner, practice, staff, type Practice } from './helpers'

const ALDER = {
  yearEnd: { month: 3, day: 31 },
  incorporationDate: '2014-06-02',
  companyNumber: '01234567',
  vatStagger: '1'
}

describe('deadlines worked out from a client’s facts', () => {
  let p: Practice
  let alder: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'ct600', 'vat', 'confirmation_statement'])
  })

  it('adds the current cycle and the year in progress from the services and dates, each with its basis and the client’s assignee', () => {
    const rows = p.deadlines(alder)
    expect(rows.map((r) => [r.kind, r.period_end, r.due_date])).toEqual([
      ['vat_return', '2026-09-30', '2026-11-07'],
      ['accounts', '2026-03-31', '2026-12-31'],
      ['ct_payment', '2026-03-31', '2027-01-01'],
      ['vat_return', '2026-12-31', '2027-02-07'],
      ['ct600', '2026-03-31', '2027-03-31'],
      ['vat_return', '2027-03-31', '2027-05-07'],
      ['confirmation_statement', '2027-06-02', '2027-06-16'],
      ['vat_return', '2027-06-30', '2027-08-07'],
      // The year in progress (P7.28): the year to 31 Mar 2027 has started, so it is stored though due more than a year ahead.
      ['accounts', '2027-03-31', '2027-12-31'],
      ['ct_payment', '2027-03-31', '2028-01-01'],
      ['ct600', '2027-03-31', '2028-03-31']
    ])
    expect(rows.every((r) => r.status === 'open' && r.assignee_id === staff.id)).toBe(true)
    expect(rows.find((r) => r.kind === 'accounts')?.basis).toBe('Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)')
    // Each change that added some is in the audit log, named for the person who made it, with the rule each row came under.
    expect(p.audit('deadlines.regenerate').length).toBeGreaterThan(0)
    expect(p.audit('deadlines.regenerate').every((a) => a.actor_name === partner.name && a.client_id === alder)).toBe(true)
    const reasons = p.audit('deadlines.regenerate').flatMap((a) => (a.after as { added: Array<{ deadline: string; reason: string }> }).added)
    expect(reasons.filter((r) => r.reason === 'period_started').map((r) => r.deadline)).toEqual([
      'Annual accounts · Year ending 31 Mar 2027 · due 31 Dec 2027',
      'Corporation Tax payment · Year ending 31 Mar 2027 · due 1 Jan 2028',
      'Corporation Tax return · Year ending 31 Mar 2027 · due 31 Mar 2028'
    ])
    expect(reasons.filter((r) => r.reason !== 'period_started').every((r) => r.reason === 'due_within_year')).toBe(true)
    // Only the rows: no task, and nothing announced (a notice comes only within the alert window).
    expect(p.db.prepare('SELECT count(*) AS n FROM tasks').get()).toEqual({ n: 0 })
    expect(p.db.prepare('SELECT count(*) AS n FROM notification_seen').get()).toEqual({ n: 0 })
  })

  it('moves to a new year end: the ended period and its CT rows stay, the year in progress moves, and the period between is taken as shortened (DC-17)', async () => {
    const before = p.deadlines(alder)
    const [accounts, yearInProgress] = before.filter((r) => r.kind === 'accounts')
    const ct600 = before.filter((r) => r.kind === 'ct600')
    const payment = before.filter((r) => r.kind === 'ct_payment')
    expect([accounts, yearInProgress, ...ct600, ...payment].map((r) => r.period_end)).toEqual(['2026-03-31', '2027-03-31', '2026-03-31', '2027-03-31', '2026-03-31', '2027-03-31'])
    await p.ok('partner', 'deadlines.markFiled', { id: accounts.id, doneOn: '2026-10-20', reference: 'CH barcode X1Y2Z3' })
    await p.ok('partner', 'clients.update', { id: alder, values: { yearEnd: { month: 6, day: 30 } } })
    const rows = p.deadlines(alder)
    // The accounts to 31 Mar 2026 are on file, so no year to 30 Jun 2026 overlapping them: the period after them runs to the new year end, taken as shortened.
    const starts = p.db.prepare("SELECT period_start, period_end, due_date, status FROM deadlines WHERE client_id = ? AND kind = 'accounts' ORDER BY period_end").all(alder)
    expect(starts.map((r) => Object.values(r as object))).toEqual([
      [null, '2026-03-31', '2026-12-31', 'filed'],
      ['2026-04-01', '2026-06-30', '2027-03-31', 'open'],
      [null, '2027-06-30', '2028-03-31', 'open']
    ])
    const transitional = rows.find((r) => r.kind === 'accounts' && r.period_end === '2026-06-30')!
    expect(transitional.basis).toContain('so it is taken as shortened: check the accounting period with Companies House')
    // The year in progress moves onto the year to 30 Jun 2027, which it shares most with.
    expect(rows.find((r) => r.kind === 'accounts' && r.period_end === '2027-06-30')?.id).toBe(yearInProgress.id)
    // The ended period's Corporation Tax rows stay, with the same ids; the year in progress's move; the shortened period's are new. All with the client's person.
    const ct600After = rows.filter((r) => r.kind === 'ct600')
    expect(ct600After.map((r) => [r.period_end, r.due_date, r.assignee_id])).toEqual([
      ['2026-03-31', '2027-03-31', staff.id],
      ['2026-06-30', '2027-06-30', staff.id],
      ['2027-06-30', '2028-06-30', staff.id]
    ])
    expect([ct600After[0].id, ct600After[2].id]).toEqual([ct600[0].id, ct600[1].id])
    expect(ct600.map((r) => r.id)).not.toContain(ct600After[1].id)
    const paymentAfter = rows.filter((r) => r.kind === 'ct_payment')
    expect(paymentAfter.map((r) => [r.period_end, r.due_date, r.assignee_id])).toEqual([
      ['2026-03-31', '2027-01-01', staff.id],
      ['2026-06-30', '2027-04-01', staff.id],
      ['2027-06-30', '2028-04-01', staff.id]
    ])
    expect([paymentAfter[0].id, paymentAfter[2].id]).toEqual([payment[0].id, payment[1].id])
    const last = p.audit('deadlines.regenerate').at(-1)!
    expect(last.summary).toBe('Worked out Alder Bakeries Ltd’s deadlines again: added 3, moved 3')
    const after = last.after as { removed: string[]; moved: Array<{ before: { period_end: string }; after: { period_end: string } }> }
    expect(after.removed).toEqual([])
    expect(after.moved.map((m) => [m.before.period_end, m.after.period_end])).toEqual([
      ['2027-03-31', '2027-06-30'],
      ['2027-03-31', '2027-06-30'],
      ['2027-03-31', '2027-06-30']
    ])
  })

  it('takes away a removed service’s open deadlines and brings them back when it returns', async () => {
    const services = await p.ok('partner', 'clients.services', { clientId: alder })
    const vat = services.find((s) => s.service === 'vat')!
    await p.ok('partner', 'clients.removeService', { id: vat.id })
    expect(p.deadlines(alder).some((r) => r.kind === 'vat_return')).toBe(false)
    await p.ok('partner', 'clients.saveService', { clientId: alder, values: { service: 'vat', frequency: 'quarterly' } })
    expect(p.deadlines(alder).filter((r) => r.kind === 'vat_return')).toHaveLength(4)
  })

  it('keeps a deadline a person worked on, or one overdue, when its service goes, and brings each back on the same row when it returns', async () => {
    const vatRows = (): Array<{ id: number; period_end: string; status: string; rule: string; note: string | null; assignee_id: number | null; not_needed_reason: string | null }> =>
      p.db.prepare("SELECT id, period_end, status, rule, note, assignee_id, not_needed_reason FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end").all(alder) as never
    const [overdue, noted, handed, linked] = vatRows()
    expect([overdue, noted, handed, linked].map((r) => r.period_end)).toEqual(['2026-09-30', '2026-12-31', '2027-03-31', '2027-06-30'])
    // Overdue, as worked out under an older reading; a note; given to someone by hand; and a submission linked to it.
    p.db.prepare("UPDATE deadlines SET due_date = '2026-10-01' WHERE id = ?").run(overdue.id)
    p.db.prepare('UPDATE deadlines SET note = ? WHERE id = ?').run('Waiting for the bank statements', noted.id)
    await p.ok('manager', 'deadlines.assign', { ids: [handed.id], userId: manager.id })
    // No channel leaves a submission on an open deadline (logging one files it, reopening unlinks it), so this one is written directly.
    p.db
      .prepare("INSERT INTO hmrc_submission_log (client_id, kind, period_end, submitted_on, deadline_id, created_at, updated_at) VALUES (?, 'vat_return', '2027-06-30', '2026-10-26', ?, ?, ?)")
      .run(alder, linked.id, NOW.toISOString(), NOW.toISOString())

    const services = await p.ok('partner', 'clients.services', { clientId: alder })
    await p.ok('partner', 'clients.removeService', { id: services.find((s) => s.service === 'vat')!.id })
    const kept = vatRows()
    expect(kept.map((r) => [r.id, r.status, r.rule])).toEqual([overdue, noted, handed, linked].map((r) => [r.id, 'not_needed', `retired:vat.1m7d@${DEADLINE_RULES_VERSION}`]))
    expect(kept.map((r) => r.not_needed_reason!.replace(/^.*because it /, ''))).toEqual(['is overdue.', 'has a note.', 'was given to someone by hand.', 'has an HMRC submission linked to it.'])
    expect(openDeadlines(p.db, partner, { includeOverdue: true, kind: 'vat_return', now: NOW })).toEqual([])
    expect(p.audit('deadlines.regenerate').at(-1)!.summary).toBe('Worked out Alder Bakeries Ltd’s deadlines again: kept 4 that no longer applied as not needed')

    await p.ok('partner', 'clients.saveService', { clientId: alder, values: { service: 'vat', frequency: 'quarterly' } })
    const back = vatRows()
    expect(back.map((r) => [r.id, r.status, r.rule, r.not_needed_reason])).toEqual([overdue, noted, handed, linked].map((r) => [r.id, 'open', `vat.1m7d@${DEADLINE_RULES_VERSION}`, null]))
    expect(back[1].note).toBe('Waiting for the bank statements')
    expect(back[2].assignee_id).toBe(manager.id)
    expect(p.deadlines(alder).find((r) => r.id === overdue.id)?.due_date).toBe('2026-11-07')
    expect(p.audit('deadlines.regenerate').at(-1)!.summary).toBe('Worked out Alder Bakeries Ltd’s deadlines again: brought back 4 that apply again')
  })

  it('retires a deadline a task links to when its service goes, never deleting it, and brings it back on the same row with the task still linked (C15.3c)', async () => {
    type VatRow = { id: number; period_end: string; status: string; rule: string; not_needed_reason: string | null }
    const vatRows = (): VatRow[] => p.db.prepare("SELECT id, period_end, status, rule, not_needed_reason FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end").all(alder) as VatRow[]
    const linkOf = (taskId: number): number | null => (p.db.prepare('SELECT deadline_id FROM tasks WHERE id = ?').get(taskId) as { deadline_id: number | null }).deadline_id
    const removeVat = async (): Promise<void> => {
      const services = await p.ok('partner', 'clients.services', { clientId: alder })
      await p.ok('partner', 'clients.removeService', { id: services.find((s) => s.service === 'vat')!.id })
    }
    const addVat = (): Promise<unknown> => p.ok('partner', 'clients.saveService', { clientId: alder, values: { service: 'vat', frequency: 'quarterly' } })
    const [open, done, two, none] = vatRows()
    expect([open, done, two, none].map((r) => r.period_end)).toEqual(['2026-09-30', '2026-12-31', '2027-03-31', '2027-06-30'])
    // Nothing else touches them: none is overdue, noted or given away by hand.
    expect(p.db.prepare("SELECT count(*) AS n FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND (note IS NOT NULL OR assignee_id IS NOT ? OR due_date < ?)").get(alder, staff.id, TODAY)).toEqual({ n: 0 })
    // An open task, a task already done, two tasks, and no task at all.
    const task = (title: string, deadlineId: number): Promise<{ id: number }> => p.ok('staff', 'tasks.save', { values: { title, deadlineId } })
    const openTask = await task('Gather the VAT records', open.id)
    const doneTask = await task('Reconcile the VAT account', done.id)
    await p.ok('staff', 'tasks.setStatus', { id: doneTask.id, status: 'done' })
    const twoTasks = [await task('Chase the purchase invoices', two.id), await task('Check the fuel scale charge', two.id)]

    await removeVat()
    const kept = vatRows()
    expect(kept.map((r) => r.id)).toEqual([open.id, done.id, two.id])
    expect(kept.map((r) => [r.status, r.rule])).toEqual([open, done, two].map(() => ['not_needed', `retired:vat.1m7d@${DEADLINE_RULES_VERSION}`]))
    expect(kept.map((r) => r.not_needed_reason)).toEqual([
      'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it has a task linked to it.',
      'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it has a task linked to it.',
      'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it has 2 tasks linked to it.'
    ])
    // The row no task links to went; every task still points at its own row.
    expect(p.db.prepare('SELECT count(*) AS n FROM deadlines WHERE id = ?').get(none.id)).toEqual({ n: 0 })
    expect([openTask, doneTask, ...twoTasks].map((t) => linkOf(t.id))).toEqual([open.id, done.id, two.id, two.id])
    expect(p.audit('deadlines.regenerate').at(-1)!.summary).toBe('Worked out Alder Bakeries Ltd’s deadlines again: removed 1 that no longer applied, kept 3 that no longer applied as not needed')

    await addVat()
    const back = vatRows()
    expect(back.slice(0, 3).map((r) => [r.id, r.status, r.rule, r.not_needed_reason])).toEqual([open, done, two].map((r) => [r.id, 'open', `vat.1m7d@${DEADLINE_RULES_VERSION}`, null]))
    // The quarter no task held is added again as a fresh row.
    expect(back.map((r) => [r.period_end, r.status])).toEqual(['2026-09-30', '2026-12-31', '2027-03-31', '2027-06-30'].map((d) => [d, 'open']))
    expect([openTask, doneTask, ...twoTasks].map((t) => linkOf(t.id))).toEqual([open.id, done.id, two.id, two.id])
    expect((await p.ok('staff', 'tasks.get', { id: openTask.id })).deadline).toMatchObject({ id: open.id, status: 'open' })
    expect(p.audit('deadlines.regenerate').at(-1)!.summary).toBe('Worked out Alder Bakeries Ltd’s deadlines again: added 1, brought back 3 that apply again')

    // Not vacuous: it is work's registered link source that keeps them. Without it the rows are deleted, and
    // tasks.deadline_id (ON DELETE SET NULL) is cut without a word (07 §36.1, DC-18).
    clearDeadlineLinkSources()
    try {
      await removeVat()
      expect(vatRows()).toEqual([])
      expect([openTask, doneTask, ...twoTasks].map((t) => linkOf(t.id))).toEqual([null, null, null, null])
    } finally {
      registerAllForTest()
    }
  })

  it('takes a kept deadline with the client to its new person, so it comes back with them', async () => {
    const overdue = p.deadlines(alder).find((r) => r.kind === 'vat_return')!
    p.db.prepare("UPDATE deadlines SET due_date = '2026-10-01' WHERE id = ?").run(overdue.id)
    const services = await p.ok('partner', 'clients.services', { clientId: alder })
    await p.ok('partner', 'clients.removeService', { id: services.find((s) => s.service === 'vat')!.id })
    expect(p.deadlines(alder).find((r) => r.id === overdue.id)?.status).toBe('not_needed')
    await p.ok('partner', 'clients.assign', { ids: [alder], userId: partner.id })
    expect(p.audit('deadlines.followAssignment').at(-1)!.summary).toBe('7 open deadlines and 1 deadline kept as not needed went with the client to Pat Partner')
    await p.ok('partner', 'clients.saveService', { clientId: alder, values: { service: 'vat', frequency: 'quarterly' } })
    expect(p.deadlines(alder).find((r) => r.id === overdue.id)).toMatchObject({ status: 'open', assignee_id: partner.id })
  })

  it('brings rows up to a new version of the rules with one line for the practice, and no “moved” on the client', async () => {
    const accounts = p.deadlines(alder).find((r) => r.kind === 'accounts')!
    await p.ok('partner', 'deadlines.markFiled', { id: accounts.id, doneOn: '2026-10-20' })
    // As if the rows had been worked out under the previous version.
    p.db.prepare("UPDATE deadlines SET rule = replace(rule, ?, '@2026.01') WHERE client_id = ?").run(`@${DEADLINE_RULES_VERSION}`, alder)
    const regenerated = p.audit('deadlines.regenerate').length
    expect(regenerateAllDeadlines(p.db, { actor: partner, now: NOW })).toEqual({ clients: 1, added: 0, removed: 0, updated: 0 })
    expect(p.audit('deadlines.regenerate')).toHaveLength(regenerated)
    const lines = p.audit('deadlines.reversion')
    expect(lines.map((l) => [l.summary, l.client_id])).toEqual([[`Brought 10 open deadlines for 1 client up to the deadline rules ${DEADLINE_RULES_VERSION}: only the rule’s version changed, not a date or reason`, null]])
    const rules = p.db.prepare('SELECT status, rule FROM deadlines WHERE client_id = ? ORDER BY id').all(alder) as Array<{ status: string; rule: string }>
    // The filed one is history: it keeps the rule it was worked out under.
    expect(rules.filter((r) => r.status === 'open').every((r) => r.rule.endsWith(`@${DEADLINE_RULES_VERSION}`))).toBe(true)
    expect(rules.filter((r) => r.status === 'filed').map((r) => r.rule)).toEqual(['accounts.private.9m@2026.01'])
    // A second run has nothing to do.
    regenerateAllDeadlines(p.db, { actor: partner, now: NOW })
    expect(p.audit('deadlines.reversion')).toHaveLength(1)
  })

  it('changes nothing, and writes nothing to the audit log, when nothing has changed', () => {
    const before = p.ipc.auditCount()
    expect(regenerateDeadlines(p.db, alder, { actor: partner, now: NOW })).toEqual({ added: 0, revived: 0, reinstated: 0, removed: 0, retired: 0, updated: 0, moved: 0, reversioned: 0, closedByRegister: 0 })
    expect(regenerateAllDeadlines(p.db, { actor: partner, now: NOW })).toEqual({ clients: 1, added: 0, removed: 0, updated: 0 })
    expect(p.ipc.auditCount()).toBe(before)
  })

  it('keeps an open deadline that has become overdue, and adds the next ones as time goes on', () => {
    const later = new Date('2027-01-10T09:00:00Z')
    const r = regenerateDeadlines(p.db, alder, { actor: null, now: later })
    expect(r.removed).toBe(0)
    expect(r.added).toBeGreaterThan(0)
    const rows = p.deadlines(alder)
    expect(rows.find((x) => x.kind === 'vat_return' && x.period_end === '2026-09-30')?.status).toBe('open')
    expect(rows.some((x) => x.kind === 'vat_return' && x.period_end === '2027-09-30')).toBe(true)
    // The background check is a system entry in the audit log.
    expect(p.audit('deadlines.regenerate').at(-1)!.actor_name).toBe('AETERNA CRM')
  })

  it('leaves no-longer clients alone and brings their deadlines back when they return', async () => {
    const open = (): number => countOpenDeadlines(p.db, partner, { includeOverdue: true, now: NOW })
    expect(open()).toBe(11)
    await p.ok('partner', 'clients.setStatus', { ids: [alder], status: 'former_client' })
    expect(open()).toBe(0)
    expect(p.deadlines(alder)).toHaveLength(11)
    await p.ok('partner', 'clients.setStatus', { ids: [alder], status: 'active' })
    expect(open()).toBe(11)
    const forClient = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(forClient.open).toHaveLength(11)
    expect(forClient.cannotWorkOut).toEqual([])
  })

  it('says what’s missing before a service’s deadlines can be worked out', async () => {
    const bare = await p.client('Birch Builders Ltd', {}, ['accounts', 'vat', 'pension'])
    const r = await p.ok('staff', 'deadlines.forClient', { clientId: bare }).catch(() => null)
    expect(r).toBeNull() // not staff's client
    const mine = await p.ok('partner', 'deadlines.forClient', { clientId: bare })
    expect(mine.open).toEqual([])
    expect(mine.hasDeadlineServices).toBe(true)
    expect(mine.cannotWorkOut.map((n) => [n.serviceLabel, n.fix])).toEqual([
      ['Annual accounts', 'record'],
      ['VAT returns', 'record'],
      ['Auto-enrolment', 'registers']
    ])
  })

  it('follows a pension’s duties start date, closing a re-declaration the register shows as made', async () => {
    const pension = await p.ok('partner', 'clients.savePension', { clientId: alder, values: { provider: 'NEST', dutiesStartDate: '2017-10-01' } })
    const re = (): ReturnType<Practice['deadlines']> => p.deadlines(alder).filter((r) => r.kind === 'pension_redeclaration')
    expect(re().map((r) => [r.period_end, r.due_date, r.status, r.source])).toEqual([['2026-10-01', '2027-02-28', 'open', `pension:${pension.id}`]])
    await p.ok('partner', 'clients.savePension', { clientId: alder, id: pension.id, values: { declarationDate: '2026-10-15', declarationStatus: 'made' } })
    // Made: closed, and the next one, three years on, is on the list at once (P7.28's rule (c)).
    expect(re().map((r) => [r.period_end, r.due_date, r.status])).toEqual([
      ['2026-10-01', '2027-02-28', 'filed'],
      ['2029-10-01', '2030-02-28', 'open']
    ])
    await p.ok('partner', 'clients.removePension', { id: pension.id })
    // A closed deadline is history: it stays. The next one, untouched, goes with the pension.
    expect(re().map((r) => r.status)).toEqual(['filed'])
  })

  it('puts the late filer’s next accounts on the list at once, live and overdue, when the rules run straight after the filing', async () => {
    // Accounts to 31 Mar 2024, in the workbook still open; those to 31 Mar 2025, due 31 Dec 2025, were too long overdue to be added with the client.
    const elm = await p.client('Elm Bakers Ltd', { ...ALDER, companyNumber: '07222222', assignedToId: staff.id }, ['accounts'])
    const old = Number(
      p.db
        .prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, assignee_id, created_at, updated_at) VALUES (?, 'accounts', '2024-03-31', '2024-12-31', 'From the workbook', 'imported', ?, ?, ?)")
        .run(elm, staff.id, NOW.toISOString(), NOW.toISOString()).lastInsertRowid
    )
    const accounts = (): Array<[string, string, string]> => p.deadlines(elm).map((r) => [r.period_end, r.due_date, r.status])
    expect(accounts()).toEqual([
      ['2024-03-31', '2024-12-31', 'open'],
      ['2026-03-31', '2026-12-31', 'open'],
      ['2027-03-31', '2027-12-31', 'open']
    ])
    const filedOn = new Date('2026-10-31T10:00:00Z')
    p.setNow(filedOn)
    // The background check keeps the 31-day lookback: nothing is added.
    expect(regenerateDeadlines(p.db, elm, { actor: null, now: filedOn }).added).toBe(0)
    // Marking it filed works the rules out again in the same transaction (afterDeadlineClosed, P7.29), so the next one is added whatever its due date, and the result says so.
    const r = await p.ok('partner', 'deadlines.markFiled', { id: old, doneOn: '2026-10-31' })
    expect(r.note).toBe('Next: Annual accounts for year ending 31 Mar 2025 was due on 31 Dec 2025; it is now on the list as overdue.')
    expect(accounts()).toEqual([
      ['2024-03-31', '2024-12-31', 'filed'],
      ['2025-03-31', '2025-12-31', 'open'],
      ['2026-03-31', '2026-12-31', 'open'],
      ['2027-03-31', '2027-12-31', 'open']
    ])
    const next = openDeadlines(p.db, partner, { includeOverdue: true, clientId: elm, now: filedOn })[0]
    expect([next.periodEnd, next.urgency, next.assignee?.id]).toEqual(['2025-03-31', 'overdue', staff.id])
    expect(p.db.prepare('SELECT historic, origin FROM deadlines WHERE id = ?').get(next.id)).toEqual({ historic: 0, origin: 'generated' })
    expect((p.audit('deadlines.regenerate').at(-1)!.after as { added: unknown }).added).toEqual([{ deadline: 'Annual accounts · Year ending 31 Mar 2025 · due 31 Dec 2025', reason: 'next_after_closed' }])
    // A second run with the same facts writes nothing.
    expect(regenerateDeadlines(p.db, elm, { actor: null, now: filedOn })).toMatchObject({ added: 0, removed: 0, updated: 0 })
  })

  it('moves open deadlines with the client when it is given to someone else, but not one given away by hand', async () => {
    const rows = p.deadlines(alder)
    await p.ok('manager', 'deadlines.assign', { ids: [rows[0].id], userId: manager.id })
    await p.ok('manager', 'clients.assign', { ids: [alder], userId: partner.id })
    const after = p.deadlines(alder)
    expect(after.find((r) => r.id === rows[0].id)?.assignee_id).toBe(manager.id)
    expect(after.filter((r) => r.id !== rows[0].id).every((r) => r.assignee_id === partner.id)).toBe(true)
    expect(p.audit('deadlines.followAssignment').at(-1)!.summary).toBe('10 open deadlines went with the client to Pat Partner')
  })
})

describe('winding-down clients stay on the deadline lists (C15.21, 07 §36.5)', () => {
  let p: Practice
  let alder: number
  const open = (): number => countOpenDeadlines(p.db, partner, { includeOverdue: true, now: NOW })
  const listed = (): number[] => openDeadlines(p.db, partner, { includeOverdue: true, now: NOW }).filter((r) => r.client.id === alder).map((r) => r.id)
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'ct600', 'vat', 'confirmation_statement'])
  })

  it('tells a deadline client from a former one, in TypeScript and in SQL alike', () => {
    const standings = [
      { status: 'active', companyStatus: null },
      { status: 'ceased', companyStatus: null },
      { status: 'dissolved', companyStatus: 'dissolved' },
      { status: 'active', companyStatus: 'dissolved' },
      { status: 'former_client', companyStatus: null },
      { status: 'former_client', companyStatus: 'dissolved' }
    ]
    expect(standings.map((c) => [isDeadlineClient(c), isWindingDown(c)])).toEqual([
      [true, false],
      [true, true],
      [true, true],
      [true, true],
      [false, false],
      [false, false]
    ])
    for (const c of standings) {
      p.db.prepare('UPDATE clients SET status = ?, company_status = ? WHERE id = ?').run(c.status, c.companyStatus, alder)
      const inSql = p.db.prepare(`SELECT count(*) AS n FROM clients c WHERE c.id = ? AND ${deadlineClientsSql('c')}`).get(alder) as { n: number }
      expect(inSql.n === 1).toBe(isDeadlineClient(c))
    }
    expect(() => deadlineClientsSql('c; DROP TABLE clients')).toThrow(/Unsafe table alias/)
  })

  it('keeps a Ceased client’s final returns on every list and count, but adds nothing opening after today without the day it ceased', async () => {
    const before = listed()
    expect(open()).toBe(11)
    await p.ok('partner', 'clients.setStatus', { ids: [alder], status: 'ceased' })
    expect(open()).toBe(11)
    expect(listed()).toEqual(before)
    const file = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(file.noLonger).toBe(false)
    expect(file.open.map((r) => r.id)).toEqual(expect.arrayContaining(before))
    expect(file.open).toHaveLength(11)
    // Winding down without the day it ceased: nothing hidden, and no stop to show yet.
    expect(file).toMatchObject({ hiddenOpen: 0, stoppedOn: null, tradingStoppedOn: null })
    // The background check later on: a live client gets the VAT quarter to 30 Sep 2027 (opening 1 Jul 2027); a winding-down one does not.
    const later = new Date('2027-01-10T09:00:00Z')
    regenerateAllDeadlines(p.db, { actor: null, now: later })
    const rows = p.deadlines(alder)
    expect(rows.some((r) => r.kind === 'vat_return' && r.period_end === '2027-09-30')).toBe(false)
    // Nothing it had is taken away: the rows due before stay open.
    expect(rows.filter((r) => before.includes(r.id)).every((r) => r.status === 'open')).toBe(true)
  })

  it('keeps a company dissolved at Companies House on the lists too', () => {
    p.db.prepare("UPDATE clients SET company_status = 'dissolved' WHERE id = ?").run(alder)
    regenerateDeadlines(p.db, alder, { actor: null, now: NOW })
    expect(open()).toBe(11)
    expect(listed()).toHaveLength(11)
  })

  it('hides a former client’s rows from every list, and works none out for them', async () => {
    await p.ok('partner', 'clients.setStatus', { ids: [alder], status: 'former_client' })
    expect(open()).toBe(0)
    expect(listed()).toEqual([])
    const file = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(file).toMatchObject({ noLonger: true, open: [], cannotWorkOut: [] })
    // Hidden, but counted for the client file: "{n} open deadlines are hidden because {client} is a former client" (07 §36.5).
    expect(file.hiddenOpen).toBe(11)
    // Not vacuous: a row closed, or kept as history, is not one of the hidden open ones.
    const [first, second] = p.deadlines(alder)
    p.db.prepare("UPDATE deadlines SET status = 'filed', done_on = '2026-10-01', done_at = '2026-10-01T09:00:00.000Z' WHERE id = ?").run(first.id)
    p.db.prepare('UPDATE deadlines SET historic = 1 WHERE id = ?').run(second.id)
    expect((await p.ok('partner', 'deadlines.forClient', { clientId: alder })).hiddenOpen).toBe(9)
    const later = new Date('2027-01-10T09:00:00Z')
    expect(regenerateAllDeadlines(p.db, { actor: null, now: later }).clients).toBe(0)
    expect(p.deadlines(alder)).toHaveLength(11)
  })

  it('works the deadlines out again when a stop date changes, so nothing opening after the day the business ceased stays', () => {
    expect([...DEADLINE_FIELDS]).toEqual(expect.arrayContaining(['ceasedOn', 'tradingCeasedOn']))
    setStopDates(p.db, partner, { clientId: alder, ceasedOn: '2026-12-31' }, NOW)
    const vat = p.deadlines(alder).filter((r) => r.kind === 'vat_return')
    expect(vat.map((r) => r.period_end)).toEqual(['2026-09-30', '2026-12-31'])
    expect(vat[1].basis).toContain('the business stopped on')
    setStopDates(p.db, partner, { clientId: alder, ceasedOn: null }, NOW)
    expect(p.deadlines(alder).filter((r) => r.kind === 'vat_return').map((r) => r.period_end)).toEqual(['2026-09-30', '2026-12-31', '2027-03-31', '2027-06-30'])
  })

  it('gives the client file the stop dates, and hides nothing of a stopped client’s', async () => {
    expect(await p.ok('partner', 'deadlines.forClient', { clientId: alder })).toMatchObject({ stoppedOn: null, tradingStoppedOn: null, hiddenOpen: 0 })
    setStopDates(p.db, partner, { clientId: alder, tradingCeasedOn: '2026-11-30' }, NOW)
    expect(await p.ok('partner', 'deadlines.forClient', { clientId: alder })).toMatchObject({ stoppedOn: null, tradingStoppedOn: '2026-11-30', hiddenOpen: 0 })
    setStopDates(p.db, partner, { clientId: alder, ceasedOn: '2026-12-31' }, NOW)
    const file = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(file).toMatchObject({ noLonger: false, stoppedOn: '2026-12-31', tradingStoppedOn: '2026-11-30', hiddenOpen: 0 })
    expect(file.open.length).toBeGreaterThan(0)
    // Cleared again: no stop to show.
    setStopDates(p.db, partner, { clientId: alder, ceasedOn: null, tradingCeasedOn: null }, NOW)
    expect(await p.ok('partner', 'deadlines.forClient', { clientId: alder })).toMatchObject({ stoppedOn: null, tradingStoppedOn: null })
  })
})

describe('one row per obligation when the rules key it to a register (P7.6)', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })

  /** The workbook's row for a client, as the import stores it: no register (source ''), given to Sam; filed when `doneOn` is given. */
  const imported = (clientId: number, kind: DeadlineKind, periodEnd: string, dueDate: string, extra: { taxYear?: string; doneOn?: string } = {}): number =>
    Number(
      p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, tax_year, due_date, basis, rule, origin, status, assignee_id, done_on, done_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'From the workbook', 'workbook', 'imported', ?, ?, ?, ?, ?, ?)`
        )
        .run(clientId, kind, periodEnd, extra.taxYear ?? null, dueDate, extra.doneOn ? 'filed' : 'open', staff.id, extra.doneOn ?? null, extra.doneOn ? NOW.toISOString() : null, NOW.toISOString(), NOW.toISOString())
        .lastInsertRowid
    )
  const rowsOf = (clientId: number, kind: DeadlineKind): Array<{ id: number; period_end: string; source: string; origin: string; status: string }> =>
    p.db.prepare('SELECT id, period_end, source, origin, status FROM deadlines WHERE client_id = ? AND kind = ? ORDER BY period_end, id').all(clientId, kind) as Array<{
      id: number
      period_end: string
      source: string
      origin: string
      status: string
    }>
  const NO_CHANGE = { added: 0, revived: 0, reinstated: 0, removed: 0, retired: 0, updated: 0, moved: 0, reversioned: 0, closedByRegister: 0 }

  it('takes the workbook’s payroll year end as the one PAYE scheme’s instead of adding a second row, says so, and a second run changes nothing', async () => {
    const birch = await p.client('Birch Builders Ltd', { assignedToId: staff.id })
    const row = imported(birch, 'payroll_year_end', '2027-04-05', '2027-04-19', { taxYear: '2026-27' })
    // The scheme runs, so the rules give its payroll year end for 2026-27, due within the year, on the same tax year as the workbook's row.
    const scheme = await p.ok('partner', 'clients.savePayrollScheme', { clientId: birch, values: { payeReference: '123/AB45678', status: 'running' } })
    expect(rowsOf(birch, 'payroll_year_end')).toEqual([{ id: row, period_end: '2027-04-05', source: `payroll:${scheme.id}`, origin: 'imported', status: 'open' }])
    const last = p.audit('deadlines.regenerate').at(-1)!
    expect([last.client_id, last.summary]).toEqual([birch, 'Worked out Birch Builders Ltd’s deadlines again: linked 1 imported deadline to its PAYE scheme'])
    expect((last.after as { linked: string[] }).linked).toEqual(['Payroll year end · Tax year 2026-27 · due 19 Apr 2027'])
    // No two open rows for one obligation (H8, DC-12).
    expect(deadlineHealth(p.db, NOW).checks.find((c) => c.id === 'H8')!.count).toBe(0)
    const before = p.ipc.auditCount()
    expect(regenerateDeadlines(p.db, birch, { actor: partner, now: NOW })).toEqual(NO_CHANGE)
    expect(regenerateAllDeadlines(p.db, { actor: partner, now: NOW })).toEqual({ clients: 1, added: 0, removed: 0, updated: 0 })
    expect(p.ipc.auditCount()).toBe(before)
    expect(rowsOf(birch, 'payroll_year_end').map((r) => [r.id, r.source])).toEqual([[row, `payroll:${scheme.id}`]])
  })

  it('leaves the workbook’s row as it is with two PAYE schemes, since it could be either’s, and adds each scheme’s own', async () => {
    const cedar = await p.client('Cedar Joinery Ltd', { assignedToId: staff.id })
    // Saved dormant, so neither gives a deadline until both run.
    const a = await p.ok('partner', 'clients.savePayrollScheme', { clientId: cedar, values: { payeReference: '123/AB45678', status: 'dormant' } })
    const b = await p.ok('partner', 'clients.savePayrollScheme', { clientId: cedar, values: { payeReference: '475/ZZ12345', status: 'dormant' } })
    const row = imported(cedar, 'payroll_year_end', '2027-04-05', '2027-04-19', { taxYear: '2026-27' })
    expect(rowsOf(cedar, 'payroll_year_end')).toHaveLength(1)
    p.db.prepare("UPDATE payroll_schemes SET status = 'running' WHERE client_id = ?").run(cedar)
    expect(regenerateDeadlines(p.db, cedar, { actor: partner, now: NOW })).toMatchObject({ added: 2, updated: 0 })
    expect(rowsOf(cedar, 'payroll_year_end')).toEqual([
      { id: row, period_end: '2027-04-05', source: '', origin: 'imported', status: 'open' },
      { id: expect.any(Number), period_end: '2027-04-05', source: `payroll:${a.id}`, origin: 'generated', status: 'open' },
      { id: expect.any(Number), period_end: '2027-04-05', source: `payroll:${b.id}`, origin: 'generated', status: 'open' }
    ])
    expect((p.audit('deadlines.regenerate').at(-1)!.after as { linked?: string[] }).linked).toBeUndefined()
    expect(regenerateDeadlines(p.db, cedar, { actor: partner, now: NOW })).toEqual(NO_CHANGE)
  })

  it('takes a filed imported re-declaration as the one pension’s, with no open row beside it, and puts the next one on the list', async () => {
    const elm = await p.client('Elm Bakers Ltd', { assignedToId: staff.id })
    const row = imported(elm, 'pension_redeclaration', '2026-10-01', '2027-02-28', { doneOn: '2026-10-15' })
    const pension = await p.ok('partner', 'clients.savePension', { clientId: elm, values: { provider: 'NEST', dutiesStartDate: '2017-10-01' } })
    // The re-enrolment of 1 Oct 2026 is the workbook's filed row; the next, three years on, follows it (rule (c)).
    expect(rowsOf(elm, 'pension_redeclaration')).toEqual([
      { id: row, period_end: '2026-10-01', source: `pension:${pension.id}`, origin: 'imported', status: 'filed' },
      { id: expect.any(Number), period_end: '2029-10-01', source: `pension:${pension.id}`, origin: 'generated', status: 'open' }
    ])
    expect(p.audit('deadlines.regenerate').at(-1)!.summary).toBe('Worked out Elm Bakers Ltd’s deadlines again: linked 1 imported deadline to its pension, added 1')
    expect(regenerateDeadlines(p.db, elm, { actor: partner, now: NOW })).toEqual(NO_CHANGE)
  })
})

describe('the one open-deadline list', () => {
  let p: Practice
  let mine: number
  let theirs: number
  beforeEach(async () => {
    p = practice()
    mine = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'vat'])
    theirs = await p.client('Cedar Consulting Ltd', { yearEnd: { month: 12, day: 31 }, vatStagger: '2', assignedToId: manager.id }, ['accounts', 'vat'])
    // An overdue one, from before.
    p.db.prepare("UPDATE deadlines SET due_date = '2026-10-01' WHERE client_id = ? AND kind = 'vat_return' AND period_end = '2026-09-30'").run(mine)
  })

  it('is scoped to the person, current clients only, soonest first', () => {
    const everyone = openDeadlines(p.db, partner, { includeOverdue: true, now: NOW })
    expect(new Set(everyone.map((r) => r.client.id))).toEqual(new Set([mine, theirs]))
    // Cedar's accounts for 2025, due 30 Sep, came within the month looked back; then Alder's overdue VAT return.
    expect(everyone.slice(0, 2).map((r) => [r.client.id, r.kind, r.dueDate, r.urgency])).toEqual([
      [theirs, 'accounts', '2026-09-30', 'overdue'],
      [mine, 'vat_return', '2026-10-01', 'overdue']
    ])
    expect(everyone.map((r) => r.dueDate)).toEqual([...everyone.map((r) => r.dueDate)].sort())
    const staffs = openDeadlines(p.db, staff, { includeOverdue: true, now: NOW })
    expect(staffs.every((r) => r.client.id === mine)).toBe(true)
  })

  it('filters by window, overdue and assignee, and counts agree everywhere', async () => {
    const opts = [
      { includeOverdue: true },
      { includeOverdue: false },
      { includeOverdue: true, withinDays: 30 },
      { includeOverdue: false, withinDays: 7 },
      { includeOverdue: true, assignee: 'me' as const },
      { includeOverdue: true, assignee: 'unassigned' as const },
      { includeOverdue: true, assignee: manager.id }
    ]
    for (const o of opts) {
      for (const who of [partner, manager, staff]) {
        const list = openDeadlines(p.db, who, { ...o, now: NOW })
        expect(countOpenDeadlines(p.db, who, { ...o, now: NOW })).toBe(list.length)
        if (!o.includeOverdue) expect(list.every((r) => r.daysLeft >= 0)).toBe(true)
        if (o.withinDays !== undefined) expect(list.every((r) => r.daysLeft <= o.withinDays)).toBe(true)
      }
    }
    const summary = deadlineSummary(p.db, partner, NOW)
    expect(summary.overdue).toBe(countOpenDeadlines(p.db, partner, { includeOverdue: true, now: NOW }) - countOpenDeadlines(p.db, partner, { includeOverdue: false, now: NOW }))
    expect(summary.dueIn30Days).toBe(countOpenDeadlines(p.db, partner, { includeOverdue: false, withinDays: 30, now: NOW }))
    expect(summary.today).toBe(TODAY)
    const viaChannel = await p.ok('partner', 'deadlines.summary', undefined)
    expect(viaChannel).toEqual(summary)
    const list = await p.ok('partner', 'deadlines.list', { due: 'month' })
    expect(list.facets.due.month).toBe(countOpenDeadlines(p.db, partner, { includeOverdue: false, withinDays: 30, now: NOW }))
    expect(list.facets.due.month).toBe(summary.dueIn30Days)
    expect(list.facets.due.overdue).toBe(summary.overdue)
    expect(list.facets.due.quarter).toBe(countOpenDeadlines(p.db, partner, { includeOverdue: false, withinDays: 90, now: NOW }))
    expect(list.facets.due.later).toBe(countOpenDeadlines(p.db, partner, { includeOverdue: false, now: NOW }) - countOpenDeadlines(p.db, partner, { includeOverdue: false, withinDays: 90, now: NOW }))
    expect(list.facets.due.all).toBe(countOpenDeadlines(p.db, partner, { includeOverdue: true, now: NOW }))
    expect(list.total).toBe(list.facets.due.month)
  })

  it('keeps an overdue deadline in the Overdue window and out of every other but All open (C6.14)', async () => {
    const overdue = openDeadlines(p.db, partner, { includeOverdue: true, now: NOW }).filter((r) => r.daysLeft < 0)
    expect(overdue.map((r) => [r.client.id, r.kind, r.dueDate])).toEqual([
      [theirs, 'accounts', '2026-09-30'],
      [mine, 'vat_return', '2026-10-01']
    ])
    const ids = async (due: DueWindow): Promise<number[]> => (await p.ok('partner', 'deadlines.list', { due })).rows.map((r) => r.id)
    for (const r of overdue) {
      expect(await ids('overdue')).toContain(r.id)
      for (const due of ['week', 'month', 'quarter', 'later'] as const) expect(await ids(due), due).not.toContain(r.id)
      expect(await ids('all')).toContain(r.id)
    }
    // The windows ahead start today: none of their rows is overdue, and each holds the one before it.
    for (const due of ['week', 'month', 'quarter'] as const) {
      const rows = (await p.ok('partner', 'deadlines.list', { due })).rows
      expect(rows.every((r) => r.daysLeft >= 0 && r.daysLeft <= DUE_WINDOW_DAYS[due]!), due).toBe(true)
    }
    // Later starts where the next 90 days end (07 §36.3).
    expect((await p.ok('partner', 'deadlines.list', { due: 'later' })).rows.every((r) => r.daysLeft > LATER_AFTER_DAYS)).toBe(true)
    // The due facet's counts agree with each window's list, and overdue plus everything due from today make All open: overdue, the next 90 days and Later between them.
    const list = await p.ok('partner', 'deadlines.list', { due: 'all' })
    for (const due of DUE_WINDOWS) expect((await p.ok('partner', 'deadlines.list', { due })).total, due).toBe(list.facets.due[due])
    expect(list.facets.due.overdue + countOpenDeadlines(p.db, partner, { includeOverdue: false, now: NOW })).toBe(list.facets.due.all)
    expect(list.facets.due.overdue + list.facets.due.quarter + list.facets.due.later).toBe(list.facets.due.all)
  })

  it('opens on the next 90 days, where a stagger-2 client’s next VAT return, due 41 days ahead, shows (C6.14)', async () => {
    expect(DEFAULT_DUE_WINDOW).toBe('quarter')
    const byDefault = await p.ok('partner', 'deadlines.list', {})
    const quarter = await p.ok('partner', 'deadlines.list', { due: 'quarter' })
    expect(byDefault.rows.map((r) => r.id)).toEqual(quarter.rows.map((r) => r.id))
    expect(byDefault.total).toBe(byDefault.facets.due.quarter)
    // Cedar is on stagger 2: its quarter to 31 October is due on 7 December, past the 30-day window but inside the default one.
    const next = byDefault.rows.find((r) => r.client.id === theirs && r.kind === 'vat_return')
    expect(next).toMatchObject({ periodEnd: '2026-10-31', dueDate: '2026-12-07', daysLeft: 41 })
    expect((await p.ok('partner', 'deadlines.list', { due: 'month' })).rows.some((r) => r.id === next!.id)).toBe(false)
  })

  it('leaves a historic row out of every open list, count, the summary, the notifications scan and Home, and lists it on the client file (07 §6)', async () => {
    const at = NOW.toISOString()
    const insert = p.db.prepare(
      `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, rule, status, historic, assignee_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'From the workbook', 'imported', 'workbook', 'open', ?, ?, ?, ?)`
    )
    const openIds = (): number[] => openDeadlines(p.db, partner, { includeOverdue: true, now: NOW }).map((r) => r.id)
    const before = { ids: openIds(), summary: deadlineSummary(p.db, partner, NOW), home: (await p.ok('partner', 'home.summary', undefined)).deadlines }
    // Two kept as history on Alder (one long overdue, one due in two days, both on the staff member) and one live row beside them.
    const later = Number(insert.run(mine, 'other', '2024-03-31', addDays(TODAY, 2), 1, staff.id, at, at).lastInsertRowid)
    const older = Number(insert.run(mine, 'accounts', '2023-03-31', '2023-12-31', 1, staff.id, at, at).lastInsertRowid)
    const live = Number(insert.run(mine, 'other', '2024-06-30', addDays(TODAY, 3), 0, staff.id, at, at).lastInsertRowid)
    const historic = [older, later]

    const opts = [{ includeOverdue: true }, { includeOverdue: false }, { includeOverdue: true, withinDays: 7 }, { includeOverdue: true, clientId: mine }, { includeOverdue: true, assignee: staff.id }]
    for (const o of opts) {
      for (const who of [partner, manager, staff]) {
        const list = openDeadlines(p.db, who, { ...o, now: NOW })
        expect(list.some((r) => historic.includes(r.id))).toBe(false)
        expect(countOpenDeadlines(p.db, who, { ...o, now: NOW })).toBe(list.length)
      }
    }
    expect(openIds()).toEqual(expect.arrayContaining([...before.ids, live]))
    expect(openIds()).toHaveLength(before.ids.length + 1)
    // The worklist, in every due window, and its counts.
    for (const due of DUE_WINDOWS) {
      const list = await p.ok('partner', 'deadlines.list', { due })
      expect(list.rows.some((r) => historic.includes(r.id)), due).toBe(false)
      expect(list.total, due).toBe(list.facets.due[due])
    }
    // Home's figures and the summary count only the live row (due in three days).
    const summary = deadlineSummary(p.db, partner, NOW)
    expect(summary).toEqual({ ...before.summary, dueThisWeek: before.summary.dueThisWeek + 1, dueIn30Days: before.summary.dueIn30Days + 1, next: summary.next })
    expect(summary.overdue).toBe(before.summary.overdue)
    const home = await p.ok('partner', 'home.summary', undefined)
    expect(home.deadlines.overdue).toBe(before.home.overdue)
    expect(home.deadlines.dueThisWeek).toBe(before.home.dueThisWeek + 1)
    expect(home.priorities.some((i) => i.kind === 'deadline' && historic.includes(i.id))).toBe(false)
    // The notifications scan tells no one about a historic row, but does about the live one.
    refreshNotifications(p.db, NOW)
    const told = (id: number): number => (p.db.prepare('SELECT count(*) AS n FROM notifications WHERE subject_key = ?').get(deadlineSubjectKey(id)) as { n: number }).n
    expect(historic.map(told)).toEqual([0, 0])
    expect(told(live)).toBe(1)

    // The client file: not in its open list, in its own historic list, oldest first, historic and with no urgency.
    const file = await p.ok('partner', 'deadlines.forClient', { clientId: mine })
    expect(file.open.some((r) => historic.includes(r.id))).toBe(false)
    expect(file.open.map((r) => r.id)).toContain(live)
    expect(file.open.every((r) => r.historic === false)).toBe(true)
    expect(file.done.some((r) => historic.includes(r.id))).toBe(false)
    expect(file.historic?.map((r) => [r.id, r.status, r.historic, r.urgency])).toEqual([
      [older, 'open', true, null],
      [later, 'open', true, null]
    ])
    expect((await p.ok('partner', 'deadlines.forClient', { clientId: theirs })).historic).toEqual([])
  })

  it('gives the Deadlines screen chips with counts, search, and the done view', async () => {
    const all = await p.ok('manager', 'deadlines.list', { due: 'all' })
    // Alder's accounts to 31 Mar 2026 and its year in progress, to 31 Mar 2027 (P7.28); Cedar's to 31 Dec 2025 and 2026.
    expect(all.facets.kinds.map((k) => [k.kind, k.count])).toEqual([
      ['accounts', 4],
      ['vat_return', all.rows.filter((r) => r.kind === 'vat_return').length]
    ])
    expect(all.facets.people.map((x) => x.name)).toEqual(['Morgan Manager', 'Sam Staff'])
    expect(all.facets.mine).toBe(all.rows.filter((r) => r.assignee?.id === manager.id).length)
    const vat = await p.ok('manager', 'deadlines.list', { due: 'all', kind: 'vat_return' })
    expect(vat.rows.every((r) => r.kind === 'vat_return')).toBe(true)
    // Chips for kinds ignore the kind chosen, so each still shows its count.
    expect(vat.facets.kinds).toEqual(all.facets.kinds)
    const cedar = await p.ok('manager', 'deadlines.list', { due: 'all', search: 'cedar vat' })
    expect(cedar.rows.length).toBeGreaterThan(0)
    expect(cedar.rows.every((r) => r.client.id === theirs && r.kind === 'vat_return')).toBe(true)
    const me = await p.ok('manager', 'deadlines.list', { due: 'all', assignee: 'me' })
    expect(me.rows.every((r) => r.assignee?.id === manager.id)).toBe(true)
    const first = all.rows[0]
    await p.ok('manager', 'deadlines.markNotNeeded', { id: first.id, reason: 'Dormant this quarter' })
    const done = await p.ok('manager', 'deadlines.list', { view: 'done' })
    expect(done.rows.map((r) => [r.id, r.status, r.notNeededReason])).toEqual([[first.id, 'not_needed', 'Dormant this quarter']])
  })
})

/** The lists' old search in JavaScript: every query word inside the row's words, read in the order SQL reads them. */
function searchedInJs(r: DeadlineRow, tradingNames: Map<number, string | null>, search: string): boolean {
  const query = searchWords(search)
  if (!query) return true
  const hay = searchWords([r.client.name, tradingNames.get(r.client.id) ?? '', r.client.code, r.kindLabel, DEADLINE_KIND_INFO[r.kind].short, r.period, r.reference ?? ''].join(' '))
  return query.split(' ').every((q) => hay.includes(q))
}

/** The old assignee filter in JavaScript. */
function assignedInJs(r: DeadlineRow, actor: Actor, a: DeadlineAssigneeFilter | null): boolean {
  if (a === null) return true
  if (a === 'me') return r.assignee?.id === actor.id
  if (a === 'unassigned') return r.assignee === null
  return r.assignee?.id === a
}

/**
 * A view's rows and chips as the old JavaScript worked them out from its
 * deadlines before the kind and assignee filters: the kind chips counted with
 * the assignee filter, the person chips with the kind filter, and the rows
 * with both.
 */
function chipsInJs(base: DeadlineRow[], actor: Actor, o: DoneOptions): Omit<DeadlineFacets, 'due'> & { ids: number[] } {
  const assigned = (r: DeadlineRow): boolean => assignedInJs(r, actor, o.assignee ?? null)
  const kinds = new Map<DeadlineKind, number>()
  for (const r of base) if (assigned(r)) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1)
  const people = new Map<number, { id: number; name: string; count: number }>()
  let mine = 0
  let unassigned = 0
  for (const r of base) {
    if (o.kind && r.kind !== o.kind) continue
    if (r.assignee) {
      const p = people.get(r.assignee.id) ?? { ...r.assignee, count: 0 }
      p.count += 1
      people.set(p.id, p)
      if (r.assignee.id === actor.id) mine += 1
    } else unassigned += 1
  }
  return {
    ids: base.filter((r) => (!o.kind || r.kind === o.kind) && assigned(r)).map((r) => r.id),
    kinds: [...kinds.entries()].map(([kind, count]) => ({ kind, label: DEADLINE_KIND_INFO[kind].label, count })).sort((a, b) => DEADLINE_KINDS.indexOf(a.kind) - DEADLINE_KINDS.indexOf(b.kind)),
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB')),
    mine,
    unassigned
  }
}

/**
 * The done view as it was worked out in JavaScript before P2.18, from every
 * done deadline the person may see (newest first), kept here as the rule SQL
 * must agree with: the search over the client's name, trading name and code,
 * the deadline's name and short name, its period and reference, then the
 * chips and rows as chipsInJs() counts them.
 */
function doneInJs(all: DeadlineRow[], tradingNames: Map<number, string | null>, actor: Actor, o: DoneOptions): Omit<DeadlineFacets, 'due'> & { ids: number[] } {
  return chipsInJs(
    all.filter((r) => searchedInJs(r, tradingNames, o.search ?? '')),
    actor,
    o
  )
}

/**
 * The due window in JavaScript, from a row's daysLeft: overdue is below 0,
 * 'all' is every row, the windows ahead run from today (0) to their days, the
 * overdue ones left out (C6.14), and 'later' is beyond LATER_AFTER_DAYS, where
 * the next 90 days end (07 §36.3).
 */
function inWindowInJs(daysLeft: number, window: DueWindow): boolean {
  if (window === 'overdue') return daysLeft < 0
  if (window === 'later') return daysLeft > LATER_AFTER_DAYS
  const days = DUE_WINDOW_DAYS[window]
  if (days === null) return true
  return daysLeft >= 0 && daysLeft <= days
}

/**
 * The open view as it was worked out in JavaScript before P2.19, from every
 * open deadline the person may see (openDeadlines(), soonest first), kept
 * here as the rule SQL must agree with: the same search as the done view;
 * each due window's count with the kind and assignee filters; then the
 * chosen window's chips and rows as chipsInJs() counts them.
 */
function openInJs(all: DeadlineRow[], tradingNames: Map<number, string | null>, actor: Actor, o: OpenOptions): DeadlineFacets & { ids: number[] } {
  const searched = all.filter((r) => searchedInJs(r, tradingNames, o.search ?? ''))
  const filtered = searched.filter((r) => (!o.kind || r.kind === o.kind) && assignedInJs(r, actor, o.assignee ?? null))
  const due = Object.fromEntries(DUE_WINDOWS.map((w) => [w, filtered.filter((r) => inWindowInJs(r.daysLeft, w)).length])) as Record<DueWindow, number>
  return { due, ...chipsInJs(searched.filter((r) => inWindowInJs(r.daysLeft, o.due ?? DEFAULT_DUE_WINDOW)), actor, o) }
}

interface DoneOptions {
  search?: string
  kind?: DeadlineKind
  assignee?: DeadlineAssigneeFilter
}

interface OpenOptions extends DoneOptions {
  due?: DueWindow
}

describe('the done view, searched, counted and paged in SQL', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let elan: number
  let stamp: number
  const insert = (values: {
    clientId: number
    kind: DeadlineKind
    periodEnd: string
    periodStart?: string | null
    taxYear?: string | null
    source?: string
    title?: string | null
    assigneeId?: number | null
    reference?: string | null
    notNeeded?: string
    doneAt?: string
  }): number => {
    // Most close a minute apart; some at the same moment, so the newest-first order falls back on the id.
    stamp += 1
    const doneAt = values.doneAt ?? new Date(Date.UTC(2026, 9, 1, 9, Math.floor(stamp / 3))).toISOString()
    return Number(
      p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, period_start, tax_year, source, title, due_date, basis, origin, status, assignee_id, done_on, reference, not_needed_reason, done_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Added for the test', 'manual', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          values.clientId,
          values.kind,
          values.periodEnd,
          values.periodStart ?? null,
          values.taxYear ?? null,
          values.source ?? '',
          values.title ?? null,
          values.periodEnd,
          values.notNeeded ? 'not_needed' : 'filed',
          values.assigneeId ?? null,
          values.notNeeded ? null : values.periodEnd,
          values.reference ?? null,
          values.notNeeded ?? null,
          doneAt
        ).lastInsertRowid
    )
  }

  beforeEach(async () => {
    p = practice()
    stamp = 0
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id, tradingName: 'The Crusty Loaf' }, ['accounts', 'vat'])
    cedar = await p.client('Cedar Consulting Ltd', { yearEnd: { month: 12, day: 31 }, vatStagger: '2', assignedToId: manager.id }, ['accounts', 'vat'])
    elan = await p.client('Café Élan & Co (No. 2)', { assignedToId: staff.id, tradingName: 'Élan – Studio' }, [], 'individual')
  })

  /** Done deadlines of every kind, with and without a period start, tax year and title, for three clients and every kind of assignee. */
  async function closeSome(): Promise<void> {
    const assignees = [staff.id, manager.id, null, partner.id]
    let n = 0
    for (const kind of DEADLINE_KINDS) {
      for (const [i, clientId] of [alder, cedar, elan].entries()) {
        n += 1
        insert({
          clientId,
          kind,
          periodEnd: ['2026-03-31', '2025-09-30', '2026-04-05'][i],
          periodStart: i === 0 ? '2025-04-01' : null,
          taxYear: i === 2 ? '2025-26' : null,
          source: `test:${n}`,
          title: kind === 'other' ? ['Charity Commission return (annual)', null, 'Gift Aid claim'][i] : i === 1 ? 'A title only an other deadline shows' : null,
          assigneeId: assignees[n % assignees.length],
          reference: n % 3 === 0 ? null : `REF-${n} (No. ${n % 7})`,
          notNeeded: n % 4 === 0 ? 'Dormant this year' : undefined
        })
      }
    }
    // An 'other' deadline whose title is blank, white space (JavaScript's, not only spaces) or only punctuation.
    for (const [i, title] of ['', '   ', ' \t ', '!!!', ' Late filing penalty appeal '].entries()) {
      insert({ clientId: cedar, kind: 'other', periodEnd: `2026-0${i + 1}-15`, source: `blank:${i}`, title, assigneeId: i % 2 ? manager.id : null, reference: i === 4 ? 'APPEAL 7' : null })
    }
    // Two closed through the channels, so the rows a person makes are there too.
    const open = await p.ok('partner', 'deadlines.list', { due: 'all', limit: 2000 })
    const accounts = open.rows.find((r) => r.kind === 'accounts' && r.client.id === cedar)!
    await p.ok('partner', 'deadlines.markFiled', { id: accounts.id, doneOn: '2026-10-20', reference: 'CH barcode X1Y2Z3' })
    const vat = open.rows.find((r) => r.kind === 'vat_return' && r.client.id === alder && r.daysLeft >= 0)!
    await p.ok('manager', 'deadlines.markNotNeeded', { id: vat.id, reason: 'Deregistered for VAT' })
  }

  it('searches and counts as the old JavaScript did: names, trading names, codes, kinds, periods and references', async () => {
    await closeSome()
    const tradingNames = new Map((p.db.prepare('SELECT id, trading_name FROM clients').all() as Array<{ id: number; trading_name: string | null }>).map((c) => [c.id, c.trading_name]))
    const actors = { partner, manager, staff }
    const everything = (await p.ok('partner', 'deadlines.list', { view: 'done', limit: 2000 })).rows
    expect(everything.length).toBe(DEADLINE_KINDS.length * 3 + 5 + 2)
    // Newest first (the same moment by id, latest first), and staff see only their own clients'.
    const newest = p.db.prepare("SELECT id FROM deadlines WHERE status <> 'open' ORDER BY done_at DESC, id DESC").pluck().all()
    expect(everything.map((r) => r.id)).toEqual(newest)
    const staffs = (await p.ok('staff', 'deadlines.list', { view: 'done', limit: 2000 })).rows
    expect(staffs.map((r) => r.id)).toEqual(everything.filter((r) => r.client.id !== cedar).map((r) => r.id))

    const codes = [...new Set(everything.map((r) => r.client.code))]
    const searches = [
      '', '  –  ', 'alder', 'crusty loaf', 'CRUSTY', 'café', 'CAFÉ', 'cafe', 'élan studio', 'no 2', 'cedar ltd', 'ltd',
      'accounts', 'annual accounts', 'ct600', 'ct payment', 'corporation tax', 'vat', 'vat return', 'self assessment', 'p11d', 'cis', 'mtd update', 're declaration', 're enrolment', 'other', 'other deadline',
      'year ending', 'year ending 31 mar 2026', '1 apr 2025 to 31 mar 2026', 'made up to', 'period ending 30 sep 2025', 'tax year 2025 26', '2025-26', 'tax year to', 'tax month to', 'quarter to', 'due 15', 'due',
      'charity', 'gift aid', 'late filing', 'appeal 7', 'penalty', 'a title only', 'ref 1', 'ref', 'no 3', 'ch barcode', 'x1y2z3', 'dormant', 'filed', 'zzz', ...codes
    ]
    // Every filter for the partner; the scope and their own chip for the others. The partner also searches each row's own period, name and short name, as on screen.
    const own = [...new Set(everything.flatMap((r) => [r.period, r.kindLabel, DEADLINE_KIND_INFO[r.kind].short]))]
    const runs: Array<{ role: 'partner' | 'manager' | 'staff'; options: DoneOptions[]; searches: string[] }> = [
      { role: 'partner', options: [{}, { kind: 'other' }, { assignee: 'unassigned' }, { kind: 'vat_return', assignee: manager.id }], searches },
      { role: 'partner', options: [{}], searches: own },
      { role: 'manager', options: [{}, { assignee: 'me' }], searches },
      { role: 'staff', options: [{}, { assignee: 'me' }], searches }
    ]
    let found = 0
    const partners = new Map<string, number[]>()
    for (const run of runs) {
      const all = (await p.ok(run.role, 'deadlines.list', { view: 'done', limit: 2000 })).rows
      for (const o of run.options) {
        for (const search of run.searches) {
          const got = await p.ok(run.role, 'deadlines.list', { view: 'done', ...o, search })
          const want = doneInJs(all, tradingNames, actors[run.role], { ...o, search })
          const label = JSON.stringify({ role: run.role, ...o, search })
          expect(got.rows.map((r) => r.id), label).toEqual(want.ids)
          expect(got.total, label).toBe(want.ids.length)
          expect({ kinds: got.facets.kinds, people: got.facets.people, mine: got.facets.mine, unassigned: got.facets.unassigned }, label).toEqual({
            kinds: want.kinds,
            people: want.people,
            mine: want.mine,
            unassigned: want.unassigned
          })
          found += got.total
          if (run.role === 'partner' && Object.keys(o).length === 0) partners.set(search, got.rows.map((r) => r.id))
        }
      }
    }
    // Each row is found by its own period, name and short name.
    for (const r of everything) {
      for (const search of [r.period, r.kindLabel, DEADLINE_KIND_INFO[r.kind].short]) expect(partners.get(search), JSON.stringify({ id: r.id, search })).toContain(r.id)
    }
    expect(found).toBeGreaterThan(1000)

    // Not vacuous: the trading name, the period and the reference are each found in SQL.
    const ids = async (search: string): Promise<number[]> => (await p.ok('partner', 'deadlines.list', { view: 'done', search })).rows.map((r) => r.id)
    expect(new Set((await p.ok('partner', 'deadlines.list', { view: 'done', search: 'crusty loaf' })).rows.map((r) => r.client.id))).toEqual(new Set([alder]))
    expect((await p.ok('partner', 'deadlines.list', { view: 'done', search: 'tax month to' })).rows.map((r) => [r.client.id, r.period])).toEqual([
      [elan, 'Tax month to 5 Apr 2026'],
      [cedar, 'Tax month to 30 Sep 2025'],
      [alder, 'Tax month to 31 Mar 2026']
    ])
    // A blank title, or one of white space alone, reads as 'Due …'; one of punctuation alone is still the title.
    expect((await p.ok('partner', 'deadlines.list', { view: 'done', search: 'due 15' })).rows.map((r) => r.period)).toEqual(['Due 15 Mar 2026', 'Due 15 Feb 2026', 'Due 15 Jan 2026'])
    expect(await ids('x1y2z3')).toHaveLength(1)
    expect(await ids('dormant')).toEqual([])
  })

  it('counts and pages in SQL: 20,050 matching deadlines total 20,050, and page 2 starts where page 1 ends', async () => {
    // Deadline i: an 'other' deadline for Cedar (a manager's client), closed up to 399 hours before 9am today, a third of them the manager's, every fifth not needed.
    p.db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
         INSERT INTO deadlines (client_id, kind, period_end, source, title, due_date, basis, origin, status, assignee_id, done_on, reference, not_needed_reason, done_at)
         SELECT ?, 'other', date('2026-10-27', '-' || (i % 3000) || ' days'), 'bulk:' || i, 'Bulk return ' || i, date('2026-10-27', '-' || (i % 3000) || ' days'), 'Added for the test', 'manual',
           CASE WHEN i % 5 = 0 THEN 'not_needed' ELSE 'filed' END,
           CASE WHEN i % 3 = 0 THEN ? END,
           CASE WHEN i % 5 = 0 THEN NULL ELSE '2026-10-27' END,
           'REF ' || i,
           CASE WHEN i % 5 = 0 THEN 'Dormant' END,
           strftime('%Y-%m-%dT%H:%M:%fZ', '2026-10-27T09:00:00Z', '-' || (i % 400) || ' hours')
         FROM n`
      )
      .run(20_050, cedar, manager.id)
    type Stored = { id: number; doneAt: string; assigneeId: number | null }
    const stored = p.db.prepare("SELECT id, done_at AS doneAt, assignee_id AS assigneeId FROM deadlines WHERE source LIKE 'bulk:%'").all() as Stored[]
    expect(stored).toHaveLength(20_050)
    const newest = [...stored].sort((a, b) => (a.doneAt < b.doneAt ? 1 : a.doneAt > b.doneAt ? -1 : 0) || b.id - a.id)
    const page = (rows: Stored[], offset: number, limit: number): number[] => rows.slice(offset, offset + limit).map((r) => r.id)
    const managers = newest.filter((r) => r.assigneeId === manager.id)

    const first = await p.ok('manager', 'deadlines.list', { view: 'done', search: 'bulk return', limit: 2000 })
    expect(first.total).toBe(20_050)
    expect(first.rows.map((r) => r.id)).toEqual(page(newest, 0, 2000))
    expect(first.facets).toMatchObject({ kinds: [{ kind: 'other', label: 'Other deadline', count: 20_050 }], people: [{ id: manager.id, name: manager.name, count: managers.length }], mine: managers.length, unassigned: 20_050 - managers.length })
    const second = await p.ok('manager', 'deadlines.list', { view: 'done', search: 'bulk return', limit: 2000, offset: 2000 })
    expect(second.total).toBe(20_050)
    expect(second.rows.map((r) => r.id)).toEqual(page(newest, 2000, 2000))
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(4000)
    const last = await p.ok('manager', 'deadlines.list', { view: 'done', search: 'bulk return', limit: 2000, offset: 20_000 })
    expect(last.rows.map((r) => r.id)).toEqual(page(newest, 20_000, 2000))
    expect(last.rows).toHaveLength(50)
    expect(await p.ok('manager', 'deadlines.list', { view: 'done', search: 'bulk return', offset: 20_050 })).toMatchObject({ rows: [], total: 20_050 })

    // A person's chip, and the default page of 500, are counted and paged in SQL too.
    const mine = await p.ok('manager', 'deadlines.list', { view: 'done', search: 'bulk', assignee: 'me', offset: 6000 })
    expect(mine.total).toBe(managers.length)
    expect(mine.rows.map((r) => r.id)).toEqual(page(managers, 6000, 500))
    const unassigned = await p.ok('partner', 'deadlines.list', { view: 'done', kind: 'other', assignee: 'unassigned', search: 'bulk', limit: 100, offset: 100 })
    expect(unassigned.total).toBe(20_050 - managers.length)
    expect(unassigned.rows.map((r) => r.id)).toEqual(page(newest.filter((r) => r.assigneeId === null), 100, 100))

    // The scope still holds, and a page can't start before the first.
    expect((await p.ok('partner', 'deadlines.list', { view: 'done' })).total).toBe(20_050)
    expect((await p.ok('staff', 'deadlines.list', { view: 'done', search: 'bulk' })).total).toBe(0)
    expect((await p.refused('manager', 'deadlines.list', { view: 'done', offset: -1 })).field).toBe('offset')
    expect((await p.refused('manager', 'deadlines.list', { view: 'done', offset: 1.5 })).field).toBe('offset')
  })

  it('pages the open view with the same offset', async () => {
    const all = await p.ok('partner', 'deadlines.list', { due: 'all', limit: 2000 })
    expect(all.total).toBeGreaterThan(4)
    const second = await p.ok('partner', 'deadlines.list', { due: 'all', limit: 2, offset: 2 })
    expect(second.total).toBe(all.total)
    expect(second.rows.map((r) => r.id)).toEqual(all.rows.slice(2, 4).map((r) => r.id))
    expect(second.facets).toEqual(all.facets)
  })
})

describe('the open view, searched, counted and paged in SQL', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let elan: number
  let gone: number
  let n: number
  const insert = (values: {
    clientId: number
    kind: DeadlineKind
    dueDate: string
    periodEnd?: string
    periodStart?: string | null
    taxYear?: string | null
    title?: string | null
    assigneeId?: number | null
    reference?: string | null
  }): number => {
    n += 1
    return Number(
      p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, period_start, tax_year, source, title, due_date, basis, origin, status, assignee_id, reference)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Added for the test', 'manual', 'open', ?, ?)`
        )
        .run(
          values.clientId,
          values.kind,
          values.periodEnd ?? values.dueDate,
          values.periodStart ?? null,
          values.taxYear ?? null,
          `test:${n}`,
          values.title ?? null,
          values.dueDate,
          values.assigneeId ?? null,
          values.reference ?? null
        ).lastInsertRowid
    )
  }
  const tradingNames = (): Map<number, string | null> =>
    new Map((p.db.prepare('SELECT id, trading_name FROM clients').all() as Array<{ id: number; trading_name: string | null }>).map((c) => [c.id, c.trading_name]))

  beforeEach(async () => {
    p = practice()
    n = 0
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id, tradingName: 'The Crusty Loaf' }, ['accounts', 'vat'])
    cedar = await p.client('Cedar Consulting Ltd', { yearEnd: { month: 12, day: 31 }, vatStagger: '2', assignedToId: manager.id }, ['accounts', 'vat'])
    elan = await p.client('Café Élan & Co (No. 2)', { assignedToId: staff.id, tradingName: 'Élan – Studio' }, [], 'individual')
    gone = await p.client('Former Friends Ltd', { assignedToId: staff.id }, [])
  })

  /** The days from today each window's edge is on either side of. */
  const EDGES = [-400, -31, -1, 0, 1, 7, 8, 30, 31, 90, 91, 400]

  /**
   * Open deadlines of every kind for three clients, with and without a period
   * start, tax year, title and reference, for every kind of assignee and due
   * on either side of every window's edge; and two for a client the practice
   * no longer acts for, which the open view leaves out.
   */
  function openSome(): void {
    const assignees = [staff.id, manager.id, null, partner.id]
    let i = 0
    for (const kind of DEADLINE_KINDS) {
      for (const [c, clientId] of [alder, cedar, elan].entries()) {
        i += 1
        insert({
          clientId,
          kind,
          dueDate: addDays(TODAY, EDGES[i % EDGES.length]),
          periodEnd: ['2026-03-31', '2025-09-30', '2026-04-05'][c],
          periodStart: c === 0 ? '2025-04-01' : null,
          taxYear: c === 2 ? '2025-26' : null,
          title: kind === 'other' ? ['Charity Commission return (annual)', null, 'Gift Aid claim'][c] : c === 1 ? 'A title only an other deadline shows' : null,
          assigneeId: assignees[Math.floor(i / 3) % assignees.length],
          reference: i % 3 === 0 ? `REF-${i} (No. ${i % 7})` : null
        })
      }
    }
    for (const [j, days] of EDGES.entries()) {
      insert({ clientId: [alder, cedar, elan][j % 3], kind: 'other', dueDate: addDays(TODAY, days), title: `Window edge ${days}`, assigneeId: j % 2 ? manager.id : null })
    }
    insert({ clientId: gone, kind: 'vat_return', dueDate: addDays(TODAY, 3), periodEnd: '2026-09-30', assigneeId: staff.id })
    insert({ clientId: gone, kind: 'other', dueDate: addDays(TODAY, -5), title: 'Former friends filing' })
    p.db.prepare("UPDATE clients SET status = 'former_client' WHERE id = ?").run(gone)
  }

  it('searches, filters and counts as the old JavaScript did, in every due window', async () => {
    openSome()
    const names = tradingNames()
    const actors = { partner, manager, staff }
    const everything = openDeadlines(p.db, partner, { includeOverdue: true, now: NOW })
    expect(everything.length).toBeGreaterThan(DEADLINE_KINDS.length * 3 + EDGES.length)
    expect(everything.some((r) => r.client.id === gone)).toBe(false)
    // The whole open list, row for row, as the one open-deadline list gives it.
    expect((await p.ok('partner', 'deadlines.list', { due: 'all', limit: 2000 })).rows).toEqual(everything)

    const codes = [...new Set(everything.map((r) => r.client.code))]
    const searches = [
      '', '  –  ', 'alder', 'crusty loaf', 'café', 'cafe', 'élan studio', 'no 2', 'cedar ltd', 'ltd', 'former friends',
      'accounts', 'ct600', 'vat return', 'self assessment', 'other deadline', 'year ending', '1 apr 2025 to 31 mar 2026', 'period ending 30 sep 2025',
      'tax year 2025 26', 'tax month to', 'due', 'charity', 'window edge', 'edge 30', 'ref 3', 'no 3', 'zzz', ...codes
    ]
    // Every window and filter for the partner; some windows, the scope and their own chip for the others. The partner also searches each row's own period, name and short name.
    const own = [...new Set(everything.flatMap((r) => [r.period, r.kindLabel, DEADLINE_KIND_INFO[r.kind].short]))]
    const runs: Array<{ role: 'partner' | 'manager' | 'staff'; dues: readonly DueWindow[]; options: DoneOptions[]; searches: string[] }> = [
      { role: 'partner', dues: DUE_WINDOWS, options: [{}, { kind: 'vat_return', assignee: manager.id }], searches },
      { role: 'partner', dues: ['overdue', 'quarter'], options: [{ kind: 'other' }, { assignee: 'unassigned' }], searches },
      { role: 'partner', dues: ['all'], options: [{}], searches: own },
      { role: 'manager', dues: ['month', 'all'], options: [{}, { assignee: 'me' }], searches },
      { role: 'staff', dues: ['week'], options: [{}, { assignee: 'me' }], searches }
    ]
    let found = 0
    for (const run of runs) {
      const all = openDeadlines(p.db, actors[run.role], { includeOverdue: true, now: NOW })
      for (const due of run.dues) {
        for (const o of run.options) {
          for (const search of run.searches) {
            const got = await p.ok(run.role, 'deadlines.list', { due, ...o, search })
            const want = openInJs(all, names, actors[run.role], { due, ...o, search })
            const label = JSON.stringify({ role: run.role, due, ...o, search })
            expect(got.rows.map((r) => r.id), label).toEqual(want.ids)
            expect(got.total, label).toBe(want.ids.length)
            expect(got.facets, label).toEqual({ due: want.due, kinds: want.kinds, people: want.people, mine: want.mine, unassigned: want.unassigned })
            found += got.total
          }
        }
      }
    }
    expect(found).toBeGreaterThan(1000)
    // The done view shows the same due-window counts.
    const partners = openDeadlines(p.db, partner, { includeOverdue: true, now: NOW })
    for (const o of [...runs[0].options, ...runs[1].options]) {
      for (const search of searches) {
        const done = await p.ok('partner', 'deadlines.list', { view: 'done', ...o, search })
        expect(done.facets.due, JSON.stringify({ view: 'done', ...o, search })).toEqual(openInJs(partners, names, partner, { ...o, search }).due)
      }
    }

    // Not vacuous: each window takes in the edges on its side, the overdue ones only in Overdue and All open, Later only those past the 90th day, and leaves out the former client's.
    expect((await p.ok('partner', 'deadlines.list', { due: 'all', search: 'window edge' })).facets.due).toEqual({ overdue: 3, week: 3, month: 5, quarter: 7, later: 2, all: 12 })
    expect((await p.ok('partner', 'deadlines.list', { due: 'month', search: 'window edge' })).rows.map((r) => r.daysLeft)).toEqual([0, 1, 7, 8, 30])
    expect((await p.ok('partner', 'deadlines.list', { due: 'later', search: 'window edge' })).rows.map((r) => r.daysLeft)).toEqual([91, 400])
    expect(await p.ok('partner', 'deadlines.list', { due: 'all', search: 'former friends' })).toMatchObject({ rows: [], total: 0, facets: { due: { all: 0 } } })
  })

  it('works out the due windows against today in the UK, handed to SQL', async () => {
    const days = ['2026-10-24', '2026-10-25', '2026-11-01', '2026-11-02', '2026-11-24', '2026-11-25', '2027-01-23', '2027-01-24']
    const ids = days.map((dueDate) => insert({ clientId: cedar, kind: 'other', dueDate, title: `London day ${dueDate}` }))
    const names = tradingNames()
    // 23:30 UTC on Saturday 24 October 2026 is already Sunday the 25th in London (BST); 23:30 UTC on the 25th is still the 25th (GMT again); midnight UTC on the 26th is the 26th.
    const at = [
      { now: '2026-10-24T23:30:00Z', today: '2026-10-25', due: { overdue: 1, week: 2, month: 4, quarter: 6, later: 1, all: 8 } },
      { now: '2026-10-25T23:30:00Z', today: '2026-10-25', due: { overdue: 1, week: 2, month: 4, quarter: 6, later: 1, all: 8 } },
      { now: '2026-10-26T00:00:00Z', today: '2026-10-26', due: { overdue: 2, week: 2, month: 4, quarter: 6, later: 0, all: 8 } }
    ]
    for (const t of at) {
      const now = new Date(t.now)
      p.setNow(now)
      const all = openDeadlines(p.db, partner, { includeOverdue: true, now })
      for (const due of DUE_WINDOWS) {
        const got = await p.ok('partner', 'deadlines.list', { due, search: 'london day' })
        expect(got.today, t.now).toBe(t.today)
        expect(got.facets.due, t.now).toEqual(t.due)
        const want = openInJs(all, names, partner, { due, search: 'london day' })
        expect(got.rows.map((r) => r.id), JSON.stringify({ now: t.now, due })).toEqual(want.ids)
        expect(got.facets.due).toEqual(want.due)
      }
    }
    p.setNow(new Date(at[0].now))
    expect((await p.ok('partner', 'deadlines.list', { due: 'week', search: 'london day' })).rows.map((r) => [r.id, r.daysLeft])).toEqual([
      [ids[1], 0],
      [ids[2], 7]
    ])
    expect((await p.ok('partner', 'deadlines.list', { due: 'overdue', search: 'london day' })).rows.map((r) => r.id)).toEqual([ids[0]])
  })

  it('counts and pages in SQL: 20,050 matching open deadlines total 20,050, page 2 starts where page 1 ends, and only a page is read', async () => {
    // Deadline i: an 'other' deadline for Cedar (a manager's client), due from 100 days ago to 399 days ahead, a third of them the manager's.
    p.db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
         INSERT INTO deadlines (client_id, kind, period_end, source, title, due_date, basis, origin, status, assignee_id, reference)
         SELECT ?, 'other', date(?, '-100 days', '+' || (i % 500) || ' days'), 'bulk:' || i, 'Bulk return ' || i, date(?, '-100 days', '+' || (i % 500) || ' days'),
           'Added for the test', 'manual', 'open', CASE WHEN i % 3 = 0 THEN ? END, 'REF ' || i
         FROM n`
      )
      .run(20_050, cedar, TODAY, TODAY, manager.id)
    type Stored = { id: number; dueDate: string; assigneeId: number | null }
    const stored = p.db.prepare("SELECT id, due_date AS dueDate, assignee_id AS assigneeId FROM deadlines WHERE source LIKE 'bulk:%'").all() as Stored[]
    expect(stored).toHaveLength(20_050)
    const soonest = [...stored].sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.id - b.id))
    const page = (rows: Stored[], offset: number, limit: number): number[] => rows.slice(offset, offset + limit).map((r) => r.id)
    const within = (rows: Stored[], window: DueWindow): Stored[] => rows.filter((r) => inWindowInJs(daysBetween(TODAY, r.dueDate), window))
    const dueOf = (rows: Stored[]): Record<DueWindow, number> => Object.fromEntries(DUE_WINDOWS.map((w) => [w, within(rows, w).length])) as Record<DueWindow, number>
    const managers = soonest.filter((r) => r.assigneeId === manager.id)
    expect(dueOf(stored)).toMatchObject({ all: 20_050 })
    expect(dueOf(stored).overdue).toBeGreaterThan(0)

    const first = await p.ok('manager', 'deadlines.list', { due: 'all', search: 'bulk return', limit: 2000 })
    expect(first.total).toBe(20_050)
    expect(first.rows.map((r) => r.id)).toEqual(page(soonest, 0, 2000))
    expect(first.facets).toEqual({
      due: dueOf(stored),
      kinds: [{ kind: 'other', label: 'Other deadline', count: 20_050 }],
      people: [{ id: manager.id, name: manager.name, count: managers.length }],
      mine: managers.length,
      unassigned: 20_050 - managers.length
    })
    const second = await p.ok('manager', 'deadlines.list', { due: 'all', search: 'bulk return', limit: 2000, offset: 2000 })
    expect(second.total).toBe(20_050)
    expect(second.rows.map((r) => r.id)).toEqual(page(soonest, 2000, 2000))
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(4000)
    const last = await p.ok('manager', 'deadlines.list', { due: 'all', search: 'bulk return', limit: 2000, offset: 20_000 })
    expect(last.rows.map((r) => r.id)).toEqual(page(soonest, 20_000, 2000))
    expect(last.rows).toHaveLength(50)
    expect(await p.ok('manager', 'deadlines.list', { due: 'all', search: 'bulk return', offset: 20_050 })).toMatchObject({ rows: [], total: 20_050 })

    // A due window, a person's chip and the default page of 500 are counted and paged in SQL too.
    const month = within(managers, 'month')
    const mine = await p.ok('manager', 'deadlines.list', { due: 'month', search: 'bulk', assignee: 'me', offset: 1000 })
    expect(mine.total).toBe(month.length)
    expect(mine.rows.map((r) => r.id)).toEqual(page(month, 1000, 500))
    expect(mine.facets.due).toEqual(dueOf(managers))
    const overdue = within(soonest, 'overdue').filter((r) => r.assigneeId === null)
    const unassigned = await p.ok('partner', 'deadlines.list', { due: 'overdue', kind: 'other', assignee: 'unassigned', search: 'bulk', limit: 100, offset: 100 })
    expect(unassigned.total).toBe(overdue.length)
    expect(unassigned.rows.map((r) => r.id)).toEqual(page(overdue, 100, 100))
    expect(unassigned.rows.every((r) => r.daysLeft < 0 && r.urgency === 'overdue')).toBe(true)

    // The scope still holds, and the done view counts the same open deadlines for its due windows.
    expect((await p.ok('staff', 'deadlines.list', { due: 'all', search: 'bulk' })).total).toBe(0)
    expect((await p.ok('manager', 'deadlines.list', { view: 'done', search: 'bulk return' })).facets.due).toEqual(dueOf(stored))

    // Only a page of rows is read: every statement that reads deadlines' rows asks for a page, and the rest only count.
    const prepare = vi.spyOn(p.db, 'prepare')
    try {
      for (const req of [{ due: 'all' as const }, { due: 'overdue' as const, search: 'bulk' }, { view: 'done' as const }]) await p.ok('manager', 'deadlines.list', req)
      const read = prepare.mock.calls.map(([sql]) => String(sql)).filter((sql) => sql.includes('FROM deadlines d'))
      const rows = read.filter((sql) => sql.includes('SELECT d.*'))
      expect(rows).toHaveLength(3)
      for (const sql of rows) expect(sql).toMatch(/LIMIT \? OFFSET \?$/)
      for (const sql of read.filter((s) => !rows.includes(s))) expect(sql).toMatch(/count\(/)
    } finally {
      prepare.mockRestore()
    }
  })
})

describe('periods under way, the client file’s groups and the Later window (07 §36.3, R2)', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let n: number
  /** An open 'other' deadline added for the test, due `days` from today, its period ending `periodEndDays` from today (on the due date unless given). */
  const insert = (clientId: number, title: string, days: number, periodEndDays = days): number => {
    n += 1
    return Number(
      p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, source, title, due_date, basis, origin, status)
           VALUES (?, 'other', ?, ?, ?, ?, 'Added for the test', 'manual', 'open')`
        )
        .run(clientId, addDays(TODAY, periodEndDays), `test:${n}`, title, addDays(TODAY, days)).lastInsertRowid
    )
  }
  /** Alder's year to 31 Mar 2027 (kind, period end, due date), stored early because it has started (07 §36.2 (b), P7.28): each due more than a year ahead. */
  const YEAR_IN_PROGRESS = [
    ['accounts', '2027-03-31', '2027-12-31'],
    ['ct_payment', '2027-03-31', '2028-01-01'],
    ['ct600', '2027-03-31', '2028-03-31']
  ]

  beforeEach(async () => {
    p = practice()
    n = 0
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'ct600', 'vat', 'confirmation_statement'])
    cedar = await p.client('Cedar Consulting Ltd', { yearEnd: { month: 12, day: 31 }, vatStagger: '2', assignedToId: manager.id }, ['accounts', 'vat'])
  })

  it('marks a row whose period has not ended as in progress, to the day, on the client file and the worklist alike, and overdue still only from its own due date', async () => {
    const file = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(file.open.map((r) => [r.kind, r.periodEnd, r.periodInProgress])).toEqual([
      ['vat_return', '2026-09-30', false],
      ['accounts', '2026-03-31', false],
      ['ct_payment', '2026-03-31', false],
      ['vat_return', '2026-12-31', true],
      ['ct600', '2026-03-31', false],
      ['vat_return', '2027-03-31', true],
      ['confirmation_statement', '2027-06-02', true],
      ['vat_return', '2027-06-30', true],
      ...YEAR_IN_PROGRESS.map(([kind, periodEnd]) => [kind, periodEnd, true])
    ])
    // A period ends at the end of its last day: on that day it is still under way, and the day after it is not.
    const endsToday = insert(cedar, 'Period ends today', 30, 0)
    const endedYesterday = insert(cedar, 'Period ended yesterday', 30, -1)
    // A row due before its period ends is overdue all the same: overdue is only daysLeft < 0, from the row's own due date.
    const dueFirst = insert(cedar, 'Due before its period ends', -3, 10)
    const cedars = await p.ok('partner', 'deadlines.forClient', { clientId: cedar })
    const row = (id: number): DeadlineRow => cedars.open.find((r) => r.id === id)!
    expect([endsToday, endedYesterday, dueFirst].map((id) => [row(id).periodInProgress, row(id).daysLeft, row(id).urgency])).toEqual([
      [true, 30, 'upcoming'],
      [false, 30, 'upcoming'],
      [true, -3, 'overdue']
    ])
    expect((await p.ok('partner', 'deadlines.list', { due: 'overdue' })).rows.map((r) => r.id)).toContain(dueFirst)
    // The worklist gives every row the same mark.
    const all = await p.ok('partner', 'deadlines.list', { due: 'all', limit: 2000 })
    expect(all.rows).toHaveLength(file.open.length + cedars.open.length)
    for (const r of [...file.open, ...cedars.open]) expect(all.rows.find((x) => x.id === r.id)?.periodInProgress, `${r.kindLabel} ${r.periodEnd}`).toBe(r.periodInProgress)
  })

  it('puts the year in progress in Later: periods under way with its count, and the rest in Due within 12 months, split at 365 days', async () => {
    const file = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(file.openGroups.map((g) => [g.key, g.label, g.count, g.rows.length])).toEqual([
      ['within12Months', 'Due within 12 months', 8, 8],
      ['later', 'Later: periods under way', 3, 3]
    ])
    const [within, later] = file.openGroups
    expect(later.rows.map((r) => [r.kind, r.periodEnd, r.dueDate])).toEqual(YEAR_IN_PROGRESS)
    expect(later.rows.every((r) => r.periodInProgress && r.daysLeft > 365 && r.urgency === 'upcoming')).toBe(true)
    // A period under way that is due within the year stays in the first group: the VAT quarter to 31 Dec 2026, due in 103 days.
    expect(within.rows.find((r) => r.kind === 'vat_return' && r.periodEnd === '2026-12-31')).toMatchObject({ dueDate: '2027-02-07', daysLeft: 103, periodInProgress: true })
    expect(within.rows.every((r) => r.daysLeft <= 365)).toBe(true)
    // The two groups are the open list, in its order, with nothing left out or given twice.
    expect([...within.rows, ...later.rows]).toEqual(file.open)

    // The split is at 365 days, the rules' own horizon: a row due a year ahead is within 12 months, one due a day later is not.
    const yearAhead = insert(alder, 'Due a year ahead', 365)
    const dayLater = insert(alder, 'Due a year and a day ahead', 366)
    const again = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(again.openGroups.map((g) => g.count)).toEqual([9, 4])
    expect(again.openGroups.map((g) => g.rows.some((r) => r.id === yearAhead))).toEqual([true, false])
    expect(again.openGroups.map((g) => g.rows.some((r) => r.id === dayLater))).toEqual([false, true])
    // A client with nothing due more than a year ahead still has both groups, the later one empty.
    const cedars = await p.ok('partner', 'deadlines.forClient', { clientId: cedar })
    expect(cedars.open.length).toBeGreaterThan(0)
    expect(cedars.openGroups.map((g) => [g.key, g.count])).toEqual([
      ['within12Months', cedars.open.length],
      ['later', 0]
    ])
  })

  it('holds in Later only the open deadlines due more than 90 days ahead, with their own count, so each is in exactly one of Overdue, Next 90 days and Later', async () => {
    const onTheEdge = insert(cedar, 'Due on the 90th day', LATER_AFTER_DAYS)
    const pastIt = insert(cedar, 'Due on the 91st day', LATER_AFTER_DAYS + 1)
    const everything = openDeadlines(p.db, partner, { includeOverdue: true, now: NOW })
    const later = await p.ok('partner', 'deadlines.list', { due: 'later', limit: 2000 })
    expect(later.rows.map((r) => r.id)).toEqual(everything.filter((r) => r.daysLeft > LATER_AFTER_DAYS).map((r) => r.id))
    expect(later.rows.every((r) => r.daysLeft > LATER_AFTER_DAYS)).toBe(true)
    expect(later.total).toBe(later.rows.length)
    expect(later.facets.due.later).toBe(later.total)
    // The 90th day is the next 90 days' last; Later starts on the 91st.
    const quarter = (await p.ok('partner', 'deadlines.list', { due: 'quarter', limit: 2000 })).rows.map((r) => r.id)
    expect([quarter.includes(onTheEdge), quarter.includes(pastIt)]).toEqual([true, false])
    expect([later.rows.some((r) => r.id === onTheEdge), later.rows.some((r) => r.id === pastIt)]).toEqual([false, true])
    // Later is not the client file's later group: it starts after 90 days, not 365, so it holds Alder's VAT quarters and returns due from February as well as the year in progress.
    expect(later.rows.filter((r) => r.client.id === alder).map((r) => [r.kind, r.periodEnd, r.dueDate])).toEqual([
      ['vat_return', '2026-12-31', '2027-02-07'],
      ['ct600', '2026-03-31', '2027-03-31'],
      ['vat_return', '2027-03-31', '2027-05-07'],
      ['confirmation_statement', '2027-06-02', '2027-06-16'],
      ['vat_return', '2027-06-30', '2027-08-07'],
      ...YEAR_IN_PROGRESS
    ])
    // Every open deadline is in exactly one of Overdue, the next 90 days and Later, and the counts are the same whichever window is shown.
    const due = later.facets.due
    expect(due.overdue + due.quarter + due.later).toBe(due.all)
    expect(due.all).toBe(everything.length)
    for (const w of DUE_WINDOWS) expect((await p.ok('partner', 'deadlines.list', { due: w })).facets.due, w).toEqual(due)
    // Scoped to the person like every window: the staff member sees only Alder's.
    expect((await p.ok('staff', 'deadlines.list', { due: 'later' })).facets.due).toEqual({ overdue: 0, week: 0, month: 1, quarter: 3, later: 8, all: 11 })
  })

  it('leaves overdue, due today, the 7-, 30- and 90-day counts and Home as they would be without the year in progress', async () => {
    // Something overdue, due today and due this week beside them, so no count is empty.
    p.db.prepare("UPDATE deadlines SET due_date = '2026-10-01' WHERE client_id = ? AND kind = 'vat_return' AND period_end = '2026-09-30'").run(alder)
    insert(alder, 'Due today', 0)
    insert(cedar, 'Due this week', 5)
    const yearInProgress = (await p.ok('partner', 'deadlines.forClient', { clientId: alder })).openGroups[1].rows
    expect(yearInProgress.map((r) => [r.kind, r.periodEnd, r.dueDate])).toEqual(YEAR_IN_PROGRESS)
    type Counts = { due: DeadlineFacets['due']; summary: ReturnType<typeof deadlineSummary>; home: unknown[] }
    const counts = async (who: 'partner' | 'staff'): Promise<Counts> => {
      const home = await p.ok(who, 'home.summary', undefined)
      return {
        due: (await p.ok(who, 'deadlines.list', { due: 'all' })).facets.due,
        summary: deadlineSummary(p.db, who === 'partner' ? partner : staff, NOW),
        home: [home.deadlines, home.priorities]
      }
    }
    const withThem = { partner: await counts('partner'), staff: await counts('staff') }
    // Cedar's accounts to 31 Dec 2025 and Alder's VAT quarter are overdue; one is due today and two this week.
    expect(withThem.partner.summary).toMatchObject({ overdue: 2, dueToday: 1, dueThisWeek: 2 })
    expect(withThem.partner.due).toMatchObject({ overdue: 2, week: 2 })

    // Without the year in progress, only Later and All open count fewer.
    p.db.prepare(`DELETE FROM deadlines WHERE id IN (${yearInProgress.map(() => '?').join(', ')})`).run(...yearInProgress.map((r) => r.id))
    for (const who of ['partner', 'staff'] as const) {
      const without = await counts(who)
      expect(withThem[who].due, who).toEqual({ ...without.due, later: without.due.later + 3, all: without.due.all + 3 })
      expect(withThem[who].summary, who).toEqual(without.summary)
      expect(withThem[who].home, who).toEqual(without.home)
    }
  })
})

describe('closing deadlines', () => {
  let p: Practice
  let alder: number
  let vatId: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'vat'])
    vatId = p.deadlines(alder).find((r) => r.kind === 'vat_return')!.id
  })

  it('marks filed with a date and reference, logging the HMRC submission and closing its notifications', async () => {
    notify(p.db, { recipientId: staff.id, kind: 'deadline_due', title: 'VAT return due soon', subjectKey: `deadline:${vatId}` }, NOW)
    const before = p.ipc.auditCount()
    const r = await p.ok('staff', 'deadlines.markFiled', { id: vatId, doneOn: '2026-10-26', reference: '123456789012', submission: { outcome: 'accepted', amountPence: 482_150 } })
    expect(r.deadline.status).toBe('filed')
    expect(r.deadline.doneBy?.name).toBe(staff.name)
    expect(r.deadline.submission?.reference).toBe('123456789012')
    // The next quarter was on the list already, so working the rules out again changed nothing and wrote nothing.
    expect(r.note).toBe('It’s in the HMRC submissions log too. Next: VAT return for period ending 31 Dec 2026, due 7 Feb 2027, is on the list.')
    expect(p.ipc.auditCount()).toBe(before + 2)
    const log = await p.ok('partner', 'hmrc.list', { clientId: alder })
    expect(log.rows.map((s) => [s.kind, s.periodEnd, s.submittedOn, s.amountPence, s.deadline?.id])).toEqual([['vat_return', '2026-09-30', '2026-10-26', 482_150, vatId]])
    const n = p.db.prepare('SELECT done_at, done_reason FROM notifications WHERE subject_key = ?').get(`deadline:${vatId}`) as { done_at: string | null; done_reason: string | null }
    expect(n.done_reason).toBe('dealt_with')
    // Not twice.
    const again = await p.refused('staff', 'deadlines.markFiled', { id: vatId, doneOn: '2026-10-26' })
    expect(again.code).toBe('conflict')
    expect(again.message).toContain('already marked filed')
  })

  it('checks what it is given', async () => {
    expect((await p.refused('staff', 'deadlines.markFiled', { id: vatId, doneOn: '2026-11-01' })).message).toBe('The date it was filed can’t be in the future.')
    expect((await p.refused('staff', 'deadlines.markFiled', { id: vatId } as never)).field).toBe('doneOn')
    const accounts = p.deadlines(alder).find((r) => r.kind === 'accounts')!.id
    expect((await p.refused('staff', 'deadlines.markFiled', { id: accounts, doneOn: TODAY, submission: {} })).message).toContain('isn’t an HMRC return')
    expect((await p.refused('staff', 'deadlines.markNotNeeded', { id: vatId, reason: '  ' })).field).toBe('reason')
    expect((await p.refused('staff', 'deadlines.markFiled', { id: 99999, doneOn: TODAY })).code).toBe('not_found')
  })

  it('refuses to mark filed a VAT quarter or accounts period that hasn’t ended, and a filing dated on or before an ended one’s last day (the filing guard)', async () => {
    const [ended, running] = p.deadlines(alder).filter((r) => r.kind === 'vat_return')
    expect([ended.period_end, running.period_end]).toEqual(['2026-09-30', '2026-12-31'])
    const cedar = await p.client('Cedar Consulting Ltd', { yearEnd: { month: 11, day: 30 }, assignedToId: staff.id }, ['accounts'])
    const accounts = p.deadlines(cedar).find((r) => r.kind === 'accounts' && r.period_end === '2026-11-30')!
    expect(accounts.status).toBe('open')
    const before = p.ipc.auditCount()

    // A period still running: the deadline is the problem, so the refusal names no field, whatever the date and even with a submission to log.
    const vat = await p.refused('staff', 'deadlines.markFiled', { id: running.id, doneOn: TODAY, reference: '123456789012', submission: {} })
    expect(vat).toEqual({ code: 'conflict', message: 'This period ends on 31 Dec 2026; it can’t be filed yet.' })
    const year = await p.refused('staff', 'deadlines.markFiled', { id: accounts.id, doneOn: TODAY })
    expect(year).toEqual({ code: 'conflict', message: 'This period ends on 30 Nov 2026; it can’t be filed yet.' })
    // A period that has ended, given its last day or earlier: refused under the date.
    for (const doneOn of ['2026-09-30', '2026-08-15']) {
      const early = await p.refused('staff', 'deadlines.markFiled', { id: ended.id, doneOn })
      expect(early).toEqual({ code: 'invalid', message: 'This period ended on 30 Sep 2026, so it can only have been filed after that.', field: 'doneOn' })
    }
    // Nothing was changed, logged or written to the audit log.
    expect(p.deadlines(alder).find((r) => r.id === running.id)?.status).toBe('open')
    expect(p.deadlines(alder).find((r) => r.id === ended.id)?.status).toBe('open')
    expect(p.deadlines(cedar).find((r) => r.id === accounts.id)?.status).toBe('open')
    expect((await p.ok('partner', 'hmrc.list', {})).total).toBe(0)
    expect(p.ipc.auditCount()).toBe(before)

    // From the day after it ends, it can be filed.
    expect((await p.ok('staff', 'deadlines.markFiled', { id: ended.id, doneOn: '2026-10-01' })).deadline.status).toBe('filed')
  })

  it('lets a CT payment and a confirmation statement be marked done before their period ends', async () => {
    const cedar = await p.client('Cedar Consulting Ltd', { yearEnd: { month: 11, day: 30 }, incorporationDate: '2019-11-20', assignedToId: staff.id }, ['ct600', 'confirmation_statement'])
    const rows = p.deadlines(cedar)
    const payment = rows.find((r) => r.kind === 'ct_payment' && r.period_end === '2026-11-30')!
    const statement = rows.find((r) => r.kind === 'confirmation_statement' && r.period_end === '2026-11-20')!
    expect([payment.status, statement.status]).toEqual(['open', 'open'])
    expect((await p.ok('staff', 'deadlines.markFiled', { id: payment.id, doneOn: TODAY })).deadline.status).toBe('filed')
    // Filed before its date, the statement is made up to the day it was filed (C15.5c).
    const filed = await p.ok('staff', 'deadlines.markFiled', { id: statement.id, doneOn: TODAY, reference: 'CS01' })
    expect(filed.deadline).toMatchObject({ status: 'filed', periodEnd: TODAY, period: 'Made up to 27 Oct 2026', dueDate: statement.due_date })
  })

  it('records the date a confirmation statement was made up to as its period end (CA 2006 s853A)', async () => {
    const statements = (clientId: number): Array<{ id: number; period_end: string; due_date: string; status: string }> => p.deadlines(clientId).filter((r) => r.kind === 'confirmation_statement')
    // Birch was incorporated on 15 March 2014 and taken on on 1 March 2026, with the statement made up to 15 Mar 2026 to come.
    p.setNow(new Date('2026-03-01T10:00:00Z'))
    const birch = await p.client('Birch Joinery Ltd', { incorporationDate: '2014-03-15', companyNumber: '07654321', assignedToId: staff.id }, ['confirmation_statement'])
    const [last] = statements(birch)
    expect([last.period_end, last.due_date]).toEqual(['2026-03-15', '2026-03-29'])
    // Filed after its date, the statement keeps it: the default is the earlier of its date and the day it was filed.
    p.setNow(new Date('2026-03-20T10:00:00Z'))
    const late = await p.ok('staff', 'deadlines.markFiled', { id: last.id, doneOn: '2026-03-20' })
    // Its successor is due within the year, so it was on the list already.
    expect([late.deadline.periodEnd, late.note]).toEqual(['2026-03-15', 'Next: Confirmation statement made up to 15 Mar 2027, due 29 Mar 2027, is on the list.'])
    p.setNow(NOW)
    regenerateDeadlines(p.db, birch, { actor: partner, now: NOW })
    const next = statements(birch).find((r) => r.status === 'open')!
    expect([next.period_end, next.due_date]).toEqual(['2027-03-15', '2027-03-29'])

    // What it is checked against: not after the day it was filed, after the date the one before was made up to, a real date, and a key no other deadline is on.
    const before = p.ipc.auditCount()
    const refused = async (madeUpTo: string): Promise<{ code: string; message: string; field?: string }> => p.refused('staff', 'deadlines.markFiled', { id: next.id, doneOn: TODAY, madeUpTo })
    expect(await refused('2026-10-28')).toEqual({ code: 'invalid', message: 'The date it was made up to can’t be after the day it was filed, 27 Oct 2026.', field: 'madeUpTo' })
    for (const madeUpTo of ['2026-03-15', '2026-02-01']) {
      expect(await refused(madeUpTo)).toEqual({ code: 'invalid', message: 'The date it was made up to must be after 15 Mar 2026, the date the one before it was made up to.', field: 'madeUpTo' })
    }
    expect(await refused('2026-02-30')).toEqual({ code: 'invalid', message: 'The date it was made up to isn’t a real date.', field: 'madeUpTo' })
    // A statement already on that date (here one imported from the workbook) keeps its key.
    p.db
      .prepare(
        "INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, created_at, updated_at) VALUES (?, 'confirmation_statement', '2026-09-01', '2026-09-15', 'From the workbook', 'imported', ?, ?)"
      )
      .run(birch, NOW.toISOString(), NOW.toISOString())
    expect(await refused('2026-09-01')).toEqual({
      code: 'conflict',
      message: 'There’s already a confirmation statement made up to 1 Sep 2026 for Birch Joinery Ltd (open), so this one can’t be made up to that date too.',
      field: 'madeUpTo'
    })
    // Only a confirmation statement has one.
    const vat = await p.refused('staff', 'deadlines.markFiled', { id: vatId, doneOn: TODAY, madeUpTo: TODAY })
    expect(vat).toEqual({ code: 'invalid', message: 'VAT return isn’t a confirmation statement, so it has no made-up-to date.', field: 'madeUpTo' })
    // Nothing was changed or written to the audit log.
    expect(statements(birch).find((r) => r.id === next.id)).toMatchObject({ period_end: '2027-03-15', status: 'open' })
    expect(p.ipc.auditCount()).toBe(before)
    // The HMRC submissions log can't file one at all: a confirmation statement goes to Companies House, so the log's save has no made-up-to date to take.
    const logged = await p.refused('staff', 'hmrc.save', { values: { clientId: birch, kind: 'other', submittedOn: TODAY, deadlineId: next.id } })
    expect([logged.code, logged.field]).toEqual(['invalid', 'deadlineId'])

    // Filed early and made up to the date given: the same row, now on that date, its due date the one it was filed against.
    const early = await p.ok('staff', 'deadlines.markFiled', { id: next.id, doneOn: TODAY, madeUpTo: '2026-10-01' })
    expect(early.deadline).toMatchObject({ id: next.id, status: 'filed', doneOn: TODAY, periodEnd: '2026-10-01', period: 'Made up to 1 Oct 2026', dueDate: '2027-03-29' })
    // The open successor on the old anniversary moved in place onto the new cycle, at once (afterDeadlineClosed).
    expect(early.note).toBe('It was made up to 1 Oct 2026, so the next review period starts the day after. Next: Confirmation statement made up to 1 Oct 2027, due 15 Oct 2027, is on the list.')
    const audit = p.audit('deadlines.markFiled').at(-1)!
    expect(audit.summary).toBe('Marked the Confirmation statement (made up to 15 Mar 2027) for Birch Joinery Ltd filed on 27 Oct 2026: made up to 1 Oct 2026, not 15 Mar 2027')
    expect(audit.after).toMatchObject({ period_end: '2026-10-01', status: 'filed', done_on: TODAY })
    expect(statements(birch).filter((r) => r.status === 'open').map((r) => [r.period_end, r.due_date])).toEqual([
      ['2026-09-01', '2026-09-15'],
      ['2027-10-01', '2027-10-15']
    ])
  })

  it('reopens (undo), keeping a logged submission in the log and saying so', async () => {
    await p.ok('staff', 'deadlines.markFiled', { id: vatId, doneOn: TODAY, reference: 'ABC', submission: {} })
    const r = await p.ok('staff', 'deadlines.reopen', { id: vatId })
    expect(r.deadline.status).toBe('open')
    expect(r.deadline.doneOn).toBeNull()
    expect(r.deadline.submission).toBeNull()
    expect(r.note).toContain('stays in the HMRC log')
    const log = await p.ok('partner', 'hmrc.list', { clientId: alder })
    expect(log.rows).toHaveLength(1)
    expect(log.rows[0].deadline).toBeNull()
    // Filing again logs again.
    await p.ok('staff', 'deadlines.markFiled', { id: vatId, doneOn: TODAY, submission: {} })
    expect((await p.ok('partner', 'hmrc.list', { clientId: alder })).rows).toHaveLength(2)
    expect((await p.refused('staff', 'deadlines.reopen', { id: p.deadlines(alder).find((x) => x.status === 'open')!.id })).message).toBe('This deadline is already open.')
  })

  it('reopens a deadline the rules no longer give as one kept by hand, which the next check leaves in place (DC-18)', async () => {
    const row = (): Record<string, unknown> => p.db.prepare('SELECT id, period_end, due_date, status, origin, rule, basis, assignee_id FROM deadlines WHERE id = ?').get(vatId) as never
    await p.ok('staff', 'deadlines.markFiled', { id: vatId, doneOn: TODAY, reference: 'ABC' })
    const filed = row()
    expect(filed).toMatchObject({ origin: 'generated', rule: `vat.1m7d@${DEADLINE_RULES_VERSION}` })
    // The VAT service goes: its open returns go with it, the filed one stays.
    const services = await p.ok('partner', 'clients.services', { clientId: alder })
    await p.ok('partner', 'clients.removeService', { id: services.find((s) => s.service === 'vat')!.id })
    expect(p.deadlines(alder).filter((r) => r.kind === 'vat_return').map((r) => [r.id, r.status])).toEqual([[vatId, 'filed']])

    const basis = `Reopened by ${staff.name}; the rules no longer give this period`
    const r = await p.ok('staff', 'deadlines.reopen', { id: vatId })
    expect(r.deadline).toMatchObject({ id: vatId, status: 'open', origin: 'manual', basis, doneOn: null, reference: null })
    expect(r.note).toBe('The rules no longer give this period, so it stays on the list as a deadline kept by hand; they won’t take it off again.')
    // The same row, its period, due date and person kept.
    expect(row()).toEqual({ ...filed, status: 'open', origin: 'manual', rule: 'manual', basis })
    const audit = p.audit('deadlines.reopen').at(-1)!
    expect(audit.summary).toBe('Reopened the VAT return (period ending 30 Sep 2026) for Alder Bakeries Ltd as a deadline kept by hand: the rules no longer give this period')
    expect(audit.after).toMatchObject({ status: 'open', origin: 'manual', rule: 'manual', basis })
    const before = p.db.prepare("SELECT before_json FROM audit_log WHERE action = 'deadlines.reopen' ORDER BY id DESC LIMIT 1").get() as { before_json: string }
    expect(JSON.parse(before.before_json)).toMatchObject({ status: 'filed', origin: 'generated', rule: filed.rule, basis: filed.basis })

    // The next check, and every one after it, leaves it in place: an open generated row the rules don't give would have been deleted.
    regenerateDeadlines(p.db, alder, { actor: partner, now: NOW })
    regenerateAllDeadlines(p.db, { actor: partner, now: NOW })
    expect(row()).toEqual({ ...filed, status: 'open', origin: 'manual', rule: 'manual', basis })
    expect(openDeadlines(p.db, staff, { includeOverdue: true, clientId: alder, now: NOW }).map((d) => d.id)).toContain(vatId)
    // With the service back, the rules give its key again but never change a row kept by hand, nor add one beside it.
    await p.ok('partner', 'clients.saveService', { clientId: alder, values: { service: 'vat', frequency: 'quarterly' } })
    expect(row()).toEqual({ ...filed, status: 'open', origin: 'manual', rule: 'manual', basis })
    expect(p.deadlines(alder).filter((d) => d.kind === 'vat_return' && d.period_end === '2026-09-30').map((d) => d.id)).toEqual([vatId])
  })

  it('marks not needed with a reason, and reopens', async () => {
    const r = await p.ok('staff', 'deadlines.markNotNeeded', { id: vatId, reason: 'Deregistered for VAT in September' })
    expect(r.deadline.status).toBe('not_needed')
    expect(r.deadline.urgency).toBeNull()
    expect(p.audit('deadlines.markNotNeeded')[0].summary).toBe(
      'Marked the VAT return (period ending 30 Sep 2026) for Alder Bakeries Ltd not needed: Deregistered for VAT in September'
    )
    expect((await p.ok('staff', 'deadlines.reopen', { id: vatId })).deadline.status).toBe('open')
  })

  it('keeps staff to their own clients, and assigning to managers and partners', async () => {
    const other = await p.client('Cedar Consulting Ltd', { yearEnd: { month: 12, day: 31 }, assignedToId: manager.id }, ['accounts'])
    const cedar = p.deadlines(other)[0].id
    expect((await p.refused('staff', 'deadlines.markFiled', { id: cedar, doneOn: TODAY })).code).toBe('forbidden')
    expect((await p.refused('staff', 'deadlines.get', { id: cedar })).code).toBe('forbidden')
    expect((await p.refused('staff', 'deadlines.assign', { ids: [vatId], userId: staff.id })).code).toBe('forbidden')
    // A member of staff can only be given deadlines on clients they look after.
    const r = await p.refused('manager', 'deadlines.assign', { ids: [cedar], userId: staff.id })
    expect(r.message).toBe('Sam Staff doesn’t look after Cedar Consulting Ltd, so they couldn’t see this deadline. Give them the client first, or choose someone else.')
    // Cedar's is already the manager's: only Alder's changes.
    expect(await p.ok('manager', 'deadlines.assign', { ids: [cedar, vatId], userId: manager.id })).toEqual({ changed: 1 })
  })

  it('refuses every change while read-only, but still shows the deadlines', async () => {
    const ro = practice({ readOnly: false })
    const id = await ro.client('Alder Bakeries Ltd', { ...ALDER }, ['vat'])
    const deadline = ro.deadlines(id)[0].id
    const readOnly = practice({ readOnly: true })
    expect((await readOnly.refused('partner', 'deadlines.markFiled', { id: deadline, doneOn: TODAY })).code).toBe('read_only')
    expect((await readOnly.ok('partner', 'deadlines.list', {})).rows).toEqual([])
  })
})

describe('the next deadline on the list when one is closed (afterDeadlineClosed)', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })

  /** A company whose accounts to 31 Mar 2024 are still open from the workbook: those to 31 Mar 2025, due 31 Dec 2025, were too long overdue to be added with it. */
  async function lateFiler(name: string, number: string): Promise<{ client: number; old: number }> {
    const client = await p.client(name, { ...ALDER, companyNumber: number, assignedToId: staff.id }, ['accounts'])
    const old = Number(
      p.db
        .prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, assignee_id, created_at, updated_at) VALUES (?, 'accounts', '2024-03-31', '2024-12-31', 'From the workbook', 'imported', ?, ?, ?)")
        .run(client, staff.id, NOW.toISOString(), NOW.toISOString()).lastInsertRowid
    )
    return { client, old }
  }
  const open = (clientId: number, kind = 'accounts'): string[] =>
    p
      .deadlines(clientId)
      .filter((r) => r.kind === kind && r.status === 'open')
      .map((r) => r.period_end)

  it('says the next one is on the list when it already was, after a filing and after a not needed', async () => {
    const alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'vat'])
    const accounts = p.deadlines(alder).find((r) => r.kind === 'accounts' && r.period_end === '2026-03-31')!
    const before = p.ipc.auditCount()
    const r = await p.ok('staff', 'deadlines.markNotNeeded', { id: accounts.id, reason: 'Filed by the previous accountant' })
    expect(r.note).toBe('Next: Annual accounts for year ending 31 Mar 2027, due 31 Dec 2027, is on the list.')
    // Nothing new to add: only the not needed is in the audit log.
    expect(p.ipc.auditCount()).toBe(before + 1)
    const vat = p.deadlines(alder).find((r) => r.kind === 'vat_return' && r.period_end === '2026-09-30')!
    expect((await p.ok('staff', 'deadlines.markFiled', { id: vat.id, doneOn: TODAY })).note).toBe('Next: VAT return for period ending 31 Dec 2026, due 7 Feb 2027, is on the list.')
  })

  it('puts the late filer’s next one on the list at once when it is marked not needed, overdue, with the audit entry naming rule (c)', async () => {
    const { client, old } = await lateFiler('Elm Bakers Ltd', '07222222')
    expect(open(client)).toEqual(['2024-03-31', '2026-03-31', '2027-03-31'])
    const r = await p.ok('manager', 'deadlines.markNotNeeded', { id: old, reason: 'Filed by the previous accountant' })
    expect(r.note).toBe('Next: Annual accounts for year ending 31 Mar 2025 was due on 31 Dec 2025; it is now on the list as overdue.')
    expect(open(client)).toEqual(['2025-03-31', '2026-03-31', '2027-03-31'])
    const audit = p.audit('deadlines.regenerate').at(-1)!
    expect(audit.actor_name).toBe(manager.name)
    expect((audit.after as { added: unknown }).added).toEqual([{ deadline: 'Annual accounts · Year ending 31 Mar 2025 · due 31 Dec 2025', reason: 'next_after_closed' }])
  })

  it('brings a successor kept as history back to the worklist, with the audit line saying why', async () => {
    const { client, old } = await lateFiler('Fir Joinery Ltd', '07333333')
    const kept = Number(
      p.db
        .prepare(
          "INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, historic, created_at, updated_at) VALUES (?, 'accounts', '2025-03-31', '2025-12-31', 'From the workbook', 'imported', 1, ?, ?)"
        )
        .run(client, NOW.toISOString(), NOW.toISOString()).lastInsertRowid
    )
    expect(p.db.prepare('SELECT historic FROM deadlines WHERE id = ?').get(kept)).toEqual({ historic: 1 })
    const r = await p.ok('partner', 'deadlines.markFiled', { id: old, doneOn: TODAY })
    expect(r.note).toBe('Next: Annual accounts for year ending 31 Mar 2025 was due on 31 Dec 2025; it is now on the list as overdue.')
    expect(p.db.prepare('SELECT historic, status FROM deadlines WHERE id = ?').get(kept)).toEqual({ historic: 0, status: 'open' })
    expect(openDeadlines(p.db, partner, { includeOverdue: true, clientId: client, now: NOW }).map((r) => r.id)[0]).toBe(kept)
    expect(p.audit('deadlines.regenerate').at(-1)!.summary).toBe('Worked out Fir Joinery Ltd’s deadlines again: brought 1 back to the worklist: the previous period was filed on 27 Oct 2026')
  })

  it('is not stopped by Dormant, prospect or onboarding status, or by Companies House’s insolvency and strike-off statuses', async () => {
    const standings: Array<{ status?: string; companyStatus?: string }> = [
      { status: 'dormant' },
      { status: 'prospect' },
      { status: 'onboarding' },
      { companyStatus: 'liquidation' },
      { companyStatus: 'administration' },
      { companyStatus: 'receivership' },
      { companyStatus: 'voluntary-arrangement' },
      { companyStatus: 'active-proposal-to-strike-off' }
    ]
    for (const [i, standing] of standings.entries()) {
      const { client, old } = await lateFiler(`Standing ${i} Ltd`, `0744444${i}`)
      p.db.prepare('UPDATE clients SET status = coalesce(?, status), company_status = ? WHERE id = ?').run(standing.status ?? null, standing.companyStatus ?? null, client)
      const r = await p.ok('partner', 'deadlines.markFiled', { id: old, doneOn: TODAY })
      expect([standing, r.note]).toEqual([standing, 'Next: Annual accounts for year ending 31 Mar 2025 was due on 31 Dec 2025; it is now on the list as overdue.'])
      expect(open(client)).toEqual(['2025-03-31', '2026-03-31', '2027-03-31'])
    }
  })

  it('says why there is no next one, and never that a row not written is on the list', async () => {
    // The accounts service ended on 30 Jun 2026: the year to 31 Mar 2027 is not the practice's.
    const ash = await p.client('Ash Interiors Ltd', { ...ALDER, companyNumber: '07555555', assignedToId: staff.id }, [])
    await p.ok('partner', 'clients.saveService', { clientId: ash, values: { service: 'accounts', frequency: 'annual', endsOn: '2026-06-30' } })
    expect(open(ash)).toEqual(['2026-03-31'])
    const ended = await p.ok('staff', 'deadlines.markFiled', { id: p.deadlines(ash).find((r) => r.kind === 'accounts')!.id, doneOn: TODAY })
    expect(ended.note).toBe('No next annual accounts: the service ended on 30 Jun 2026.')
    expect(open(ash)).toEqual([])

    // A deadline added by hand does not recur.
    const other = Number(
      p.db
        .prepare("INSERT INTO deadlines (client_id, kind, period_end, title, due_date, basis, origin, created_at, updated_at) VALUES (?, 'other', '2026-09-30', 'Annual return to the regulator', '2026-10-20', 'Added by hand', 'manual', ?, ?)")
        .run(ash, NOW.toISOString(), NOW.toISOString()).lastInsertRowid
    )
    expect((await p.ok('staff', 'deadlines.markFiled', { id: other, doneOn: TODAY })).note).toBe('No next annual return to the regulator: it does not recur.')

    // A client the practice no longer acts for: nothing is added, and nothing is said.
    const { client: gone, old } = await lateFiler('Gone Bakers Ltd', '07666666')
    p.db.prepare("UPDATE clients SET status = 'former_client' WHERE id = ?").run(gone)
    const rows = p.deadlines(gone).length
    expect((await p.ok('partner', 'deadlines.markFiled', { id: old, doneOn: TODAY })).note).toBeNull()
    expect(p.deadlines(gone)).toHaveLength(rows)
  })

  it('reopens a row the rules still give as it was, keeping the successor its close put on the list', async () => {
    const { client, old } = await lateFiler('Oak Bakers Ltd', '07888888')
    // Made by the rules rather than the workbook: the rules give the year to 31 Mar 2024 too.
    p.db.prepare("UPDATE deadlines SET origin = 'generated', rule = ? WHERE id = ?").run(`accounts.private.9m@${DEADLINE_RULES_VERSION}`, old)
    const row = (id: number): Record<string, unknown> => p.db.prepare('SELECT id, period_end, due_date, status, origin, rule, basis FROM deadlines WHERE id = ?').get(id) as never
    const closed = await p.ok('partner', 'deadlines.markFiled', { id: old, doneOn: TODAY })
    expect(closed.note).toBe('Next: Annual accounts for year ending 31 Mar 2025 was due on 31 Dec 2025; it is now on the list as overdue.')
    const successor = p.deadlines(client).find((r) => r.kind === 'accounts' && r.period_end === '2025-03-31')!
    const kept = row(successor.id)
    const before = row(old)

    const r = await p.ok('partner', 'deadlines.reopen', { id: old })
    expect(r.deadline).toMatchObject({ id: old, status: 'open', origin: 'generated', basis: 'From the workbook' })
    expect(r.note).toBeNull()
    expect(row(old)).toEqual({ ...before, status: 'open' })
    expect(p.audit('deadlines.reopen').at(-1)!.summary).toBe('Reopened the Annual accounts (year ending 31 Mar 2024) for Oak Bakers Ltd')
    // Reopening keeps the successor; so does the next check, which keeps the reopened row on its key too.
    expect(row(successor.id)).toEqual(kept)
    expect(open(client)).toEqual(['2024-03-31', '2025-03-31', '2026-03-31', '2027-03-31'])
    regenerateDeadlines(p.db, client, { actor: partner, now: NOW })
    expect(row(successor.id)).toEqual(kept)
    expect(row(old)).toMatchObject({ id: old, period_end: '2024-03-31', status: 'open', origin: 'generated' })
    expect(open(client)).toEqual(['2024-03-31', '2025-03-31', '2026-03-31', '2027-03-31'])
  })

  it('runs inside the transaction of the close: a refused close adds nothing', async () => {
    const { client, old } = await lateFiler('Hazel Bakers Ltd', '07777777')
    const rows = p.deadlines(client)
    await p.refused('staff', 'deadlines.markFiled', { id: old, doneOn: '2027-01-01' })
    expect(p.deadlines(client)).toEqual(rows)
    // Called on its own, it opens its own transaction and gives the same answer.
    p.db.prepare("UPDATE deadlines SET status = 'filed', done_on = ?, done_at = ? WHERE id = ?").run(TODAY, NOW.toISOString(), old)
    expect(afterDeadlineClosed(p.db, client, { actor: partner, now: NOW, closed: { id: old, on: TODAY } })).toMatchObject({
      counts: { added: 1, reinstated: 0 },
      next: 'Next: Annual accounts for year ending 31 Mar 2025 was due on 31 Dec 2025; it is now on the list as overdue.'
    })
  })
})

describe('telling registered listeners a deadline was closed (registerDeadlineFiledListener)', () => {
  let p: Practice
  let alder: number
  let heard: Array<{ closed: ClosedDeadline; now: Date; inTransaction: boolean }>
  beforeEach(async () => {
    clearDeadlineFiledListeners()
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'vat'])
    heard = []
  })
  const listen = (): void => registerDeadlineFiledListener('test', (db, closed, now) => heard.push({ closed, now, inTransaction: db.inTransaction }))
  const vatQuarter = (q: Practice, client: number): { id: number; status: string } => q.deadlines(client).find((r) => r.kind === 'vat_return' && r.period_end === '2026-09-30')!
  const vatId = (): number => vatQuarter(p, alder).id

  it('tells a listener once, inside the close, when a row is marked filed', async () => {
    listen()
    const id = vatId()
    await p.ok('staff', 'deadlines.markFiled', { id, doneOn: '2026-10-26', reference: '123456789012' })
    expect(heard).toHaveLength(1)
    expect(heard[0].inTransaction).toBe(true)
    expect(heard[0].now).toEqual(NOW)
    expect(heard[0].closed).toEqual({
      id,
      clientId: alder,
      kind: 'vat_return',
      periodEnd: '2026-09-30',
      periodStart: null,
      taxYear: null,
      source: expect.any(String) as unknown,
      status: 'filed',
      doneOn: '2026-10-26',
      reference: '123456789012',
      closedOn: '2026-10-26'
    })
  })

  it('tells a listener once when a row is marked not needed', async () => {
    listen()
    const id = vatId()
    await p.ok('manager', 'deadlines.markNotNeeded', { id, reason: 'Deregistered for VAT' })
    expect(heard.map((h) => [h.closed.id, h.closed.status, h.closed.doneOn, h.closed.closedOn])).toEqual([[id, 'not_needed', null, TODAY]])
  })

  it('tells a listener once when a return HMRC accepted through its API closes the row', () => {
    listen()
    const id = vatId()
    recordApiSubmission(p.db, manager, { clientId: alder, kind: 'vat_return', periodEnd: '2026-09-30', processedAt: '2026-10-27T09:58:12.000Z', formBundleNumber: '123456789012' }, NOW)
    expect(heard.map((h) => [h.closed.id, h.closed.clientId, h.closed.status, h.closed.reference, h.inTransaction])).toEqual([[id, alder, 'filed', '123456789012', true]])
  })

  it('tells every listener registered, and a second registration under the same id replaces the first', async () => {
    const other: number[] = []
    registerDeadlineFiledListener('test', () => other.push(-1))
    listen()
    registerDeadlineFiledListener('other', (_db, closed) => other.push(closed.id))
    const id = vatId()
    await p.ok('staff', 'deadlines.markFiled', { id, doneOn: TODAY })
    expect(heard).toHaveLength(1)
    expect(other).toEqual([id])
  })

  it('tells nobody about a refused close, or a row that is still open', async () => {
    listen()
    const id = vatId()
    await p.refused('staff', 'deadlines.markFiled', { id, doneOn: '2027-01-01' })
    // Called on its own for an open row, it says nothing to the listener.
    afterDeadlineClosed(p.db, alder, { actor: partner, now: NOW, closed: { id, on: TODAY } })
    expect(heard).toEqual([])
    expect(vatQuarter(p, alder).status).toBe('open')
  })

  it('changes nothing when no listener is registered', async () => {
    const listened = practice()
    const quiet = p
    const twin = await listened.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'vat'])
    const close = async (q: Practice, client: number): Promise<unknown> => {
      const { id } = vatQuarter(q, client)
      const r = await q.ok('staff', 'deadlines.markFiled', { id, doneOn: '2026-10-26', reference: '123456789012' })
      return { note: r.note, status: r.deadline.status, audit: q.ipc.auditCount(), open: q.deadlines(client).filter((d) => d.status === 'open').length }
    }
    const without = await close(quiet, alder)
    listen()
    const withListener = await close(listened, twin)
    expect(withListener).toEqual(without)
    expect(heard).toHaveLength(1)
    clearDeadlineFiledListeners()
  })
})

describe('what compliance tells the other domains', () => {
  it('names the deadlines and submissions under a person, so they can’t be removed', async () => {
    const p = practice()
    const alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['vat'])
    const vat = p.deadlines(alder)[0].id
    await p.ok('manager', 'deadlines.markFiled', { id: vat, doneOn: TODAY, submission: {} })
    const labels = personLinks(p.db, manager.id).map((l) => l.label)
    expect(labels).toContain('1 deadline they marked filed or not needed')
    expect(labels).toContain('1 HMRC submission they made')
    expect(personLinks(p.db, staff.id).map((l) => l.label)).toContain('4 deadlines given to them')
    const check = await p.ok('partner', 'people.removalCheck', { id: manager.id })
    expect(check.canRemove).toBe(false)
    expect(check.reason).toContain('HMRC submission they made')
  })

  it('stops a client with HMRC submissions being deleted, and lets deadlines go with one deleted by mistake', async () => {
    const p = practice()
    const kept = await p.client('Alder Bakeries Ltd', { ...ALDER }, ['vat'])
    await p.ok('partner', 'deadlines.markFiled', { id: p.deadlines(kept)[0].id, doneOn: TODAY, submission: {} })
    const check = await p.ok('partner', 'clients.deleteCheck', { id: kept })
    expect(check.canDelete).toBe(false)
    expect(check.blockers.map((b) => b.label)).toEqual(['1 HMRC submission'])
    const mistake = await p.client('Typo Ltd', { vatStagger: '3' }, ['vat'])
    expect(p.deadlines(mistake).length).toBeGreaterThan(0)
    await p.ok('partner', 'clients.delete', { id: mistake })
    expect(p.deadlines(mistake)).toEqual([])
  })

  it('registers the background deadline check', () => {
    practice()
    expect(registeredJobs()).toContain('compliance.deadlines')
  })
})

describe('treating a period as live work, or as history (setHistoric, 07 §6)', () => {
  let p: Practice
  let alder: number
  let vatId: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'vat'])
    vatId = p.deadlines(alder).find((r) => r.kind === 'vat_return')!.id
  })

  const refusal = (fn: () => unknown): { code: string; message: string } => {
    try {
      fn()
    } catch (e) {
      return e as { code: string; message: string }
    }
    throw new Error('It was allowed, but should have been refused.')
  }
  const openIds = (who: Actor): number[] => openDeadlines(p.db, who, { includeOverdue: true, now: NOW }).map((r) => r.id)
  const historicOf = (id: number): number => (p.db.prepare('SELECT historic FROM deadlines WHERE id = ?').get(id) as { historic: number }).historic
  const audits = (): Array<{ summary: string; before: unknown; after: unknown; client_id: number }> =>
    (p.db.prepare("SELECT summary, before_json, after_json, client_id FROM audit_log WHERE action = 'deadlines.setHistoric' ORDER BY id").all() as Array<{
      summary: string
      before_json: string
      after_json: string
      client_id: number
    }>).map((r) => ({ summary: r.summary, before: JSON.parse(r.before_json), after: JSON.parse(r.after_json), client_id: r.client_id }))

  it('treats an open live row as history: off every open list and count at once, audited with before and after', () => {
    const count = countOpenDeadlines(p.db, partner, { includeOverdue: true, now: NOW })
    const row = setHistoric(p.db, manager, { id: vatId, historic: true }, NOW)
    expect(row).toMatchObject({ id: vatId, status: 'open', historic: true, urgency: null })
    expect(historicOf(vatId)).toBe(1)
    expect(openIds(partner)).not.toContain(vatId)
    expect(countOpenDeadlines(p.db, partner, { includeOverdue: true, now: NOW })).toBe(count - 1)
    expect(audits()).toEqual([
      {
        summary: 'Treated the VAT return (period ending 30 Sep 2026) for Alder Bakeries Ltd as history: it is off the worklist',
        before: { historic: false },
        after: { historic: true },
        client_id: alder
      }
    ])
  })

  it('treats a historic row as live work: on the open lists at once, overdue if it is', () => {
    const at = NOW.toISOString()
    const old = Number(
      p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, rule, status, historic, assignee_id, created_at, updated_at)
           VALUES (?, 'accounts', '2023-03-31', '2023-12-31', 'From the workbook', 'imported', 'workbook', 'open', 1, ?, ?, ?)`
        )
        .run(alder, staff.id, at, at).lastInsertRowid
    )
    expect(openIds(partner)).not.toContain(old)
    const row = setHistoric(p.db, partner, { id: old, historic: false }, NOW)
    expect(row).toMatchObject({ id: old, status: 'open', historic: false, urgency: 'overdue' })
    expect(openIds(partner)).toContain(old)
    expect(openIds(staff)).toContain(old)
    expect(countOpenDeadlines(p.db, partner, { includeOverdue: true, now: NOW })).toBe(openIds(partner).length)
    expect(deadlineSummary(p.db, partner, NOW).overdue).toBeGreaterThan(0)
    expect(audits().map((a) => [a.before, a.after])).toEqual([[{ historic: true }, { historic: false }]])
  })

  it('refuses staff, and a row that is not open, changing nothing', async () => {
    expect(refusal(() => setHistoric(p.db, staff, { id: vatId, historic: true }, NOW)).code).toBe('forbidden')
    expect(historicOf(vatId)).toBe(0)
    await p.ok('staff', 'deadlines.markFiled', { id: vatId, doneOn: '2026-10-26' })
    const filed = refusal(() => setHistoric(p.db, manager, { id: vatId, historic: true }, NOW))
    expect(filed.code).toBe('conflict')
    expect(filed.message).toContain('already marked filed')
    expect(historicOf(vatId)).toBe(0)
    expect(audits()).toEqual([])
  })

  it('checks what it is given, and needs the client to be on file', () => {
    expect(refusal(() => setHistoric(p.db, manager, { id: vatId } as never, NOW)).code).toBe('invalid')
    expect(refusal(() => setHistoric(p.db, manager, { id: 999_999, historic: true }, NOW)).code).toBe('not_found')
  })

  it('writes nothing when the row is already as asked', () => {
    expect(setHistoric(p.db, manager, { id: vatId, historic: false }, NOW)).toMatchObject({ id: vatId, historic: false })
    expect(audits()).toEqual([])
  })

  it('clears the flag when a historic row is filed or not needed, in the done list, and a reopen leaves it cleared (P5.14)', async () => {
    const at = NOW.toISOString()
    const insert = p.db.prepare(
      `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, rule, status, historic, assignee_id, created_at, updated_at)
       VALUES (?, 'accounts', ?, ?, 'From the workbook', 'imported', 'workbook', 'open', 1, ?, ?, ?)`
    )
    const filedId = Number(insert.run(alder, '2023-03-31', '2023-12-31', staff.id, at, at).lastInsertRowid)
    const skippedId = Number(insert.run(alder, '2022-03-31', '2022-12-31', staff.id, at, at).lastInsertRowid)
    const filed = await p.ok('partner', 'deadlines.markFiled', { id: filedId, doneOn: '2023-12-01' })
    expect(filed.deadline).toMatchObject({ id: filedId, status: 'filed', historic: false })
    expect(historicOf(filedId)).toBe(0)
    const skipped = await p.ok('partner', 'deadlines.markNotNeeded', { id: skippedId, reason: 'The company was dormant' })
    expect(skipped.deadline).toMatchObject({ id: skippedId, status: 'not_needed', historic: false })
    expect(historicOf(skippedId)).toBe(0)
    const file = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(file.done.filter((r) => [filedId, skippedId].includes(r.id)).map((r) => [r.id, r.status, r.historic])).toEqual(
      expect.arrayContaining([
        [filedId, 'filed', false],
        [skippedId, 'not_needed', false]
      ])
    )
    expect(file.historic?.some((r) => [filedId, skippedId].includes(r.id))).toBe(false)
    await p.ok('partner', 'deadlines.reopen', { id: filedId })
    expect(p.db.prepare('SELECT status, historic FROM deadlines WHERE id = ?').get(filedId)).toEqual({ status: 'open', historic: 0 })
    expect(openIds(partner)).toContain(filedId)
  })
})
