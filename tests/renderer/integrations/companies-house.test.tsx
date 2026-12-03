// @vitest-environment jsdom
/**
 * The client file's Companies House tab, Update the client from Companies
 * House and Settings → Companies House with a fake main process (P3.7, as
 * P3.4): each one's loading, problem, empty and data states, and the
 * channels its controls call. Made-up data only, and never a call to
 * Companies House.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ChChange, ChCompanyState, ChSettings, ChUpdatePreview, ChWatchStatus, ClientCompaniesHouse, CompanyDetail, CompanyProfile } from '@shared/contracts/integrations'
import type { AeternaBridge } from '@shared/ipc/bridge'
import ClientCompaniesHouseTab from '@renderer/screens/companies-house/ClientCompaniesHouseTab'
import { UpdateFromCompaniesHouseDialog } from '@renderer/screens/companies-house/UpdateFromCompaniesHouseDialog'
import CompaniesHouseSection from '@renderer/screens/settings/CompaniesHouseSection'
import { Toaster } from '@renderer/components/layout/Toaster'
import { useRouter } from '@renderer/stores/router'
import { callsTo, client, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../clients/kit'

/** An answer that never comes, so the screen stays loading. */
const never = (): Promise<never> => new Promise<never>(() => undefined)

const NUMBER = '01234567'

function forClient(over: Partial<ClientCompaniesHouse> = {}): ClientCompaniesHouse {
  return { clientId: 1, companyNumber: NUMBER, companyNumberProblem: null, state: null, changes: [], apiKey: true, canChangeSettings: true, ...over }
}

function state(over: Partial<ChCompanyState> = {}): ChCompanyState {
  return {
    companyNumber: NUMBER,
    companyName: 'ALDER BAKERIES LIMITED',
    status: 'active',
    statusLabel: 'Active',
    statusDetail: null,
    accountsNextDue: '2026-12-31',
    accountsOverdue: false,
    lastAccountsMadeUpTo: '2025-03-31',
    csNextDue: '2027-06-16',
    csOverdue: false,
    csLastMadeUpTo: '2026-06-02',
    registeredOffice: '1 Mill Lane, Leeds, LS1 1AA',
    hasInsolvencyHistory: false,
    hasCharges: false,
    checkedAt: '2026-11-20T06:00:00.000Z',
    problem: null,
    redFlags: [],
    ...over
  }
}

const CHANGE: ChChange = {
  id: 11,
  companyNumber: NUMBER,
  client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' },
  source: 'check',
  category: 'officers',
  categoryLabel: 'Officers',
  redFlag: false,
  summary: 'Jo Baker was appointed a director.',
  publishedAt: null,
  foundAt: '2026-11-18T06:00:00.000Z'
}

function profile(over: Partial<CompanyProfile> = {}): CompanyProfile {
  return {
    companyNumber: NUMBER,
    name: 'ALDER BAKERIES LIMITED',
    status: 'active',
    statusLabel: 'Active',
    statusDetail: null,
    type: 'ltd',
    typeLabel: 'Private limited company',
    jurisdiction: 'england-wales',
    incorporatedOn: '2014-06-02',
    ceasedOn: null,
    registeredOffice: '1 Mill Lane, Leeds, LS1 1AA',
    registeredOfficeParts: { line1: '1 Mill Lane', line2: null, town: 'Leeds', county: null, postcode: 'LS1 1AA', country: null },
    sicCodes: ['10710'],
    accounts: { referenceDate: { day: 31, month: 3 }, nextDue: '2026-12-31', overdue: false, nextMadeUpTo: '2026-03-31', lastMadeUpTo: '2025-03-31' },
    confirmationStatement: { nextDue: '2027-06-16', overdue: false, nextMadeUpTo: '2027-06-02', lastMadeUpTo: '2026-06-02' },
    hasCharges: false,
    hasInsolvencyHistory: true,
    redFlags: [],
    ...over
  } as CompanyProfile
}

