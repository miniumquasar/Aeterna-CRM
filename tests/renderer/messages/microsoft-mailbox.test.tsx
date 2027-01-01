// @vitest-environment jsdom
/** A mailbox at Microsoft 365 in Settings → Mailboxes (block 11I; src/renderer/src/screens/settings/MicrosoftMailboxDialog.tsx): offered by its switch, added by signing in, changed, signed in to again and removed. Everyone is made up. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mailbox } from '@shared/contracts/mailboxes'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import type { Role } from '@shared/domain/roles'
import MailboxesSection from '@renderer/screens/settings/MailboxesSection'
import { toast } from '@renderer/stores/toast'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  for (const tone of ['success', 'warning', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

const INFO: Mailbox = {
  id: 4, name: 'Info', address: 'info@alder.example', service: 'microsoft365', account: 'pat@alder.example', host: 'graph.microsoft.com', port: 443, security: 'tls', username: 'info@alder.example',
  readsSent: true, readFrom: '2026-12-01', paused: false, lastCheckedAt: null, lastReadAt: null, problem: null
}
function open(rows: Mailbox[], over: Record<string, Answer> = {}, { role = 'partner' as Role, on = true } = {}): FakeBridge {
  const bridge = installBridge({ 'mailboxes.list': () => ok(rows), 'mailboxes.status': () => ok({ mailboxes: rows.length, checking: false, lastCheckedAt: null, stopped: null, problems: [] }), ...over }, role)
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, enquiries: true, mailboxes: true, microsoftMailboxes: on } }
  renderWithApp(<MailboxesSection />)
  return bridge
}
const adding = async (): Promise<HTMLElement> => {
  await userEvent.click(await screen.findByTestId('mailbox-add-microsoft'))
  return screen.findByRole('dialog', { name: 'Add a Microsoft 365 mailbox' })
}

describe('a mailbox at Microsoft 365', () => {
  it('is offered beside the others while its switch is on, to a partner', async () => {
    open([])
    expect(await screen.findByText(/or one at Microsoft 365 by signing in there\.$/)).toBeTruthy()
    expect(screen.getByTestId('mailbox-add')).toBeTruthy()
    cleanup()
    open([], {}, { on: false })
    await screen.findByTestId('mailbox-add')
    expect(screen.queryByTestId('mailbox-add-microsoft')).toBeNull()
    expect(screen.queryByText(/Microsoft/)).toBeNull()
    cleanup()
    open([INFO], {}, { role: 'manager' })
    await screen.findByText('info@alder.example')
    expect(screen.queryByTestId('mailbox-add-microsoft')).toBeNull()
  })

  it('is added by signing in, and says to finish in the browser meanwhile', async () => {
    let finish: (value: unknown) => void = () => undefined
    const bridge = open([], { 'mailboxes.signIn': () => new Promise((resolve) => (finish = resolve)) })
    const dialog = await adding()
    await userEvent.type(within(dialog).getByTestId('microsoft-mailbox-address'), ' info@alder.example ')
    await userEvent.type(within(dialog).getByLabelText(/What you call it/), ' Info ')
    await userEvent.selectOptions(within(dialog).getByLabelText(/How far back it is read/), 'From a week ago')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign in at Microsoft' }))
    expect((await within(dialog).findByTestId('mailbox-signing-in')).textContent).toContain('Finish there, within five minutes')
    expect(callsTo(bridge, 'mailboxes.signIn')).toEqual([{ values: { name: 'Info', address: 'info@alder.example', readsSent: true, readBack: 7 } }])
    finish(ok(INFO))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(told).toEqual(['Info was added: It is read at the next check, or choose Check now.'])
  })

  it('stays open with why when it couldn’t be signed in to', async () => {
    let field = ''
    let waits: Promise<unknown> | null = null
    const refused = (): unknown => (field ? refuse('invalid', 'Enter the shared mailbox’s email address.', field) : refuse('unavailable', 'The sign-in was cancelled, or permission wasn’t given.'))
    open([], { 'mailboxes.signIn': () => waits ?? refused() })
    const dialog = await adding()
    const go = (): Promise<void> => userEvent.click(within(dialog).getByRole('button', { name: 'Sign in at Microsoft' }))
    await go()
    expect(await within(dialog).findByText('The sign-in was cancelled, or permission wasn’t given.')).toBeTruthy()
    expect(within(dialog).queryByTestId('mailbox-signing-in')).toBeNull()
    let answer: (value: unknown) => void = () => undefined
    waits = new Promise((resolve) => (answer = resolve))
    await go()
    await within(dialog).findByTestId('mailbox-signing-in')
    expect(within(dialog).queryByText('The sign-in was cancelled, or permission wasn’t given.')).toBeNull()
    field = 'address'
    answer(refused())
    await within(dialog).findByText('Enter the shared mailbox’s email address.')
    waits = null
    await go()
    expect(await within(dialog).findByText('Enter the shared mailbox’s email address.')).toBeTruthy()
    await userEvent.type(within(dialog).getByTestId('microsoft-mailbox-address'), 'x')
    expect(within(dialog).queryByText('Enter the shared mailbox’s email address.')).toBeNull()
  })

  it('opens its own dialog, where its name and what is read of it change', async () => {
    const bridge = open([INFO], { 'mailboxes.save': () => ok(INFO) })
    await userEvent.click(await screen.findByText('info@alder.example'))
    const dialog = await screen.findByRole('dialog', { name: 'Info' })
    expect(dialog.textContent).toContain('info@alder.example, signed in to as pat@alder.example.')
    expect(within(dialog).queryByTestId('microsoft-mailbox-address')).toBeNull()
    expect(within(dialog).queryByLabelText(/^Password/)).toBeNull()
    await userEvent.clear(within(dialog).getByLabelText(/What you call it/))
    await userEvent.type(within(dialog).getByLabelText(/What you call it/), ' Front desk ')
    await userEvent.click(within(dialog).getByRole('switch', { name: /^Read what is sent/ }))
    await userEvent.click(within(dialog).getByRole('switch', { name: /^Pause it/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(told).toEqual(['Saved']))
    expect(callsTo(bridge, 'mailboxes.save')).toEqual([{ id: 4, values: expect.objectContaining({ name: 'Front desk', address: 'info@alder.example', readsSent: false, paused: true }) }])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('starts with what is stored, changes nothing by itself, and stays open with why when it isn’t saved', async () => {
    const bridge = open([{ ...INFO, readsSent: false, paused: true }], { 'mailboxes.save': () => refuse('conflict', 'It was removed on another PC.') })
    await userEvent.click(await screen.findByText('info@alder.example'))
    const dialog = await screen.findByRole('dialog', { name: 'Info' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('It was removed on another PC.')).toBeTruthy()
    expect(callsTo(bridge, 'mailboxes.save')).toEqual([{ id: 4, values: { name: 'Info', address: 'info@alder.example', host: 'graph.microsoft.com', port: 443, security: 'tls', username: 'info@alder.example', readsSent: false, paused: true } }])
    expect(told).toEqual([])
  })

  it('is signed in to again, or no longer read once that is confirmed', async () => {
    let refused = true
    const bridge = open([{ ...INFO, problem: 'Microsoft 365 asks for a new sign-in to this mailbox.' }], {
      'mailboxes.signIn': () => ok(INFO),
      'mailboxes.remove': () => (refused ? refuse('unavailable', 'It can’t be removed while it is being read.') : ok(undefined))
    })
    expect(await screen.findByText('Needs a look')).toBeTruthy()
    await userEvent.click(screen.getByText('info@alder.example'))
    await userEvent.click(await screen.findByTestId('mailbox-sign-in-again'))
    await waitFor(() => expect(told).toEqual(['Signed in again to Info: It is read at the next check, or choose Check now.']))
    expect(callsTo(bridge, 'mailboxes.signIn')).toEqual([{ id: 4 }])
    await userEvent.click(screen.getByText('info@alder.example'))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Info' })).getByRole('button', { name: 'Stop reading it' }))
    const sure = await screen.findByRole('alertdialog', { name: 'Stop reading Info?' })
    expect(sure.textContent).toContain('The app forgets its sign-in.')
    await userEvent.click(within(sure).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'mailboxes.remove')).toEqual([])
    const stop = async (): Promise<void> => {
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Info' })).getByRole('button', { name: 'Stop reading it' }))
      await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Stop reading Info?' })).getByRole('button', { name: 'Stop reading it' }))
    }
    await stop()
    expect(await screen.findByText('It can’t be removed while it is being read.')).toBeTruthy()
    refused = false
    await stop()
    await waitFor(() => expect(told.at(-1)).toBe('Info is no longer read'))
    expect(callsTo(bridge, 'mailboxes.remove')).toEqual([{ id: 4 }, { id: 4 }])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
