// @vitest-environment jsdom
/**
 * An enquiry's timeline and the dialog that adds to it (src/renderer/src/
 * screens/enquiries/EnquiryTimeline.tsx, EntryDialog.tsx) against a stand-in
 * API: what each entry says, who may change one, and what is sent. Everyone is
 * made up.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Enquiry, EnquiryEntry } from '@shared/contracts/intake'
import { ENQUIRY_LIMITS } from '@shared/domain/intake'
import { EnquiryTimeline } from '@renderer/screens/enquiries/EnquiryTimeline'
import { localInstant, localParts } from '@renderer/screens/comms/localTime'
import { callsTo, enquiry, entry, installBridge, LOST, MORGAN, ok, refuse, renderWithApp, type Answer } from './kit'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

const CALL = entry({ id: 1 })
const NOTE = entry({ id: 2, kind: 'note', direction: null, body: 'Send the proposal', durationMinutes: null, author: MORGAN, mayChange: false })
const EMAIL = entry({ id: 3, kind: 'email', subject: 'Payroll', body: `${'Six people. '.repeat(40)}`, durationMinutes: null, author: null, mayChange: false })
const STEP = entry({ id: 4, kind: 'step', direction: null, body: '', movedTo: 'contacted', durationMinutes: null, mayChange: false })

async function open(entries: EnquiryEntry[] = [STEP, EMAIL, NOTE, CALL], which: Enquiry = enquiry(), over: Record<string, Answer> = {}) {
  const bridge = installBridge({ 'enquiries.timeline': () => ok(entries), 'enquiries.logEntry': () => ok(CALL), 'enquiries.removeEntry': () => ok(undefined), ...over })
  renderWithApp(<EnquiryTimeline enquiry={which} />)
  await waitFor(() => expect(screen.queryByText('Loading the timeline…')).toBeNull())
  return { bridge, user: userEvent.setup() }
}
const items = (): string[] => within(screen.getByTestId('enquiry-timeline')).getAllByRole('listitem').map((li) => li.textContent ?? '')

describe('an enquiry’s timeline', () => {
  it('says what each entry was, when, and by whom, with the enquiry’s steps between them', async () => {
    const { bridge } = await open()
    expect(callsTo(bridge, 'enquiries.timeline')).toEqual([{ id: 5 }])
    const [step, email, note, call] = items()
    expect(step).toMatch(/^Moved to Contacted · .*2026.* · Sam Staff$/)
    expect(email).toMatch(/^PayrollEmail from them · /)
    expect(note).toMatch(/^Note.*Morgan ManagerSend the proposal/)
    expect(call).toMatch(/^Call from them.*12 min · Sam StaffAsked about payroll/)
  })

  it('offers Change and Remove where this person may, and nowhere else', async () => {
    await open()
    expect(screen.getAllByRole('button', { name: /^(Change|Remove):/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Change: Call from them', 'Remove: Call from them'])
  })

  it('folds a long message, and shows the whole of it when asked', async () => {
    const { user } = await open()
    const button = screen.getByRole('button', { name: 'Show the whole of it' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    await user.click(button)
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('names the other two ends of an enquiry, and says when nothing was logged', async () => {
    await open([entry({ ...STEP, id: 7, movedTo: 'won' }), entry({ ...STEP, id: 8, movedTo: 'lost' })])
    expect(items().map((text) => text.split(' · ')[0])).toEqual(['Became a client', 'Marked as lost'])
    cleanup()
    await open([], enquiry(LOST))
    expect(screen.getByText('Nothing was logged.')).toBeTruthy()
    expect(screen.queryByTestId('enquiry-note')).toBeNull()
  })

  it('removes an entry only after asking, and keeps it on the screen when that is refused', async () => {
    const { bridge, user } = await open([CALL], enquiry(), { 'enquiries.removeEntry': () => refuse('conflict', 'This enquiry is marked as lost. Open it again first.') })
    const remove = (): Promise<void> => user.click(screen.getByRole('button', { name: 'Remove: Call from them' }))
    await remove()
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(callsTo(bridge, 'enquiries.removeEntry')).toEqual([])
    await remove()
    await user.click(await screen.findByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(callsTo(bridge, 'enquiries.removeEntry')).toEqual([{ id: 1 }]))
    // It is still there, and still offered.
    expect(screen.getByRole('button', { name: 'Remove: Call from them' })).toBeTruthy()
  })

  it('offers another try when it can’t be read', async () => {
    await open([], enquiry(), { 'enquiries.timeline': () => refuse('internal', 'The database couldn’t be read.') })
    expect(screen.getByText('The timeline couldn’t be loaded')).toBeTruthy()
  })
})

describe('logging on it', () => {
  it('sends a call with which way it went, when, how long and what was said', async () => {
    const { bridge, user } = await open([])
    await user.click(screen.getByTestId('enquiry-call'))
    await user.click(screen.getByRole('button', { name: 'Log it' }))
    expect(screen.getByText('Write what was said or agreed.')).toBeTruthy()
    expect(callsTo(bridge, 'enquiries.logEntry')).toEqual([])
    await user.click(screen.getByRole('radio', { name: 'We called them' }))
    fireEvent.change(screen.getByLabelText(/^How long/), { target: { value: '12 min' } })
    fireEvent.change(screen.getByTestId('entry-body'), { target: { value: ' Agreed a price ' } })
    await user.click(screen.getByRole('button', { name: 'Log it' }))
    await waitFor(() => expect(callsTo(bridge, 'enquiries.logEntry')).toEqual([{ enquiryId: 5, id: null, values: { kind: 'call', direction: 'outgoing', subject: null, body: 'Agreed a price', happenedAt: expect.any(String), durationMinutes: 12 } }]))
    await waitFor(() => expect(screen.queryByTestId('entry-body')).toBeNull())
  })

  it('asks a note for neither a direction nor how long, and a meeting for how long', async () => {
    const { user } = await open([])
    await user.click(screen.getByTestId('enquiry-note'))
    expect(screen.getByRole('heading', { name: 'Add a note' })).toBeTruthy()
    expect([screen.queryByRole('radio', { name: 'They called us' }), screen.queryByLabelText(/^How long/)]).toEqual([null, null])
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByTestId('enquiry-meeting'))
    expect(screen.getByLabelText(/^How long/)).toBeTruthy()
    expect(screen.queryByRole('radio', { name: 'They called us' })).toBeNull()
  })

  it('sends a note with no direction and no length, and says when a call would have taken more than a day', async () => {
    const { bridge, user } = await open([])
    await user.click(screen.getByTestId('enquiry-note'))
    fireEvent.change(screen.getByTestId('entry-body'), { target: { value: 'Send the proposal' } })
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^(Add|Log|Save)/ }))
    await waitFor(() => expect(callsTo(bridge, 'enquiries.logEntry')).toMatchObject([{ values: { kind: 'note', direction: null, durationMinutes: null } }]))
    await waitFor(() => expect(screen.queryByTestId('entry-body')).toBeNull())
    await user.click(screen.getByTestId('enquiry-call'))
    fireEvent.change(screen.getByTestId('entry-body'), { target: { value: 'A long one' } })
    fireEvent.change(screen.getByLabelText(/^How long/), { target: { value: String(ENQUIRY_LIMITS.durationMinutes + 1) } })
    await user.click(screen.getByRole('button', { name: 'Log it' }))
    expect(screen.getByText('Enter how long it took, in minutes.')).toBeTruthy()
    expect(callsTo(bridge, 'enquiries.logEntry')).toHaveLength(1)
  })

  it('keeps the subject an entry has, which the dialog doesn’t show', async () => {
    const { bridge, user } = await open([entry({ subject: 'Payroll' })])
    await user.click(screen.getByRole('button', { name: /^Change:/ }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(callsTo(bridge, 'enquiries.logEntry')).toMatchObject([{ values: { subject: 'Payroll' } }]))
  })

  it('changes one from what it was: a time nobody touched goes back as it came, seconds and all', async () => {
    const exact = '2026-12-01T09:30:41.250Z'
    const { bridge, user } = await open([entry({ happenedAt: exact })])
    await user.click(screen.getByRole('button', { name: 'Change: Call from them' }))
    fireEvent.change(screen.getByTestId('entry-body'), { target: { value: 'Asked about VAT' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(callsTo(bridge, 'enquiries.logEntry').at(-1)).toMatchObject({ enquiryId: 5, id: 1, values: { body: 'Asked about VAT', happenedAt: exact, direction: 'incoming', durationMinutes: 12 } }))
    await waitFor(() => expect(screen.queryByTestId('entry-body')).toBeNull())
    await user.click(screen.getByRole('button', { name: 'Change: Call from them' }))
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '16:45' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(callsTo(bridge, 'enquiries.logEntry').at(-1)).toMatchObject({ values: { happenedAt: localInstant(localParts(exact).date, '16:45') } }))
  })
})
