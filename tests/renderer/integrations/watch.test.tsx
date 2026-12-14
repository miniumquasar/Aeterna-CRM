// @vitest-environment jsdom
/**
 * The Companies House watch screen with a fake main process (07 §16.2,
 * C2.5a): how the watch stands (the status line, the four tiles, Check every
 * client company now), the clients that differ from the register (OD-27 (a)),
 * and each tab — Red flags, Changes and Not found — with its rows, its empty,
 * error and loading states and its row actions. Staff see no write actions.
 * The screen opens on the tab its route names, and switches when a later
 * visit names another (P6.16a).
 * Made-up data only, and never a call to Companies House.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ChChange, ChDifferingClient, ChFlaggedCompany, ChNotFoundCompany, ChWatchStatus } from '@shared/contracts/integrations'
import WatchScreen from '@renderer/screens/companies-house/WatchScreen'
import { navigate, useRouter } from '@renderer/stores/router'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../clients/kit'

const BIRCH = { id: 12, code: 'CL0012', name: 'Birch Joinery Ltd' }
const CEDAR = { id: 14, code: 'CL0014', name: 'Cedar Bakery Ltd' }
const ASH = { id: 16, code: 'CL0016', name: 'Ash Florists Ltd' }

function status(over: Partial<ChWatchStatus> = {}): ChWatchStatus {
  return {
    tone: 'attention',
    text: 'Watching 42 client companies; 2 red flags and 1 not found at the last check',
    apiKey: true,
    dailyCheck: true,
    running: null,
    lastRun: { finishedAt: '2026-11-02T06:10:00.000Z', checked: 42, changes: 3, problems: 1, clientsUpdated: 0, notFound: 1, stoppedBecause: null },
    companies: 42,
    notFound: 1,
    redFlags: 2,
    stream: { on: false, key: false, connected: 0, streams: [], problem: null },
    ...over
  }
}

const FLAGGED: ChFlaggedCompany[] = [
  {
    client: BIRCH,
    clientStatus: 'active',
    clientStatusLabel: 'Active',
    clientCompanyStatus: 'active',
    clientCompanyStatusLabel: 'Active',
    companyNumber: '01234567',
    companyName: 'BIRCH JOINERY LIMITED',
    redFlags: ['Proposal to strike off'],
    since: '2026-10-28T06:10:00.000Z',
    checkedAt: '2026-11-02T06:10:00.000Z'
  }
]

const DIFFERING: ChDifferingClient[] = [
  {
    client: CEDAR,
    companyNumber: '07654321',
    companyName: 'CEDAR BAKERY LIMITED',
    fields: [{ field: 'yearEnd', label: 'Year end', from: '31 March', to: '30 April', changes: true }],
    checkedAt: '2026-11-02T06:10:00.000Z'
  }
]

function change(over: Partial<ChChange>): ChChange {
  return {
    id: 1,
    companyNumber: '07654321',
    client: CEDAR,
    source: 'check',
    category: 'officers',
    categoryLabel: 'Officers',
    redFlag: false,
    summary: 'A director was appointed',
    publishedAt: null,
    foundAt: '2026-11-01T06:10:00.000Z',
    ...over
  }
}

const CHANGES: ChChange[] = [
  change({ id: 3, summary: 'A director was appointed', foundAt: '2026-11-01T06:10:00.000Z' }),
  change({ id: 2, client: BIRCH, companyNumber: '01234567', category: 'strike_off', categoryLabel: 'Strike-off', redFlag: true, summary: 'Proposal to strike off', foundAt: '2026-10-28T06:10:00.000Z' }),
  change({ id: 1, client: null, companyNumber: '09999999', category: 'address', categoryLabel: 'Address', summary: 'The registered office moved', source: 'stream', foundAt: '2026-10-20T06:10:00.000Z' })
]

const NOT_FOUND: ChNotFoundCompany[] = [{ client: ASH, numberAsHeld: '123456', companyNumber: '00123456', problem: 'Not found at Companies House', checkedAt: '2026-11-02T06:10:00.000Z' }]

const STAFF = { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' as const }

function bridge(table: Record<string, Answer> = {}): FakeBridge {
  return installBridge({
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    'companiesHouse.status': () => ok(status()),
    'companiesHouse.flagged': () => ok(FLAGGED),
    'companiesHouse.differing': () => ok(DIFFERING),
    'companiesHouse.changes': () => ok(CHANGES),
    'companiesHouse.notFoundList': () => ok(NOT_FOUND),
    'companiesHouse.checkNow': () => ok({ started: true, total: 42, reason: null }),
    'companiesHouse.preview': () => refuse('unavailable', 'Companies House isn’t answered in this test.'),
    ...table
  })
}

/** An answer held until `release` is called, to see a loading state. */
function held(answer: () => unknown): { answer: Answer; release: () => void } {
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  return { answer: () => gate.then(answer), release }
}

