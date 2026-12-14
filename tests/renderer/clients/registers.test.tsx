// @vitest-environment jsdom
/**
 * The client file's Registers tab with a fake main process, pinned as it is
 * before it moves onto its hook and presenter (P3.97a, docs/06_Plan.md §3H):
 * a partnership with every register held shows each card with its words in
 * order and opens the PAYE scheme dialog; an individual with nothing held
 * shows Self Assessment and the empty cards, and no people's card; a linked
 * client's Open goes to that client's file; and when the registers can't be
 * read, the problem with Try again, which reads the client and the registers
 * again. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientMember, ClientRegisters } from '@shared/contracts/clients'
import { INCOME_SOURCE_LABELS, OTHER_NAME_KIND_LABELS } from '@shared/domain/clients'
import { formatUtr } from '@shared/domain/references'
import RegistersTab from '@renderer/screens/clients/tabs/RegistersTab'
import { useRouter } from '@renderer/stores/router'
import { callsTo, client, installBridge, ok, refuse, renderWithApp, type Answer } from './kit'

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

const NONE: ClientRegisters = { payroll: [], pensions: [], sa: null, incomeSources: [], links: [], otherNames: [], members: [] }

function member(over: Partial<ClientMember>): ClientMember {
  return {
    id: 31,
    clientId: 1,
    kind: 'partner',
    name: 'Robin Ash',
    utr: null,
    nino: { set: false },
    dateOfBirth: null,
    sharePercent: null,
    capitalPence: null,
    appointedOn: null,
    resignedOn: null,
    email: null,
    phone: null,
    notes: null,
    referenceNotes: {},
    ...over
  }
}

/** Every register held, for a partnership. */
const HELD: ClientRegisters = {
  members: [
    member({ id: 31, name: 'Robin Ash', sharePercent: 60, appointedOn: '2015-04-06' }),
    member({ id: 32, name: 'Kim Birch', sharePercent: 40, appointedOn: '2015-04-06' }),
    member({ id: 33, name: 'Lee Cedar', sharePercent: 10, appointedOn: '2015-04-06', resignedOn: '2023-03-31' })
  ],
  payroll: [
    {
      id: 5,
      clientId: 1,
      payeReference: '123/AB45678',
      accountsOfficeRef: null,
      frequency: 'monthly',
      status: 'running',
      payrollContact: null,
      cisContractor: false,
      notes: null,
      years: [{ id: 51, schemeId: 5, taxYear: '2025-26', employees: 3, cisSubcontractors: null, rtiStatus: 'submitting', payrollFile: null, notes: null }],
      referenceNotes: {}
    }
  ],
  pensions: [
    { id: 6, clientId: 1, provider: 'NEST', letterCode: '1234567890', dutiesStartDate: '2018-04-01', declarationDate: null, declarationStatus: 'due', lastPaymentDate: null, notes: null, referenceNotes: {} }
  ],
  sa: {
    id: 7,
    clientId: 1,
    utr: '1234567802',
    status: 'registered',
    registeredOn: '2015-05-01',
    businessDescription: null,
    filingRoutes: ['own_agent'],
    firstYearOnFile: '2019-20',
    lastYearOnFile: null,
    notes: null,
    referenceNotes: {},
    utrDiffersFromRecord: false
  },
  incomeSources: [{ id: 8, clientId: 1, kind: 'property', detail: '12 Elm Road', active: true, notes: null }],
  links: [{ id: 21, kind: 'connected_to', direction: 'outgoing', other: { id: 7, code: 'CL0007', name: 'Birch Joinery Ltd', noLonger: null }, basis: 'the share register', sentence: 'Connected to Birch Joinery Ltd' }],
  otherNames: [{ id: 41, clientId: 1, name: 'Ash & Birch Bakers', kind: 'trading_as' }]
}

const PARTNERSHIP = client({ name: 'Ash & Birch', type: 'partnership', companyNumber: null, incorporationDate: null })
const INDIVIDUAL = client({ name: 'Jo Elm', type: 'individual', tradingName: null, companyNumber: null, incorporationDate: null })

