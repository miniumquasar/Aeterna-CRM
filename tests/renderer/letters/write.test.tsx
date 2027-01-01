// @vitest-environment jsdom
/** Writing a proposal or a letter (block 11H, 08 §10): what it starts with, its services and fees, its fields, how it reads, and what is stored. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SaveLetterInput } from '@shared/contracts/letters'
import type { LetterKind } from '@shared/domain/letters'
import { WriteLetterDialog } from '@renderer/screens/letters/WriteLetterDialog'
import { toast } from '@renderer/stores/toast'
import { ALDER, HAZEL, Reopened, callsTo, letter, lettersBridge, ok, refuse, renderWithApp, settings, values, type Answer, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  vi.spyOn(toast, 'success').mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

let closed = 0
function writing(kind: LetterKind, id: number | null, table: Record<string, Answer> = {}, party: typeof ALDER | typeof HAZEL = ALDER): FakeBridge {
  closed = 0
  const bridge = lettersBridge({ 'letters.start': () => ok(values()), 'letters.get': () => ok(letter()), 'letters.settings': () => ok(settings()), 'letters.save': () => ok(letter()), ...table }, 'staff')
  renderWithApp(<WriteLetterDialog party={party} kind={kind} id={id} onClose={() => closed++} />)
  return bridge
}
const saved = (bridge: FakeBridge): SaveLetterInput => callsTo(bridge, 'letters.save').at(-1) as SaveLetterInput
const save = (): Promise<void> => userEvent.click(screen.getByRole('button', { name: 'Save the draft' }))

describe('writing a letter', () => {
  it('starts from the practice’s wording and what is on the record, and stores it as typed', async () => {
    const bridge = writing('proposal', null)
    const title = await screen.findByTestId('letter-title')
    expect(callsTo(bridge, 'letters.start')).toEqual([{ kind: 'proposal', clientId: 1 }])
    expect(callsTo(bridge, 'letters.get')).toEqual([])
    await userEvent.type(title, ' 2027')
    fireEvent.change(screen.getByTestId('letter-body'), { target: { value: 'Hello\n\n{services_and_fees}' } })
    await userEvent.click(screen.getByRole('switch', { name: /^VAT is added/ }))
    await save()
    await waitFor(() => expect(closed).toBe(1))
    expect(saved(bridge)).toEqual({ kind: 'proposal', clientId: 1, values: { ...values(), title: 'Proposal for {client_name} 2027', body: 'Hello\n\n{services_and_fees}', plusVat: false } })
    expect(told).toEqual(['Proposal saved as a draft: Look at it, then make the PDF.'])
  })

  it('changes a draft that is there, for an enquiry by its enquiry', async () => {
    const bridge = writing('proposal', 21, {}, HAZEL)
    await userEvent.type(await screen.findByTestId('letter-title'), '!')
    await save()
    await waitFor(() => expect(closed).toBe(1))
    expect(callsTo(bridge, 'letters.start')).toEqual([])
    expect(saved(bridge)).toEqual({ id: 21, values: { ...values(), title: 'Proposal for {client_name}!' } })
    expect(told).toEqual(['Saved: Look at it, then make the PDF.'])
    cleanup()
    const fresh = writing('proposal', null, {}, HAZEL)
    await screen.findByTestId('letter-title')
    expect(callsTo(fresh, 'letters.start')).toEqual([{ kind: 'proposal', enquiryId: 7 }])
  })

  it('offers the fee table’s services with their fees, then the rest, and leaves out those that are off', async () => {
    const bridge = writing('proposal', null)
    const add = await screen.findByTestId('letter-add-service')
    await waitFor(() => expect(within(add).getAllByRole('option').length).toBeGreaterThan(3))
    const offered = within(add).getAllByRole('option').map((o) => o.textContent)
    expect(offered.slice(1, 3)).toEqual(['Year-end accounts, £900.00 a year', 'Payroll, £45.00 a month'])
    expect(offered.slice(3).every((o) => o?.endsWith(' (not in the fee table)'))).toBe(true)
    expect(offered.filter((o) => o?.startsWith('Payroll'))).toHaveLength(1)
    await userEvent.selectOptions(add, 'fee:fee-2')
    await userEvent.selectOptions(add, 'service:vat')
    const lines = screen.getAllByTestId('letter-line')
    expect(lines).toHaveLength(3)
    await save()
    await waitFor(() => expect(closed).toBe(1))
    expect(saved(bridge).values.lines.slice(1)).toEqual([
      { service: 'payroll', label: 'Payroll', about: '', frequency: 'monthly', feePence: 4_500 },
      { service: 'vat', label: expect.stringContaining('VAT'), about: '', frequency: 'quarterly', feePence: null }
    ])
  })

  it('changes a line’s words, fee and frequency, takes one out, and holds a fee that can’t be read', async () => {
    const bridge = writing('engagement', null)
    await userEvent.selectOptions(await screen.findByTestId('letter-add-service'), 'fee:fee-2')
    const [accounts, payroll] = screen.getAllByTestId('letter-line')
    fireEvent.change(within(accounts).getByLabelText('Service'), { target: { value: 'Accounts' } })
    fireEvent.change(within(accounts).getByLabelText('What Accounts includes'), { target: { value: 'All of it.' } })
    await userEvent.selectOptions(within(accounts).getByLabelText('How often Accounts is charged'), 'Quarterly')
    const fee = within(accounts).getByLabelText('Fee for Accounts')
    await userEvent.clear(fee)
    await userEvent.type(fee, 'lots')
    await userEvent.tab()
    await save()
    expect(callsTo(bridge, 'letters.save')).toEqual([])
    await userEvent.clear(fee)
    await userEvent.type(fee, '1200.50')
    await userEvent.tab()
    await userEvent.click(within(payroll).getByRole('button', { name: 'Take Payroll out' }))
    await save()
    await waitFor(() => expect(closed).toBe(1))
    expect(saved(bridge).values.lines).toEqual([{ service: 'accounts', label: 'Accounts', about: 'All of it.', frequency: 'quarterly', feePence: 120_050 }])
  })

  it('forgets what was wrong with a line that is taken out', async () => {
    const bridge = writing('proposal', null)
    const line = await screen.findByTestId('letter-line')
    const fee = within(line).getByLabelText('Fee for Year-end accounts')
    await userEvent.clear(fee)
    await userEvent.type(fee, 'x')
    await userEvent.tab()
    await userEvent.click(within(line).getByRole('button', { name: 'Take Year-end accounts out' }))
    await save()
    await waitFor(() => expect(callsTo(bridge, 'letters.save')).toHaveLength(1))
    expect(saved(bridge).values.lines).toEqual([])
  })

  it('writes to the previous accountant in a clearance letter, which has no fees', async () => {
    const bridge = writing('clearance', null, { 'letters.start': () => ok(values({ lines: [], validUntil: null, to: { name: 'Old & Co', email: null, address: null } })) })
    const name = await screen.findByTestId('letter-to-name')
    expect(screen.queryByTestId('letter-add-service')).toBeNull()
    expect(screen.queryByLabelText(/Open until/)).toBeNull()
    expect(callsTo(bridge, 'letters.settings')).toEqual([])
    await userEvent.type(name, ' LLP')
    await userEvent.type(screen.getByLabelText(/Their email address/), 'post@old.example')
    await userEvent.type(screen.getByLabelText(/^Their address/), '1 High Row')
    await save()
    await waitFor(() => expect(closed).toBe(1))
    expect(saved(bridge).values.to).toEqual({ name: 'Old & Co LLP', email: 'post@old.example', address: '1 High Row' })
    cleanup()
    writing('clearance', null, { 'letters.start': () => ok(values({ lines: [], validUntil: null, to: { name: '', email: null, address: null } })), 'letters.save': () => refuse('invalid', 'Enter who their accountant is.', 'toName') })
    await screen.findByTestId('letter-to-name')
    await save()
    await screen.findByText('Enter who their accountant is.')
    await userEvent.type(screen.getByTestId('letter-to-name'), 'O')
    expect(screen.queryByText('Enter who their accountant is.')).toBeNull()
  })

  it('puts a field in where the cursor is, and offers only those of its kind', async () => {
    writing('proposal', null)
    const box = await screen.findByTestId<HTMLTextAreaElement>('letter-body')
    fireEvent.change(box, { target: { value: 'Open to .' } })
    box.setSelectionRange(8, 8)
    const fields = screen.getByLabelText('Insert a field')
    expect(within(fields).queryByRole('option', { name: 'The previous accountant' })).toBeNull()
    await userEvent.selectOptions(fields, 'The day a proposal stays open until')
    expect(box.value).toBe('Open to {valid_until}.')
  })

  it('shows how it reads, with what is still missing, from what is typed and not stored', async () => {
    const bridge = writing('proposal', null, { 'letters.preview': () => ok({ title: 'Proposal for Alder Ltd', body: '# Services and fees\n\n{services_and_fees}\n\n1. One\n- Two\n\n{signature}', missing: ['{client_address}'] }) })
    await userEvent.selectOptions(await screen.findByTestId('letter-add-service'), 'fee:fee-2')
    await userEvent.click(screen.getByRole('radio', { name: 'How it reads' }))
    expect((await screen.findByTestId('letter-missing')).textContent).toBe('Still missing: {client_address}. The PDF can’t be made until each is filled in, on their record or here.')
    const page = screen.getByTestId('letter-page')
    expect(within(page).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Proposal for Alder Ltd', 'Services and fees'])
    expect(within(page).getAllByRole('row').map((r) => r.textContent)).toEqual(['ServiceFee, plus VAT', 'Year-end accountsAccounts and the filing of them.£900.00 a year', 'Payroll£45.00 a month', 'Together£45.00 a month£900.00 a year'])
    expect(page.textContent).toContain('1.One•Two')
    expect(page.textContent).toContain('SignedNameDateFor Alder Ltd')
    const asked = callsTo(bridge, 'letters.preview')
    expect(asked).toEqual([{ kind: 'proposal', clientId: 1, values: { ...values(), lines: [...values().lines, { service: 'payroll', label: 'Payroll', about: '', frequency: 'monthly', feePence: 4_500 }] } }])
    expect(callsTo(bridge, 'letters.save')).toEqual([])
  })

  it('shows a refusal at the box it names, also from how it reads', async () => {
    writing('proposal', null, { 'letters.preview': () => ok({ title: 'T', body: 'B', missing: [] }), 'letters.save': () => refuse('invalid', 'Give it a title.', 'title') })
    await userEvent.click(await screen.findByRole('radio', { name: 'How it reads' }))
    await screen.findByTestId('letter-page')
    expect(screen.queryByTestId('letter-missing')).toBeNull()
    await save()
    expect(await screen.findByText('Give it a title.')).toBeTruthy()
    expect(closed).toBe(0)
    await userEvent.type(screen.getByTestId('letter-title'), 'x')
    expect(screen.queryByText('Give it a title.')).toBeNull()
  })

  it('says when it couldn’t be read, and stores nothing; what is typed stays when it can’t be read again', async () => {
    const bridge = writing('proposal', 21, { 'letters.get': () => refuse('not_found', 'It has been removed.') })
    expect(await screen.findByText('It couldn’t be loaded')).toBeTruthy()
    await save()
    expect(callsTo(bridge, 'letters.save')).toEqual([])
    cleanup()
    let read = 0
    lettersBridge({ 'letters.get': () => ((read += 1) === 1 ? ok(letter()) : refuse('internal', 'No.')), 'letters.settings': () => ok(settings()) }, 'staff')
    const { client } = renderWithApp(<WriteLetterDialog party={ALDER} kind="proposal" id={21} onClose={() => closed++} />)
    await userEvent.type(await screen.findByTestId('letter-title'), '!')
    await client.refetchQueries({ queryKey: ['letters.get'] })
    await waitFor(() => expect(client.getQueryState(['letters.get', { id: 21 }])?.status).toBe('error'))
    expect(screen.getByTestId<HTMLInputElement>('letter-title').value).toBe('Proposal for {client_name}!')
  })

  it('starts afresh each time it is opened, and shows nothing of the last start meanwhile', async () => {
    const waiting: Array<(answer: unknown) => void> = []
    let read = 0
    lettersBridge({ 'letters.start': () => ((read += 1) === 1 ? ok(values()) : new Promise((done) => waiting.push(done))), 'letters.settings': () => ok(settings()) }, 'staff')
    const { client } = renderWithApp(<Reopened dialog={(close) => <WriteLetterDialog party={ALDER} kind="proposal" id={null} onClose={close} />} />)
    client.setDefaultOptions({ queries: { retry: false, staleTime: 15_000 } })
    await screen.findByTestId('letter-title')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open again' }))
    await waitFor(() => expect(waiting).toHaveLength(1))
    expect(screen.queryByTestId('letter-title')).toBeNull()
    waiting[0](ok(values({ title: 'A new title' })))
    expect((await screen.findByTestId<HTMLInputElement>('letter-title')).value).toBe('A new title')
  })
})
