// @vitest-environment jsdom
/**
 * An enquiry's own screen (src/renderer/src/screens/enquiries/EnquiryScreen.tsx)
 * against a stand-in API: what it shows of an open, a won and a lost one, what
 * it says of one that can't be read, and that it is read again when it
 * changes. Everyone is made up; the numbers are Ofcom's for drama.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Enquiry } from '@shared/contracts/intake'
import type { Role } from '@shared/domain/roles'
import EnquiryScreen from '@renderer/screens/enquiries/EnquiryScreen'
import { useRouter } from '@renderer/stores/router'
import { callsTo, enquiry, hearEvents, installBridge, LOST, ok, refuse, renderWithApp, WON, type Answer } from './kit'

beforeEach(() => useRouter.getState().reset())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

/** The screen of enquiry 5, which the stand-in answers with `is`. */
function open(is: Enquiry | Answer = enquiry(), over: Record<string, Answer> = {}, role: Role = 'staff') {
  const bridge = installBridge({ 'enquiries.get': typeof is === 'function' ? is : () => ok(is), ...over }, role)
  const send = hearEvents(bridge)
  renderWithApp(<EnquiryScreen params={{ enquiryId: 5 }} />)
  return { bridge, send, user: userEvent.setup() }
}
const at = (): unknown => {
  const { id, params } = useRouter.getState().location
  return { id, params }
}

describe('an enquiry’s screen', () => {
  it('shows who they are, how far it has got, whose it is and what they want', async () => {
    const { bridge } = open()
    expect(await screen.findByRole('heading', { level: 1, name: 'Harbour Test Ltd' })).toBeTruthy()
    expect(callsTo(bridge, 'enquiries.get')).toEqual([{ id: 5 }])
    for (const text of ['New', 'Sam Staff', 'Ann Lee', 'ann.lee@example.com', '07700 900123', '01234567', 'Referral: Birch Bakery Ltd', 'Accounts and payroll for six people']) expect(screen.getByText(text), text).toBeTruthy()
  })

  it('leads from a won one to the client it became', async () => {
    const { user } = open(enquiry(WON))
    await user.click(await screen.findByTestId('enquiry-open-client'))
    expect(at()).toEqual({ id: 'clientFile', params: { clientId: 41 } })
  })

  it('says why a lost one was lost and the day it is erased', async () => {
    open(enquiry(LOST))
    expect(await screen.findByText(/^Lost on 30 Dec 2026: price\. Erased on 30 Mar 2999\.$/)).toBeTruthy()
    expect(screen.getByText('Too dear for them')).toBeTruthy()
  })

  it('says calmly that one isn’t there or isn’t theirs, and offers another try for anything else', async () => {
    open(() => refuse('not_found', 'That enquiry no longer exists.'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Enquiry not found' })).toBeTruthy()
    cleanup()
    open(() => refuse('forbidden', 'That enquiry isn’t yours.'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Not one of your enquiries' })).toBeTruthy()
    cleanup()
    let answers = 0
    const { user } = open(() => (++answers === 1 ? refuse('internal', 'The database couldn’t be read.') : ok(enquiry())))
    await screen.findByText('The enquiry couldn’t be loaded')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Harbour Test Ltd' })).toBeTruthy()
  })

  it('is read again when it changes and not when another does, and goes when it is erased', async () => {
    let is: unknown = ok(enquiry())
    const { bridge, send } = open(() => is)
    await screen.findByRole('heading', { level: 1, name: 'Harbour Test Ltd' })
    act(() => send('enquiries.changed', { enquiryId: 6, at: '2026-12-30T10:00:00.000Z' }))
    expect(callsTo(bridge, 'enquiries.get')).toHaveLength(1)
    is = ok(enquiry({ status: 'contacted' }))
    act(() => send('enquiries.changed', { enquiryId: 5, at: '2026-12-30T10:00:00.000Z' }))
    expect(await screen.findByText('Contacted')).toBeTruthy()
    is = refuse('not_found', 'That enquiry no longer exists.')
    act(() => send('enquiries.changed', { enquiryId: null, at: '2026-12-30T10:00:00.000Z' }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Enquiry not found'))
    expect(screen.queryByText('ann.lee@example.com')).toBeNull()
  })

  it('points to the list when no enquiry is chosen', async () => {
    const bridge = installBridge({})
    renderWithApp(<EnquiryScreen params={{}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Open the list' }))
    expect(at()).toEqual({ id: 'clients', params: { tab: 'enquiries' } })
    expect(callsTo(bridge, 'enquiries.get')).toEqual([])
  })
})