function tabTable(over: Record<string, Answer> = {}): Record<string, Answer> {
  return { 'clients.get': () => ok(PARTNERSHIP), 'clients.registers': () => ok(HELD), 'clients.contacts': () => ok([]), ...over }
}

const cardTitles = (): Array<string | null> => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)

describe('the client file’s Registers tab', () => {
  it('shows a partnership’s registers in order, each with its words, and opens the PAYE scheme dialog', async () => {
    const bridge = installBridge(tabTable())
    const user = userEvent.setup()
    renderWithApp(<RegistersTab clientId={1} />)
    expect(await screen.findByRole('heading', { level: 3, name: 'Partners' })).toBeTruthy()
    expect(cardTitles()).toEqual(['Partners', 'Self Assessment', 'Payroll', 'Workplace pensions', 'Linked clients', 'Other names'])
    expect(callsTo(bridge, 'clients.registers')).toEqual([{ clientId: 1 }])

    expect(screen.getByText('2 on the register now · current shares add up to 100%')).toBeTruthy()
    expect(screen.getByRole('row', { name: 'Open Robin Ash' })).toBeTruthy()
    expect(screen.getByRole('row', { name: 'Open Lee Cedar' })).toBeTruthy()

    expect(screen.getByText(formatUtr('1234567802'))).toBeTruthy()
    expect(screen.getByRole('button', { name: `Open ${INCOME_SOURCE_LABELS.property}: 12 Elm Road` })).toBeTruthy()

    expect(screen.getByText('1 PAYE scheme')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit PAYE scheme 123/AB45678' })).toBeTruthy()
    expect(screen.getByText('Running')).toBeTruthy()
    expect(screen.getByRole('row', { name: 'Open 2025-26' })).toBeTruthy()

    expect(screen.getByRole('button', { name: 'Open the workplace pension with NEST' })).toBeTruthy()
    expect(screen.getByText('Connected to Birch Joinery Ltd')).toBeTruthy()
    expect(screen.getByRole('button', { name: `Open ${OTHER_NAME_KIND_LABELS.trading_as} Ash & Birch Bakers` })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Add a PAYE scheme' }))
    expect(await screen.findByRole('dialog', { name: 'Add a PAYE scheme' })).toBeTruthy()
  })

  it('shows Self Assessment and the empty cards for an individual with nothing held, and no people’s card', async () => {
    installBridge(tabTable({ 'clients.get': () => ok(INDIVIDUAL), 'clients.registers': () => ok(NONE) }))
    renderWithApp(<RegistersTab clientId={1} />)
    expect(await screen.findByRole('heading', { level: 3, name: 'Self Assessment' })).toBeTruthy()
    expect(cardTitles()).toEqual(['Self Assessment', 'Payroll', 'Workplace pensions', 'Linked clients', 'Other names'])
    expect(screen.getByText('No Self Assessment registration on file.')).toBeTruthy()
    expect(screen.getByText('No PAYE scheme')).toBeTruthy()
    expect(screen.getByText('No workplace pension')).toBeTruthy()
    expect(screen.getByText('No links yet')).toBeTruthy()
    expect(screen.getByText('No trading, former or other names on file.')).toBeTruthy()
    expect(screen.queryByText('Nobody on the register yet')).toBeNull()
  })

  it('opens a linked client’s file', async () => {
    installBridge(tabTable())
    const user = userEvent.setup()
    renderWithApp(<RegistersTab clientId={1} />)
    await user.click(await screen.findByRole('button', { name: 'Open Birch Joinery Ltd' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 7 } })
  })

  it('shows the problem when the registers can’t be read, and Try again reads the client and the registers again', async () => {
    const bridge = installBridge(tabTable({ 'clients.registers': () => refuse('internal', 'The database is busy.') }))
    const user = userEvent.setup()
    renderWithApp(<RegistersTab clientId={1} />)
    expect(await screen.findByText('The registers couldn’t be loaded')).toBeTruthy()
    const registersBefore = callsTo(bridge, 'clients.registers').length
    const clientBefore = callsTo(bridge, 'clients.get').length
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.registers').length).toBeGreaterThan(registersBefore))
    await waitFor(() => expect(callsTo(bridge, 'clients.get').length).toBeGreaterThan(clientBefore))
  })
})
