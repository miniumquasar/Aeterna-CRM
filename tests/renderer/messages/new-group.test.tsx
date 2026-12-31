// @vitest-environment jsdom
/** Starting a group reminder (block 11E, 08 §7.5): who it is for and what it says, then who gets it and who doesn't, and Send. Everyone is made up. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GroupPreview } from '@shared/contracts/group-messages'
import { NewGroupDialog } from '@renderer/screens/messages/NewGroupDialog'
import { toast } from '@renderer/stores/toast'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from './kit'

const client = (id: number, name: string) => ({ id, code: `CL000${id}`, name, noLonger: null })
const PREVIEW: GroupPreview = {
  clients: [
    { client: client(1, 'Alder Ltd'), to: 'office@alder.example', leftOutFor: null, sharedWith: 1 },
    { client: client(2, 'Birch Ltd'), to: 'office@alder.example', leftOutFor: null, sharedWith: 1 },
    { client: client(3, 'Cedar Ltd'), to: null, leftOutFor: 'no_address' },
    { client: client(4, 'Dogwood Ltd'), to: 'd@d.example', leftOutFor: 'not_filled', blanks: ['{vat_number}'] }
  ],
  ready: 2, key: 'made-up-key', from: 'Alder & Birch LLP <office@practice.example> via SMTP', problem: null
}
const TEMPLATES = [
  { key: 'vat_return_reminder', name: 'VAT return reminder', channel: 'both', subject: 'Your VAT return', body: '{greeting}\n\nPlease send your records.' },
  { key: 'short', name: 'A WhatsApp one', channel: 'whatsapp', subject: '', body: 'Hello' }
]
const told: string[] = []
const started = vi.fn()
const onClose = vi.fn()
beforeEach(() => {
  told.length = 0
  started.mockReset()
  onClose.mockReset()
  for (const tone of ['success', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

function dialogWith(table: Record<string, Answer> = {}): { bridge: FakeBridge; client: QueryClient } {
  const bridge = installBridge({
    'clients.filterOptions': () => ok({ services: [{ key: 'vat', label: 'VAT returns', clients: 4 }], people: [{ id: 2, name: 'Morgan Manager', role: 'manager' }], partners: [], canAssign: true, canImport: true }),
    'clients.list': (req) => ok({ rows: [], total: (req as { service?: string }).service ? 4 : 9, page: 1, pageSize: 1, counts: { current: 9, no_longer: 0, all: 9 } }),
    'templates.list': () => ok(TEMPLATES),
    'groupMessages.preview': () => ok(PREVIEW),
    'templates.merge': (req) => ok({ subject: 'Your VAT return', body: `Dear client ${(req as { clientId: number }).clientId}`, unfilled: [], values: {} }),
    'groupMessages.start': () => ok({ id: 12 }),
    ...table
  })
  return { bridge, client: renderWithApp(<NewGroupDialog seconds={20} started={started} onClose={onClose} />).client }
}
const dialog = (table?: Record<string, Answer>): FakeBridge => dialogWith(table).bridge
/** Writes a message to everyone who has VAT returns, and goes to the second step. */
async function toTheList(): Promise<void> {
  await userEvent.selectOptions(await screen.findByTestId('group-service'), await screen.findByRole('option', { name: 'VAT returns (4)' }))
  await userEvent.selectOptions(screen.getByTestId('group-template'), await screen.findByRole('option', { name: 'VAT return reminder' }))
  await waitFor(() => expect(screen.getByTestId<HTMLInputElement>('group-subject').value).toBe('Your VAT return'))
  await userEvent.click(screen.getByTestId('group-check'))
}
const DRAFT = { filter: { service: 'vat' }, templateKey: 'vat_return_reminder', subject: 'Your VAT return', body: '{greeting}\n\nPlease send your records.' }

