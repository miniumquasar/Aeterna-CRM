// @vitest-environment jsdom
/**
 * The clients screens with a fake main process: the list (no-longer
 * matches, ticking and the bulk bar, opening a client), quick add (the
 * type from the name, a client of that name already), the edit dialog
 * (only what changed is sent, a failing reference warned about but saved,
 * the VAT registration date entered and cleared, a refusal shown under its
 * field, an edit that changes what HMRC's identity rests on checked and
 * asked about before it is saved) and the client file (references, a
 * sealed value shown on request, a missing client), the register dialogs
 * stopping a PAYE scheme, a tax year or a link with the sentences main's
 * shared rules give (src/shared/domain/registers.ts), and every save held
 * back with a reason while AETERNA CRM is read-only. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PayrollScheme } from '@shared/contracts/clients'
import type { HmrcIdentityChangeCheck } from '@shared/contracts/hmrc'
import { payeReferenceProblem, taxYearProblem, validateLinkInput } from '@shared/domain/registers'
import ClientFileScreen from '@renderer/screens/clients/ClientFileScreen'
import ClientsScreen from '@renderer/screens/clients/ClientsScreen'
import { ClientEditDialog } from '@renderer/screens/clients/ClientEditDialog'
import { QuickAddDialog } from '@renderer/screens/clients/QuickAddDialog'
import { LinkDialog, PayrollSchemeDialog, PayrollYearDialog } from '@renderer/screens/clients/dialogs/RegisterDialogs'
import { useClientList } from '@renderer/screens/clients/listState'
import { useRouter } from '@renderer/stores/router'
import { licenceStatus } from '../licence/fixtures'
import { callsTo, client, installBridge, listItem, ok, page, refuse, renderWithApp } from './kit'

beforeEach(() => {
  useRouter.getState().reset()
  useClientList.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

/** What hmrcSync.checkIdentityChange answers; with no changes, nothing to report. */
function identityCheck(over: Partial<HmrcIdentityChangeCheck> = {}): HmrcIdentityChangeCheck {
  return {
    clientId: 1,
    vatNumberChanged: false,
    hmrcRecord: 'none',
    facts: [],
    warning: null,
    possibleMatches: [],
    otherPossibleMatches: 0,
    recommended: { action: 'confirm', sentence: 'Nothing to do.' },
    ...over
  }
}

describe('the client list', () => {
  it('shows current clients, says how many matches are among no-longer clients, and opens a client file', async () => {
    const rows = [listItem({}), listItem({ id: 2, code: 'CL0002', name: 'Birch & Sons', type: 'partnership', status: 'review_required', assignedTo: null, matchedOn: 'Former name Birch Joinery' })]
    installBridge({ 'clients.list': (req) => ok((req as { pageSize?: number }).pageSize === 1 ? page([], { counts: { current: 2, no_longer: 1, all: 3 } }) : page(rows, { counts: { current: 2, no_longer: 1, all: 3 } })) })
    const user = userEvent.setup()
    renderWithApp(<ClientsScreen params={{}} />)
    expect(await screen.findByText('Alder Bakeries Ltd')).toBeTruthy()
    const table = within(screen.getByRole('table'))
    expect(table.getByText('Review required')).toBeTruthy()
    expect(table.getByText('Unassigned')).toBeTruthy()
    expect(table.getByText('Former name Birch Joinery')).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Current · 2' })).toBeTruthy()

    await user.type(screen.getByRole('searchbox', { name: 'Search clients' }), 'birch')
    expect(await screen.findByText('1 match among no-longer clients.')).toBeTruthy()

    await user.click(screen.getByRole('row', { name: 'Open Alder Bakeries Ltd' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1 } })
  })

  it('ticks clients and assigns them in bulk after asking', async () => {
    const bridge = installBridge({
      'clients.list': () => ok(page([listItem({}), listItem({ id: 2, code: 'CL0002', name: 'Cedar LLP', type: 'llp' })])),
      'clients.assign': () => ok({ changed: 2, unchanged: 0 })
    })
    const user = userEvent.setup()
    renderWithApp(<ClientsScreen params={{}} />)
    await screen.findByText('Cedar LLP')
    await user.click(screen.getByRole('checkbox', { name: 'Tick: Open Alder Bakeries Ltd' }))
    await user.click(screen.getByRole('checkbox', { name: 'Tick: Open Cedar LLP' }))
    const bar = screen.getByRole('region', { name: 'Ticked clients' })
    expect(within(bar).getByText('2 clients ticked')).toBeTruthy()
    await user.selectOptions(within(bar).getByRole('combobox', { name: 'Give the ticked clients to' }), '3')
    const question = await screen.findByRole('alertdialog', { name: 'Give 2 clients to Sam Staff?' })
    await user.click(within(question).getByRole('button', { name: 'Give to Sam Staff' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.assign')).toEqual([{ ids: [1, 2], userId: 3 }]))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Ticked clients' })).toBeNull())
  })

  it('offers the next steps when the practice has no clients yet', async () => {
    installBridge({ 'clients.list': () => ok(page([], { counts: { current: 0, no_longer: 0, all: 0 } })) })
    renderWithApp(<ClientsScreen params={{}} />)
    expect(await screen.findByRole('heading', { name: 'No clients yet' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Paste a list' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Import the workbook' })).toBeTruthy()
  })
})