const signedInAs = (actor: typeof STAFF): Answer => () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor, firmName: 'Alder & Birch LLP' })

async function ready(): Promise<void> {
  await screen.findByTestId('ch-watch-status')
}

async function openTab(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(screen.getByRole('tab', { name }))
  await waitFor(() => expect(screen.getByRole('tab', { name, selected: true })).toBeTruthy())
}

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the Companies House watch screen', () => {
  it('says it is reading, then says when the watch couldn’t be read and tries again', async () => {
    let fail = true
    const status$ = held(() => (fail ? refuse('unavailable', 'The database is busy.') : ok(status())))
    const fake = bridge({ 'companiesHouse.status': status$.answer })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    expect(screen.getByText('Reading the Companies House watch…')).toBeTruthy()
    status$.release()
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText('The Companies House watch couldn’t be read')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    await ready()
    expect(callsTo(fake, 'companiesHouse.status').length).toBe(2)
  })

  it('shows how the watch stands: the status line, the four tiles and the last check', async () => {
    bridge()
    renderWithApp(<WatchScreen />)
    await ready()
    expect(screen.getByTestId('ch-watch-status').textContent).toBe('Watching 42 client companies; 2 red flags and 1 not found at the last check')
    expect(screen.getByText('Needs a look')).toBeTruthy()
    for (const label of ['Client companies', 'Red flags', 'Not found', 'Last check']) expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    expect(screen.getByTestId('ch-watch-last-check').textContent).toMatch(/^Last check: /)
    expect(screen.getByTestId('ch-watch-last-check').textContent).not.toContain('not yet run')
  })

  it('lets a partner check every client company now, and says why it can’t without an API key', async () => {
    const fake = bridge()
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    await user.click(await screen.findByTestId('ch-watch-check-now'))
    await waitFor(() => expect(callsTo(fake, 'companiesHouse.checkNow').length).toBe(1))
    cleanup()

    bridge({ 'companiesHouse.status': () => ok(status({ apiKey: false, tone: 'off', lastRun: null })) })
    renderWithApp(<WatchScreen />)
    await ready()
    const button = (await screen.findByTestId('ch-watch-check-now')) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.getByTestId('ch-watch-last-check').textContent).toBe('Last check: not yet run · Add the practice’s API key in Settings → Companies House first.')
  })

  it('shows staff no Check now and no Update from Companies House', async () => {
    bridge({ 'auth.status': signedInAs(STAFF) })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    await screen.findByText('Birch Joinery Ltd')
    expect(screen.queryByTestId('ch-watch-check-now')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Update .* from Companies House$/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show them' }))
    expect(screen.getByRole('list', { name: 'Clients that differ from the register' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Update .* from Companies House$/ })).toBeNull()
  })
})