describe('a new group reminder', () => {
  it('counts the group as it is chosen, and puts a template in with its fields', async () => {
    const bridge = dialog()
    await waitFor(() => expect(screen.getByTestId('group-size').textContent).toBe('9 clients'))
    expect(screen.queryByRole('option', { name: 'A WhatsApp one' })).toBeNull()
    expect(screen.queryByRole('option', { name: 'Ceased' })).toBeNull()
    await toTheList()
    expect(callsTo(bridge, 'clients.list')).toContainEqual({ view: 'current', pageSize: 1, service: 'vat' })
    await screen.findByTestId('group-send')
    expect(callsTo(bridge, 'groupMessages.preview')).toEqual([DRAFT])
    expect(callsTo(bridge, 'groupMessages.start')).toEqual([])
  })

  it('asks for a group, a subject and a message first', async () => {
    const bridge = dialog({ 'clients.list': () => ok({ rows: [], total: 0, page: 1, pageSize: 1, counts: { current: 0, no_longer: 0, all: 0 } }) })
    await waitFor(() => expect(screen.getByTestId('group-size').textContent).toBe('0 clients'))
    await userEvent.click(screen.getByTestId('group-check'))
    for (const words of ['No client is in this group. Choose another.', 'Give the email a subject.', 'Write the message.']) expect(screen.getByText(words)).toBeTruthy()
    expect(callsTo(bridge, 'groupMessages.preview')).toEqual([])
    cleanup()
    dialog({ 'clients.list': () => ok({ rows: [], total: 501, page: 1, pageSize: 1, counts: { current: 501, no_longer: 0, all: 501 } }) })
    await waitFor(() => expect(screen.getByTestId('group-size').textContent).toBe('501 clients'))
    await userEvent.click(screen.getByTestId('group-check'))
    expect(screen.getByText('A group reminder goes to at most 500 clients. Narrow the group.')).toBeTruthy()
  })

  it('shows who gets it and what each gets, who can’t and why, and sends it once to those still ticked', async () => {
    const bridge = dialog()
    await toTheList()
    const gets = within(await screen.findByRole('table', { name: 'Clients who get it' }))
    expect(screen.getByText(/They go one every 20 seconds while the app is open and somebody is signed in: less than a minute in all\./)).toBeTruthy()
    expect(gets.getAllByText('Also the address of 1 other client here')).toHaveLength(2)
    await waitFor(() => expect(screen.getByTestId('group-reading').textContent).toContain('Dear client 1'))
    await userEvent.click(gets.getByText('Birch Ltd'))
    await waitFor(() => expect(screen.getByTestId('group-reading').textContent).toContain('Dear client 2'))
    await userEvent.click(gets.getAllByRole('checkbox')[1])
    expect(screen.getByTestId('group-send').textContent).toBe('Send to 1 client')
    await userEvent.click(screen.getByRole('radio', { name: 'Can’t · 2' }))
    const cant = within(screen.getByRole('table', { name: 'Clients who can’t get it' }))
    expect(cant.getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['Cedar LtdNo email address on their record', 'Dogwood LtdTheir record can’t fill in {vat_number}'])
    await userEvent.click(screen.getByTestId('group-send'))
    await waitFor(() => expect(started).toHaveBeenCalledWith(12))
    expect(callsTo(bridge, 'groupMessages.start')).toEqual([{ ...DRAFT, key: 'made-up-key', leaveOut: [1] }])
    expect(told).toEqual(['The group reminder has started: It goes on while the app is open and somebody is signed in, whatever you do meanwhile.'])
  })

  it('doesn’t take the second click of a double-click for a yes', async () => {
    const bridge = dialog()
    await toTheList()
    const send = await screen.findByTestId<HTMLButtonElement>('group-send')
    await waitFor(() => expect(send.disabled).toBe(false))
    send.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
    expect(callsTo(bridge, 'groupMessages.start')).toEqual([])
  })

  it('reads the list again when something has changed since, and says so', async () => {
    let looked = 0
    const bridge = dialog({
      'groupMessages.preview': () => ok({ ...PREVIEW, key: `key ${(looked += 1)}` }),
      'groupMessages.start': (req) => ((req as { key: string }).key === 'key 1' ? refuse('conflict', 'Something about these clients has changed since you looked.') : ok({ id: 12 }))
    })
    await toTheList()
    await userEvent.click(await screen.findByRole('button', { name: 'Send to 2 clients' }))
    expect(await screen.findByText('Something about these clients has changed since you looked.')).toBeTruthy()
    await waitFor(() => expect(looked).toBe(2))
    await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('group-send').disabled).toBe(false))
    await userEvent.click(screen.getByTestId('group-send'))
    await waitFor(() => expect(started).toHaveBeenCalledTimes(1))
    expect(callsTo(bridge, 'groupMessages.start').map((r) => (r as { key: string }).key)).toEqual(['key 1', 'key 2'])
  })

  it('goes back to the message as it was, works the list out afresh, and sends nothing while email can’t be sent', async () => {
    const bridge = dialog({ 'groupMessages.preview': () => ok({ ...PREVIEW, problem: 'Email isn’t set up yet.' }) })
    await toTheList()
    expect(await screen.findByText('Email isn’t set up yet.')).toBeTruthy()
    expect(screen.getByTestId<HTMLButtonElement>('group-send').disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Back to the message' }))
    expect(screen.getByTestId<HTMLTextAreaElement>('group-body').value).toBe(DRAFT.body)
    await userEvent.click(screen.getByTestId('group-check'))
    await waitFor(() => expect(callsTo(bridge, 'groupMessages.preview')).toHaveLength(2))
  })

  it('works it out afresh even within the time the app keeps an answer for, and starts again from who gets it', async () => {
    let looked = 0
    const { client: queries } = dialogWith({ 'groupMessages.preview': () => ok({ ...PREVIEW, ready: (looked += 1) }), 'groupMessages.start': () => refuse('conflict', 'Email isn’t set up yet.') })
    queries.setDefaultOptions({ queries: { retry: false, staleTime: 15_000 } })
    await toTheList()
    await userEvent.click(await screen.findByRole('button', { name: 'Send to 2 clients' }))
    expect(await screen.findByText('Email isn’t set up yet.')).toBeTruthy()
    await waitFor(() => expect(looked).toBe(2))
    await userEvent.click(screen.getByRole('radio', { name: 'Can’t · 2' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back to the message' }))
    await userEvent.click(screen.getByTestId('group-check'))
    await waitFor(() => expect(looked).toBe(3))
    expect(await screen.findByRole('table', { name: 'Clients who get it' })).toBeTruthy()
    expect(screen.queryByText('Email isn’t set up yet.')).toBeNull()
  })

  it('sends nothing while the list is read again, or once nobody is ticked', async () => {
    const waiting: Array<(answer: unknown) => void> = []
    let looked = 0
    const bridge = dialog({
      'groupMessages.preview': () => ((looked += 1) === 2 ? new Promise((done) => waiting.push(done)) : ok(PREVIEW)),
      'groupMessages.start': () => refuse('conflict', 'Something about these clients has changed since you looked.')
    })
    await toTheList()
    await userEvent.click(await screen.findByRole('button', { name: 'Send to 2 clients' }))
    await waitFor(() => expect(waiting).toHaveLength(1))
    expect(screen.getByTestId<HTMLButtonElement>('group-send').disabled).toBe(true)
    await waitFor(() => expect(callsTo(bridge, 'templates.merge')).toHaveLength(2))
    waiting[0](ok(PREVIEW))
    await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('group-send').disabled).toBe(false))
    const gets = within(screen.getByRole('table', { name: 'Clients who get it' }))
    await userEvent.click(gets.getAllByRole('checkbox')[1])
    await userEvent.click(gets.getAllByRole('checkbox')[2])
    expect([screen.getByTestId('group-send').textContent, screen.getByTestId<HTMLButtonElement>('group-send').disabled]).toEqual(['Send', true])
  })

  it('takes the words about a refusal away while it is tried again', async () => {
    let tries = 0
    dialog({ 'groupMessages.start': () => ((tries += 1) === 1 ? refuse('conflict', 'Email isn’t set up yet.') : new Promise(() => undefined)) })
    await toTheList()
    await userEvent.click(await screen.findByRole('button', { name: 'Send to 2 clients' }))
    expect(await screen.findByText('Email isn’t set up yet.')).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('group-send').disabled).toBe(false))
    await userEvent.click(screen.getByTestId('group-send'))
    await waitFor(() => expect(tries).toBe(2))
    expect(screen.queryByText('Email isn’t set up yet.')).toBeNull()
  })
})