describe('quick add', () => {
  it('takes the type from the name, warns of a client with that name, and sends what was typed', async () => {
    const bridge = installBridge({
      'clients.nextCode': () => ok({ code: 'CL0043' }),
      'clients.search': () => ok([{ id: 9, code: 'CL0009', name: 'Birch Accountants LLP', type: 'llp', status: 'active', noLonger: null, matchedOn: null, sameName: true }]),
      'clients.quickAdd': () => ok({ id: 44, code: 'CL0043', name: 'Birch Accountants LLP' })
    })
    const user = userEvent.setup()
    let closed = false
    renderWithApp(<QuickAddDialog onClose={() => (closed = true)} />)
    await user.type(screen.getByTestId('quick-add-name'), 'Birch Accountants LLP')
    expect((screen.getByRole('combobox', { name: 'Type of client' }) as HTMLSelectElement).value).toBe('llp')
    expect(await screen.findByText('Already a client: Birch Accountants LLP (CL0009).')).toBeTruthy()
    expect(screen.getByText('Leave empty for the next code, CL0043')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.quickAdd')).toEqual([{ name: 'Birch Accountants LLP', type: 'llp', status: 'active', code: null, email: null, phone: null, assignedToId: null }]))
    await waitFor(() => expect(closed).toBe(true))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 44 } })
  })

  it('shows a problem under its field before sending', async () => {
    const bridge = installBridge({ 'clients.nextCode': () => ok({ code: 'CL0001' }) })
    const user = userEvent.setup()
    renderWithApp(<QuickAddDialog onClose={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    expect(await screen.findByText('Enter the client’s name.')).toBeTruthy()
    expect(callsTo(bridge, 'clients.quickAdd')).toEqual([])
  })

  it('stays the same dialog when the first client turns the empty screen into the list behind it', async () => {
    // Adding the first client refreshes the list before Add and open closes the dialog and opens the file (P4.19a): a
    // dialog put back new there loses what was typed, and with it the message, the closing and the client file.
    let rows: ReturnType<typeof listItem>[] = []
    installBridge({ 'clients.list': () => ok(page(rows)), 'clients.nextCode': () => ok({ code: 'CL0001' }) })
    const user = userEvent.setup()
    const { client: queries } = renderWithApp(<ClientsScreen params={{}} />)
    expect(await screen.findByRole('heading', { name: 'No clients yet' })).toBeTruthy()
    await user.click(screen.getByTestId('clients-add'))
    await user.type(screen.getByTestId('quick-add-name'), 'Alder Fields Ltd')
    rows = [listItem({ name: 'Alder Fields Ltd' })]
    await queries.invalidateQueries({ queryKey: ['clients.list'] })
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'No clients yet', hidden: true })).toBeNull())
    expect((screen.getByTestId('quick-add-name') as HTMLInputElement).value).toBe('Alder Fields Ltd')
  })
})