function detail(over: Partial<CompanyDetail> = {}): CompanyDetail {
  return {
    profile: profile(),
    officers: {
      items: [
        { name: 'BAKER, Jo', role: 'director', roleLabel: 'Director', appointedOn: '2014-06-02', resignedOn: null, nationality: 'British', occupation: 'Baker', countryOfResidence: 'England', dateOfBirth: { month: 4, year: 1980 }, address: null, active: true },
        { name: 'MILLER, Ray', role: 'secretary', roleLabel: 'Secretary', appointedOn: '2014-06-02', resignedOn: '2020-01-31', nationality: null, occupation: null, countryOfResidence: null, dateOfBirth: null, address: null, active: false }
      ],
      total: 2,
      error: null
    },
    pscs: {
      items: [{ name: 'Jo Baker', kind: 'individual-person-with-significant-control', kindLabel: 'Individual', naturesOfControl: ['Owns more than 75% of the shares'], notifiedOn: '2016-04-06', ceasedOn: null, nationality: 'British', countryOfResidence: 'England', dateOfBirth: null, address: null, active: true }],
      total: 1,
      error: null
    },
    filings: {
      items: [
        { transactionId: 'T1', date: '2026-06-10', type: 'CS01', category: 'confirmation-statement', description: 'Confirmation statement made on 2 June 2026', pages: 3 },
        { transactionId: 'T2', date: '2025-12-01', type: 'AA', category: 'accounts', description: 'Micro company accounts made up to 31 March 2025', pages: 5 }
      ],
      total: 40,
      error: null
    },
    fetchedAt: '2026-11-22T09:00:00.000Z',
    client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' },
    ...over
  }
}

/** Hands the bridge a way to send events to the screen's listeners. */
function withEvents(bridge: FakeBridge): (event: string, payload?: unknown) => void {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  bridge.on = ((event: string, listener: (payload: unknown) => void) => {
    const set = listeners.get(event) ?? new Set()
    set.add(listener)
    listeners.set(event, set)
    return () => set.delete(listener)
  }) as AeternaBridge['on']
  return (event, payload = null) =>
    act(() => {
      for (const l of listeners.get(event) ?? []) l(payload)
    })
}

function tabTable(over: Record<string, Answer> = {}): Record<string, Answer> {
  return {
    'clients.get': () => ok(client()),
    'companiesHouse.forClient': () => ok(forClient()),
    'companiesHouse.company': () => ok(detail()),
    'licence.status': () => ok({ readOnly: false }),
    ...over
  }
}

beforeEach(() => {
  useRouter.getState().reset()
})

// Toasts outlive a render, so each test dismisses its own before the next starts.
afterEach(() => {
  act(() => {
    for (const b of screen.queryAllByRole('button', { name: 'Dismiss' })) b.click()
  })
  cleanup()
  delete window.aeterna
})

