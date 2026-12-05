// @vitest-environment jsdom
/**
 * Adding or changing one of the people at a client, with a fake main
 * process (P3.119a, §3H): a new contact's name asked for and an email or
 * phone number that can't be right stopped with the sentences the shared
 * rules give before anything is sent, a change clearing its field's
 * sentence, the fields typed sent trimmed with an empty one as null, the
 * personal code and identity verification asked for a director and for a
 * contact with a code on record but not for a plain contact, a contact
 * opened sending its id, main's refusal put by its field or under the
 * fields, and Remove contact asking first. It pins the dialog as it was
 * before P3.119b moved it onto useContactDialog() and ContactDialogView.
 * Made-up data only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientContact } from '@shared/contracts/clients'
import { emailProblem, phoneProblem } from '@shared/domain/clients'
import { ContactDialog } from '@renderer/screens/clients/dialogs/ContactDialog'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp } from './kit'

const NAME_SENTENCE = 'Enter the contact’s name.'

function contact(over: Partial<ClientContact> = {}): ClientContact {
  return {
    id: 7,
    clientId: 1,
    name: 'Ann Alder',
    role: 'director',
    position: 'Finance director',
    email: 'ann@alder.example',
    phone: '0113 496 0000',
    mobile: null,
    isPrimary: true,
    chPersonalCode: null,
    idvStatus: 'verified',
    dateOfBirth: '1980-04-01',
    address: { line1: '1 Mill Lane', line2: null, town: 'Leeds', county: null, postcode: 'LS1 4AP', country: null },
    notes: null,
    referenceNotes: {},
    updatedAt: '2026-10-20T10:00:00.000Z',
    ...over
  }
}

function open(opened: ClientContact | null = null): { closed: () => number } {
  let closed = 0
  renderWithApp(
    <>
      <ContactDialog clientId={1} contact={opened} onClose={() => closed++} />
      <Toaster />
    </>
  )
  return { closed: () => closed }
}

const box = (name: string | RegExp): HTMLInputElement => screen.getByRole('textbox', { name }) as HTMLInputElement
const personalCode = (): HTMLInputElement | null => screen.queryByRole('textbox', { name: /^Companies House personal code/ }) as HTMLInputElement | null

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('adding a contact', () => {
  it('checks the name, email and phone numbers, then sends the fields typed with the client', async () => {
    const bridge = installBridge({ 'clients.saveContact': (req) => ok(contact({ name: (req as { values: { name: string } }).values.name })) })
    const user = userEvent.setup()
    const dialog = open()
    expect(screen.getByRole('dialog', { name: 'Add a contact' })).toBeTruthy()
    // A plain contact is not asked for a personal code.
    expect(personalCode()).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Identity verification' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Add contact' }))
    expect(await screen.findByText(NAME_SENTENCE)).toBeTruthy()
    expect(callsTo(bridge, 'clients.saveContact')).toEqual([])

    await user.type(box('Name'), ' Ann Alder ')
    expect(screen.queryByText(NAME_SENTENCE)).toBeNull()
    await user.type(box(/^Email/), 'ann@')
    await user.type(box(/^Mobile/), 'abc')
    await user.click(screen.getByRole('button', { name: 'Add contact' }))
    expect(await screen.findByText(emailProblem('ann@')!)).toBeTruthy()
    expect(screen.getByText(phoneProblem('abc')!)).toBeTruthy()
    expect(callsTo(bridge, 'clients.saveContact')).toEqual([])

    await user.clear(box(/^Email/))
    await user.type(box(/^Email/), 'ann@alder.example')
    expect(screen.queryByText(emailProblem('ann@')!)).toBeNull()
    await user.clear(box(/^Mobile/))
    await user.type(box(/^Mobile/), '07700 900123')
    expect(screen.queryByText(phoneProblem('abc')!)).toBeNull()

    // A director is asked for the personal code and identity verification.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Role' }), 'director')
    expect(personalCode()).toBeTruthy()
    await user.type(personalCode()!, 'AB12CD34EF5')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Identity verification' }), 'code_held')
    await user.type(box(/^Job title/), 'Finance director ')
    await user.click(screen.getByRole('checkbox', { name: 'The primary contact' }))
    await user.click(screen.getByRole('button', { name: 'Add contact' }))

    await waitFor(() => expect(dialog.closed()).toBe(1))
    expect(callsTo(bridge, 'clients.saveContact')).toEqual([
      {
        clientId: 1,
        values: {
          name: 'Ann Alder',
          role: 'director',
          position: 'Finance director',
          email: 'ann@alder.example',
          phone: null,
          mobile: '07700 900123',
          isPrimary: true,
          chPersonalCode: 'AB12CD34EF5',
          idvStatus: 'code_held',
          dateOfBirth: null,
          address: { line1: null, town: null, postcode: null },
          notes: null
        }
      }
    ])
    expect(await screen.findByText('Ann Alder added')).toBeTruthy()
  })

  it('asks for the personal code of a contact with one on record, whatever their role', () => {
    installBridge({})
    open(contact({ role: 'contact', chPersonalCode: 'AB12CD34EF5', idvStatus: 'code_held' }))
    expect(personalCode()?.value).toBe('AB12CD34EF5')
    expect((screen.getByRole('combobox', { name: 'Identity verification' }) as HTMLSelectElement).value).toBe('code_held')
  })

  it('does not ask a plain contact opened with no code for one', () => {
    installBridge({})
    open(contact({ role: 'bookkeeper' }))
    expect(personalCode()).toBeNull()
  })
})

describe('a contact opened', () => {
  it('sends its id with everything on the form, then says it was saved', async () => {
    const bridge = installBridge({ 'clients.saveContact': () => ok(contact({ notes: 'Prefers email' })) })
    const user = userEvent.setup()
    const dialog = open(contact())
    expect(screen.getByRole('dialog', { name: 'Edit Ann Alder' })).toBeTruthy()
    expect(box('Name').value).toBe('Ann Alder')
    expect((screen.getByLabelText(/^Date of birth/) as HTMLInputElement).value).toBe('1980-04-01')
    await user.type(box(/^Notes/), 'Prefers email')
    await user.click(screen.getByRole('button', { name: 'Save contact' }))

    await waitFor(() => expect(dialog.closed()).toBe(1))
    expect(callsTo(bridge, 'clients.saveContact')).toEqual([
      {
        clientId: 1,
        id: 7,
        values: {
          name: 'Ann Alder',
          role: 'director',
          position: 'Finance director',
          email: 'ann@alder.example',
          phone: '0113 496 0000',
          mobile: null,
          isPrimary: true,
          chPersonalCode: null,
          idvStatus: 'verified',
          dateOfBirth: '1980-04-01',
          address: { line1: '1 Mill Lane', town: 'Leeds', postcode: 'LS1 4AP' },
          notes: 'Prefers email'
        }
      }
    ])
    expect(await screen.findByText('Ann Alder saved')).toBeTruthy()
  })

  it('puts main’s refusal by its field, cleared by a change, or under the fields', async () => {
    const answers = [refuse('invalid', 'Give an email address the practice can write to.', 'email'), refuse('conflict', 'The client was changed on another computer. Close this and open it again.')]
    let n = 0
    installBridge({ 'clients.saveContact': () => answers[n++] })
    const user = userEvent.setup()
    const dialog = open(contact())
    await user.click(screen.getByRole('button', { name: 'Save contact' }))
    expect(await screen.findByText('Give an email address the practice can write to.')).toBeTruthy()
    expect(box(/^Email/).getAttribute('aria-invalid')).toBe('true')
    await user.type(box(/^Email/), 'x')
    expect(screen.queryByText('Give an email address the practice can write to.')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Save contact' }))
    expect(await screen.findByText('The client was changed on another computer. Close this and open it again.')).toBeTruthy()
    expect(dialog.closed()).toBe(0)
  })

  it('asks before Remove contact, then removes them and says so', async () => {
    const bridge = installBridge({ 'clients.removeContact': () => ok(undefined) })
    const user = userEvent.setup()
    const dialog = open(contact())
    await user.click(screen.getByRole('button', { name: 'Remove contact' }))
    const ask = await screen.findByRole('alertdialog', { name: 'Remove Ann Alder?' })
    expect(within(ask).getByText('Ann Alder is removed from this client’s contacts. Their past emails and notes stay where they are.')).toBeTruthy()
    expect(callsTo(bridge, 'clients.removeContact')).toEqual([])
    await user.click(within(ask).getByRole('button', { name: 'Remove contact' }))

    await waitFor(() => expect(dialog.closed()).toBe(1))
    expect(callsTo(bridge, 'clients.removeContact')).toEqual([{ id: 7 }])
    expect(await screen.findByText('Ann Alder removed')).toBeTruthy()
  })

  it('removes nothing when the ask is cancelled', async () => {
    const bridge = installBridge({ 'clients.removeContact': () => ok(undefined) })
    const user = userEvent.setup()
    const dialog = open(contact())
    await user.click(screen.getByRole('button', { name: 'Remove contact' }))
    const ask = await screen.findByRole('alertdialog', { name: 'Remove Ann Alder?' })
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'clients.removeContact')).toEqual([])
    expect(dialog.closed()).toBe(0)
  })
})