describe('what is wrong with it', () => {
  const count = (total: (req: { service?: string }) => number): Record<string, Answer> => ({ 'clients.list': (req) => ok({ rows: [], total: total(req as { service?: string }), page: 1, pageSize: 1, counts: { current: 0, no_longer: 0, all: 0 } }) })
  const wrong = (): string[] => ['No client is in this group. Choose another.', 'Give the email a subject.', 'Write the message.'].filter((words) => screen.queryByText(words) !== null)

  it('is no longer said once it has been put right, one thing at a time', async () => {
    const bridge = dialog(count((req) => (req.service ? 4 : 0)))
    await waitFor(() => expect(screen.getByTestId('group-size').textContent).toBe('0 clients'))
    await userEvent.click(screen.getByTestId('group-check'))
    expect(wrong()).toHaveLength(3)
    await userEvent.selectOptions(screen.getByTestId('group-service'), await screen.findByRole('option', { name: 'VAT returns (4)' }))
    expect(wrong()).toEqual(['Give the email a subject.', 'Write the message.'])
    await userEvent.type(screen.getByTestId('group-subject'), ' Your records ')
    expect(wrong()).toEqual(['Write the message.'])
    await userEvent.type(screen.getByTestId('group-body'), 'Please send them.')
    expect(wrong()).toEqual([])
    await userEvent.click(screen.getByTestId('group-check'))
    await screen.findByRole('table', { name: 'Clients who get it' })
    expect(callsTo(bridge, 'groupMessages.preview')).toEqual([{ filter: { service: 'vat' }, templateKey: null, subject: 'Your records', body: 'Please send them.' }])
    await userEvent.click(screen.getByRole('button', { name: 'Back to the message' }))
    await userEvent.selectOptions(screen.getByTestId('group-service'), 'Any service')
    await waitFor(() => expect(screen.getByTestId('group-size').textContent).toBe('0 clients'))
    expect(callsTo(bridge, 'clients.list').every((req) => !('service' in (req as object)) || (req as { service: unknown }).service === 'vat')).toBe(true)
  })

  it('isn’t the group when it has just as many clients as one can go to', async () => {
    dialog(count(() => 500))
    await waitFor(() => expect(screen.getByTestId('group-size').textContent).toBe('500 clients'))
    await userEvent.click(screen.getByTestId('group-check'))
    expect(wrong()).toHaveLength(2)
    expect(screen.queryByText(/at most 500 clients/)).toBeNull()
  })
})

