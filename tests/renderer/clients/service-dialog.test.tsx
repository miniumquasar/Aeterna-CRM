// @vitest-environment jsdom
/**
 * The service dialog, pinned as it is before it moves onto its hook and
 * presenter (06_Plan §3H, P3.128a): adding a service (the check that one is
 * chosen, the frequency a kind starts with, what a fee comes to over a year,
 * what Add service sends and says), changing one on file (its values, what
 * Save service sends and says, a kind chosen leaving Charged as it was, a key
 * the catalogue doesn't know offered under its own name), a fee that can't be
 * read, a refusal on its box or above the buttons, and Remove service after
 * the ask. A fake main process and made-up data only; nothing reaches the
 * network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientService, SaveServiceInput } from '@shared/contracts/clients'
import { serviceLabel } from '@shared/domain/clients'
import { parsePounds } from '@shared/domain/money'
import { toast } from '@renderer/components/ui'
import { ServiceDialog } from '@renderer/screens/clients/dialogs/ServiceDialog'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from './kit'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

/** A made-up service on file: the client's annual accounts. */
const ACCOUNTS: ClientService = {
  id: 9,
  clientId: 1,
  service: 'accounts',
  label: 'Annual accounts',
  frequency: 'annual',
  feePence: 150_000,
  annualPence: 150_000,
  startsOn: '2025-04-01',
  endsOn: null,
  active: true,
  notes: 'Year to 31 March'
}

/** What the main process answers once a service is saved: the service as sent, named by its kind. */
const saved = (req: unknown): unknown => {
  const { id, values } = req as SaveServiceInput
  const service = values.service ?? ACCOUNTS.service
  return ok({ ...ACCOUNTS, id: id ?? 12, ...values, service, label: serviceLabel(service), annualPence: null })
}

function open(service: ClientService | null, table: Record<string, Answer> = {}): { bridge: ReturnType<typeof installBridge>; onClose: ReturnType<typeof vi.fn> } {
  const bridge = installBridge({ 'clients.saveService': saved, 'clients.removeService': () => ok(undefined), ...table })
  const onClose = vi.fn()
  renderWithApp(<ServiceDialog clientId={1} service={service} onClose={onClose} />)
  return { bridge, onClose }
}

const escaped = (text: string): string => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')

/** A box by its label, which may say "(optional)" after it. */
const box = (label: string): HTMLInputElement => screen.getByLabelText(new RegExp('^' + escaped(label) + '\\s*(\\(optional\\))?$')) as HTMLInputElement

const serviceBox = (): HTMLSelectElement => screen.getByRole('combobox', { name: 'Service' }) as HTMLSelectElement
const chargedBox = (): HTMLSelectElement => screen.getByRole('combobox', { name: 'Charged' }) as HTMLSelectElement