describe('the clients that differ from the register', () => {
  it('says how many differ, and lists each with what differs and Update from Companies House', async () => {
    const fake = bridge()
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    expect((await screen.findByTestId('ch-watch-differing')).textContent).toMatch(/^1 client differs from the register as last seen\./)
    await user.click(screen.getByRole('button', { name: 'Show them' }))
    const list = within(screen.getByRole('list', { name: 'Clients that differ from the register' }))
    expect(list.getByText('Cedar Bakery Ltd')).toBeTruthy()
    expect(list.getByText('Year end:')).toBeTruthy()
    expect(list.getByText('31 March')).toBeTruthy()
    expect(list.getByText('30 April')).toBeTruthy()
    await user.click(list.getByRole('button', { name: 'Update Cedar Bakery Ltd from Companies House' }))
    await waitFor(() => expect(callsTo(fake, 'companiesHouse.preview')).toEqual([{ clientId: 14 }]))
    expect(screen.getByRole('button', { name: 'Hide them' })).toBeTruthy()
  })

  it('says nothing when none differ', async () => {
    bridge({ 'companiesHouse.differing': () => ok([]) })
    renderWithApp(<WatchScreen />)
    await ready()
    await screen.findByText('Birch Joinery Ltd')
    expect(screen.queryByTestId('ch-watch-differing')).toBeNull()
  })

  it('says when the list couldn’t be read without hiding the rest of the screen, and tries again', async () => {
    let fail = true
    const fake = bridge({ 'companiesHouse.differing': () => (fail ? refuse('unavailable', 'The database is busy.') : ok(DIFFERING)) })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText(/The clients that differ from the register couldn’t be read\./)).toBeTruthy()
    expect(screen.getByText('Birch Joinery Ltd')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('ch-watch-differing')).toBeTruthy()
    expect(callsTo(fake, 'companiesHouse.differing').length).toBe(2)
  })
})

describe('the Red flags tab', () => {
  it('lists each flagged company with its flags, and opens the client, the dialog and Risk', async () => {
    const fake = bridge()
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    const table = within(screen.getByRole('table', { name: 'Companies with a red flag as last seen' }))
    expect(table.getByText('Birch Joinery Ltd')).toBeTruthy()
    expect(table.getByText('BIRCH JOINERY LIMITED')).toBeTruthy()
    expect(table.getByText('Proposal to strike off')).toBeTruthy()
    await user.click(table.getByRole('button', { name: 'Open Birch Joinery Ltd' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 12, tab: 'companiesHouse' } })
    await user.click(table.getByRole('button', { name: 'Open Risk' }))
    expect(useRouter.getState().location.id).toBe('risk')
    await user.click(await table.findByRole('button', { name: 'Update Birch Joinery Ltd from Companies House' }))
    await waitFor(() => expect(callsTo(fake, 'companiesHouse.preview')).toEqual([{ clientId: 12 }]))
  })

  it('says when no company has a red flag', async () => {
    bridge({ 'companiesHouse.flagged': () => ok([]) })
    renderWithApp(<WatchScreen />)
    await ready()
    expect(await screen.findByText('No red flags as last seen')).toBeTruthy()
  })

  it('shows the screen’s error when the flagged companies couldn’t be read', async () => {
    bridge({ 'companiesHouse.flagged': () => refuse('unavailable', 'The database is busy.') })
    renderWithApp(<WatchScreen />)
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText('The Companies House watch couldn’t be read')).toBeTruthy()
  })
})

