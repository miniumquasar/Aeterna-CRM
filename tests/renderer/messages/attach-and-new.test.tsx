// @vitest-environment jsdom
/**
 * Making an enquiry of a held message, and attaching one (block 11C;
 * src/renderer/src/screens/messages/NewEnquiryDialog.tsx and
 * AttachDialog.tsx), from the message's own buttons; and that dealing with
 * the last message of the list says how it went. Everyone is made up.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { ENQUIRY_LIMITS } from '@shared/domain/intake'
import type { MessageCandidate } from '@shared/contracts/messages'
import { HeldMessage } from '@renderer/screens/messages/HeldMessage'
import ReviewTab from '@renderer/screens/messages/ReviewTab'
import { useReviewList } from '@renderer/screens/messages/useReviewTab'
import { useRouter } from '@renderer/stores/router'
import { toast, type ToastOptions } from '@renderer/stores/toast'
import { NOBODY, page as enquiries, row as enquiryRow } from '../enquiries/kit'
import { BY_WHATSAPP, callsTo, HARBOUR, hearEvents, installBridge, message, ok, page, refuse, renderWithApp, ROBIN, row, type Answer, type FakeBridge } from './kit'

const told: Array<{ words: string; options?: ToastOptions }> = []
beforeEach(() => {
  told.length = 0
  useRouter.getState().reset()
  useReviewList.getState().reset()
  for (const tone of ['success', 'warning'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push({ words, options }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

/** Opens the message, with whoever it may be from, and presses one of its buttons. */
async function open(button: 'New enquiry…' | 'Attach…', candidates: MessageCandidate[], over: Record<string, Answer> = {}, clientFolders = true) {
  const bridge: FakeBridge = installBridge({
    'messages.get': () => ok(message()),
    'messages.candidates': () => ok(candidates),
    'clients.filterOptions': () => ok({ people: [{ id: 3, name: 'Sam Staff' }], partners: [], services: [], canAssign: true, canImport: true }),
    'enquiries.duplicates': () => ok(NOBODY),
    'messages.fileToEnquiry': () => ok({ enquiryId: 12, keptInstead: [] }),
    'messages.fileToClient': (req) => ok({ clientId: (req as { clientId: number }).clientId }),
    ...over
  })
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, enquiries: true, clientFolders } }
  const dealtWith = vi.fn()
  renderWithApp(<HeldMessage id={7} dealtWith={dealtWith} />)
  const user = userEvent.setup()
  await waitFor(() => expect(callsTo(bridge, 'messages.candidates')).toHaveLength(1))
  await user.click(await screen.findByRole('button', { name: button }))
  return { bridge, user, dealtWith, dialog: await screen.findByRole('dialog') }
}
const FOLDER = [{ id: 1, to: 'folder' }, { id: 2, to: 'folder' }]

