// @vitest-environment jsdom
/** Adding a message by hand, from the review list's own button (block 11C; src/renderer/src/screens/messages/AddMessageDialog.tsx). Everyone is made up. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ReviewTab from '@renderer/screens/messages/ReviewTab'
import { useReviewList } from '@renderer/screens/messages/useReviewTab'
import { toast } from '@renderer/stores/toast'
import { callsTo, installBridge, message, ok, page, refuse, renderWithApp, row, type Answer } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  useReviewList.getState().reset()
  for (const tone of ['success', 'warning', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

async function open(over: Record<string, Answer> = {}) {
  let there = false
  const bridge = installBridge({
    'messages.held': () => ok(page(there ? [row({ id: 31 })] : [])),
    'messages.get': () => ok(message({ id: 31 })),
    'messages.candidates': () => ok([]),
    'messages.add': () => {
      there = true
      return ok({ id: 31, skipped: [{ name: 'run.exe', reason: 'A program is never kept.' }] })
    },
    ...over
  })
  renderWithApp(<ReviewTab />)
  const user = userEvent.setup()
  await screen.findByText('Nothing to review')
  await user.click(screen.getByRole('button', { name: 'Add a message' }))
  return { bridge, user, dialog: await screen.findByRole('dialog') }
}
const box = (dialog: HTMLElement, name: RegExp): HTMLElement => within(dialog).getByLabelText(name)

describe('adding a message by hand', () => {
  it('sends what was typed with the files’ tokens, says what wasn’t kept, and opens it', async () => {
    let asked = 0
    const files = [[{ token: 't1', name: 'Letter.pdf', sizeBytes: 2048 }, { token: 't2', name: 'Wrong.pdf', sizeBytes: 10 }], [{ token: 't3', name: 'run.exe', sizeBytes: 100 }], null]
    const { bridge, user, dialog } = await open({ 'messages.chooseFiles': () => ok(files[asked++]) })
    await user.type(box(dialog, /^Email address/), ' ann.lee@example.com ')
    await user.type(box(dialog, /^Name/), 'Ann Lee')
    await user.type(box(dialog, /^Subject/), 'Accounts')
    await user.type(box(dialog, /^What it says/), 'We are six people.')
    await user.click(within(dialog).getByRole('button', { name: 'Choose files' }))
    await user.click(await within(dialog).findByRole('button', { name: 'Choose more files' }))
    await within(dialog).findByText('run.exe')
    // Choosing nothing leaves what was chosen.
    await user.click(within(dialog).getByRole('button', { name: 'Choose more files' }))
    await waitFor(() => expect(asked).toBe(3))
    await user.click(within(dialog).getByRole('button', { name: 'Leave out Wrong.pdf' }))
    await user.click(within(dialog).getByRole('button', { name: 'Add it' }))
    expect((await screen.findByTestId('message-body')).textContent).toContain('We are six people.')
    expect(callsTo(bridge, 'messages.add')).toEqual([{ channel: 'email', senderName: 'Ann Lee', senderAddress: 'ann.lee@example.com', subject: 'Accounts', body: 'We are six people.', sentAt: null, files: ['t1', 't3'] }])
    expect(told).toEqual(['The message is on the review list', 'run.exe wasn’t kept: A program is never kept.'])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(callsTo(bridge, 'messages.get')).toEqual([{ id: 31 }])
  })

  it('has no subject for WhatsApp, and says when it was sent where that was changed', async () => {
    const { bridge, user, dialog } = await open()
    await user.type(box(dialog, /^Subject/), 'Left behind')
    await user.click(within(dialog).getByText('WhatsApp'))
    expect(within(dialog).queryByLabelText(/^Subject/)).toBeNull()
    await user.type(box(dialog, /^Number/), '07700 900123')
    await user.type(box(dialog, /^What it says/), 'Hello')
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '00:01' } })
    await user.click(within(dialog).getByRole('button', { name: 'Add it' }))
    await waitFor(() => expect(callsTo(bridge, 'messages.add')).toHaveLength(1))
    const sent = callsTo(bridge, 'messages.add')[0] as { sentAt: string }
    expect(sent).toMatchObject({ channel: 'whatsapp', senderAddress: '07700 900123', senderName: null, subject: null })
    expect(new Date(sent.sentAt).getHours() * 60 + new Date(sent.sentAt).getMinutes()).toBe(1)
  })

  it('asks for what is missing, and shows a refusal under its box', async () => {
    const { bridge, user, dialog } = await open({ 'messages.add': () => refuse('conflict', 'This sender is blocked, so the message isn’t kept.', 'senderAddress') })
    await user.click(within(dialog).getByRole('button', { name: 'Add it' }))
    expect(within(dialog).getByText('Enter the email address.')).toBeTruthy()
    expect(within(dialog).getByText('Paste or write what it says.')).toBeTruthy()
    expect(callsTo(bridge, 'messages.add')).toEqual([])
    await user.type(box(dialog, /^Email address/), 'offers@post.example')
    await user.type(box(dialog, /^What it says/), 'Offers')
    await user.click(within(dialog).getByRole('button', { name: 'Add it' }))
    expect(await within(dialog).findByText('This sender is blocked, so the message isn’t kept.')).toBeTruthy()
    // What was said goes when the box asks for something else.
    await user.click(within(dialog).getByText('WhatsApp'))
    expect(within(dialog).queryByText('This sender is blocked, so the message isn’t kept.')).toBeNull()
  })
})
