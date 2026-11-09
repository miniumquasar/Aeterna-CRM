/**
 * What the analytics screens say, as plain functions: Forecast's choices,
 * figures and heat rows; Risk's filters and what isn't checked yet; the
 * Security overview's sentences.
 */
import { describe, expect, it } from 'vitest'
import type { ClientRisk, Forecast } from '@shared/contracts/analytics'
import { headline, kindRows, personRows, whoseOptions } from '@renderer/screens/forecast/words'
import { filterRisks, unchecked } from '@renderer/screens/risk/words'
import { idleWords, peopleSentence } from '@renderer/screens/security/words'

const forecastOf = (over: Partial<Forecast> = {}): Forecast => ({
  today: '2026-10-27',
  scope: 'practice',
  whose: 'everyone',
  months: [
    { key: '2026-10', label: 'Oct 2026' },
    { key: '2026-11', label: 'Nov 2026' },
    { key: '2026-12', label: 'Dec 2026' }
  ],
  workload: {
    overdue: 2,
    oldestOverdueDays: 49,
    byMonth: [3, 1, 0],
    byKind: [
      { kind: 'vat_return', label: 'VAT return', overdue: 1, byMonth: [2, 0, 0], total: 3 },
      { kind: 'ct600', label: 'Corporation Tax return', overdue: 1, byMonth: [1, 1, 0], total: 3 }
    ],
    byPerson: [
      { person: { id: 3, name: 'Sam Staff' }, overdue: 2, byMonth: [3, 0, 0], total: 5 },
      { person: null, overdue: 0, byMonth: [0, 1, 0], total: 1 }
    ],
    busiest: { key: '2026-10', label: 'Oct 2026', count: 3 },
    tasks: { open: 0, overdue: 0, byMonth: [0, 0, 0], undated: 0 },
    wip: { unbilledPence: 0, entries: 0, clients: 0, oldest: null, byPerson: [] }
  },
  fees: { annualPence: 0, byMonth: [0, 0, 0], oneOffPence: 0, clientsWithFees: 0, clientsWithout: 3, spreadEvenly: 0, unscheduled: 0 },
  cash: { owedPence: 123_456, overduePence: 23_456, creditPence: 0, expectedByMonth: [0, 0, 0], undatedPence: 0, received: [], invoices: 4 },
  people: [],
  notes: [],
  ...over
})

describe('Forecast’s words', () => {
  it('offers whose work to show by role', () => {
    const me = { id: 1, name: 'Pat Partner' }
    const people = [me, { id: 2, name: 'Morgan Manager' }]
    expect(whoseOptions('staff', me, people)).toEqual([
      { value: 'everyone', label: 'All my clients' },
      { value: 'mine', label: 'Assigned to me' }
    ])
    expect(whoseOptions('partner', me, people)).toEqual([
      { value: 'everyone', label: 'Everyone’s' },
      { value: 'mine', label: 'Mine (Pat Partner)' },
      { value: 'unassigned', label: 'Nobody’s yet' },
      { value: 'person:2', label: 'Morgan Manager' }
    ])
    expect(whoseOptions('manager', null, people).map((o) => o.value)).toEqual(['everyone', 'unassigned', 'person:1', 'person:2'])
  })

  it('writes the four figures at the top', () => {
    const tiles = headline(forecastOf())
    expect(tiles.map((t) => [t.key, t.value, t.tone])).toEqual([
      ['overdue', '2', 'danger'],
      ['ahead', '4', 'neutral'],
      ['busiest', 'Oct 2026', 'neutral'],
      ['owed', '£1,235', 'warning']
    ])
    expect(tiles[0].detail).toBe('The oldest is 49 days late.')
    expect(tiles[1].detail).toBe('Across 2 kinds of work.')
    expect(tiles[3].detail).toBe('£235 of it is overdue.')
    const quiet = headline(forecastOf({ workload: { ...forecastOf().workload, overdue: 0, byMonth: [0, 0, 0], busiest: null }, cash: { ...forecastOf().cash, invoices: 0 } }))
    expect(quiet.map((t) => [t.value, t.detail, t.tone])).toEqual([
      ['0', 'Nothing is overdue.', 'success'],
      ['0', 'No deadlines fall due.', 'neutral'],
      ['None', 'Nothing falls due in these months.', 'neutral'],
      ['None recorded', 'No invoices yet.', 'neutral']
    ])
  })

  it('turns the kinds and people into heat rows, nobody last', () => {
    expect(kindRows(forecastOf()).map((r) => [r.key, r.label, r.overdue, r.total])).toEqual([
      ['vat_return', 'VAT return', 1, 3],
      ['ct600', 'Corporation Tax return', 1, 3]
    ])
    expect(personRows(forecastOf()).map((r) => [r.key, r.label])).toEqual([
      ['p:3', 'Sam Staff'],
      ['nobody', 'Nobody yet']
    ])
  })
})

