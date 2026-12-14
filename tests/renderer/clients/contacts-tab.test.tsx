// @vitest-environment jsdom
/**
 * The client file's Contacts, with a fake main process (P3.158a, §3H): the
 * contacts asked for the client while Loading shows, a refused read drawn
 * as a problem with Try again, a client with none drawn as an empty state
 * whose Add a contact opens the dialog, and the people at the client drawn
 * in a table (the primary contact's badge and job title, each role, the
 * email and phone numbers or None held, and the Companies House identity:
 * a director's status, Not needed for a plain contact, and a contact with a
 * personal code on record shown whatever their role, with the code, its
 * note and its copy button), a row opening that contact's dialog. It pins
 * the tab as it was before P3.158b moved it onto useContactsTab() and
 * ContactsTabView. Made-up data only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientContact } from '@shared/contracts/clients'
import ContactsTab from '@renderer/screens/clients/tabs/ContactsTab'
import { callsTo, installBridge, ok, refuse, renderWithApp } from './kit'

const NOTE = 'Personal codes are usually eleven characters.'

function contact(over: Partial<ClientContact> = {}): ClientContact {
  return {
    id: 7,
    clientId: 1,
    name: 'Ann Alder',
    role: 'director',
    position: 'Finance director',
    email: 'ann@alder.example',
    phone: '0113 496 0000',
    mobile: '07700 900456',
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

/** A director who is the primary contact, a bookkeeper with nothing held, and a plain contact with a personal code on record. */
const PEOPLE: ClientContact[] = [
  contact(),
  contact({ id: 8, name: 'Bob Birch', role: 'bookkeeper', position: null, email: null, phone: null, mobile: null, isPrimary: false, idvStatus: 'unknown', dateOfBirth: null }),
  contact({
    id: 9,
    name: 'Cal Cole',
    role: 'contact',
    position: null,
    email: null,
    phone: null,
    mobile: '07700 900123',
    isPrimary: false,
    chPersonalCode: 'A1B2C3D4E5F6',
    idvStatus: 'code_held',
    dateOfBirth: null,
    referenceNotes: { chPersonalCode: { verdict: 'unusual', note: NOTE } }
  })
]

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the Contacts tab', () => {
  it('asks for the client’s contacts while Loading shows', async () => {
    const bridge = installBridge({ 'clients.contacts': () => ok([]) })
    renderWithApp(<ContactsTab clientId={1} />)
    expect(screen.getByText('Loading the contacts…')).toBeTruthy()
    expect(await screen.findByText('No contacts yet')).toBeTruthy()
    expect(screen.queryByText('Loading the contacts…')).toBeNull()
    expect(callsTo(bridge, 'clients.contacts')).toEqual([{ clientId: 1 }])
  })

  it('draws a refused read as a problem, and Try again asks again', async () => {
    let asked = 0
    const bridge = installBridge({ 'clients.contacts': () => (++asked === 1 ? refuse('unavailable', 'The practice database is busy.') : ok([])) })
    const user = userEvent.setup()
    renderWithApp(<ContactsTab clientId={1} />)
    expect(await screen.findByText('The contacts couldn’t be loaded')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No contacts yet')).toBeTruthy()
    expect(screen.queryByText('The contacts couldn’t be loaded')).toBeNull()
    expect(callsTo(bridge, 'clients.contacts')).toEqual([{ clientId: 1 }, { clientId: 1 }])
  })

  it('draws a client with no contacts as an empty state, whose Add a contact opens the dialog to add one', async () => {
    installBridge({ 'clients.contacts': () => ok([]) })
    const user = userEvent.setup()
    renderWithApp(<ContactsTab clientId={1} />)
    expect(await screen.findByText('No contacts yet')).toBeTruthy()
    expect(
      screen.getByText('Add the directors, the people with significant control, and whoever you speak to about the payroll or the books. The first one added is the primary contact.')
    ).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Add a contact' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add a contact' })
    expect((within(dialog).getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('No contacts yet')).toBeTruthy()
  })

  it('draws the people at the client, with their roles, how to reach them and their Companies House identity', async () => {
    installBridge({ 'clients.contacts': () => ok(PEOPLE) })
    renderWithApp(<ContactsTab clientId={1} />)
    expect(await screen.findByText('3 people at this client')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add a contact' })).toBeTruthy()
    expect(screen.getByRole('table', { name: 'Contacts' })).toBeTruthy()
    expect(screen.queryByText('No contacts yet')).toBeNull()

    // The primary contact: a director, with the badge, the job title, both numbers and the identity verified.
    const ann = within(screen.getByRole('row', { name: 'Open Ann Alder' }))
    expect(ann.getByText('Ann Alder')).toBeTruthy()
    expect(ann.getByText('Primary')).toBeTruthy()
    expect(ann.getByText('Finance director')).toBeTruthy()
    expect(ann.getByText('Director')).toBeTruthy()
    expect(ann.getByText('ann@alder.example')).toBeTruthy()
    expect(ann.getByText('0113 496 0000 · 07700 900456')).toBeTruthy()
    expect(ann.getByText('Identity verified')).toBeTruthy()
    expect(ann.queryByRole('button', { name: 'Copy the personal code' })).toBeNull()

    // A bookkeeper with nothing held: None held, and no identity needed whatever its status says.
    const bob = within(screen.getByRole('row', { name: 'Open Bob Birch' }))
    expect(bob.getByText('Bookkeeper')).toBeTruthy()
    expect(bob.getByText('None held')).toBeTruthy()
    expect(bob.getByText('Not needed')).toBeTruthy()
    expect(bob.queryByText('Not known')).toBeNull()
    expect(bob.queryByText('Primary')).toBeNull()

    // A plain contact with a personal code on record: the identity is shown, with the code, its note and its copy button.
    const cal = within(screen.getByRole('row', { name: 'Open Cal Cole' }))
    expect(cal.getByText('Contact')).toBeTruthy()
    expect(cal.getByText('07700 900123')).toBeTruthy()
    expect(cal.queryByText('None held')).toBeNull()
    expect(cal.getByText('Personal code held')).toBeTruthy()
    expect(cal.getByText('A1B2C3D4E5F6')).toBeTruthy()
    expect(cal.getByRole('img', { name: `Looks unusual: ${NOTE}` })).toBeTruthy()
    expect(cal.getByRole('button', { name: 'Copy the personal code' })).toBeTruthy()
    expect(cal.queryByText('Not needed')).toBeNull()
  })

  it('opens a row into that contact’s dialog, and Cancel closes it again', async () => {
    installBridge({ 'clients.contacts': () => ok(PEOPLE) })
    const user = userEvent.setup()
    renderWithApp(<ContactsTab clientId={1} />)
    await user.click(await screen.findByRole('row', { name: 'Open Ann Alder' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit Ann Alder' })
    expect((within(dialog).getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Ann Alder')
    expect(within(dialog).getByRole('button', { name: 'Save contact' })).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('3 people at this client')).toBeTruthy()
  })
})