describe('the edit dialog', () => {
  it('sends only what changed, and warns about a reference that fails while still saving it', async () => {
    const bridge = installBridge({
      'clients.update': () => ok({ client: client({ utr: '2234567802' }), notes: ['The UTR doesn’t pass its check, so it was saved as entered and flagged under Issues.'] })
    })
    const user = userEvent.setup()
    let closed = false
    renderWithApp(<ClientEditDialog client={client()} startAt="references" onClose={() => (closed = true)} />)
    const utr = screen.getByRole('textbox', { name: /^UTR/ })
    await user.clear(utr)
    await user.type(utr, '2234567802')
    expect(screen.getByText(/don’t pass the UTR check.*Saving keeps it as entered and flags it under Issues\./)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.update')).toEqual([{ id: 1, values: { utr: '2234567802' } }]))
    await waitFor(() => expect(closed).toBe(true))
  })

  it('sends the VAT registration date when entered, and null when cleared', async () => {
    const bridge = installBridge({
      'hmrcSync.checkIdentityChange': () => ok(identityCheck()),
      'clients.update': (req) => ok({ client: client({ vatRegisteredOn: (req as { values: { vatRegisteredOn: string | null } }).values.vatRegisteredOn }), notes: [] })
    })
    const user = userEvent.setup()
    renderWithApp(<ClientEditDialog client={client()} startAt="references" onClose={() => undefined} />)
    fireEvent.change(screen.getByLabelText(/^VAT registration date/), { target: { value: '2027-04-01' } })
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.update')).toEqual([{ id: 1, values: { vatRegisteredOn: '2027-04-01' } }]))
    cleanup()

    renderWithApp(<ClientEditDialog client={client({ vatRegisteredOn: '2019-06-01' })} startAt="references" onClose={() => undefined} />)
    const field = screen.getByLabelText(/^VAT registration date/) as HTMLInputElement
    expect(field.value).toBe('2019-06-01')
    fireEvent.change(field, { target: { value: '' } })
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.update')).toEqual([{ id: 1, values: { vatRegisteredOn: '2027-04-01' } }, { id: 1, values: { vatRegisteredOn: null } }]))
  })

  it('shows a refusal under the field it names, on that field’s tab', async () => {
    installBridge({ 'clients.update': () => refuse('conflict', 'The code CL0002 is already used by Birch & Sons. Choose another.', 'code') })
    const user = userEvent.setup()
    renderWithApp(<ClientEditDialog client={client()} startAt="details" onClose={() => undefined} />)
    const code = screen.getByRole('textbox', { name: /Client code/ })
    await user.clear(code)
    await user.type(code, 'CL0002')
    await user.click(screen.getByRole('tab', { name: 'Contact' }))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('The code CL0002 is already used by Birch & Sons. Choose another.')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Details' }).getAttribute('aria-selected')).toBe('true')
  })

  it('asks before saving a VAT number another client holds, and Go back saves nothing', async () => {
    const bridge = installBridge({
      'hmrcSync.checkIdentityChange': () =>
        ok(
          identityCheck({
            vatNumberChanged: true,
            hmrcRecord: 'otherNumber',
            warning: 'Another client has this VAT number. HMRC’s feed stops for this client until the business is confirmed again.',
            possibleMatches: [{ id: 2, name: 'Birch & Sons (CL0002)', shares: ['vatNumber'], sharesText: 'The same VAT number' }],
            otherPossibleMatches: 1,
            recommended: { action: 'correctVatNumber', sentence: 'Check which client the VAT number belongs to before saving.' }
          })
        ),
      'clients.update': () => ok({ client: client({ vatNumber: 'GB999999999' }), notes: [] })
    })
    const user = userEvent.setup()
    let closed = false
    renderWithApp(<ClientEditDialog client={client()} startAt="references" onClose={() => (closed = true)} />)
    const vat = screen.getByRole('textbox', { name: /^VAT number/ })
    await user.clear(vat)
    await user.type(vat, '999999999')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    const question = await screen.findByRole('alertdialog', { name: 'Check this before saving' })
    expect(callsTo(bridge, 'hmrcSync.checkIdentityChange')).toEqual([{ clientId: 1, vatNumber: '999999999', name: 'Alder Bakeries Ltd', tradingName: 'The Bread Shed', vatRegisteredOn: null }])
    expect(within(question).getByText(/Another client has this VAT number\./)).toBeTruthy()
    expect(within(question).getByText('Birch & Sons (CL0002): The same VAT number')).toBeTruthy()
    expect(within(question).getByText('1 more that you can’t open')).toBeTruthy()
    expect(within(question).getByText('Check which client the VAT number belongs to before saving.')).toBeTruthy()
    await user.click(within(question).getByRole('button', { name: 'Go back' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'clients.update')).toEqual([])
    expect(closed).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Check this before saving' })).getByRole('button', { name: 'Save anyway' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.update')).toEqual([{ id: 1, values: { vatNumber: '999999999' } }]))
    await waitFor(() => expect(closed).toBe(true))
  })

  it('saves an edit that touches none of the identity fields at once, without the check', async () => {
    const bridge = installBridge({ 'clients.update': () => ok({ client: client({ email: 'hello@alder.example' }), notes: [] }) })
    const user = userEvent.setup()
    renderWithApp(<ClientEditDialog client={client()} startAt="contact" onClose={() => undefined} />)
    const email = screen.getByRole('textbox', { name: /^Email/ })
    await user.clear(email)
    await user.type(email, 'hello@alder.example')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.update')).toEqual([{ id: 1, values: { email: 'hello@alder.example' } }]))
    expect(callsTo(bridge, 'hmrcSync.checkIdentityChange')).toEqual([])
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('says when the check couldn’t be made, and still lets the person save', async () => {
    const bridge = installBridge({
      'hmrcSync.checkIdentityChange': () => refuse('internal', 'The check didn’t finish.'),
      'clients.update': () => ok({ client: client({ name: 'Alder Bakers Ltd' }), notes: [] })
    })
    const user = userEvent.setup()
    renderWithApp(<ClientEditDialog client={client()} startAt="details" onClose={() => undefined} />)
    const name = screen.getByRole('textbox', { name: /^Client name/ })
    await user.clear(name)
    await user.type(name, 'Alder Bakers Ltd')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    const question = await screen.findByRole('alertdialog', { name: 'The check couldn’t be made' })
    expect(within(question).getByText(/The check didn’t finish\..*You can still save them\./s)).toBeTruthy()
    await user.click(within(question).getByRole('button', { name: 'Save anyway' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.update')).toEqual([{ id: 1, values: { name: 'Alder Bakers Ltd' } }]))
  })

  it('offers Former client instead when records the practice must keep stop a delete', async () => {
    const bridge = installBridge({
      'clients.deleteCheck': () => ok({ canDelete: false, blockers: [{ label: '3 invoices', count: 3 }], reason: 'Alder Bakeries Ltd has records the practice must keep (3 invoices), so the client can’t be deleted.', suggestFormer: true }),
      'clients.setStatus': () => ok({ changed: 1, unchanged: 0 })
    })
    const user = userEvent.setup()
    renderWithApp(<ClientEditDialog client={client()} onClose={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Delete client…' }))
    const question = await screen.findByRole('alertdialog', { name: 'Alder Bakeries Ltd can’t be deleted' })
    await user.click(within(question).getByRole('button', { name: 'Mark as former client' }))
    await waitFor(() => expect(callsTo(bridge, 'clients.setStatus')).toEqual([{ ids: [1], status: 'former_client' }]))
    expect(callsTo(bridge, 'clients.delete')).toEqual([])
  })
})

describe('the client file', () => {
  it('shows the header with references, and a sealed value only when asked for', async () => {
    const bridge = installBridge({
      'clients.get': () => ok(client()),
      'clients.reveal': () => ok({ value: 'AB123456C', display: 'AB 12 34 56 C' }),
      'clients.services': () => ok([]),
      'clients.contacts': () => ok([]),
      'clients.registers': () => ok({ payroll: [], pensions: [], sa: null, incomeSources: [], links: [], otherNames: [], members: [] })
    })
    const user = userEvent.setup()
    renderWithApp(<ClientFileScreen params={{ clientId: 1 }} />)
    const heading = await screen.findByRole('heading', { level: 1, name: 'Alder Bakeries Ltd' })
    // The header's references, looked for in the header only: the Overview tab shows the VAT number
    // too, and whether it has drawn yet depends on whether an earlier test already loaded its lazy module.
    const header = within(heading.closest('header') as HTMLElement)
    expect(header.getByText('CL0001 · Limited company')).toBeTruthy()
    expect(header.getByText('12345 67802')).toBeTruthy()
    expect(header.getByText('GB 999 9999 73')).toBeTruthy()
    expect(screen.queryByText('AB 12 34 56 C')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show the ni number' }))
    expect(await screen.findByText('AB 12 34 56 C')).toBeTruthy()
    expect(callsTo(bridge, 'clients.reveal')).toEqual([{ kind: 'client', id: 1, field: 'nino' }])
    expect(await screen.findByText('No services yet')).toBeTruthy()
  })

  it('asks for the password when showing the NI number needs it, tries once more, and stays quiet when cancelled', async () => {
    let answered = 0
    const bridge = installBridge({
      'clients.get': () => ok(client()),
      'clients.reveal': () =>
        answered === 0 ? refuse('forbidden', 'For your security, enter your password again to show the NI number.', 'reauth') : ok({ value: 'AB123456C', display: 'AB 12 34 56 C' }),
      'auth.reauth': () => {
        answered++
        return ok({ until: new Date(Date.now() + 300_000).toISOString() })
      },
      'clients.services': () => ok([]),
      'clients.contacts': () => ok([]),
      'clients.registers': () => ok({ payroll: [], pensions: [], sa: null, incomeSources: [], links: [], otherNames: [], members: [] })
    })
    const { ReauthHost } = await import('@renderer/components/session/ReauthDialog')
    renderWithApp(
      <>
        <ClientFileScreen params={{ clientId: 1 }} />
        <ReauthHost />
      </>
    )
    const user = userEvent.setup()
    await screen.findByRole('heading', { level: 1, name: 'Alder Bakeries Ltd' })

    // Cancelled: the dots stay, and no error is shown.
    await user.click(screen.getByRole('button', { name: 'Show the ni number' }))
    expect(await screen.findByText('To show the NI number, confirm it’s you.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByTestId('reauth-password')).toBeNull())
    expect(screen.queryByText('AB 12 34 56 C')).toBeNull()
    expect(screen.queryByText('The ni number couldn’t be shown')).toBeNull()
    expect(callsTo(bridge, 'clients.reveal')).toHaveLength(1)

    // Answered: the value is asked for again and shown.
    await user.click(screen.getByRole('button', { name: 'Show the ni number' }))
    await user.type(await screen.findByTestId('reauth-password'), 'a made-up password{Enter}')
    expect(await screen.findByText('AB 12 34 56 C')).toBeTruthy()
    expect(callsTo(bridge, 'clients.reveal')).toHaveLength(3)
    expect(screen.queryByText('The ni number couldn’t be shown')).toBeNull()
  })

  it('opens the edit dialog at the group the route asks for, and takes the ask out of the route on closing', async () => {
    installBridge({
      'clients.get': () => ok(client()),
      'clients.services': () => ok([]),
      'clients.contacts': () => ok([]),
      'clients.registers': () => ok({ payroll: [], pensions: [], sa: null, incomeSources: [], links: [], otherNames: [], members: [] })
    })
    /** Draws the client file from the route, as the app does. */
    function Routed(): JSX.Element {
      return <ClientFileScreen params={useRouter((s) => s.location.params)} />
    }
    useRouter.getState().navigate('clients')
    useRouter.getState().navigate('clientFile', { clientId: 1, edit: 'references' })
    const user = userEvent.setup()
    renderWithApp(<Routed />)
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByRole('textbox', { name: /^VAT number/ })).toBeTruthy()
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1 } })
    // Replaced, not pushed: Back goes to the client list, not to the ask.
    expect(useRouter.getState().back).toHaveLength(2)

    useRouter.getState().navigate('clientFile', { clientId: 1, edit: 'nowhere' }, { replace: true })
    await screen.findByRole('heading', { level: 1, name: 'Alder Bakeries Ltd' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says calmly when the client isn’t there, keeping the tabs', async () => {
    installBridge({ 'clients.get': () => refuse('not_found', 'That client no longer exists.') })
    renderWithApp(<ClientFileScreen params={{ clientId: 9 }} />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Client not found' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeTruthy()
    expect(await screen.findByText('This client isn’t in the practice')).toBeTruthy()
  })

  it('shows an empty state with the way to the client list when no client is chosen', async () => {
    const bridge = installBridge({})
    renderWithApp(<ClientFileScreen params={{}} />)
    expect(screen.getByRole('heading', { level: 2, name: 'No client chosen' })).toBeTruthy()
    expect(screen.getByText(/find one with Go to… \(Ctrl\+K\)/)).toBeTruthy()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(callsTo(bridge, 'clients.get')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Open the client list' }))
    expect(useRouter.getState().location.id).toBe('clients')
  })
})

describe('the register dialogs', () => {
  const scheme: PayrollScheme = { id: 5, clientId: 1, payeReference: '123/AB45678', accountsOfficeRef: null, frequency: null, status: 'running', payrollContact: null, cisContractor: false, notes: null, years: [], referenceNotes: {} }

  it('stops a PAYE scheme with no employer reference with the sentence main gives, and sends nothing', async () => {
    const bridge = installBridge({})
    const user = userEvent.setup()
    renderWithApp(<PayrollSchemeDialog clientId={1} scheme={null} contacts={[]} onClose={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Add scheme' }))
    expect(await screen.findByText(payeReferenceProblem('')!.message)).toBeTruthy()
    expect(callsTo(bridge, 'clients.savePayrollScheme')).toEqual([])
  })

  it('stops a tax year line with no tax year with the sentence main gives, and sends nothing', async () => {
    const bridge = installBridge({})
    const user = userEvent.setup()
    renderWithApp(<PayrollYearDialog scheme={scheme} year={null} onClose={() => undefined} />)
    await user.clear(screen.getByRole('textbox', { name: /Tax year/ }))
    await user.click(screen.getByRole('button', { name: 'Add tax year' }))
    expect(await screen.findByText(taxYearProblem(null)!.message)).toBeTruthy()
    expect(callsTo(bridge, 'clients.savePayrollYear')).toEqual([])
  })

  it('stops a link with no other client and no kind with both of main’s sentences, and sends nothing', async () => {
    const bridge = installBridge({})
    const user = userEvent.setup()
    renderWithApp(<LinkDialog clientId={1} clientName="Alder Ltd" link={null} onClose={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Add link' }))
    for (const p of validateLinkInput({ otherClientId: null, kind: null })) expect(await screen.findByText(p.message)).toBeTruthy()
    expect(callsTo(bridge, 'clients.saveLink')).toEqual([])
  })
})

describe('while AETERNA CRM is read-only', () => {
  const readOnly = { 'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2027-10-01', graceEndsOn: '2027-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })) }
  const heldBack = (button: HTMLElement): boolean => button.getAttribute('aria-disabled') === 'true'

  it('holds back adding, pasting and the bulk changes on the list, and N opens nothing', async () => {
    installBridge({ ...readOnly, 'clients.list': () => ok(page([listItem({}), listItem({ id: 2, code: 'CL0002', name: 'Cedar LLP', type: 'llp' })])) })
    const user = userEvent.setup()
    renderWithApp(<ClientsScreen params={{}} />)
    await screen.findByText('Cedar LLP')
    await waitFor(() => expect(heldBack(screen.getByRole('button', { name: 'Add a client' }))).toBe(true))
    expect(heldBack(screen.getByRole('button', { name: 'Paste a list' }))).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Add a client' }))
    await user.keyboard('n')
    expect(screen.queryByRole('dialog', { name: 'Add a client' })).toBeNull()

    await user.click(screen.getByRole('checkbox', { name: 'Tick: Open Alder Bakeries Ltd' }))
    const bar = screen.getByRole('region', { name: 'Ticked clients' })
    expect(within(bar).queryByRole('combobox', { name: 'Give the ticked clients to' })).toBeNull()
    expect(within(bar).queryByRole('combobox', { name: 'Change the ticked clients’ status' })).toBeNull()
    expect(within(bar).getByText(/You can’t assign clients or change their status while the licence has ended/)).toBeTruthy()
  })

  it('says so in the add dialog, and neither add button sends anything', async () => {
    const bridge = installBridge({ ...readOnly, 'clients.nextCode': () => ok({ code: 'CL0043' }), 'clients.search': () => ok([]) })
    const user = userEvent.setup()
    renderWithApp(<QuickAddDialog onClose={() => undefined} />)
    expect(await screen.findByText(/You can’t add clients while the licence has ended: AETERNA CRM is read-only/)).toBeTruthy()
    await user.type(screen.getByTestId('quick-add-name'), 'Birch Accountants LLP')
    expect(heldBack(screen.getByRole('button', { name: 'Add and open' }))).toBe(true)
    expect(heldBack(screen.getByRole('button', { name: 'Add and start another' }))).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    await user.click(screen.getByRole('button', { name: 'Add and start another' }))
    await user.type(screen.getByTestId('quick-add-name'), '{Enter}')
    expect(callsTo(bridge, 'clients.quickAdd')).toEqual([])
  })

  it('holds back saving and deleting in the edit dialog, and Edit on the client file', async () => {
    const bridge = installBridge({
      ...readOnly,
      'clients.get': () => ok(client()),
      'clients.services': () => ok([]),
      'clients.contacts': () => ok([]),
      'clients.registers': () => ok({ payroll: [], pensions: [], sa: null, incomeSources: [], links: [], otherNames: [], members: [] })
    })
    const user = userEvent.setup()
    renderWithApp(<ClientEditDialog client={client()} startAt="details" onClose={() => undefined} />)
    expect(await screen.findByText(/You can’t change clients while the licence has ended/)).toBeTruthy()
    expect(heldBack(screen.getByRole('button', { name: 'Save changes' }))).toBe(true)
    expect(heldBack(screen.getByRole('button', { name: 'Delete client…' }))).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await user.click(screen.getByRole('button', { name: 'Delete client…' }))
    expect(callsTo(bridge, 'clients.update')).toEqual([])
    expect(callsTo(bridge, 'clients.deleteCheck')).toEqual([])
    cleanup()

    renderWithApp(<ClientFileScreen params={{ clientId: 1 }} />)
    await screen.findByRole('heading', { level: 1, name: 'Alder Bakeries Ltd' })
    await waitFor(() => expect(heldBack(screen.getByTestId('client-edit'))).toBe(true))
    await user.click(screen.getByTestId('client-edit'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