const risk = (id: number, name: string, score: number, band: ClientRisk['band'], codes: string[], assignee: ClientRisk['assignee'] = null): ClientRisk => ({
  client: { id, code: `CL${String(id).padStart(4, '0')}`, name, type: 'company' },
  assignee,
  score,
  band,
  reasons: codes.map((code) => ({ code, points: 5, label: code, target: null, source: 'test' }))
})

describe('Risk’s filters', () => {
  const rows = [risk(1, 'Alder Ltd', 60, 'high', ['deadlines', 'aml_missing'], { id: 3, name: 'Sam' }), risk(2, 'Birch LLP', 10, 'low', ['aml_missing']), risk(3, 'Cedar Trust', 0, 'clear', [], { id: 2, name: 'Morgan' })]
  const base = { band: 'all' as const, whose: 'everyone' as const, reason: 'all', search: '', me: 3, showClear: false }

  it('hides clients with nothing found unless asked, and narrows by band, whose, reason and words', () => {
    expect(filterRisks(rows, base).map((r) => r.client.id)).toEqual([1, 2])
    expect(filterRisks(rows, { ...base, showClear: true }).map((r) => r.client.id)).toEqual([1, 2, 3])
    expect(filterRisks(rows, { ...base, band: 'clear' }).map((r) => r.client.id)).toEqual([3])
    expect(filterRisks(rows, { ...base, whose: 'mine' }).map((r) => r.client.id)).toEqual([1])
    expect(filterRisks(rows, { ...base, whose: 'mine', me: null })).toEqual([])
    expect(filterRisks(rows, { ...base, whose: 'unassigned' }).map((r) => r.client.id)).toEqual([2])
    expect(filterRisks(rows, { ...base, whose: 'person:2', showClear: true }).map((r) => r.client.id)).toEqual([3])
    expect(filterRisks(rows, { ...base, reason: 'deadlines' }).map((r) => r.client.id)).toEqual([1])
    expect(filterRisks(rows, { ...base, search: 'birch' }).map((r) => r.client.id)).toEqual([2])
    expect(filterRisks(rows, { ...base, search: 'cl0001' }).map((r) => r.client.id)).toEqual([1])
  })

  it('says which sources haven’t registered yet', () => {
    expect(unchecked(['deadlines', 'fees'])).toEqual([
      'Companies House red flags from the daily check',
      'expired or expiring agent authorisations',
      'HMRC penalty points, overdue VAT and lost authorisations'
    ])
    expect(unchecked(['deadlines', 'companiesHouse', 'authorisations'])).toEqual(['HMRC penalty points, overdue VAT and lost authorisations'])
    expect(unchecked(['deadlines', 'companiesHouse', 'authorisations', 'hmrc'])).toEqual([])
    expect(unchecked(['hmrc'])).not.toContain('HMRC penalty points, overdue VAT and lost authorisations')
  })
})

describe('Security’s words', () => {
  it('writes the idle time and who can sign in', () => {
    expect(idleWords(30)).toBe('signs you out after 30 minutes without use')
    expect(idleWords(120)).toBe('signs you out after 2 hours without use')
    expect(idleWords(90)).toBe('signs you out after 90 minutes without use')
    expect(idleWords(0)).toBe('never signs you out by itself')
    expect(peopleSentence({ total: 3, partners: 1, managers: 1, staff: 1, signedInNow: 1 })).toBe('3 people: 1 partner, 1 manager and 1 member of staff. 1 is signed in now.')
    expect(peopleSentence({ total: 1, partners: 1, managers: 0, staff: 0, signedInNow: 0 })).toBe('1 person: 1 partner, 0 managers and 0 members of staff. Nobody is signed in now.')
  })
})
