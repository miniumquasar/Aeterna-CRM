/**
 * The plain-data parts of Compliance → Deadlines, the sentence an assignment
 * shows, and the CSV files the practice opens in Excel.
 */
import { describe, expect, it } from 'vitest'
import type { OpenDeadline } from '../../src/shared/types'
import { csvRows, dueText, filterDeadlines, groupByPerson, peopleIn, summary, whatText } from '../../src/renderer/src/screens/crm/deadlines/worklist'
import { assignmentSummary } from '../../src/renderer/src/components/clients/assignment-text'
import { csvCell, csvText, firmForFileName } from '../../src/renderer/src/lib/csv'

let n = 0
const d = (days: number, person: string | null, more: Partial<OpenDeadline> = {}): OpenDeadline => ({
  key: `k${++n}`, source: 'register', client_id: n, client_ref: `M${n}`, client_name: `Made Up ${n} Ltd`, obligation: 'annual_accounts',
  period_end: null, tax_year: null, due_date: '2026-10-12', days, status: 'not_started', person, ...more
})

describe('the deadline worklist', () => {
  const rows = [d(-3, 'Sam Staff'), d(0, 'sam staff'), d(5, 'Partner P'), d(20, null, { obligation: 'vat_return' }), d(60, 'Partner P'), d(200, null)]

  it('shows the chosen window, person and kind', () => {
    const all = { whose: { kind: 'everyone' as const }, obligation: 'all' as const }
    expect(filterDeadlines(rows, { ...all, window: 'overdue' }).map((r) => r.days)).toEqual([-3])
    expect(filterDeadlines(rows, { ...all, window: '7' }).map((r) => r.days)).toEqual([-3, 0, 5])
    expect(filterDeadlines(rows, { ...all, window: '30' }).map((r) => r.days)).toEqual([-3, 0, 5, 20])
    expect(filterDeadlines(rows, { ...all, window: '365' })).toHaveLength(6)
    expect(filterDeadlines(rows, { window: '365', whose: { kind: 'person', name: 'SAM STAFF ' }, obligation: 'all' }).map((r) => r.days)).toEqual([-3, 0])
    expect(filterDeadlines(rows, { window: '365', whose: { kind: 'nobody' }, obligation: 'all' }).map((r) => r.days)).toEqual([20, 200])
    expect(filterDeadlines(rows, { window: '365', whose: { kind: 'everyone' }, obligation: 'vat_return' }).map((r) => r.days)).toEqual([20])
  })

  it('counts overdue, this week and this month, and groups by person: you first, nobody last', () => {
    expect(summary(rows)).toEqual({ overdue: 1, week: 2, month: 3 })
    const groups = groupByPerson(rows, 'Sam Staff')
    expect(groups.map((g) => [g.person, g.rows.length, g.overdue])).toEqual([['Sam Staff', 2, 1], ['Partner P', 2, 0], [null, 2, 0]])
    expect(peopleIn(rows)).toEqual(['Partner P', 'Sam Staff'])
  })

  it('says what and when in plain words', () => {
    const day = (iso: string): string => `[${iso}]`
    expect(whatText(d(1, null, { period_end: '2025-12-31' }), day)).toBe('Annual accounts · period to [2025-12-31]')
    expect(whatText(d(1, null, { obligation: 'self_assessment', tax_year: '2025-26' }), day)).toBe('Self assessment · 2025-26')
    expect([dueText(-1), dueText(-4), dueText(0), dueText(1), dueText(12)]).toEqual([
      { text: '1 day overdue', tone: 'late' }, { text: '4 days overdue', tone: 'late' }, { text: 'Due today', tone: 'soon' },
      { text: 'In 1 day', tone: 'soon' }, { text: 'In 12 days', tone: 'quiet' }
    ])
    const csv = csvRows([d(-2, null, { status: null, source: 'client' })])
    expect(csv.header[0]).toBe('Due date')
    expect(csv.rows[0].slice(1)).toEqual([-2, expect.stringMatching(/^M\d+$/), expect.stringMatching(/^Made Up/), 'Annual accounts', '', '', 'Date from the client record', 'Nobody'])
  })
})

describe('assigning clients', () => {
  const base = { clients: 0, unchanged: 0, services: 0, deadlines: 0, tasks: 0, wip: 0, assignedTo: 'Sam Staff' }
  it('says what moved, and what was already there', () => {
    expect(assignmentSummary({ ...base, clients: 3, services: 4, deadlines: 7, unchanged: 1 })).toBe('Assigned 3 clients to Sam Staff. 4 services and 7 open deadlines moved too. 1 was already with them.')
    expect(assignmentSummary({ ...base, clients: 1, tasks: 1, wip: 2 })).toBe('Assigned 1 client to Sam Staff. 1 open task and 2 work-in-progress items moved too.')
    expect(assignmentSummary({ ...base, clients: 2, assignedTo: null })).toBe('2 clients now with nobody.')
    expect(assignmentSummary({ ...base, unchanged: 2 })).toBe('No change: those clients are already with Sam Staff.')
  })
})

describe('CSV files', () => {
  it('never lets a value run as a formula in Excel, and keeps numbers as numbers', () => {
    expect(['=SUM(A1)', '+44 20 7946 0000', '-cmd', '@x', 'plain', 'a,b', 'say "hi"', -12, '-3.5', null].map(csvCell)).toEqual([
      "'=SUM(A1)", "'+44 20 7946 0000", "'-cmd", "'@x", 'plain', '"a,b"', '"say ""hi"""', '-12', '-3.5', ''
    ])
    expect(csvText(['A', 'B'], [[1, '=2']])).toBe("A,B\r\n1,'=2")
    expect(firmForFileName('Made Up & Co (London) Ltd')).toBe('Made-Up-Co-London-Ltd')
    expect(firmForFileName(null)).toBe('free-trial')
  })
})