describe('a new enquiry from a message', () => {
  it('can be accepted as it stands', async () => {
    const { bridge, user, dealtWith, dialog } = await open('New enquiry…', [])
    expect(within(dialog).getByRole('heading', { name: 'New enquiry from this message' })).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Make the enquiry' }))
    await waitFor(() => expect(dealtWith).toHaveBeenCalledWith('message'))
    expect(callsTo(bridge, 'messages.fileToEnquiry')).toEqual([
      {
        id: 7,
        enquiryId: null,
        values: {
          name: 'Ann Lee', type: null, contactName: null, email: 'ann.lee@example.com', phone: null, companyNumber: null, source: 'email', sourceDetail: null, wants: 'Accounts for our café', ownerId: null
        },
        files: FOLDER
      }
    ])
    // The person stays with the list; the way to the enquiry is in the message.
    expect(useRouter.getState().location.id).not.toBe('enquiry')
    expect(told[0].words).toBe('Ann Lee added to the enquiries')
    told[0].options?.action?.onClick()
    expect(useRouter.getState().location).toMatchObject({ id: 'enquiry', params: { enquiryId: 12 } })
  })

  it('starts from a WhatsApp number and the first line, and sends what was changed', async () => {
    const { bridge, user, dialog } = await open('New enquiry…', [], { 'messages.get': () => ok(message({ ...BY_WHATSAPP, id: 7, body: '\n  Do you do self assessment?  \nThanks' })) })
    expect(within(dialog).queryByRole('group', { name: 'Where each file goes' })).toBeNull()
    await user.clear(within(dialog).getByLabelText(/^Name/))
    await user.type(within(dialog).getByLabelText(/^Name/), 'Quay Test LLP')
    await user.click(within(dialog).getByRole('button', { name: 'Make the enquiry' }))
    await waitFor(() => expect(callsTo(bridge, 'messages.fileToEnquiry')).toHaveLength(1))
    expect(callsTo(bridge, 'messages.fileToEnquiry')[0]).toMatchObject({ values: { name: 'Quay Test LLP', type: 'llp', phone: '07700 900123', email: null, source: 'whatsapp', wants: 'Do you do self assessment?' }, files: [] })
  })

  it('takes no more of a long line than what they want has room for', async () => {
    const { bridge, user, dialog } = await open('New enquiry…', [], { 'messages.get': () => ok(message({ subject: null, files: [], body: 'a long line '.repeat(400) })) })
    await user.click(within(dialog).getByRole('button', { name: 'Make the enquiry' }))
    await waitFor(() => expect(callsTo(bridge, 'messages.fileToEnquiry')).toHaveLength(1))
    expect((callsTo(bridge, 'messages.fileToEnquiry')[0] as { values: { wants: string } }).values.wants.length).toBeLessThanOrEqual(ENQUIRY_LIMITS.wants)
  })

  it('says which files its folder didn’t take, and why it can’t be made', async () => {
    const { user, dialog } = await open('New enquiry…', [], { 'messages.fileToEnquiry': () => ok({ enquiryId: 12, keptInstead: [{ name: 'Letter.pdf', reason: 'There is no room.' }] }) })
    await user.click(within(dialog).getByRole('button', { name: 'Make the enquiry' }))
    await waitFor(() => expect(told.map((t) => t.words)).toEqual(['Ann Lee added to the enquiries', 'Letter.pdf is kept encrypted with the enquiry instead']))
    cleanup()
    const again = await open('New enquiry…', [], { 'messages.fileToEnquiry': () => refuse('invalid', 'Choose where each file goes.', 'files') })
    await again.user.click(within(again.dialog).getByRole('button', { name: 'Make the enquiry' }))
    expect(await screen.findByText('Choose where each file goes.')).toBeTruthy()
    expect(again.dealtWith).not.toHaveBeenCalled()
  })

  it('gives way to attaching when it is somebody the practice knows', async () => {
    const { bridge, user, dealtWith } = await open('New enquiry…', [], { 'enquiries.duplicates': () => ok({ matches: [{ kind: 'client', id: 41, name: 'Harbour Test Ltd', code: 'CL0101', by: ['name'] }], more: 0, hidden: 0 }) })
    await user.click(await screen.findByRole('button', { name: 'Attach instead to Harbour Test Ltd' }))
    expect(screen.getByRole('heading', { name: 'Attach this message' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /Harbour Test Ltd/ }).getAttribute('aria-checked')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    await waitFor(() => expect(dealtWith).toHaveBeenCalledWith('message'))
    // The name alone found them, so the sender is remembered unless that is unticked.
    expect(callsTo(bridge, 'messages.fileToClient')).toEqual([{ id: 7, clientId: 41, files: FOLDER, remember: true }])
  })
})

describe('attaching a message', () => {
  it('starts with whoever was chosen in the enquiry form, though somebody else is likelier', async () => {
    const robin = { kind: 'enquiry' as const, id: 5, name: 'Robin Lee', code: null, by: ['name' as const] }
    const { user } = await open('New enquiry…', [HARBOUR, ROBIN], { 'enquiries.duplicates': () => ok({ matches: [robin], more: 0, hidden: 0 }) })
    await user.click(await screen.findByRole('button', { name: 'Attach instead to Robin Lee' }))
    expect(screen.getByRole('radio', { name: /Robin Lee/ }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: /Harbour Test Ltd/ }).getAttribute('aria-checked')).toBe('false')
  })

  it('says a refusal about one of its files, which has no box of its own', async () => {
    const { user } = await open('Attach…', [HARBOUR], { 'messages.fileToClient': () => refuse('invalid', 'Choose where each file goes.', 'files') })
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    expect(await screen.findByText('Choose where each file goes.')).toBeTruthy()
  })

  it('offers whoever it may be from first, and attaches to them', async () => {
    const { bridge, user, dealtWith } = await open('Attach…', [HARBOUR, ROBIN])
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Harbour Test LtdClient CL0101: the same email address',
      'Robin LeeOpen enquiry: the same name',
      'Another clientFind them by name, code or reference',
      'Another open enquirySomeone who isn’t a client yet'
    ])
    const tick = screen.getByRole('checkbox', { name: /Remember this sender/ }) as HTMLInputElement
    // The address will find them again.
    expect(tick.checked).toBe(false)
    await user.selectOptions(screen.getByLabelText('Where Passport.jpg goes'), 'Encrypted: Identity (AML)')
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    await waitFor(() => expect(dealtWith).toHaveBeenCalledWith('message'))
    expect(callsTo(bridge, 'messages.fileToClient')).toEqual([{ id: 7, clientId: 41, files: [{ id: 1, to: 'folder' }, { id: 2, to: 'encrypted', category: 'identity' }], remember: false }])
    expect(told[0].words).toBe('Attached to Harbour Test Ltd')
    told[0].options?.action?.onClick()
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 41, tab: 'communications' } })
  })

  it('finds another client, and remembers the sender for them', async () => {
    const { bridge, user } = await open('Attach…', [], { 'clients.search': () => ok([{ id: 60, code: 'CL0160', name: 'Quay Test LLP', type: 'llp', status: 'active', noLonger: null, matchedOn: null, sameName: false }]) })
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    expect(screen.getByText('Choose the client.')).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /Remember/ })).toBeNull()
    await user.type(screen.getByRole('combobox', { name: /Client/ }), 'Quay')
    await user.click(await screen.findByRole('option', { name: /Quay Test LLP/ }))
    expect((screen.getByRole('checkbox', { name: /Remember this sender/ }) as HTMLInputElement).checked).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    await waitFor(() => expect(callsTo(bridge, 'messages.fileToClient')).toEqual([{ id: 7, clientId: 60, files: FOLDER, remember: true }]))
  })

  it('finds an open enquiry, and has nothing to remember for one', async () => {
    const { bridge, user } = await open('Attach…', [HARBOUR], {
      // As many as the client picker offers, however many there are.
      'enquiries.list': () => ok(enquiries([enquiryRow({ id: 9, name: 'Birch Bakery Ltd' }), ...Array.from({ length: 9 }, (_, i) => enquiryRow({ id: 20 + i, name: `Birch ${i}` }))])),
      'messages.fileToEnquiry': () => ok({ enquiryId: 9, keptInstead: [{ name: 'Letter.pdf', reason: 'There is no room.' }] })
    })
    await user.click(screen.getByRole('radio', { name: /An open enquiry/ }))
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    expect(screen.getByText('Choose the enquiry.')).toBeTruthy()
    await user.type(screen.getByRole('combobox', { name: /Open enquiry/ }), 'Birch')
    await screen.findByRole('option', { name: /Birch Bakery Ltd/ })
    expect(screen.getAllByRole('option', { name: /^Birch/ })).toHaveLength(6)
    await user.click(screen.getByRole('option', { name: /Birch Bakery Ltd/ }))
    expect(callsTo(bridge, 'enquiries.list').at(-1)).toEqual({ status: 'open', text: 'Birch', page: 1 })
    expect(screen.queryByRole('checkbox', { name: /Remember/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    await waitFor(() => expect(callsTo(bridge, 'messages.fileToEnquiry')).toEqual([{ id: 7, enquiryId: 9, files: FOLDER }]))
    await waitFor(() => expect(told.map((t) => t.words)).toEqual(['Attached to Birch Bakery Ltd’s enquiry', 'Letter.pdf is kept encrypted with the enquiry instead']))
  })

  it('keeps files encrypted where there are no client folders, asks nothing of a remembered sender, and says why it is refused', async () => {
    const { bridge, user, dealtWith } = await open('Attach…', [{ ...HARBOUR, remembered: true }], { 'messages.fileToClient': () => refuse('conflict', 'Letter.pdf couldn’t be written, so the message still waits.') }, false)
    expect(screen.queryByRole('checkbox', { name: /Remember/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Attach' }))
    expect(await screen.findByText('Letter.pdf couldn’t be written, so the message still waits.')).toBeTruthy()
    expect(callsTo(bridge, 'messages.fileToClient')).toEqual([{ id: 7, clientId: 41, files: [{ id: 1, to: 'encrypted', category: 'general' }, { id: 2, to: 'encrypted', category: 'general' }] }])
    expect(dealtWith).not.toHaveBeenCalled()
  })
})

describe('dealing with the last message of the list', () => {
  // The app hears that a message was dealt with before the call that did it answers, and the message can't be read any more.
  const last = (calls: Record<string, () => unknown>): void => {
    let there = true
    let say: ReturnType<typeof hearEvents> | null = null
    const gone = (answer: () => unknown) => async (): Promise<unknown> => {
      there = false
      say?.('messages.changed', { at: '2026-12-30T10:00:00.000Z' })
      await new Promise((resolve) => setTimeout(resolve, 60))
      return answer()
    }
    const bridge = installBridge({
      'messages.held': () => ok(page(there ? [row()] : [])),
      'messages.get': () => (there ? ok(message({ files: [] })) : refuse('not_found', 'That message is no longer here.')),
      'messages.candidates': () => (there ? ok([]) : refuse('not_found', 'That message is no longer here.')),
      'enquiries.duplicates': () => ok(NOBODY),
      'clients.filterOptions': () => ok({ people: [], partners: [], services: [], canAssign: true, canImport: true }),
      ...Object.fromEntries(Object.entries(calls).map(([channel, answer]) => [channel, gone(answer) as never]))
    })
    say = hearEvents(bridge)
    renderWithApp(<ReviewTab />)
  }

  it('says how a dialog’s step went, though the list is empty by then', async () => {
    last({ 'messages.fileToEnquiry': () => ok({ enquiryId: 12, keptInstead: [] }) })
    await userEvent.click(await screen.findByTestId('review-row'))
    await userEvent.click(await screen.findByRole('button', { name: 'New enquiry…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Make the enquiry' }))
    await waitFor(() => expect(told.map((t) => t.words)).toEqual(['Ann Lee added to the enquiries']))
    expect(await screen.findByText('Nothing to review')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('never says a message is gone while this PC dismisses it', async () => {
    const seen: string[] = []
    const watch = new MutationObserver(() => document.body.textContent?.includes('no longer here') && seen.push('gone'))
    last({ 'messages.dismiss': () => ok(undefined) })
    await userEvent.click(await screen.findByTestId('review-row'))
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss…' }))
    watch.observe(document.body, { childList: true, subtree: true, characterData: true })
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(told.map((t) => t.words)).toEqual(['The message is dismissed']))
    expect(await screen.findByText('Nothing to review')).toBeTruthy()
    watch.disconnect()
    expect(seen).toEqual([])
  })
})
