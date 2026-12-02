// @vitest-environment jsdom
/**
 * Settings → Firm details, pinned as it is before the section moves onto
 * its hooks and presenter (06_Plan §3H, P3.124a): the loading line, the form
 * a partner or manager changes (the saved values, a saved reference's note at
 * once, Save off until something changes, Undo changes, what Save sends and
 * says, the check that stops it, a refusal on its box or as a toast), the
 * details as they stand for everyone else (or that there are none yet),
 * Practice details, and the problem with Try again. A fake main process and
 * a made-up practice only; nothing reaches the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FirmDetails, FirmInput, FirmView } from '@shared/contracts/auth'
import { formatInstant } from '@shared/domain/dates'
import { toast } from '@renderer/components/ui'
import { useRouter } from '@renderer/stores/router'
import FirmSection from '@renderer/screens/settings/FirmSection'
import { callsTo, installBridge, ok, refuse, renderWithApp } from './kit'

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

const SAVED_AT = '2026-11-03T09:00:00.000Z'
const LATER = '2026-11-04T10:30:00.000Z'
const VAT_NOTE = 'Those 9 digits don’t pass the VAT number check. Look for a mistyped digit.'

/** A made-up practice; its VAT number doesn't pass the check, so it was kept with a note. */
const DETAILS: FirmDetails = {
  name: 'Alder & Birch LLP',
  tradingName: null,
  addressLine1: '1 Orchard Row',
  addressLine2: null,
  town: 'Exampleton',
  county: null,
  postcode: 'AB1 2CD',
  country: 'United Kingdom',
  email: 'office@example.co.uk',
  phone: '01234 567890',
  website: null,
  companyNumber: 'OC123456',
  vatNumber: 'GB123456789',
  utr: null,
  payeRef: null,
  updatedAt: SAVED_AT
}

const view = (over: Partial<FirmView> = {}): FirmView => ({ details: DETAILS, warnings: { vatNumber: VAT_NOTE }, canEdit: true, ...over })

/** What the main process answers once the details are saved. */
const savedAs = (req: unknown, warnings: FirmView['warnings'] = {}): FirmView => {
  const input = req as FirmInput
  return { details: { ...DETAILS, ...input, country: input.country ?? 'United Kingdom', updatedAt: LATER }, warnings, canEdit: true }
}

/** Every field the form sends, as the saved details have it (an empty one as null). */
const SENT: FirmInput = {
  name: 'Alder & Birch LLP',
  tradingName: null,
  addressLine1: '1 Orchard Row',
  addressLine2: null,
  town: 'Exampleton',
  county: null,
  postcode: 'AB1 2CD',
  country: 'United Kingdom',
  email: 'office@example.co.uk',
  phone: '01234 567890',
  website: null,
  companyNumber: 'OC123456',
  vatNumber: 'GB123456789',
  utr: null,
  payeRef: null
}

const escaped = (text: string): string => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')

/** A box by its label; every box but the firm's name says "(optional)" after it. */
const box = (label: string): HTMLInputElement => screen.getByLabelText(new RegExp('^' + escaped(label) + '\\s*(\\(optional\\))?$')) as HTMLInputElement

const saveButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Save firm details' }) as HTMLButtonElement

/** The label and value of each detail in a read-only group. */
const facts = (group: string): string[][] =>
  Array.from(screen.getByRole('region', { name: group }).querySelectorAll('dl > div')).map((d) => [d.querySelector('dt')?.textContent ?? '', d.querySelector('dd')?.textContent ?? ''])

