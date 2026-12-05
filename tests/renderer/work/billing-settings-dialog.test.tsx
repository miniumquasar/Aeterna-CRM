// @vitest-environment jsdom
/**
 * Billing's numbering and defaults, with a fake main process (P3.122a,
 * §3H): the small dialog while the settings are read, and its problem with
 * Try again; the form starting from the settings read, with what the next
 * invoice and credit note will be called and the highest numbers used; a
 * prefix, a next number or days to pay that can't be used stopped with its
 * sentence before anything is sent, a change clearing its field's sentence;
 * the values typed sent with the prefixes trimmed, then the toast naming the
 * next invoice; and main's refusal put by its field or under the fields. It
 * pins the dialog as it was before P3.122b moved it onto
 * useBillingSettingsDialog() and BillingSettingsDialogView. Made-up data only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BillingSettings } from '@shared/contracts/work'
import { prefixProblem } from '@shared/domain/work'
import { BillingSettingsDialog } from '@renderer/screens/work/BillingSettingsDialog'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const settings: BillingSettings = {
  invoicePrefix: 'INV-',
  nextInvoiceNumber: 1235,
  creditNotePrefix: 'CN-',
  nextCreditNoteNumber: 1,
  defaultDueDays: 30,
  defaultVatRate: 'standard',
  highestInvoiceNumber: 1234,
  highestCreditNoteNumber: 0,
  nextInvoicePreview: 'INV-1235',
  nextCreditNotePreview: 'CN-0001',
  canChange: true
}

/** A promise the test settles when it chooses. */
function deferred(): { promise: Promise<unknown>; resolve: (v: unknown) => void } {
  let resolve: (v: unknown) => void = () => undefined
  const promise = new Promise<unknown>((r) => (resolve = r))
  return { promise, resolve }
}

function open(): { closed: () => number } {
  let closed = 0
  renderWithApp(
    <>
      <BillingSettingsDialog onClose={() => closed++} />
      <Toaster />
    </>
  )
  return { closed: () => closed }
}

const box = (name: string): HTMLInputElement => screen.getByRole('textbox', { name }) as HTMLInputElement
const vatRate = (): HTMLSelectElement => screen.getByRole('combobox', { name: 'Usual VAT rate' }) as HTMLSelectElement