describe('the Changes tab', () => {
  it('reads the changes only once the tab is open, says it is reading, then lists red flags first', async () => {
    const changes$ = held(() => ok(CHANGES))
    const fake = bridge({ 'companiesHouse.changes': changes$.answer })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    expect(callsTo(fake, 'companiesHouse.changes')).toEqual([])
    await openTab(user, 'Changes')
    expect(await screen.findByText('Reading the changes…')).toBeTruthy()
    changes$.release()
    const table = within(await screen.findByRole('table', { name: 'Changes noticed at Companies House, red flags first, then newest first' }))
    const rows = table.getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getByText(/^(A director was appointed|Proposal to strike off|The registered office moved)$/).textContent)).toEqual([
      'Proposal to strike off',
      'A director was appointed',
      'The registered office moved'
    ])
    expect(within(rows[0]).getByText('Red flag')).toBeTruthy()
    expect(within(rows[2]).getByText('The stream')).toBeTruthy()
    expect(within(rows[2]).queryByRole('button')).toBeNull()
    expect(callsTo(fake, 'companiesHouse.changes')[0]).toMatchObject({ days: 30, category: null, limit: 1000 })
    await user.click(table.getByRole('button', { name: 'Open Cedar Bakery Ltd' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 14, tab: 'companiesHouse' } })
  })

  it('asks main again for the period, red flags only and the kind of change, filters by client here, and clears them', async () => {
    const fake = bridge()
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    await openTab(user, 'Changes')
    await screen.findByText('A director was appointed')
    await user.click(screen.getByRole('radio', { name: '7 days' }))
    await waitFor(() => expect(callsTo(fake, 'companiesHouse.changes').at(-1)).toMatchObject({ days: 7 }))
    await user.click(screen.getByLabelText('Red flags only'))
    await waitFor(() => expect(callsTo(fake, 'companiesHouse.changes').at(-1)).toMatchObject({ days: 7, redFlagsOnly: true }))
    await user.selectOptions(screen.getByLabelText('Kind of change'), 'strike_off')
    await waitFor(() => expect(callsTo(fake, 'companiesHouse.changes').at(-1)).toMatchObject({ days: 7, redFlagsOnly: true, category: 'strike_off' }))
    await user.click(screen.getByRole('button', { name: 'Clear the filters' }))
    await waitFor(() => expect(callsTo(fake, 'companiesHouse.changes').at(-1)).toMatchObject({ days: 7, category: null }))
    expect((callsTo(fake, 'companiesHouse.changes').at(-1) as { redFlagsOnly?: boolean }).redFlagsOnly).toBeUndefined()

    const before = callsTo(fake, 'companiesHouse.changes').length
    await user.selectOptions(screen.getByLabelText('Client'), String(BIRCH.id))
    await waitFor(() => expect(screen.queryByText('A director was appointed')).toBeNull())
    expect(screen.getByText('Proposal to strike off')).toBeTruthy()
    expect(callsTo(fake, 'companiesHouse.changes').length).toBe(before)
  })

  it('says when there are no changes in the period', async () => {
    bridge({ 'companiesHouse.changes': () => ok([]) })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    await openTab(user, 'Changes')
    expect(await screen.findByText('No changes in this period')).toBeTruthy()
  })

  it('says when the changes couldn’t be read, and tries again', async () => {
    let fail = true
    const fake = bridge({ 'companiesHouse.changes': () => (fail ? refuse('unavailable', 'The database is busy.') : ok(CHANGES)) })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    await openTab(user, 'Changes')
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText('The changes couldn’t be read')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('A director was appointed')).toBeTruthy()
    expect(callsTo(fake, 'companiesHouse.changes').length).toBe(2)
  })
})

describe('the Not found tab', () => {
  it('reads the list once the tab is open, says it is reading, then shows each company with its two ways to put it right', async () => {
    const notFound$ = held(() => ok(NOT_FOUND))
    const fake = bridge({ 'companiesHouse.notFoundList': notFound$.answer })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    expect(callsTo(fake, 'companiesHouse.notFoundList')).toEqual([])
    await openTab(user, 'Not found')
    expect(await screen.findByText('Reading the companies not found…')).toBeTruthy()
    notFound$.release()
    const table = within(await screen.findByRole('table', { name: 'Client companies the check couldn’t find at Companies House' }))
    expect(table.getByText('Ash Florists Ltd')).toBeTruthy()
    expect(table.getByText('123456')).toBeTruthy()
    expect(table.getByText('00123456')).toBeTruthy()
    expect(table.getByText('Not found at Companies House')).toBeTruthy()
    const search = table.getByRole('link', { name: 'Search the register for Ash Florists Ltd' })
    expect(search.getAttribute('href')).toBe('https://find-and-update.company-information.service.gov.uk/search/companies?q=Ash%20Florists%20Ltd')
    expect(search.getAttribute('target')).toBe('_blank')
    await user.click(table.getByRole('button', { name: 'Open Ash Florists Ltd’s registers' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 16, tab: 'registers' } })
  })

  it('says when every client company was found', async () => {
    bridge({ 'companiesHouse.notFoundList': () => ok([]) })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    await openTab(user, 'Not found')
    expect(await screen.findByText('Every client company was found')).toBeTruthy()
  })

  it('says when the list couldn’t be read, and tries again', async () => {
    let fail = true
    const fake = bridge({ 'companiesHouse.notFoundList': () => (fail ? refuse('unavailable', 'The database is busy.') : ok(NOT_FOUND)) })
    const user = userEvent.setup()
    renderWithApp(<WatchScreen />)
    await ready()
    await openTab(user, 'Not found')
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText('The companies not found couldn’t be read')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Ash Florists Ltd')).toBeTruthy()
    expect(callsTo(fake, 'companiesHouse.notFoundList').length).toBe(2)
  })
})

