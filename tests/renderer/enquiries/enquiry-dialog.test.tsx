// @vitest-environment jsdom
/**
 * Adding an enquiry and changing one (src/renderer/src/screens/enquiries/
 * EnquiryDialog.tsx) against a stand-in API: what is sent, a company taken
 * from Companies House, whoever it may be already, what is said under a box,
 * and who chooses the owner. Everyone is made up; the numbers are Ofcom's for
 * drama.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Enquiry } from '@shared/contracts/intake'
import type { Role } from '@shared/domain/roles'
import { EnquiryDialog } from '@renderer/screens/enquiries/EnquiryDialog'
import { useRouter } from '@renderer/stores/router'
import { callsTo, enquiry, installBridge, MORGAN, NOBODY, ok, refuse, renderWithApp, SAM, type Answer } from './kit'

beforeEach(() => useRouter.getState().reset())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

function open(role: Role = 'staff', which: Enquiry | null = null, over: Record<string, Answer> = {}) {
  const bridge = installBridge(
    { 'enquiries.save': () => ok(enquiry()), 'enquiries.duplicates': () => ok(NOBODY), 'clients.filterOptions': () => ok({ people: [MORGAN, SAM], services: [], canAssign: true, canImport: true }), ...over },
    role
  )
  const onClose = vi.fn()
  renderWithApp(<EnquiryDialog enquiry={which} onClose={onClose} />)
  return { bridge, onClose, user: userEvent.setup() }
}
const type = (label: string | RegExp, value: string): void => void fireEvent.change(screen.getByLabelText(label), { target: { value } })
const ready = (): Promise<HTMLElement> => screen.findByLabelText('Name')
const sent = (bridge: ReturnType<typeof open>['bridge']): unknown => callsTo(bridge, 'enquiries.save').at(-1)
const at = (): unknown => {
  const { id, params } = useRouter.getState().location
  return { id, params }
}
const EMPTY = { type: null, contactName: null, email: null, phone: null, companyNumber: null, source: 'phone', sourceDetail: null, wants: null }

describe('adding an enquiry', () => {
  it('needs a name and nothing else, and opens what it added', async () => {
    const { bridge, onClose, user } = open()
    const save = await screen.findByRole('button', { name: 'Add and open' })
    await user.click(save)
    expect(screen.getByText('Enter a name: the person’s, or the business’s.')).toBeTruthy()
    expect(callsTo(bridge, 'enquiries.save')).toEqual([])
    type('Name', '  Ann Lee ')
    await user.click(save)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent(bridge)).toEqual({ id: null, values: { ...EMPTY, name: 'Ann Lee' } })
    expect(at()).toEqual({ id: 'enquiry', params: { enquiryId: 5 } })
  })

  it('takes the type from the name until one is chosen, and asks who referred them only for a referral', async () => {
    const { bridge, user } = open()
    await ready()
    type('Name', 'Quay Test LLP')
    expect((screen.getByLabelText(/What they would be as a client/) as HTMLSelectElement).value).toBe('llp')
    await user.selectOptions(screen.getByLabelText(/What they would be as a client/), 'Partnership')
    type('Name', 'Quay Test Ltd')
    expect(screen.queryByLabelText(/Who referred them/)).toBeNull()
    await user.selectOptions(screen.getByLabelText('Where it came from'), 'Referral')
    type(/Who referred them/, 'Birch Bakery Ltd')
    type(/What they want/, 'Payroll')
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    await waitFor(() => expect(sent(bridge)).toEqual({ id: null, values: { ...EMPTY, name: 'Quay Test Ltd', type: 'partnership', source: 'referral', sourceDetail: 'Birch Bakery Ltd', wants: 'Payroll' } }))
  })

  it('says under its box what can’t be right, before anything is sent and when it is refused', async () => {
    const { bridge, user, onClose } = open('staff', null, { 'enquiries.save': () => refuse('invalid', 'The name can be at most 200 characters.', 'name') })
    await ready()
    type('Name', 'Ann Lee')
    type(/^Email/, 'ann.lee')
    type(/^Phone/, 'ask Ann')
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    expect([/^Email/, /^Phone/].map((label) => screen.getByLabelText(label).getAttribute('aria-invalid'))).toEqual(['true', 'true'])
    expect(callsTo(bridge, 'enquiries.save')).toEqual([])
    type(/^Email/, 'ann.lee@example.com')
    type(/^Phone/, '')
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    expect(await screen.findByText('The name can be at most 200 characters.')).toBeTruthy()
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('names whoever it may be already, a moment after the last key, with the way there', async () => {
    const match = { kind: 'client' as const, id: 41, name: 'Harbour Test Ltd', code: 'CL0101', by: ['phone' as const] }
    const { bridge, user, onClose } = open('staff', null, { 'enquiries.duplicates': () => ok({ matches: [match], more: 0, hidden: 0 }) })
    await ready()
    type('Name', 'Harbour')
    type(/^Phone/, '07700 900123')
    const lines = await screen.findByTestId('enquiry-duplicates')
    expect(callsTo(bridge, 'enquiries.duplicates')).toEqual([{ id: null, values: { name: 'Harbour', email: null, phone: '07700 900123', companyNumber: null } }])
    await user.click(within(lines).getByRole('button', { name: 'Open Harbour Test Ltd' }))
    expect(onClose).toHaveBeenCalled()
    expect(at()).toEqual({ id: 'clientFile', params: { clientId: 41 } })
  })

  it('looks a company up only when asked, and takes its name, its number and its type', async () => {
    const company = { companyNumber: 'OC301234', title: 'QUAY TEST LLP', status: 'active', statusLabel: 'Active', type: 'llp', typeLabel: 'LLP', incorporatedOn: null, address: '1 Quay Street', client: null }
    const { bridge, user } = open('staff', null, { 'companiesHouse.search': () => ok([company]) })
    await ready()
    // One letter is no name to look for.
    type('Name', ' Q ')
    expect((screen.getByTestId('company-lookup') as HTMLButtonElement).disabled).toBe(true)
    type('Name', 'Quay Test')
    expect(callsTo(bridge, 'companiesHouse.search')).toEqual([])
    await user.click(screen.getByTestId('company-lookup'))
    await user.click(await screen.findByRole('button', { name: 'Use QUAY TEST LLP' }))
    expect(callsTo(bridge, 'companiesHouse.search')).toEqual([{ query: 'Quay Test' }])
    expect(screen.queryByRole('list', { name: 'Companies found' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    await waitFor(() => expect(sent(bridge)).toEqual({ id: null, values: { ...EMPTY, name: 'QUAY TEST LLP', companyNumber: 'OC301234', type: 'llp' } }))
  })

  it('takes a company’s type from the register where its name doesn’t say it', async () => {
    const charity = { companyNumber: '09876543', title: 'BIRCH TRUST', status: 'active', statusLabel: 'Active', type: 'charitable-incorporated-organisation', typeLabel: 'Charity', incorporatedOn: null, address: null, client: null }
    const { bridge, user } = open('staff', null, { 'companiesHouse.search': () => ok([charity]) })
    await ready()
    type('Name', 'Birch')
    await user.click(screen.getByTestId('company-lookup'))
    await user.click(await screen.findByRole('button', { name: 'Use BIRCH TRUST' }))
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    await waitFor(() => expect(sent(bridge)).toMatchObject({ values: { name: 'BIRCH TRUST', type: 'charity' } }))
  })

  it('says when no company was found, and why the register couldn’t be asked; and offers none for a person', async () => {
    let answer: unknown = ok([])
    const { user } = open('staff', null, { 'companiesHouse.search': () => answer })
    await ready()
    type('Name', 'Quay Test')
    await user.click(screen.getByTestId('company-lookup'))
    expect(await screen.findByText('No company on the register has a name like “Quay Test”.')).toBeTruthy()
    answer = refuse('conflict', 'Add the practice’s Companies House API key in Settings → Companies House first.')
    type('Name', 'Quay Tests')
    await user.click(screen.getByTestId('company-lookup'))
    expect(await screen.findByText(/API key in Settings/)).toBeTruthy()
    await user.selectOptions(screen.getByLabelText(/What they would be as a client/), 'Sole trader')
    expect(screen.queryByTestId('company-lookup')).toBeNull()
  })
})

describe('changing an enquiry', () => {
  it('starts from what it has, sends the whole of it with its id, and stays where it is', async () => {
    const { bridge, onClose, user } = open('staff', enquiry())
    expect((await screen.findByLabelText(/Who to speak to/) as HTMLInputElement).value).toBe('Ann Lee')
    // It is never said to be like itself.
    await waitFor(() => expect(callsTo(bridge, 'enquiries.duplicates')).toMatchObject([{ id: 5 }]))
    type(/What they want/, '')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent(bridge)).toEqual({
      id: 5,
      values: { name: 'Harbour Test Ltd', type: 'company', contactName: 'Ann Lee', email: 'ann.lee@example.com', phone: '07700 900123', companyNumber: '01234567', source: 'referral', sourceDetail: 'Birch Bakery Ltd', wants: null }
    })
    expect(at()).toEqual({ id: 'home', params: {} })
  })

  it('lets a manager choose the owner, and a member of staff not', async () => {
    const { bridge, user } = open('manager', enquiry())
    await screen.findByRole('option', { name: 'Morgan Manager' })
    await user.selectOptions(screen.getByLabelText('Owner'), 'Morgan Manager')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent(bridge)).toMatchObject({ values: { ownerId: 2 } }))
    cleanup()
    const staff = open('staff', enquiry())
    await screen.findByLabelText('Name')
    expect(screen.queryByLabelText('Owner')).toBeNull()
    expect(callsTo(staff.bridge, 'clients.filterOptions')).toEqual([])
  })
})