describe('a template', () => {
  const pick = (name: string): Promise<void> => screen.findByRole('option', { name }).then((option) => userEvent.selectOptions(screen.getByTestId('group-template'), option))
  const written = (): string => screen.getByTestId<HTMLTextAreaElement>('group-body').value

  it('puts right what was missing, and is taken away without its message', async () => {
    const bridge = dialog()
    await waitFor(() => expect(screen.getByTestId('group-size').textContent).toBe('9 clients'))
    await userEvent.click(screen.getByTestId('group-check'))
    expect(screen.getByText('Write the message.')).toBeTruthy()
    await pick('VAT return reminder')
    await waitFor(() => expect(written()).toBe(DRAFT.body))
    expect([screen.queryByText('Give the email a subject.'), screen.queryByText('Write the message.')]).toEqual([null, null])
    await pick('No template')
    expect([screen.getByTestId<HTMLSelectElement>('group-template').value, written()]).toEqual(['', DRAFT.body])
    await userEvent.click(screen.getByTestId('group-check'))
    await waitFor(() => expect(callsTo(bridge, 'groupMessages.preview')).toEqual([{ ...DRAFT, filter: {}, templateKey: null }]))
  })

  it('takes the place of what has been written only after asking', async () => {
    dialog()
    await userEvent.type(await screen.findByTestId('group-body'), 'My own words')
    await pick('VAT return reminder')
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep my message' }))
    expect([written(), screen.getByTestId<HTMLSelectElement>('group-template').value]).toEqual(['My own words', ''])
    await pick('VAT return reminder')
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Use the template' }))
    await waitFor(() => expect(written()).toBe(DRAFT.body))
  })

  it('needn’t be used: a field goes in where the cursor is', async () => {
    dialog()
    const body = await screen.findByTestId<HTMLTextAreaElement>('group-body')
    await userEvent.type(body, 'Dear , hello')
    body.setSelectionRange(5, 5)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Insert a field' }), 'client_name')
    expect(written()).toBe('Dear {client_name}, hello')
  })
})