describe('ClientCompaniesHouseTab', () => {
  it('says it is loading while the client and the company are on their way', async () => {
    installBridge(tabTable({ 'companiesHouse.forClient': never }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('Loading Companies House…')).toBeTruthy()
  })

  it('shows the problem when the client can’t be read, and Try again asks again', async () => {
    const bridge = installBridge(tabTable({ 'clients.get': () => refuse('internal', 'The database is busy.') }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('The client couldn’t be loaded')).toBeTruthy()
    const before = callsTo(bridge, 'clients.get').length
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.get').length).toBeGreaterThan(before))
  })

  it('shows the problem when what was noticed can’t be read, and Try again asks again', async () => {
    const bridge = installBridge(tabTable({ 'companiesHouse.forClient': () => refuse('internal', 'The database is busy.') }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('Companies House couldn’t be loaded')).toBeTruthy()
    expect(callsTo(bridge, 'companiesHouse.forClient')).toEqual([{ clientId: 1 }])
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.forClient').length).toBe(2))
  })

  it('asks for the company number when the record has none, with the way to the overview', async () => {
    const bridge = installBridge(tabTable({ 'companiesHouse.forClient': () => ok(forClient({ companyNumber: null })) }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('No company number yet')).toBeTruthy()
    expect(screen.getByText(/Add Alder Bakeries Ltd’s company number to the record/)).toBeTruthy()
    expect(callsTo(bridge, 'companiesHouse.company')).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Open the overview' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1, tab: 'overview' } })
  })

  it('says why the company number needs a look', async () => {
    installBridge(tabTable({ 'companiesHouse.forClient': () => ok(forClient({ companyNumber: null, companyNumberProblem: '“12AB” isn’t a company number Companies House would recognise.' })) }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('The company number needs a look')).toBeTruthy()
    expect(screen.getByText('“12AB” isn’t a company number Companies House would recognise.')).toBeTruthy()
  })

  it('without the API key, shows what was last seen and the way to Settings, and never reads the register', async () => {
    const bridge = installBridge(tabTable({ 'companiesHouse.forClient': () => ok(forClient({ apiKey: false, state: state() })) }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('The register can’t be read yet')).toBeTruthy()
    expect(screen.getByText('ALDER BAKERIES LIMITED')).toBeTruthy()
    expect(screen.getByText(/As last seen/)).toBeTruthy()
    expect(screen.getByText('Last checked')).toBeTruthy()
    expect(screen.getByText('1 Mill Lane, Leeds, LS1 1AA')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Read Companies House again' })).toBeNull()
    expect(screen.queryByTestId('ch-update-client')).toBeNull()
    expect(callsTo(bridge, 'companiesHouse.company')).toEqual([])

    const link = screen.getByRole('link', { name: /View on Companies House/ })
    expect(link.getAttribute('href')).toBe(`https://find-and-update.company-information.service.gov.uk/company/${NUMBER}`)

    await userEvent.click(screen.getByRole('button', { name: 'Open Settings' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'settings', params: { section: 'companiesHouse' } })
  })

  it('tells someone who may not change Settings to ask, and says nothing was checked yet', async () => {
    installBridge(tabTable({ 'companiesHouse.forClient': () => ok(forClient({ apiKey: false, canChangeSettings: false })) }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('Ask a partner or manager to add the practice’s Companies House API key in Settings → Companies House.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open Settings' })).toBeNull()
    expect(screen.getByText('Not checked yet')).toBeTruthy()
    expect(screen.getByText('Alder Bakeries Ltd')).toBeTruthy()
    expect(screen.getByText('Nothing noticed yet.')).toBeTruthy()
  })

  it('warns when the last check couldn’t find the company', async () => {
    installBridge(tabTable({ 'companiesHouse.forClient': () => ok(forClient({ apiKey: false, state: state({ problem: 'Not found at Companies House' }) })) }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('Not found at Companies House')).toBeTruthy()
    expect(screen.getByText(new RegExp(`Company number ${NUMBER} was not on the register at the last check`))).toBeTruthy()
  })

  it('shows the problem when the register can’t be read, and Try again reads it again', async () => {
    const bridge = installBridge(tabTable({ 'companiesHouse.company': () => refuse('unavailable', 'Companies House didn’t answer.') }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('Companies House couldn’t be read')).toBeTruthy()
    expect(callsTo(bridge, 'companiesHouse.company')).toEqual([{ companyNumber: NUMBER }])
    expect(screen.queryByTestId('ch-update-client')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.company').length).toBe(2))
  })

  it('shows the company as the register has it: facts, officers, people with significant control, filings and changes', async () => {
    const bridge = installBridge(tabTable({ 'companiesHouse.forClient': () => ok(forClient({ state: state(), changes: [CHANGE] })) }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText(/Read from Companies House/)).toBeTruthy()
    expect(screen.getByText('Private limited company')).toBeTruthy()
    expect(screen.getByText('10710')).toBeTruthy()
    expect(screen.getByText('31 March')).toBeTruthy()
    expect(screen.getByText('Yes')).toBeTruthy()

    const officers = screen.getByRole('table', { name: 'Officers' })
    expect(within(officers).getByText('BAKER, Jo')).toBeTruthy()
    expect(within(officers).queryByText('MILLER, Ray')).toBeNull()
    expect(screen.getByText('1 current officer, 1 resigned')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Show resigned' }))
    expect(within(screen.getByRole('table', { name: 'Officers' })).getByText('MILLER, Ray')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Hide resigned' }).getAttribute('aria-pressed')).toBe('true')

    expect(within(screen.getByRole('table', { name: 'People with significant control' })).getByText('Owns more than 75% of the shares')).toBeTruthy()
    expect(screen.getByText('1 person now')).toBeTruthy()
    expect(screen.getByText('The latest 2 of 40 filings')).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Filing history' })).getByText('Micro company accounts made up to 31 March 2025')).toBeTruthy()

    expect(screen.getByText('Jo Baker was appointed a director.')).toBeTruthy()
    expect(screen.getByText('1 change in the last year, newest first')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Read Companies House again' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.company').length).toBe(2))
  })

  it('says which part of the register couldn’t be read, and when there are no officers or filings', async () => {
    installBridge(
      tabTable({
        'companiesHouse.company': () =>
          ok(detail({ officers: { items: [], total: 0, error: null }, pscs: { items: [], total: 0, error: 'Companies House said 500.' }, filings: { items: [], total: 0, error: null } }))
      })
    )
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('The people with significant control couldn’t be read: Companies House said 500.')).toBeTruthy()
    expect(screen.getByText('No officers are on the register.')).toBeTruthy()
    expect(screen.getByText('Nothing filed yet.')).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'People with significant control' })).toBeNull()
  })

  it('shows the red flags the register raises', async () => {
    installBridge(tabTable({ 'companiesHouse.company': () => ok(detail({ profile: profile({ statusDetail: 'active-proposal-to-strike-off', redFlags: ['Accounts overdue at Companies House'] }) })) }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    expect(await screen.findByText('Accounts overdue at Companies House')).toBeTruthy()
    expect(screen.getByText('Proposal to strike off')).toBeTruthy()
  })

  it('reads what was noticed again when Companies House changes', async () => {
    const bridge = installBridge(tabTable())
    const send = withEvents(bridge)
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    await screen.findByText(/Read from Companies House/)
    const before = callsTo(bridge, 'companiesHouse.forClient').length
    send('companiesHouse.changed')
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.forClient').length).toBeGreaterThan(before))
  })

  it('opens Update the client from Companies House, which reads the preview', async () => {
    const bridge = installBridge(tabTable({ 'companiesHouse.preview': never }))
    renderWithApp(<ClientCompaniesHouseTab clientId={1} />)
    await userEvent.click(await screen.findByTestId('ch-update-client'))
    expect(await screen.findByText('Reading Companies House…')).toBeTruthy()
    expect(callsTo(bridge, 'companiesHouse.preview')).toEqual([{ clientId: 1 }])
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText('Reading Companies House…')).toBeNull())
  })
})

describe('UpdateFromCompaniesHouseDialog', () => {
  function preview(over: Partial<ChUpdatePreview> = {}): ChUpdatePreview {
    return {
      clientId: 1,
      companyNumber: NUMBER,
      companyName: 'ALDER BAKERIES LIMITED',
      fields: [
        { field: 'name', label: 'Name', from: 'Alder Bakeries Ltd', to: 'ALDER BAKERIES LIMITED', changes: true },
        { field: 'companyStatus', label: 'Company status', from: null, to: 'Active', changes: true },
        { field: 'incorporationDate', label: 'Incorporated', from: '2 June 2014', to: '2 June 2014', changes: false },
        { field: 'registeredOffice', label: 'Registered office', from: '2 Old Road, Leeds', to: '1 Mill Lane, Leeds, LS1 1AA', changes: true }
      ] as ChUpdatePreview['fields'],
      dissolved: false,
      fetchedAt: '2026-11-22T09:00:00.000Z',
      ...over
    }
  }

  function open(table: Record<string, Answer>): { bridge: FakeBridge; onClose: ReturnType<typeof vi.fn> } {
    const bridge = installBridge({ 'licence.status': () => ok({ readOnly: false }), ...table })
    const onClose = vi.fn()
    renderWithApp(
      <>
        <UpdateFromCompaniesHouseDialog clientId={1} clientName="Alder Bakeries Ltd" onClose={onClose} />
        <Toaster />
      </>
    )
    return { bridge, onClose }
  }

  const applyButton = (): HTMLButtonElement => screen.getByTestId('ch-apply') as HTMLButtonElement

  it('says it is reading Companies House, with Update held back', async () => {
    open({ 'companiesHouse.preview': never })
    expect(await screen.findByText('Reading Companies House…')).toBeTruthy()
    expect(screen.getByText('What Companies House holds for Alder Bakeries Ltd, against the record.')).toBeTruthy()
    expect(applyButton().disabled).toBe(true)
  })

  it('shows the problem when the register can’t be read, and Try again reads it again', async () => {
    const { bridge } = open({ 'companiesHouse.preview': () => refuse('unavailable', 'Companies House didn’t answer.') })
    expect(await screen.findByText('Companies House couldn’t be read')).toBeTruthy()
    expect(applyButton().disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.preview').length).toBe(2))
  })

  it('says there is nothing to change when the record matches', async () => {
    open({ 'companiesHouse.preview': () => ok(preview({ fields: [{ field: 'name', label: 'Name', from: 'Alder', to: 'Alder', changes: false }] as ChUpdatePreview['fields'] })) })
    expect(await screen.findByText('The record already matches Companies House. Nothing to change.')).toBeTruthy()
    expect(applyButton().disabled).toBe(true)
  })

  it('ticks the fields that differ but not the name, and brings in what is ticked', async () => {
    const { bridge, onClose } = open({
      'companiesHouse.preview': () => ok(preview()),
      'companiesHouse.applyToClient': () => ok({ applied: ['companyStatus', 'name'], deadlines: { added: 1, removed: 0, updated: 2 } })
    })
    expect(await screen.findByText('ALDER BAKERIES LIMITED (01234567), as the register has it now. Tick what to bring into Alder Bakeries Ltd’s record.')).toBeTruthy()
    const name = screen.getByRole('checkbox', { name: 'Name' }) as HTMLInputElement
    const status = screen.getByRole('checkbox', { name: 'Company status' }) as HTMLInputElement
    const office = screen.getByRole('checkbox', { name: 'Registered office' }) as HTMLInputElement
    expect([name.checked, status.checked, office.checked]).toEqual([false, true, true])
    expect(screen.queryByRole('checkbox', { name: 'Incorporated' })).toBeNull()
    expect(screen.getByText('same')).toBeTruthy()
    expect(screen.getByText('Not set')).toBeTruthy()
    expect(applyButton().textContent).toContain('Update 2 fields')

    await userEvent.click(office)
    expect(applyButton().textContent).toContain('Update 1 field')
    await userEvent.click(name)
    expect(applyButton().textContent).toContain('Update 2 fields')

    await userEvent.click(applyButton())
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.applyToClient')).toEqual([{ clientId: 1, fields: ['companyStatus', 'name'] }]))
    expect(await screen.findByText('Alder Bakeries Ltd updated from Companies House')).toBeTruthy()
    expect(screen.getByText('Deadlines worked out again: 1 added, 0 removed, 2 changed.')).toBeTruthy()
    expect(onClose).toHaveBeenCalled()
  })

  it('holds Update back once nothing is ticked', async () => {
    open({ 'companiesHouse.preview': () => ok(preview()) })
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Company status' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Registered office' }))
    expect(applyButton().disabled).toBe(true)
    expect(applyButton().textContent).toContain('Update')
  })

  it('warns that a dissolved company makes the client no longer a client', async () => {
    open({ 'companiesHouse.preview': () => ok(preview({ dissolved: true })) })
    expect(await screen.findByText(/The company is dissolved at Companies House\./)).toBeTruthy()
  })

  it('says why the client couldn’t be updated, and stays open', async () => {
    const { onClose } = open({ 'companiesHouse.preview': () => ok(preview()), 'companiesHouse.applyToClient': () => refuse('conflict', 'Someone else changed the record.') })
    await screen.findByRole('checkbox', { name: 'Name' })
    await userEvent.click(applyButton())
    expect(await screen.findByText('The client couldn’t be updated')).toBeTruthy()
    expect(screen.getByText('Someone else changed the record.')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Cancel closes without a change', async () => {
    const { bridge, onClose } = open({ 'companiesHouse.preview': () => ok(preview()) })
    await screen.findByRole('checkbox', { name: 'Name' })
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(callsTo(bridge, 'companiesHouse.applyToClient')).toEqual([])
  })
})

describe('CompaniesHouseSection', () => {
  function settings(over: Partial<ChSettings> = {}): ChSettings {
    return { apiKey: { set: true, hint: '…abcd' }, dailyCheck: true, streaming: { enabled: false, key: { set: false, hint: null }, streams: [] }, canChange: true, ...over }
  }

  function watch(over: Partial<ChWatchStatus> = {}): ChWatchStatus {
    return {
      tone: 'attention',
      text: 'Checked 42 client companies; 2 red flags; 1 not found.',
      apiKey: true,
      dailyCheck: true,
      running: null,
      lastRun: { finishedAt: '2026-11-22T06:10:00.000Z', checked: 42, changes: 3, problems: 0, clientsUpdated: 0, notFound: 1, stoppedBecause: null },
      companies: 42,
      notFound: 1,
      redFlags: 2,
      stream: { on: false, key: false, connected: 0, streams: [], problem: null },
      ...over
    }
  }

  function open(table: Record<string, Answer> = {}): FakeBridge {
    const bridge = installBridge({
      'companiesHouse.settings': () => ok(settings()),
      'companiesHouse.status': () => ok(watch()),
      'licence.status': () => ok({ readOnly: false }),
      ...table
    })
    renderWithApp(
      <>
        <CompaniesHouseSection />
        <Toaster />
      </>
    )
    return bridge
  }

  const STAFF_SIGNED_IN = (): unknown => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' }, firmName: 'Alder & Birch LLP' })

  it('says it is reading the settings while they are on their way', async () => {
    open({ 'companiesHouse.settings': never })
    expect(await screen.findByText('Reading the Companies House settings…')).toBeTruthy()
  })

  it('shows the problem when the settings can’t be read, and Try again asks again', async () => {
    let fail = true
    const bridge = open({ 'companiesHouse.settings': () => (fail ? refuse('internal', 'The database is busy.') : ok(settings())) })
    expect(await screen.findByText('The Companies House settings couldn’t be read')).toBeTruthy()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('ch-status-text')).toBeTruthy()
    expect(callsTo(bridge, 'companiesHouse.settings').length).toBe(2)
  })

  it('shows the problem when the watch can’t be read', async () => {
    const bridge = open({ 'companiesHouse.status': () => refuse('internal', 'No answer.') })
    expect(await screen.findByText('The Companies House watch couldn’t be read')).toBeTruthy()
    const before = callsTo(bridge, 'companiesHouse.status').length
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.status').length).toBeGreaterThan(before))
  })

  it('shows how the watch stands, and the tiles and See the red flags open the watch', async () => {
    open()
    expect((await screen.findByTestId('ch-status-text')).textContent).toBe('Checked 42 client companies; 2 red flags; 1 not found.')
    expect(screen.getByText('Needs a look')).toBeTruthy()
    expect(screen.getByText(/A key is saved/)).toBeTruthy()
    expect(screen.getByText('(…abcd)')).toBeTruthy()

    await userEvent.click(await screen.findByTestId('ch-tile-red-flags'))
    expect(useRouter.getState().location.id).toBe('companiesHouseWatch')
    await userEvent.click(screen.getByTestId('ch-tile-not-found'))
    expect(useRouter.getState().location).toMatchObject({ id: 'companiesHouseWatch', params: { tab: 'notFound' } })
    useRouter.getState().reset()
    await userEvent.click(screen.getByTestId('ch-see-red-flags'))
    expect(useRouter.getState().location.id).toBe('companiesHouseWatch')
  })

  it('Check now starts the check and says how many companies it reads', async () => {
    const bridge = open({ 'companiesHouse.checkNow': () => ok({ started: true, total: 42, reason: null }) })
    await userEvent.click(await screen.findByTestId('ch-check-now'))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.checkNow').length).toBe(1))
    expect(await screen.findByText('Checking 42 client companies')).toBeTruthy()
  })

  it('Check now says why the check didn’t start', async () => {
    open({ 'companiesHouse.checkNow': () => ok({ started: false, total: 0, reason: 'A check is already running on another PC.' }) })
    await userEvent.click(await screen.findByTestId('ch-check-now'))
    expect(await screen.findByText('The check didn’t start')).toBeTruthy()
    expect(screen.getByText('A check is already running on another PC.')).toBeTruthy()
  })

  it('shows the progress of a running check, and holds Check now back', async () => {
    open({ 'companiesHouse.status': () => ok(watch({ running: { done: 10, total: 42 } })) })
    expect(await screen.findByText('Running')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: 'The check' }).getAttribute('aria-valuenow')).toBe('10')
    expect((screen.getByTestId('ch-check-now') as HTMLButtonElement).disabled).toBe(true)
  })

  it('without a key, says the check is off and holds Check now and Test back', async () => {
    open({ 'companiesHouse.settings': () => ok(settings({ apiKey: { set: false, hint: null } })), 'companiesHouse.status': () => ok(watch({ tone: 'off', apiKey: false, lastRun: null, text: 'Off: no API key is saved.' })) })
    expect(within(await screen.findByRole('region', { name: 'The company check' })).getByText('Off')).toBeTruthy()
    expect(screen.getByText('Not yet')).toBeTruthy()
    expect(screen.getByText('No key is saved yet.')).toBeTruthy()
    expect(screen.getByText('Add the API key below first.')).toBeTruthy()
    expect((screen.getByTestId('ch-check-now') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Test the saved key' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('ch-save-key') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Remove the saved key' })).toBeNull()
  })

  it('tests a typed key, saves it, tests the saved key and removes it', async () => {
    const bridge = open({
      'companiesHouse.testKey': (req) => ok((req as { apiKey?: string }).apiKey ? { ok: false, message: 'Companies House refused that key.' } : { ok: true, message: 'Companies House accepted the key.' }),
      'companiesHouse.saveSettings': () => ok(settings())
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Test the saved key' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.testKey')).toEqual([{}]))
    expect((await screen.findByRole('status')).textContent).toBe('Companies House accepted the key.')

    await userEvent.type(screen.getByTestId('ch-api-key'), ' new-key-1234 ')
    await userEvent.click(screen.getByRole('button', { name: 'Test this key' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.testKey')).toEqual([{}, { apiKey: 'new-key-1234' }]))
    expect(await screen.findByText('Companies House refused that key.')).toBeTruthy()

    await userEvent.click(screen.getByTestId('ch-save-key'))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.saveSettings')).toEqual([{ apiKey: 'new-key-1234' }]))
    expect(await screen.findByText('Companies House settings saved')).toBeTruthy()
    await waitFor(() => expect((screen.getByTestId('ch-api-key') as HTMLInputElement).value).toBe(''))

    await userEvent.click(screen.getByRole('button', { name: 'Remove the saved key' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.saveSettings')).toEqual([{ apiKey: 'new-key-1234' }, { apiKey: null }]))
  })

  it('turns the regular check off, and says why the settings couldn’t be saved', async () => {
    const bridge = open({ 'companiesHouse.saveSettings': () => refuse('internal', 'The database is busy.') })
    const toggle = await screen.findByRole('switch', { name: 'Check every live client company at each start and every four hours' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await userEvent.click(toggle)
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.saveSettings')).toEqual([{ dailyCheck: false }]))
    expect(await screen.findByText('The settings couldn’t be saved')).toBeTruthy()
  })

  it('follows the stream: turns it on, saves its key and chooses the streams', async () => {
    const bridge = open({ 'companiesHouse.saveSettings': () => ok(settings()) })
    expect(await screen.findByRole('heading', { name: 'The stream (optional)' })).toBeTruthy()
    await userEvent.click(screen.getByRole('switch', { name: 'Follow the stream' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.saveSettings')).toEqual([{ streamingEnabled: true }]))

    await userEvent.type(screen.getByTestId('ch-stream-key'), 'stream-key-9')
    await userEvent.click(screen.getByRole('button', { name: 'Save the streaming key' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.saveSettings')).toContainEqual({ streamKey: 'stream-key-9' }))
    expect((await screen.findAllByText('Streaming settings saved')).length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('checkbox', { name: 'Filing history' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.saveSettings')).toContainEqual({ streams: ['/filings'] }))
  })

  it('shows how the stream stands and why it isn’t running', async () => {
    const bridge = open({
      'companiesHouse.settings': () => ok(settings({ streaming: { enabled: true, key: { set: true, hint: '…wxyz' }, streams: ['/companies', '/filings'] } })),
      'companiesHouse.status': () =>
        ok(
          watch({
            stream: {
              on: true,
              key: true,
              connected: 1,
              streams: [
                { endpoint: '/companies', label: 'Company information', status: 'connected', events: 3, error: null },
                { endpoint: '/filings', label: 'Filing history', status: 'error', events: 0, error: 'Refused.' }
              ],
              problem: 'Companies House refused the streaming key.'
            }
          })
        ),
      'companiesHouse.saveSettings': () => ok(settings())
    })
    expect(await screen.findByText('The stream isn’t running')).toBeTruthy()
    expect(screen.getByText('Companies House refused the streaming key.')).toBeTruthy()
    expect(screen.getAllByText('Needs a look').length).toBe(2)
    expect(screen.getByText('A streaming key is saved (…wxyz).')).toBeTruthy()
    expect(screen.getByText('Connected · 3 events')).toBeTruthy()
    expect(screen.getByText('Error')).toBeTruthy()

    await userEvent.click(screen.getByRole('checkbox', { name: 'Company information' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.saveSettings')).toEqual([{ streams: ['/filings'] }]))
    await userEvent.click(screen.getByRole('button', { name: 'Remove the streaming key' }))
    await waitFor(() => expect(callsTo(bridge, 'companiesHouse.saveSettings')).toContainEqual({ streamKey: null }))
  })

  it('shows staff where things stand without the controls or the way to the watch', async () => {
    open({
      'auth.status': STAFF_SIGNED_IN,
      'companiesHouse.settings': () => ok(settings({ canChange: false, streaming: { enabled: true, key: { set: true, hint: '…wxyz' }, streams: ['/companies'] } }))
    })
    expect(await screen.findByText('A partner or manager enters the key and turns the company check on or off. The company check is on.')).toBeTruthy()
    expect(screen.getByText('A partner or manager turns the stream on and chooses which streams to follow. Following 1 stream.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('ch-see-red-flags')).toBeNull())
    expect(screen.queryByTestId('ch-tile-red-flags')).toBeNull()
    expect(screen.queryByTestId('ch-check-now')).toBeNull()
    expect(screen.queryByTestId('ch-api-key')).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
  })
})