describe('Firm details for a partner or manager', () => {
  it('says it is loading, then shows the saved details in their four groups, with a saved reference’s note at once and Save off until something changes', async () => {
    installBridge({ 'firm.get': () => ok(view()) })
    renderWithApp(<FirmSection />)
    expect(screen.getByText('Loading the firm’s details…')).toBeTruthy()

    await screen.findByRole('button', { name: 'Save firm details' })
    for (const heading of ['The practice', 'Address', 'Contact', 'References']) expect(screen.getByText(heading, { selector: 'legend' })).toBeTruthy()
    expect(box('Firm name').value).toBe('Alder & Birch LLP')
    expect(box('Town or city').value).toBe('Exampleton')
    expect(box('Postcode').value).toBe('AB1 2CD')
    expect(box('Country').value).toBe('United Kingdom')
    expect(box('Email').value).toBe('office@example.co.uk')
    expect(box('Website').value).toBe('')
    expect(box('Company number').value).toBe('OC123456')
    expect(box('VAT number').value).toBe('GB123456789')
    expect(screen.getByText(VAT_NOTE)).toBeTruthy()
    expect(screen.getByText(`Last changed ${formatInstant(SAVED_AT)}.`)).toBeTruthy()
    expect(saveButton().disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Undo changes' })).toBeNull()
  })

  it('says the details are not saved yet when there are none, starting the country as the United Kingdom', async () => {
    installBridge({ 'firm.get': () => ok(view({ details: null, warnings: {} })) })
    renderWithApp(<FirmSection />)
    await screen.findByRole('button', { name: 'Save firm details' })
    expect(screen.getByText('Not saved yet.')).toBeTruthy()
    expect(box('Firm name').value).toBe('')
    expect(box('Country').value).toBe('United Kingdom')
  })

  it('offers Undo changes once a box changes, which puts the saved values back', async () => {
    const user = userEvent.setup()
    installBridge({ 'firm.get': () => ok(view()) })
    renderWithApp(<FirmSection />)
    await screen.findByRole('button', { name: 'Save firm details' })

    await user.clear(box('Town or city'))
    await user.type(box('Town or city'), 'Newtown')
    expect(saveButton().disabled).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Undo changes' }))

    expect(box('Town or city').value).toBe('Exampleton')
    expect(screen.queryByRole('button', { name: 'Undo changes' })).toBeNull()
    expect(saveButton().disabled).toBe(true)
  })

  it('sends every field to firm.update, an emptied box as null, and says the details were saved', async () => {
    const user = userEvent.setup()
    let current = view()
    const bridge = installBridge({
      'firm.get': () => ok(current),
      'firm.update': (req) => {
        current = savedAs(req)
        return ok(current)
      }
    })
    const success = vi.spyOn(toast, 'success')
    renderWithApp(<FirmSection />)
    await screen.findByRole('button', { name: 'Save firm details' })

    await user.clear(box('Phone'))
    await user.type(box('Website'), 'www.example.co.uk')
    await user.clear(box('VAT number'))
    await user.type(box('VAT number'), 'GB123456782')
    await user.click(saveButton())

    await waitFor(() => expect(success).toHaveBeenCalledWith('Firm details saved'))
    expect(callsTo(bridge, 'firm.update')).toEqual([{ ...SENT, phone: null, website: 'www.example.co.uk', vatNumber: 'GB123456782' }])
    expect(await screen.findByText(`Last changed ${formatInstant(LATER)}.`)).toBeTruthy()
  })

  it('says the details were saved with notes when a reference is kept with one', async () => {
    const user = userEvent.setup()
    let current = view()
    installBridge({
      'firm.get': () => ok(current),
      'firm.update': (req) => {
        current = savedAs(req, { vatNumber: VAT_NOTE })
        return ok(current)
      }
    })
    const warning = vi.spyOn(toast, 'warning')
    renderWithApp(<FirmSection />)
    await screen.findByRole('button', { name: 'Save firm details' })

    await user.type(box('Trading name'), 'Alder Birch')
    await user.click(saveButton())

    await waitFor(() => expect(warning).toHaveBeenCalledWith('Firm details saved, with notes', { description: 'A reference that doesn’t pass its check is kept; check the notes beside it.' }))
  })

  it('stops Save with the problem when the firm’s name is emptied, sending nothing', async () => {
    const user = userEvent.setup()
    const bridge = installBridge({ 'firm.get': () => ok(view()), 'firm.update': (req) => ok(savedAs(req)) })
    renderWithApp(<FirmSection />)
    await screen.findByRole('button', { name: 'Save firm details' })

    await user.clear(box('Firm name'))
    await user.click(saveButton())

    expect(await screen.findByText('Enter the firm’s name.')).toBeTruthy()
    expect(box('Firm name').getAttribute('aria-invalid')).toBe('true')
    expect(callsTo(bridge, 'firm.update')).toEqual([])
  })

  it('shows a refusal on the box it names until that box changes, and any other refusal as a toast', async () => {
    const user = userEvent.setup()
    let answer: unknown = refuse('invalid', 'That company number isn’t accepted.', 'companyNumber')
    installBridge({ 'firm.get': () => ok(view()), 'firm.update': () => answer })
    const error = vi.spyOn(toast, 'error')
    renderWithApp(<FirmSection />)
    await screen.findByRole('button', { name: 'Save firm details' })

    await user.type(box('County'), 'Exampleshire')
    await user.click(saveButton())
    expect(await screen.findByText('That company number isn’t accepted.')).toBeTruthy()
    expect(error).not.toHaveBeenCalled()

    await user.type(box('Company number'), '7')
    await waitFor(() => expect(screen.queryByText('That company number isn’t accepted.')).toBeNull())

    answer = refuse('unavailable', 'The data folder can’t be written to just now.')
    await user.click(saveButton())
    await waitFor(() => expect(error).toHaveBeenCalledWith('The firm’s details couldn’t be saved', { description: 'The data folder can’t be written to just now.' }))
  })

  it('opens Practice details from the link above the form', async () => {
    const user = userEvent.setup()
    installBridge({ 'firm.get': () => ok(view()) })
    renderWithApp(<FirmSection />)
    await user.click(await screen.findByTestId('firm-practice-details'))
    expect(useRouter.getState().location).toMatchObject({ id: 'practice' })
  })
})

describe('Firm details for everyone else', () => {
  it('shows the details as they stand, with Not given for an empty one, no boxes and no Save, and opens Practice details', async () => {
    const user = userEvent.setup()
    installBridge({ 'firm.get': () => ok(view({ canEdit: false })) })
    renderWithApp(<FirmSection />)

    expect(await screen.findByText('Partners and managers change these.')).toBeTruthy()
    expect(facts('The practice')).toEqual([
      ['Firm name', 'Alder & Birch LLP'],
      ['Trading name', 'Not given']
    ])
    expect(facts('Contact')).toEqual([
      ['Email', 'office@example.co.uk'],
      ['Phone', '01234 567890'],
      ['Website', 'Not given']
    ])
    expect(facts('References')).toEqual([
      ['Company number', 'OC123456'],
      ['VAT number', 'GB123456789'],
      ['Corporation Tax UTR', 'Not given'],
      ['Employer PAYE reference', 'Not given']
    ])
    expect(within(screen.getByRole('region', { name: 'Address' })).getByText('Exampleton')).toBeTruthy()
    expect(screen.queryAllByRole('textbox')).toEqual([])
    expect(screen.queryByRole('button', { name: 'Save firm details' })).toBeNull()

    await user.click(screen.getByTestId('firm-practice-details'))
    expect(useRouter.getState().location).toMatchObject({ id: 'practice' })
  })

  it('says there are no firm details yet when none are saved', async () => {
    installBridge({ 'firm.get': () => ok(view({ details: null, warnings: {}, canEdit: false })) })
    renderWithApp(<FirmSection />)
    expect(await screen.findByText('No firm details yet')).toBeTruthy()
    expect(screen.getByText('A partner or manager adds them here.')).toBeTruthy()
    expect(screen.queryByTestId('firm-practice-details')).toBeNull()
  })
})

describe('Firm details that can’t be read', () => {
  it('says the details couldn’t be loaded, and Try again reads them again', async () => {
    const user = userEvent.setup()
    let reads = 0
    const bridge = installBridge({ 'firm.get': () => (++reads === 1 ? refuse('unavailable', 'The database is busy just now.') : ok(view())) })
    renderWithApp(<FirmSection />)

    const problem = await screen.findByRole('alert')
    expect(within(problem).getByText('The firm’s details couldn’t be loaded')).toBeTruthy()
    await user.click(within(problem).getByRole('button', { name: 'Try again' }))

    await screen.findByRole('button', { name: 'Save firm details' })
    expect(callsTo(bridge, 'firm.get')).toHaveLength(2)
  })
})