describe('adding a service', () => {
  it('says Add a service, with Add service and no Remove service, starting with nothing chosen and charged yearly', async () => {
    open(null)
    expect(await screen.findByRole('dialog', { name: 'Add a service' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add service' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove service' })).toBeNull()
    expect(serviceBox().value).toBe('')
    expect(screen.getByRole('option', { name: 'Choose a service…' })).toBeTruthy()
    expect(chargedBox().value).toBe('annual')
    expect(screen.getByRole('textbox', { name: 'Fee, a year' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Running' }).getAttribute('aria-checked')).toBe('true')
  })

  it('stops Add service until a service is chosen, and sends nothing', async () => {
    const user = userEvent.setup()
    const { bridge, onClose } = open(null)
    await user.click(await screen.findByRole('button', { name: 'Add service' }))
    expect(await screen.findByText('Choose the service.')).toBeTruthy()
    expect(callsTo(bridge, 'clients.saveService')).toEqual([])
    expect(onClose).not.toHaveBeenCalled()

    await user.selectOptions(serviceBox(), 'vat')
    expect(screen.queryByText('Choose the service.')).toBeNull()
  })

  it('starts a kind at its own frequency, shows what a monthly fee comes to over a year, and sends what Add service adds', async () => {
    const user = userEvent.setup()
    const success = vi.spyOn(toast, 'success')
    const { bridge, onClose } = open(null)
    await screen.findByRole('dialog', { name: 'Add a service' })

    await user.selectOptions(serviceBox(), 'vat')
    expect(chargedBox().value).toBe('quarterly')
    await user.selectOptions(serviceBox(), 'payroll')
    expect(chargedBox().value).toBe('monthly')

    await user.type(screen.getByRole('textbox', { name: 'Fee, a month' }), '120')
    expect(await screen.findByText('£1,440.00 over a year')).toBeTruthy()
    fireEvent.change(box('Starts'), { target: { value: '2026-04-06' } })
    await user.type(box('Notes'), '   ')

    await user.click(screen.getByRole('button', { name: 'Add service' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(callsTo(bridge, 'clients.saveService')).toEqual([
      { clientId: 1, values: { service: 'payroll', frequency: 'monthly', feePence: 12_000, startsOn: '2026-04-06', endsOn: null, active: true, notes: null } }
    ])
    expect(success).toHaveBeenCalledWith('Payroll added')
  })

  it('shows no yearly sum for a fee charged yearly or once', async () => {
    const user = userEvent.setup()
    open(null)
    await screen.findByRole('dialog', { name: 'Add a service' })
    await user.selectOptions(serviceBox(), 'accounts')
    await user.type(screen.getByRole('textbox', { name: 'Fee, a year' }), '900')
    expect(screen.queryByText(/over a year$/)).toBeNull()
    await user.selectOptions(chargedBox(), 'one_off')
    expect(screen.getByRole('textbox', { name: 'Fee, once' })).toBeTruthy()
    expect(screen.queryByText(/over a year$/)).toBeNull()
  })

  it('stops Add service while the fee can’t be read, with the money box’s problem, and sends nothing', async () => {
    const user = userEvent.setup()
    const { bridge } = open(null)
    await screen.findByRole('dialog', { name: 'Add a service' })
    await user.selectOptions(serviceBox(), 'bookkeeping')
    await user.type(screen.getByRole('textbox', { name: 'Fee, a month' }), '12.3.4')
    const problem = parsePounds('12.3.4', { label: 'The fee' })
    if (problem.ok) throw new Error('the made-up fee was meant not to read')
    expect(await screen.findByText(problem.error)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Add service' }))
    expect(callsTo(bridge, 'clients.saveService')).toEqual([])
  })
})

describe('changing a service on file', () => {
  it('says Edit with its name and starts from its values, with no yearly sum for a yearly fee', async () => {
    open(ACCOUNTS)
    expect(await screen.findByRole('dialog', { name: 'Edit Annual accounts' })).toBeTruthy()
    expect(serviceBox().value).toBe('accounts')
    expect(chargedBox().value).toBe('annual')
    expect((screen.getByRole('textbox', { name: 'Fee, a year' }) as HTMLInputElement).value).toBe('1,500.00')
    expect(box('Starts').value).toBe('2025-04-01')
    expect(box('Ends').value).toBe('')
    expect(box('Notes').value).toBe('Year to 31 March')
    expect(screen.getByRole('switch', { name: 'Running' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('button', { name: 'Save service' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove service' })).toBeTruthy()
    expect(screen.queryByText(/over a year$/)).toBeNull()
  })

  it('leaves Charged as it was when another kind is chosen, and sends its id with what Save service saves', async () => {
    const user = userEvent.setup()
    const success = vi.spyOn(toast, 'success')
    const { bridge, onClose } = open(ACCOUNTS)
    await screen.findByRole('dialog', { name: 'Edit Annual accounts' })

    await user.selectOptions(serviceBox(), 'vat')
    expect(chargedBox().value).toBe('annual')
    await user.click(screen.getByRole('switch', { name: 'Running' }))
    expect(screen.getByRole('switch', { name: 'Running' }).getAttribute('aria-checked')).toBe('false')

    await user.click(screen.getByRole('button', { name: 'Save service' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(callsTo(bridge, 'clients.saveService')).toEqual([
      { clientId: 1, id: 9, values: { service: 'vat', frequency: 'annual', feePence: 150_000, startsOn: '2025-04-01', endsOn: null, active: false, notes: 'Year to 31 March' } }
    ])
    expect(success).toHaveBeenCalledWith('VAT returns saved')
  })

  it('offers a service whose key the catalogue doesn’t know under its own name', async () => {
    const OLD: ClientService = { ...ACCOUNTS, id: 10, service: 'old_payroll_bureau', label: 'Old payroll bureau', frequency: 'monthly', feePence: null, annualPence: null }
    open(OLD)
    expect(await screen.findByRole('dialog', { name: 'Edit Old payroll bureau' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Old payroll bureau' })).toBeTruthy()
    expect(serviceBox().value).toBe('old_payroll_bureau')
    expect(screen.getByRole('textbox', { name: 'Fee, a month' })).toBeTruthy()
  })

  it('shows a refusal that names a field on its box, and one that names none above the buttons, and stays open', async () => {
    const user = userEvent.setup()
    let answer: unknown = refuse('invalid', 'The service can’t end before it starts.', 'endsOn')
    const { onClose } = open(ACCOUNTS, { 'clients.saveService': () => answer })
    await screen.findByRole('dialog', { name: 'Edit Annual accounts' })

    await user.click(screen.getByRole('button', { name: 'Save service' }))
    expect(await screen.findByText('The service can’t end before it starts.')).toBeTruthy()
    expect(box('Ends').getAttribute('aria-invalid')).toBe('true')
    expect(screen.queryByRole('alert')).toBeNull()

    answer = refuse('unavailable', 'The data folder can’t be written to just now.')
    await user.click(screen.getByRole('button', { name: 'Save service' }))
    expect((await screen.findByRole('alert')).textContent).toContain('The data folder can’t be written to just now.')
    expect(screen.queryByText('The service can’t end before it starts.')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('removing a service', () => {
  it('asks first, sends nothing when the ask is cancelled, and otherwise removes it, says so and closes', async () => {
    const user = userEvent.setup()
    const success = vi.spyOn(toast, 'success')
    const { bridge, onClose } = open(ACCOUNTS)
    await screen.findByRole('dialog', { name: 'Edit Annual accounts' })

    await user.click(screen.getByRole('button', { name: 'Remove service' }))
    let ask = await screen.findByRole('alertdialog', { name: 'Remove Annual accounts?' })
    expect(ask.textContent).toContain('It goes from this client’s services, and deadlines made from it stop being added. To keep a record that it ran, switch it off instead.')
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'clients.removeService')).toEqual([])
    expect(onClose).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Remove service' }))
    ask = await screen.findByRole('alertdialog', { name: 'Remove Annual accounts?' })
    await user.click(within(ask).getByRole('button', { name: 'Remove service' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(callsTo(bridge, 'clients.removeService')).toEqual([{ id: 9 }])
    expect(success).toHaveBeenCalledWith('Annual accounts removed')
  })
})
