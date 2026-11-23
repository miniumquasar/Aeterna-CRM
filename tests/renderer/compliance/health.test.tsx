// @vitest-environment jsdom
/**
 * Compliance → Deadlines → Health check (C6.18b, C6.18c; 07 §24 item 15)
 * with a fake main process: each check's count, breakdown and link to the
 * filtered Deadlines list, coverage and the background check's last run; a
 * link sets the list's filters and closes the panel; a manager sees the
 * entry and a staff member does not. Made-up counts only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { DeadlineHealth, DeadlineHealthCheck, DeadlineList } from '@shared/contracts/compliance'
import DeadlinesScreen from '@renderer/screens/compliance/DeadlinesScreen'
import { useDeadlinesState } from '@renderer/screens/compliance/deadlinesState'
import { DeadlineHealthView } from '@renderer/screens/compliance/health/DeadlineHealthView'
import { backgroundLine, checkLine, countWords, coverageLine, healthSections, type DeadlineHealthPanel, type HealthLink } from '@renderer/screens/compliance/health/useDeadlineHealth'
import { useRouter } from '@renderer/stores/router'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const TODAY = '2026-11-22'

function check(over: Partial<DeadlineHealthCheck> & Pick<DeadlineHealthCheck, 'id'>): DeadlineHealthCheck {
  return { section: 'deadlines', causes: [], title: `Check ${over.id}`, unit: 'clients', count: 0, parts: [], ...over }
}

const health: DeadlineHealth = {
  today: TODAY,
  checks: [
    check({ id: 'H1', title: 'VAT periods the workbook wrote in a way the rules can’t read', count: 3, parts: [{ text: 'Mar/Jun/Sep/Dec', count: 2 }, { text: 'quarterly', count: 1 }] }),
    check({ id: 'H5', title: 'Open deadlines by when they are due', unit: 'deadlines', count: 12, parts: [{ bucket: 'overdue', count: 4 }, { bucket: 'later', count: 8 }] }),
    check({ id: 'H6', title: 'Deadlines with no one assigned', unit: 'deadlines', count: 5, parts: [{ kind: 'accounts', count: 5 }, { kind: 'accounts', origin: 'imported', count: 2 }] }),
    check({ id: 'year_end_missing', title: 'Companies with no year end', count: 0 }),
    check({ id: 'deadline_check_late', title: 'Hours since the background deadline check last finished', unit: 'hours', count: 9 }),
    check({ id: 'mtd_no_nino', section: 'hmrc_readiness', title: 'Income Tax (MTD) clients with no National Insurance number', count: 1 })
  ],
  coverage: { clients: 312, unexplained: 2, kinds: [], reasons: [{ text: 'Dormant company', count: 4 }] },
  backgroundCheck: { lastRunAt: '2026-11-22T06:00:00.000Z', late: true }
}

const emptyList: DeadlineList = {
  rows: [],
  total: 0,
  facets: { due: { overdue: 0, week: 0, month: 0, quarter: 0, later: 0, all: 0 }, kinds: [], people: [], mine: 0, unassigned: 0 },
  today: TODAY,
  canAssign: true
}

const summary = { overdue: 0, dueToday: 0, dueThisWeek: 0, dueIn30Days: 0, mine: { overdue: 0, dueThisWeek: 0, dueIn30Days: 0 }, next: null, today: TODAY }

function signedInAs(role: 'staff' | 'manager' | 'partner'): () => unknown {
  return () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { id: 7, username: `${role}.user`, name: `A ${role}`, role }, firmName: 'Alder & Birch LLP' })
}

function screenBridge(role: 'staff' | 'manager' | 'partner', answer: () => unknown = () => ok(health)): ReturnType<typeof installBridge> {
  return installBridge({
    'auth.status': signedInAs(role),
    'deadlines.list': () => ok(emptyList),
    'deadlines.summary': () => ok(summary),
    'deadlines.health': answer
  })
}

/** The line of one check in the panel. */
function line(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-check="${id}"]`)
  if (!el) throw new Error(`no line for ${id}`)
  return el
}

beforeEach(() => {
  useRouter.getState().reset()
  useDeadlinesState.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the health check lines', () => {
  it('puts each count in words, with the badge for a fault, a clear check and a descriptive count', () => {
    expect(countWords(1, 'clients')).toBe('1 client')
    expect(countWords(3, 'vat_numbers')).toBe('3 VAT numbers')
    expect(countWords(1, 'schemes')).toBe('1 PAYE scheme')

    const h1 = checkLine(health.checks[0])
    expect(h1).toMatchObject({ count: '3 clients', tone: 'warning', status: 'Look at', link: { kind: 'vat_return', due: 'all', label: 'Open the VAT return deadlines' } })
    expect(h1.parts.map((p) => [p.label, p.count, p.link])).toEqual([
      ['Written as “Mar/Jun/Sep/Dec”', '2 clients', null],
      ['Written as “quarterly”', '1 client', null]
    ])

    const clear = checkLine(health.checks[3])
    expect(clear).toMatchObject({ count: '0 clients', tone: 'success', status: 'None', link: null })

    const h5 = checkLine(health.checks[1])
    expect(h5).toMatchObject({ tone: 'neutral', status: 'Count' })
    expect(h5.parts.map((p) => p.link)).toEqual([
      { kind: null, due: 'overdue', label: 'Open the overdue deadlines' },
      { kind: null, due: 'all', label: 'Open the deadlines' }
    ])
  })

  it('links a breakdown by kind, but not one by origin, and never links the background check’s hours', () => {
    const h6 = checkLine(health.checks[2])
    expect(h6.link).toEqual({ kind: null, due: 'all', label: 'Open the deadlines' })
    expect(h6.parts[0]).toEqual({ label: 'Annual accounts', count: '5 deadlines', link: { kind: 'accounts', due: 'all', label: 'Open the Annual accounts deadlines' } })
    expect(h6.parts[1].label).toBe('Annual accounts · From the workbook import')
    expect(h6.parts[1].link).toBeNull()

    expect(checkLine(health.checks[4])).toMatchObject({ count: '9 hours', tone: 'warning', link: null })
  })

  it('groups the checks under their sections in order, and words coverage and the background check', () => {
    const sections = healthSections(health)
    expect(sections.map((s) => [s.label, s.checks.map((c) => c.id)])).toEqual([
      ['Deadlines', ['H1', 'H5', 'H6', 'year_end_missing', 'deadline_check_late']],
      ['Before HMRC feeds deadlines', ['mtd_no_nino']]
    ])
    expect(healthSections({ ...health, checks: health.checks.filter((c) => c.section === 'deadlines') }).map((s) => s.id)).toEqual(['deadlines'])

    expect(coverageLine(health)).toEqual({
      clients: '312 clients give deadlines',
      unexplained: 2,
      unexplainedText: '2 clients with a kind that has neither a latest nor a next period, and no reason',
      reasons: [{ text: 'Dormant company', count: '4 clients' }]
    })
    expect(coverageLine({ ...health, coverage: { ...health.coverage, clients: 1, unexplained: 0 } })).toMatchObject({
      clients: '1 client gives deadlines',
      unexplainedText: 'Every one has its latest and next period of each kind, or a stated reason'
    })

    expect(backgroundLine(health).late).toBe(true)
    expect(backgroundLine(health).text).toMatch(/^The background deadline check last finished /)
    expect(backgroundLine({ ...health, backgroundCheck: { lastRunAt: null, late: false } })).toEqual({ text: 'The background deadline check hasn’t finished yet', late: false })
  })
})

describe('the health check panel', () => {
  function ready(): Extract<DeadlineHealthPanel, { state: 'ready' }> {
    return { state: 'ready', asOf: 'Counts for 22 Nov 2026', sections: healthSections(health), coverage: coverageLine(health), background: backgroundLine(health), refresh: () => undefined, refreshing: false }
  }

  it('renders each count, its breakdown and its link, and a link is handed to follow', async () => {
    installBridge({})
    const followed: HealthLink[] = []
    renderWithApp(<DeadlineHealthView open close={() => undefined} panel={ready()} follow={(l) => followed.push(l)} />)

    const panel = await screen.findByTestId('deadline-health')
    expect(within(panel).getByText('Counts for 22 Nov 2026')).toBeTruthy()
    expect(within(panel).getByRole('heading', { name: 'Deadlines' })).toBeTruthy()
    expect(within(panel).getByRole('heading', { name: 'Before HMRC feeds deadlines' })).toBeTruthy()

    for (const c of health.checks) {
      const el = line(c.id)
      expect(within(el).getByText(c.title)).toBeTruthy()
      expect(el.querySelector('p.tabular')?.textContent).toBe(checkLine(c).count)
    }
    expect(within(line('H1')).getByText('Look at')).toBeTruthy()
    expect(within(line('year_end_missing')).getByText('None')).toBeTruthy()
    expect(within(line('H5')).getByText('Count')).toBeTruthy()
    expect(within(line('year_end_missing')).queryByRole('button')).toBeNull()
    expect(within(line('deadline_check_late')).queryByRole('button')).toBeNull()

    expect(within(panel).getByText('312 clients give deadlines.')).toBeTruthy()
    expect(within(panel).getByText(/2 clients with a kind that has neither/)).toBeTruthy()
    expect(within(panel).getByText('Late')).toBeTruthy()

    const user = userEvent.setup()
    await user.click(within(line('H1')).getByRole('button', { name: 'Open the VAT return deadlines' }))
    await user.click(within(line('H5')).getByRole('button', { name: 'Open the overdue deadlines' }))
    await user.click(within(line('H6')).getByRole('button', { name: 'Open the Annual accounts deadlines' }))
    expect(followed).toEqual([
      { kind: 'vat_return', due: 'all', label: 'Open the VAT return deadlines' },
      { kind: null, due: 'overdue', label: 'Open the overdue deadlines' },
      { kind: 'accounts', due: 'all', label: 'Open the Annual accounts deadlines' }
    ])
  })

  it('shows Loading while it runs, and a problem with Try again when it fails', async () => {
    installBridge({})
    let retried = 0
    const view = renderWithApp(<DeadlineHealthView open close={() => undefined} panel={{ state: 'loading' }} follow={() => undefined} />)
    expect(await screen.findByText('Running the health check…')).toBeTruthy()

    view.rerender(<DeadlineHealthView open close={() => undefined} panel={{ state: 'error', error: new Error('no'), retry: () => void (retried += 1), retrying: false }} follow={() => undefined} />)
    expect(await screen.findByText('The health check couldn’t be run')).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: /Try again/ }))
    expect(retried).toBe(1)
  })
})

describe('the Health check entry on Deadlines', () => {
  it('a manager opens it from the header, it reads deadlines.health, and a link sets the list’s filters and closes it', async () => {
    const bridge = screenBridge('manager')
    renderWithApp(<DeadlinesScreen params={{}} />)
    const entry = await screen.findByRole('button', { name: 'Health check' })
    expect(callsTo(bridge, 'deadlines.health')).toHaveLength(0)

    const user = userEvent.setup()
    await user.click(entry)
    const panel = await screen.findByTestId('deadline-health')
    expect(callsTo(bridge, 'deadlines.health')).toHaveLength(1)
    expect(within(line('H1')).getByText('3 clients')).toBeTruthy()

    await user.click(within(line('H1')).getByRole('button', { name: 'Open the VAT return deadlines' }))
    await waitFor(() => expect(panel.isConnected).toBe(false))
    expect(useDeadlinesState.getState()).toMatchObject({ view: 'open', due: 'all', kind: 'vat_return', assignee: null, search: '' })
  })

  it('a partner sees the entry too, and a failed check offers Try again', async () => {
    screenBridge('partner', () => refuse('internal', 'The check could not be run.'))
    renderWithApp(<DeadlinesScreen params={{}} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Health check' }))
    expect(await screen.findByText('The health check couldn’t be run')).toBeTruthy()
  })

  it('a staff member does not see the entry, and nothing asks for deadlines.health', async () => {
    const bridge = screenBridge('staff')
    renderWithApp(<DeadlinesScreen params={{}} />)
    expect(await screen.findByRole('button', { name: 'HMRC submissions' })).toBeTruthy()
    await waitFor(() => expect(callsTo(bridge, 'auth.status').length).toBeGreaterThan(0))
    expect(screen.queryByRole('button', { name: 'Health check' })).toBeNull()
    expect(callsTo(bridge, 'deadlines.health')).toHaveLength(0)
  })
})
