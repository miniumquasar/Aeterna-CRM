// @vitest-environment jsdom
/**
 * The Enquiries list (src/renderer/src/screens/enquiries/EnquiriesTab.tsx)
 * against a stand-in API: what it lists and asks for, each filter, the order
 * and the pages the main process makes, what a member of staff isn't shown,
 * adding the first one, and what it says when it is empty or fails. Everyone
 * is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EnquiryListQuery, EnquiryPage } from '@shared/contracts/intake'
import type { Role } from '@shared/domain/roles'
import EnquiriesTab from '@renderer/screens/enquiries/EnquiriesTab'
import { useEnquiriesList } from '@renderer/screens/enquiries/useEnquiriesTab'
import { useRouter } from '@renderer/stores/router'
import { callsTo, enquiry, hearEvents, installBridge, MORGAN, NOBODY, ok, page, refuse, renderWithApp, row, SAM, type Answer } from './kit'

beforeEach(() => {
  useRouter.getState().reset()
  useEnquiriesList.getState().reset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

const HARBOUR = row()
const QUAY = row({ id: 6, name: 'Quay Test LLP', status: 'proposal_sent', source: 'phone', wants: null, contactName: 'Bo Reed', owner: null })
const MOLE = row({ id: 7, name: 'Mole Test Ltd', status: 'lost', eraseOn: '2999-03-30', owner: MORGAN })
const NONE = { new: 0, contacted: 0, proposal_sent: 0, won: 0, lost: 0 }

async function open(answer: (req: EnquiryListQuery) => EnquiryPage = () => page([HARBOUR, QUAY]), role: Role = 'manager', over: Record<string, Answer> = {}) {
  const bridge = installBridge(
    { 'enquiries.list': (req) => ok(answer(req as EnquiryListQuery)), 'clients.filterOptions': () => ok({ people: [MORGAN, SAM], partners: [], services: [], canAssign: true, canImport: true }), 'enquiries.duplicates': () => ok(NOBODY), ...over },
    role
  )
  const send = hearEvents(bridge)
  renderWithApp(<EnquiriesTab />)
  await waitFor(() => expect(screen.queryAllByRole('row').length > 1 || screen.queryByText(/^No .*enquiries/) !== null || screen.queryByRole('alert') !== null).toBe(true))
  // Who is signed in has been read, so what a manager alone is shown is there.
  if (role !== 'staff') await waitFor(() => expect(callsTo(bridge, 'clients.filterOptions')).toHaveLength(1))
  const asked = (): unknown => callsTo(bridge, 'enquiries.list').at(-1)
  return { bridge, send, asked, user: userEvent.setup() }
}
const heads = (): string[] => screen.getAllByRole('columnheader').map((h) => h.textContent?.trim() ?? '')

describe('the Enquiries list', () => {
  it('starts with the open ones, the newest first, each with what they want, its status, its source and its owner', async () => {
    const { asked } = await open()
    expect(asked()).toEqual({ status: 'open', page: 1 })
    expect(heads()).toEqual(['Enquiry', 'Status', 'Came from', 'Owner', 'Last changed'])
    const quay = within(screen.getByRole('row', { name: 'Open Quay Test LLP' }))
    for (const text of ['Bo Reed', 'Proposal sent', 'Phone', 'Nobody yet']) expect(quay.getByText(text), text).toBeTruthy()
    expect(within(screen.getByRole('row', { name: 'Open Harbour Test Ltd' })).getByText('Accounts and payroll')).toBeTruthy()
    expect(screen.getByText('1–2 of 2 enquiries')).toBeTruthy()
    // Open is new, contacted and proposal sent together.
    expect(within(screen.getByRole('radiogroup', { name: 'Which enquiries' })).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Open · 3', 'Won · 4', 'Lost · 1', 'All · 8'])
  })

  it('opens an enquiry from its row, and says of a lost one when it goes', async () => {
    const { user } = await open(() => page([MOLE]))
    expect(screen.getByText('Erased on 30 Mar 2999')).toBeTruthy()
    await user.click(screen.getByRole('row', { name: 'Open Mole Test Ltd' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'enquiry', params: { enquiryId: 7 } })
  })

  it('asks for each view, step, source and owner at once, and for the words once they are typed', async () => {
    const { asked, user } = await open()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Step' }), 'Contacted')
    await waitFor(() => expect(asked()).toEqual({ status: 'contacted', page: 1 }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Came from' }), 'Referral')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Owner' }), 'Nobody’s yet')
    await waitFor(() => expect(asked()).toEqual({ status: 'contacted', source: 'referral', owner: 'none', page: 1 }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Owner' }), 'Sam Staff')
    // Another view has no step, and has none when it is left for the open ones again.
    await user.click(screen.getByRole('radio', { name: /^Lost/ }))
    await waitFor(() => expect(asked()).toEqual({ status: 'lost', source: 'referral', owner: 3, page: 1 }))
    expect(screen.queryByRole('combobox', { name: 'Step' })).toBeNull()
    await user.click(screen.getByRole('radio', { name: /^Open/ }))
    await waitFor(() => expect(asked()).toEqual({ status: 'open', source: 'referral', owner: 3, page: 1 }))
    await user.click(screen.getByRole('radio', { name: /^Lost/ }))
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search enquiries' }), { target: { value: ' harbour ' } })
    await waitFor(() => expect(asked()).toEqual({ status: 'lost', text: 'harbour', source: 'referral', owner: 3, page: 1 }))
    await user.click(screen.getAllByRole('button', { name: 'Clear the search and filters' })[0])
    await waitFor(() => expect(asked()).toEqual({ status: 'lost', page: 1 }))
  })

  it('is in the order and on the page the main process answers, and is found as it was left', async () => {
    const { asked, user } = await open((req) => page([QUAY, HARBOUR], { total: 120, pages: 3, page: Math.min(req.page ?? 1, 3), sort: { by: 'name', dir: 'desc' } }))
    const inOrder = (): Array<string | null> => screen.getAllByRole('row').slice(1).map((r) => r.getAttribute('aria-label'))
    expect(inOrder()).toEqual(['Open Quay Test LLP', 'Open Harbour Test Ltd'])
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(asked()).toEqual({ status: 'open', page: 2 }))
    await user.click(screen.getByRole('button', { name: /^Enquiry/ }))
    await waitFor(() => expect(asked()).toEqual({ status: 'open', sort: { by: 'name', dir: 'asc' }, page: 1 }))
    expect(inOrder()).toEqual(['Open Quay Test LLP', 'Open Harbour Test Ltd'])
    cleanup()
    const again = await open()
    expect(again.asked()).toEqual({ status: 'open', sort: { by: 'name', dir: 'asc' }, page: 1 })
  })

  it('goes to the last page there is when the one it was left on has gone', async () => {
    useEnquiriesList.getState().set({ page: 9 })
    const { asked, user } = await open((req) => page([QUAY, HARBOUR], { total: 120, pages: 3, page: Math.min(req.page ?? 1, 3) }))
    await waitFor(() => expect(asked()).toEqual({ status: 'open', page: 3 }))
    await user.click(screen.getByRole('button', { name: 'Previous' }))
    await waitFor(() => expect(asked()).toEqual({ status: 'open', page: 2 }))
  })

  it('asks for no owner on behalf of a member of staff, whoever used this PC before', async () => {
    useEnquiriesList.getState().set({ owner: 2 })
    const { asked } = await open(() => page([HARBOUR]), 'staff')
    await waitFor(() => expect(asked()).toEqual({ status: 'open', page: 1 }))
  })

  it('shows a member of staff no owners, and asks nobody who there is', async () => {
    const { bridge } = await open(() => page([HARBOUR]), 'staff')
    expect(heads()).toEqual(['Enquiry', 'Status', 'Came from', 'Last changed'])
    expect(screen.queryByRole('combobox', { name: 'Owner' })).toBeNull()
    expect(callsTo(bridge, 'clients.filterOptions')).toEqual([])
  })

  it('is read again when any enquiry changes', async () => {
    const { bridge, send } = await open()
    act(() => send('enquiries.changed', { enquiryId: 6, at: '2026-12-30T10:00:00.000Z' }))
    await waitFor(() => expect(callsTo(bridge, 'enquiries.list')).toHaveLength(2))
  })

  it('adds the first one from the empty list, and opens it', async () => {
    let there = false
    const { user } = await open(() => page(there ? [HARBOUR] : [], { counts: there ? { ...NONE, new: 1 } : NONE }), 'manager', { 'enquiries.save': () => ((there = true), ok(enquiry())) })
    expect(screen.getByText('No enquiries yet')).toBeTruthy()
    await user.click(screen.getByTestId('enquiry-add'))
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Harbour Test Ltd' } })
    await user.click(screen.getByRole('button', { name: 'Add and open' }))
    await waitFor(() => expect(useRouter.getState().location).toMatchObject({ id: 'enquiry', params: { enquiryId: 5 } }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says that a search found nothing, not that there are none, in a practice with none', async () => {
    useEnquiriesList.getState().set({ search: 'zebra' })
    await open(() => page([], { counts: NONE }))
    expect(await screen.findByText('Nothing matches “zebra” here.')).toBeTruthy()
    expect(screen.queryByText('No enquiries yet')).toBeNull()
  })

  it('says what is empty: a view, or a search', async () => {
    const { user } = await open(() => page([]))
    expect(screen.getByText('No open enquiries')).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search enquiries' }), { target: { value: 'zebra' } })
    expect(await screen.findByText('Nothing matches “zebra” here.')).toBeTruthy()
    await user.click(screen.getAllByRole('button', { name: 'Clear the search and filters' })[0])
    await user.click(await screen.findByRole('button', { name: 'Show all' }))
    await waitFor(() => expect((screen.getByRole('radio', { name: /^All/ }) as HTMLElement).getAttribute('aria-checked')).toBe('true'))
  })

  it('offers another try when it can’t be read', async () => {
    installBridge({ 'enquiries.list': () => refuse('internal', 'The database couldn’t be read.') })
    renderWithApp(<EnquiriesTab />)
    expect(await screen.findByText('The enquiries couldn’t be loaded')).toBeTruthy()
  })
})