/** The screen as the app shell draws it: the route's parameters from the router, kept mounted while only they change. */
function Routed(): JSX.Element {
  const params = useRouter((r) => r.location.params)
  return <WatchScreen params={params} />
}

describe('the tab the route names', () => {
  const selected = (): string[] => screen.getAllByRole('tab', { selected: true }).map((t) => t.textContent ?? '')

  it('opens on Not found when the route asks for it, and reads only that tab’s list', async () => {
    const fake = bridge()
    renderWithApp(<WatchScreen params={{ tab: 'notFound' }} />)
    await ready()
    expect(await screen.findByRole('table', { name: 'Client companies the check couldn’t find at Companies House' })).toBeTruthy()
    expect(selected()).toEqual(['Not found'])
    expect(callsTo(fake, 'companiesHouse.notFoundList').length).toBe(1)
    expect(callsTo(fake, 'companiesHouse.changes')).toEqual([])
  })

  it('opens on Changes when the route asks for it, and reads only that tab’s list', async () => {
    const fake = bridge()
    renderWithApp(<WatchScreen params={{ tab: 'changes' }} />)
    await ready()
    expect(await screen.findByText('A director was appointed')).toBeTruthy()
    expect(selected()).toEqual(['Changes'])
    expect(callsTo(fake, 'companiesHouse.changes').length).toBe(1)
    expect(callsTo(fake, 'companiesHouse.notFoundList')).toEqual([])
  })

  it('opens on Red flags when the route names no tab, or one it doesn’t have', async () => {
    const asked: (Record<string, string> | undefined)[] = [{}, { tab: 'everything' }, undefined]
    for (const params of asked) {
      const fake = bridge()
      renderWithApp(<WatchScreen params={params} />)
      await ready()
      expect(await screen.findByRole('table', { name: 'Companies with a red flag as last seen' })).toBeTruthy()
      expect(selected()).toEqual(['Red flags'])
      expect(callsTo(fake, 'companiesHouse.changes')).toEqual([])
      expect(callsTo(fake, 'companiesHouse.notFoundList')).toEqual([])
      cleanup()
    }
  })

  it('switches when a later visit names another tab, and keeps the tab a person then picks', async () => {
    const fake = bridge()
    const user = userEvent.setup()
    act(() => navigate('companiesHouseWatch', { tab: 'notFound' }))
    renderWithApp(<Routed />)
    await ready()
    expect(selected()).toEqual(['Not found'])
    await openTab(user, 'Red flags')
    expect(selected()).toEqual(['Red flags'])
    act(() => navigate('companiesHouseWatch', { tab: 'changes' }))
    await waitFor(() => expect(selected()).toEqual(['Changes']))
    expect(await screen.findByText('A director was appointed')).toBeTruthy()
    expect(callsTo(fake, 'companiesHouse.changes').length).toBe(1)
    await openTab(user, 'Not found')
    expect(selected()).toEqual(['Not found'])
  })
})
