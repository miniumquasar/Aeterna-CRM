// @vitest-environment jsdom
/** A held message, read whole, and the four things to do with it: blocking and dismissing here (block 11C; src/renderer/src/screens/messages/HeldMessage.tsx). Everyone is made up. */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HeldMessage } from '@renderer/screens/messages/HeldMessage'
import { blockWords } from '@renderer/screens/messages/useReviewActions'
import { toast } from '@renderer/stores/toast'
import { BY_WHATSAPP, callsTo, HARBOUR, hearEvents, installBridge, message, ok, refuse, renderWithApp, ROBIN, type Answer, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  for (const tone of ['success', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((message, options) => told.push([message, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const shown = (over: Record<string, Answer> = {}): FakeBridge => installBridge({ 'messages.get': () => ok(message()), 'messages.candidates': () => ok([]), ...over })
const primary = (name: string): boolean => screen.getByRole('button', { name }).className.includes('btn-primary')

describe('a held message', () => {
  it('is read whole: who from, when it goes, its text as text, and its files', async () => {
    const bridge = shown({ 'messages.get': () => ok(message({ body: '<b>Bold</b>\nSecond line' })), 'messages.openFile': () => ok(undefined) })
    renderWithApp(<HeldMessage id={7} dealtWith={vi.fn()} />)
    expect(await screen.findByText('Ann Lee (ann.lee@example.com)')).toBeTruthy()
    expect(screen.getByText('Accounts for our café')).toBeTruthy()
    expect(screen.getByText(/Deleted on 30 Mar 2999 if nobody acts/)).toBeTruthy()
    // Whatever was sent is shown as it was written, never run or drawn.
    const body = screen.getByTestId('message-body')
    expect(body.textContent).toBe('<b>Bold</b>\nSecond line')
    expect(body.querySelector('b')).toBeNull()
    expect(screen.getByText('The 3 files with it')).toBeTruthy()
    expect(screen.getByText('Not kept: a program')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open a copy of run.exe' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Open a copy of Letter.pdf' }))
    await waitFor(() => expect(callsTo(bridge, 'messages.openFile')).toEqual([{ id: 1 }]))
  })

  it('offers its four actions in one order, and a new enquiry first while nobody is likely', async () => {
    shown({ 'messages.candidates': () => ok([ROBIN]) })
    renderWithApp(<HeldMessage id={7} dealtWith={vi.fn()} />)
    const actions = await screen.findByRole('group', { name: 'What to do with it' })
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['New enquiry…', 'Attach…', 'Block the sender…', 'Dismiss…'])
    // The same name is not enough to say who it is.
    expect(screen.queryByRole('list', { name: 'Who it may be from' })).toBeNull()
    expect([primary('New enquiry…'), primary('Attach…')]).toEqual([true, false])
  })

  it('says who it may be from, and offers attaching first', async () => {
    shown({ 'messages.candidates': () => ok([HARBOUR, { ...HARBOUR, id: 42, name: 'Quay Test LLP', code: 'CL0102', by: [], remembered: true }]) })
    renderWithApp(<HeldMessage id={7} dealtWith={vi.fn()} />)
    const who = await screen.findByRole('list', { name: 'Who it may be from' })
    expect(within(who).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['May be from Harbour Test Ltd (CL0101): the same email address.', 'From Quay Test LLP (CL0102): chosen for this sender before.'])
    expect([primary('New enquiry…'), primary('Attach…')]).toEqual([false, true])
  })

  it('names a message that has no subject by its channel', async () => {
    shown({ 'messages.get': () => ok(message(BY_WHATSAPP)) })
    renderWithApp(<HeldMessage id={8} dealtWith={vi.fn()} />)
    expect(await screen.findByText('A WhatsApp message')).toBeTruthy()
    expect(screen.queryByText(/files? with it/)).toBeNull()
  })

  it('says so when somebody else has dealt with it, and when it can’t be read', async () => {
    let gone = false
    const bridge = shown({ 'messages.get': () => (gone ? refuse('not_found', 'That message is no longer here.') : ok(message())) })
    const say = hearEvents(bridge)
    renderWithApp(<HeldMessage id={7} dealtWith={vi.fn()} />)
    await screen.findByTestId('message-body')
    gone = true
    act(() => say('messages.changed', { at: '2026-12-30T10:00:00.000Z' }))
    expect(await screen.findByText('This message is no longer here')).toBeTruthy()
    expect(screen.queryByTestId('message-body')).toBeNull()
    cleanup()
    shown({ 'messages.get': () => refuse('internal', 'The records couldn’t be read.') })
    renderWithApp(<HeldMessage id={7} dealtWith={vi.fn()} />)
    expect(await screen.findByText('The message couldn’t be loaded')).toBeTruthy()
  })
})

describe('dismissing and blocking', () => {
  const press = async (button: string, answer: string): Promise<HTMLElement> => {
    await userEvent.click(await screen.findByRole('button', { name: button }))
    const asked = await screen.findByRole('alertdialog')
    await userEvent.click(within(asked).getByRole('button', { name: answer }))
    return asked
  }

  it('dismisses once it is confirmed, and says it is gone', async () => {
    const bridge = shown({ 'messages.dismiss': () => ok(undefined) })
    const dealtWith = vi.fn()
    renderWithApp(<HeldMessage id={7} dealtWith={dealtWith} />)
    expect((await press('Dismiss…', 'Cancel')).textContent).toContain('The message and its files are deleted. This can’t be undone.')
    expect(callsTo(bridge, 'messages.dismiss')).toEqual([])
    await press('Dismiss…', 'Dismiss')
    await waitFor(() => expect(dealtWith).toHaveBeenCalledWith('message'))
    expect(callsTo(bridge, 'messages.dismiss')).toEqual([{ id: 7 }])
    expect(told).toEqual(['The message is dismissed'])
  })

  it('blocks the sender once it is confirmed, saying how many go', async () => {
    const bridge = shown({ 'messages.get': () => ok(message({ fromSender: 3 })), 'messages.block': () => ok({ deleted: 3 }) })
    const dealtWith = vi.fn()
    renderWithApp(<HeldMessage id={7} dealtWith={dealtWith} />)
    const asked = await press('Block the sender…', 'Block the sender')
    expect(asked.textContent).toContain('Block ann.lee@example.com?')
    expect(asked.textContent).toContain(blockWords(3))
    await waitFor(() => expect(dealtWith).toHaveBeenCalledWith('sender'))
    expect(callsTo(bridge, 'messages.block')).toEqual([{ id: 7 }])
    expect(told).toEqual(['ann.lee@example.com is blocked: 3 messages deleted.'])
  })

  it('says why when either is refused, and stays on the message', async () => {
    shown({ 'messages.dismiss': () => refuse('conflict', 'A file is open.'), 'messages.block': () => refuse('conflict', 'A file is open.') })
    const dealtWith = vi.fn()
    renderWithApp(<HeldMessage id={7} dealtWith={dealtWith} />)
    await press('Dismiss…', 'Dismiss')
    await press('Block the sender…', 'Block the sender')
    await waitFor(() => expect(told).toEqual(['The message wasn’t dismissed: A file is open.', 'The sender wasn’t blocked: A file is open.']))
    expect(dealtWith).not.toHaveBeenCalled()
  })

  it('counts what goes, in words', () => {
    expect([1, 2, 3].map((n) => blockWords(n).split(' Later')[0])).toEqual([
      'This message and its files are deleted.',
      'This message and 1 other of theirs that waits are deleted, with their files.',
      'This message and 2 others of theirs that wait are deleted, with their files.'
    ])
  })
})
