// @vitest-environment jsdom
/** The review list (block 11C; src/renderer/src/screens/messages/ReviewTab.tsx): what waits, its filter and its pages, and which message is opened next. Everyone is made up. */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useReviewList, nextToOpen } from '@renderer/screens/messages/useReviewTab'
import ReviewTab from '@renderer/screens/messages/ReviewTab'
import { BY_WHATSAPP, callsTo, hearEvents, installBridge, message, ok, page, refuse, renderWithApp, row } from './kit'

beforeEach(() => useReviewList.getState().reset())
afterEach(cleanup)

const WHATSAPP = row({ id: 8, channel: 'whatsapp', senderName: null, senderAddress: '07700 900123', subject: null, preview: 'Do you do self assessment?', files: 0 })
const AGAIN = row({ id: 9, subject: 'One more thing', senderAddress: 'Ann.Lee@Example.com' })
const list = (): HTMLElement => screen.getByRole('list', { name: 'Messages' })

describe('the review list', () => {
  it('shows who each message is from, its subject or first line, its files, and how many wait', async () => {
    installBridge({ 'messages.held': () => ok(page([row(), WHATSAPP])) })
    renderWithApp(<ReviewTab />)
    await waitFor(() => expect(within(list()).getAllByRole('button')).toHaveLength(2))
    const [first, second] = within(list()).getAllByRole('button')
    expect(first.textContent).toContain('Ann Lee')
    expect(first.textContent).toContain('ann.lee@example.com')
    expect(first.textContent).toContain('Accounts for our café')
    expect(within(first).getByText('3 files')).toBeTruthy()
    // A row says when it goes only when that is near.
    expect(first.textContent).not.toContain('Deleted on')
    expect(second.textContent).toContain('07700 900123')
    expect(second.textContent).toContain('Do you do self assessment?')
    expect(screen.getByText('Both · 2')).toBeTruthy()
    expect(screen.getByText('Email · 1')).toBeTruthy()
    expect(screen.getByText('Choose a message to read it')).toBeTruthy()
  })

  it('says when a message goes once that is near', async () => {
    installBridge({ 'messages.held': () => ok(page([row({ deleteOn: '2020-01-01' })])) })
    renderWithApp(<ReviewTab />)
    expect(await screen.findByText('Due to be deleted today')).toBeTruthy()
  })

  it('asks for one channel, and for the next page', async () => {
    const bridge = installBridge({ 'messages.held': (req) => ok(page([row()], { total: 60, pages: 2, page: (req as { page: number }).page, counts: { email: 60, whatsapp: 0 } })) })
    renderWithApp(<ReviewTab />)
    const user = userEvent.setup()
    await screen.findByText('Page 1 of 2')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Page 2 of 2')
    await user.click(screen.getByText('Email · 60'))
    await screen.findByText('Page 1 of 2')
    expect(callsTo(bridge, 'messages.held')).toEqual([{ channel: null, page: 1 }, { channel: null, page: 2 }, { channel: 'email', page: 1 }])
  })

  it('closes the message that is open when another channel is chosen, and goes to the last page there is', async () => {
    useReviewList.getState().set({ page: 5 })
    const bridge = installBridge({
      'messages.held': (req) => ok(page([row()], { total: 60, pages: 2, page: Math.min((req as { page: number }).page, 2), counts: { email: 60, whatsapp: 0 } })),
      'messages.get': () => ok(message()),
      'messages.candidates': () => ok([])
    })
    renderWithApp(<ReviewTab />)
    await screen.findByText('Page 2 of 2')
    await waitFor(() => expect(useReviewList.getState().page).toBe(2))
    await userEvent.click(within(list()).getAllByRole('button')[0])
    await screen.findByTestId('message-body')
    await userEvent.click(screen.getByText('Email · 60'))
    await waitFor(() => expect(callsTo(bridge, 'messages.held').at(-1)).toEqual({ channel: 'email', page: 1 }))
    expect(screen.queryByTestId('message-body')).toBeNull()
  })

  it('says so when nothing waits, and when it can’t be read', async () => {
    installBridge({ 'messages.held': () => ok(page([])) })
    renderWithApp(<ReviewTab />)
    expect(await screen.findByText('Nothing to review')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add a message' })).toBeTruthy()
    cleanup()
    installBridge({ 'messages.held': () => refuse('internal', 'The records couldn’t be read.') })
    renderWithApp(<ReviewTab />)
    expect(await screen.findByText('The review list couldn’t be loaded')).toBeTruthy()
  })

  it('is read again when a message comes', async () => {
    const bridge = installBridge({ 'messages.held': () => ok(page([row()])) })
    const say = hearEvents(bridge)
    renderWithApp(<ReviewTab />)
    await waitFor(() => expect(callsTo(bridge, 'messages.held')).toHaveLength(1))
    act(() => say('messages.changed', { at: '2026-12-30T10:00:00.000Z' }))
    await waitFor(() => expect(callsTo(bridge, 'messages.held')).toHaveLength(2))
  })

  it('opens a message beside the list', async () => {
    installBridge({ 'messages.held': () => ok(page([row(), WHATSAPP])), 'messages.get': (req) => ok((req as { id: number }).id === 8 ? message(BY_WHATSAPP) : message()), 'messages.candidates': () => ok([]) })
    renderWithApp(<ReviewTab />)
    await waitFor(() => list())
    await userEvent.click(within(list()).getAllByRole('button')[1])
    expect((await screen.findByTestId('message-body')).textContent).toBe('Do you do self assessment?')
    expect(within(list()).getAllByRole('button')[1].getAttribute('aria-current')).toBe('true')
  })
})

describe('the message opened next', () => {
  it('is not chosen for somebody who has opened another meanwhile', async () => {
    let dealt = (): void => undefined
    installBridge({
      'messages.held': () => ok(page([row(), WHATSAPP, AGAIN])),
      'messages.get': (req) => ok((req as { id: number }).id === 7 ? message() : message(BY_WHATSAPP)),
      'messages.candidates': () => ok([]),
      'messages.dismiss': () => new Promise((resolve) => (dealt = () => resolve(ok(undefined))))
    })
    renderWithApp(<ReviewTab />)
    await waitFor(() => list())
    await userEvent.click(within(list()).getAllByRole('button')[0])
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss…' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Dismiss' }))
    await userEvent.click(within(list()).getAllByRole('button')[2])
    dealt()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(useReviewList.getState().openId).toBe(9)
  })

  const rows = [row(), AGAIN, WHATSAPP]
  it('is the one after it, or the one before when it was last', () => {
    expect(nextToOpen(rows, 7, 'message')).toBe(9)
    expect(nextToOpen(rows, 9, 'message')).toBe(8)
    expect(nextToOpen(rows, 8, 'message')).toBe(9)
    expect(nextToOpen([row()], 7, 'message')).toBeNull()
    expect(nextToOpen(rows, 99, 'message')).toBeNull()
  })
  it('is never one of a sender’s that went with it, however the address is written', () => {
    expect(nextToOpen(rows, 7, 'sender')).toBe(8)
    expect(nextToOpen(rows, 9, 'sender')).toBe(8)
    expect(nextToOpen([row(), AGAIN], 7, 'sender')).toBeNull()
  })
})