async function retype(user: ReturnType<typeof userEvent.setup>, name: string, text: string): Promise<void> {
  await user.clear(box(name))
  if (text) await user.type(box(name), text)
}

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('opening the billing settings', () => {
  it('says it is reading them until they come, then starts the form from them', async () => {
    const reply = deferred()
    installBridge({ 'billing.settings': () => reply.promise })
    open()
    expect(screen.getByRole('dialog', { name: 'Invoice numbering' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Reading the settings…')
    expect(screen.queryByRole('textbox')).toBeNull()

    reply.resolve(ok(settings))
    expect(((await screen.findByRole('textbox', { name: 'Invoice prefix' })) as HTMLInputElement).value).toBe('INV-')
    expect(screen.getByRole('dialog', { name: 'Invoice numbering' })).toBeTruthy()
    expect(screen.getByText('Numbers are given when an invoice is issued, and never reused.')).toBeTruthy()
    expect(box('Next invoice number').value).toBe('1235')
    expect(box('Credit note prefix').value).toBe('CN-')
    expect(box('Next credit note number').value).toBe('1')
    expect(box('Days to pay').value).toBe('30')
    expect(vatRate().value).toBe('standard')
    expect(screen.getByText('The next invoice will be INV-1235')).toBeTruthy()
    expect(screen.getByText('Highest used so far: 1,234')).toBeTruthy()
    expect(screen.getByText('The next credit note will be CN-0001')).toBeTruthy()
    expect(screen.getByText('None issued yet')).toBeTruthy()
    expect(screen.getByText('From the invoice date to the due date, unless a due date is given.')).toBeTruthy()
    expect(screen.getByText('For new lines; each line can be changed.')).toBeTruthy()
  })

  it('says when they couldn’t be read, and reads them again on Try again', async () => {
    const answers = [refuse('unavailable', 'The practice’s data can’t be reached just now.'), ok(settings)]
    let n = 0
    const bridge = installBridge({ 'billing.settings': () => answers[n++] })
    const user = userEvent.setup()
    open()
    expect(await screen.findByText('The settings couldn’t be read')).toBeTruthy()
    expect(screen.getByText('The practice’s data can’t be reached just now.')).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(((await screen.findByRole('textbox', { name: 'Invoice prefix' })) as HTMLInputElement).value).toBe('INV-')
    expect(callsTo(bridge, 'billing.settings')).toHaveLength(2)
  })
})

describe('the dialog’s own checks', () => {
  it('stops what can’t be saved with its sentence before anything is sent, and a change clears it', async () => {
    const bridge = installBridge({ 'billing.settings': () => ok(settings), 'billing.saveSettings': () => ok(settings) })
    const user = userEvent.setup()
    const dialog = open()
    await screen.findByRole('textbox', { name: 'Invoice prefix' })

    await retype(user, 'Invoice prefix', '')
    expect(screen.getByText('Like INV-')).toBeTruthy()
    await retype(user, 'Next invoice number', '1234')
    await retype(user, 'Credit note prefix', 'CN 1')
    expect(screen.getByText('Like CN-')).toBeTruthy()
    await retype(user, 'Next credit note number', '1.5')
    await retype(user, 'Days to pay', '366')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText(prefixProblem('')!)).toBeTruthy()
    expect(box('Invoice prefix').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('It must be above 1,234, the highest already used.')).toBeTruthy()
    expect(screen.getByText(prefixProblem('CN 1')!)).toBeTruthy()
    expect(screen.getByText('Enter a whole number from 1.')).toBeTruthy()
    expect(screen.getByText('Enter the days to pay, from 0 to 365.')).toBeTruthy()
    expect(callsTo(bridge, 'billing.saveSettings')).toEqual([])
    expect(dialog.closed()).toBe(0)

    // A change clears its own field's sentence and leaves the others.
    await user.type(box('Invoice prefix'), 'AB-')
    expect(screen.queryByText(prefixProblem('')!)).toBeNull()
    expect(screen.getByText('The next invoice will be AB-1234')).toBeTruthy()
    expect(screen.getByText('It must be above 1,234, the highest already used.')).toBeTruthy()
    await user.type(box('Days to pay'), '{backspace}')
    expect(screen.queryByText('Enter the days to pay, from 0 to 365.')).toBeNull()
    expect(screen.getByText('Enter a whole number from 1.')).toBeTruthy()
  })
})

describe('saving', () => {
  it('sends the values typed with the prefixes trimmed, then says what the next invoice will be and closes', async () => {
    const bridge = installBridge({ 'billing.settings': () => ok(settings), 'billing.saveSettings': () => ok({ ...settings, invoicePrefix: 'AB/', nextInvoiceNumber: 2000, nextInvoicePreview: 'AB/2000' }) })
    const user = userEvent.setup()
    const dialog = open()
    await screen.findByRole('textbox', { name: 'Invoice prefix' })

    await retype(user, 'Invoice prefix', ' AB/ ')
    await retype(user, 'Next invoice number', '2000')
    expect(screen.getByText('The next invoice will be AB/2000')).toBeTruthy()
    await retype(user, 'Credit note prefix', 'CR-')
    await retype(user, 'Next credit note number', '5')
    expect(screen.getByText('The next credit note will be CR-0005')).toBeTruthy()
    await retype(user, 'Days to pay', '14')
    await user.selectOptions(vatRate(), 'zero')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(dialog.closed()).toBe(1))
    expect(callsTo(bridge, 'billing.saveSettings')).toEqual([
      { invoicePrefix: 'AB/', nextInvoiceNumber: 2000, creditNotePrefix: 'CR-', nextCreditNoteNumber: 5, defaultDueDays: 14, defaultVatRate: 'zero' }
    ])
    expect(await screen.findByText('Billing settings saved')).toBeTruthy()
    expect(screen.getByText('The next invoice will be AB/2000.')).toBeTruthy()
  })

  it('puts main’s refusal by its field, cleared by a change, or under the fields', async () => {
    const answers = [
      refuse('invalid', 'The next invoice number must be above 1,240, the highest already used or set aside: a number is never reused.', 'nextInvoiceNumber'),
      refuse('conflict', 'The settings were changed on another computer. Close this and open it again.')
    ]
    let n = 0
    const bridge = installBridge({ 'billing.settings': () => ok(settings), 'billing.saveSettings': () => answers[n++] })
    const user = userEvent.setup()
    const dialog = open()
    await screen.findByRole('textbox', { name: 'Invoice prefix' })

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('The next invoice number must be above 1,240, the highest already used or set aside: a number is never reused.')).toBeTruthy()
    expect(box('Next invoice number').getAttribute('aria-invalid')).toBe('true')
    await retype(user, 'Next invoice number', '1241')
    expect(screen.queryByText('The next invoice number must be above 1,240, the highest already used or set aside: a number is never reused.')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('The settings were changed on another computer. Close this and open it again.')).toBeTruthy()
    expect(callsTo(bridge, 'billing.saveSettings')).toEqual([
      { invoicePrefix: 'INV-', nextInvoiceNumber: 1235, creditNotePrefix: 'CN-', nextCreditNoteNumber: 1, defaultDueDays: 30, defaultVatRate: 'standard' },
      { invoicePrefix: 'INV-', nextInvoiceNumber: 1241, creditNotePrefix: 'CN-', nextCreditNoteNumber: 1, defaultDueDays: 30, defaultVatRate: 'standard' }
    ])
    expect(dialog.closed()).toBe(0)
  })
})
