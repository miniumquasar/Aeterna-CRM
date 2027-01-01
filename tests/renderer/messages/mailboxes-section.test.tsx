// @vitest-environment jsdom
/** Settings → Mailboxes (block 11D; src/renderer/src/screens/settings/MailboxesSection.tsx): how each stands, checking them now, and adding, trying, changing and removing one. Everyone is made up. */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mailbox, MailStatus } from '@shared/contracts/mailboxes'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import type { Role } from '@shared/domain/roles'
import MailboxesSection from '@renderer/screens/settings/MailboxesSection'
import { checkWords } from '@renderer/screens/messages/useCheckMail'
import { sectionsFor } from '@renderer/screens/settings/sections'
import { toast } from '@renderer/stores/toast'
import { callsTo, hearEvents, installBridge, ok, refuse, renderWithApp, type Answer } from './kit'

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

const mailbox = (over: Partial<Mailbox> = {}): Mailbox => ({
  id: 1, name: 'Office', address: 'office@alder.example', service: 'imap', account: null, host: 'imap.alder.example', port: 993, security: 'tls', username: 'office@alder.example', readsSent: true, readFrom: '2026-12-01',
  paused: false, lastCheckedAt: '2026-12-30T09:00:00.000Z', lastReadAt: '2026-12-30T09:00:00.000Z', problem: null, ...over
})
const status = (over: Partial<MailStatus> = {}): MailStatus => ({ mailboxes: 1, checking: false, lastCheckedAt: '2026-12-30T09:00:00.000Z', stopped: null, problems: [], ...over })
const CHECK = { read: 3, filed: 2, waiting: 1, leftOut: 0, problems: [] }

async function open(rows: Mailbox[], over: Record<string, Answer> = {}, role: Role = 'partner') {
  const bridge = installBridge({ 'mailboxes.list': () => ok(rows), 'mailboxes.status': () => ok(status({ mailboxes: rows.length })), ...over }, role)
  const tell = hearEvents(bridge)
  renderWithApp(<MailboxesSection />)
  await screen.findByText(/^Mailboxes are read shortly after/)
  return { bridge, tell, user: userEvent.setup() }
}
const box = (name: RegExp | string): HTMLInputElement => screen.getByLabelText(name)
const fill = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.type(box('Email address'), 'office@alder.example')
  await user.type(box('Server'), 'imap.alder.example')
  await user.type(box(/^Password/), ' made up ')
}

describe('where it is listed', () => {
  it('is for managers and partners, after Email, only while mailboxes are read', () => {
    const ids = (enquiries: boolean, mailboxes: boolean): string[] => sectionsFor({ ...FILES_AND_MESSAGES, enquiries, mailboxes }).map((s) => s.id)
    expect([ids(false, true), ids(true, false)].some((list) => list.includes('mailboxes'))).toBe(false)
    const on = ids(true, true)
    expect(on[on.indexOf('email') + 1]).toBe('mailboxes')
    expect(on.filter((id) => id !== 'mailboxes')).toEqual(ids(true, false))
    expect(sectionsFor({ ...FILES_AND_MESSAGES, enquiries: true, mailboxes: true }).find((s) => s.id === 'mailboxes')?.minRole).toBe('manager')
  })
})

describe('the mailboxes', () => {
  it('say how each stands, and what is wrong with one', async () => {
    await open([mailbox(), mailbox({ id: 2, name: 'Old', paused: true, problem: 'Something old.' }), mailbox({ id: 3, name: 'New', lastReadAt: null, readsSent: false }), mailbox({ id: 4, name: 'Accounts', problem: 'The password isn’t right.' })])
    const states = screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))
    expect(states.map((cells) => cells[2])).toEqual(['Read', 'Paused', 'Not read yet', 'Needs a look'])
    expect(states[3][0]).toContain('The password isn’t right.')
    expect(states[1][0]).not.toContain('Something old.')
    expect(states[2][1]).toBe('Inbox alone')
  })

  it('are checked now, and what came of it is said', async () => {
    const { bridge, user } = await open([mailbox()], { 'mailboxes.check': () => ok(CHECK) })
    await user.click(screen.getByRole('button', { name: 'Check now' }))
    await waitFor(() => expect(told).toEqual(['The mailboxes were checked: 2 emails went on a record and 1 email waits on the review list.']))
    expect(callsTo(bridge, 'mailboxes.check')).toHaveLength(1)
    expect(checkWords({ ...CHECK, read: 0 })).toBe('Nothing new.')
    expect(checkWords({ ...CHECK, filed: 0, waiting: 0, leftOut: 3 })).toBe('Nothing new for a client or the review list.')
    expect(checkWords({ ...CHECK, filed: 0, waiting: 0, returned: 1 })).toBe('1 email you sent came back; the conversation says why.')
    expect(checkWords({ ...CHECK, filed: 2, waiting: 0, returned: 2 })).toBe('2 emails went on a record. 2 emails you sent came back; the conversation says why.')
  })

  it('say which couldn’t be read, and why a check was refused', async () => {
    let answer = ok({ ...CHECK, read: 0, problems: [{ mailbox: 'Office', problem: 'The connection was lost.' }] })
    const { user } = await open([mailbox()], { 'mailboxes.check': () => answer })
    await user.click(screen.getByRole('button', { name: 'Check now' }))
    await waitFor(() => expect(told).toEqual(['Office couldn’t be read to the end: The connection was lost.']))
    answer = refuse('conflict', 'A made-up refusal.')
    await user.click(screen.getByRole('button', { name: 'Check now' }))
    await waitFor(() => expect(told[1]).toBe('The mailboxes weren’t checked: A made-up refusal.'))
    // What did come in is said as well.
    answer = ok({ ...CHECK, waiting: 2, problems: [{ mailbox: 'Office', problem: 'The connection was lost.' }, { mailbox: 'Accounts', problem: 'x' }] })
    await user.click(screen.getByRole('button', { name: 'Check now' }))
    await waitFor(() => expect(told[2]).toBe('Office and Accounts couldn’t be read to the end: The connection was lost. 2 emails went on a record and 2 emails wait on the review list.'))
  })

  it('show a check somebody else started, and why none can run', async () => {
    let now = status()
    let done = (_: unknown): void => undefined
    const { tell, user } = await open([mailbox()], { 'mailboxes.status': () => ok(now), 'mailboxes.check': () => new Promise((resolve) => (done = resolve)) })
    expect(await screen.findByText(/last checked/)).toBeTruthy()
    // Their own is shown at once, before the app has said that one is running.
    await user.click(screen.getByRole('button', { name: 'Check now' }))
    expect(await screen.findByText(/checking now/)).toBeTruthy()
    done(ok({ ...CHECK, read: 0 }))
    expect(await screen.findByText(/last checked/)).toBeTruthy()
    now = status({ checking: true })
    act(() => tell('mailboxes.changed', { at: 'x' }))
    expect(await screen.findByText(/checking now/)).toBeTruthy()
    now = status({ stopped: 'The client folders can’t be reached, made up.' })
    act(() => tell('mailboxes.changed', { at: 'x' }))
    expect(await screen.findByText('The client folders can’t be reached, made up.')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Check now' }).disabled).toBe(true)
  })

  it('are only looked at by a manager', async () => {
    await open([mailbox()], {}, 'manager')
    expect(screen.queryByRole('button', { name: 'Add a mailbox' })).toBeNull()
    expect(screen.queryByRole('row', { name: 'Change Office' })).toBeNull()
    cleanup()
    await open([], {}, 'manager')
    expect(screen.getByText('A partner adds the practice’s mailbox here.')).toBeTruthy()
  })
})

describe('adding one', () => {
  it('sends what was typed, with the address for its user name and the port for its security', async () => {
    const { bridge, user } = await open([], { 'mailboxes.save': () => ok(mailbox()) })
    await user.click(screen.getByRole('button', { name: 'Add a mailbox' }))
    await fill(user)
    await user.selectOptions(box('Security'), 'starttls')
    await user.click(screen.getByRole('button', { name: 'Add it' }))
    await waitFor(() => expect(told).toEqual(['Office was added: It is read at the next check, or choose Check now.']))
    expect(callsTo(bridge, 'mailboxes.save')).toEqual([
      { values: { name: '', address: 'office@alder.example', host: 'imap.alder.example', port: 143, security: 'starttls', username: 'office@alder.example', password: ' made up ', readsSent: true, readBack: 0 } }
    ])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('leaves a user name and a port that were typed as they are', async () => {
    const { bridge, user } = await open([], { 'mailboxes.save': () => ok(mailbox()), 'mailboxes.try': () => ok({ inbox: 2, sent: 'Sent' }) })
    await user.click(screen.getByRole('button', { name: 'Add a mailbox' }))
    await fill(user)
    await user.clear(box('User name'))
    await user.type(box('User name'), 'alder')
    await user.clear(box('Port'))
    await user.type(box('Port'), '1993')
    await user.click(screen.getByRole('button', { name: 'Try it' }))
    expect(await screen.findByTestId('mailbox-tried')).toBeTruthy()
    // Another address is another mailbox, even with the same user name.
    await user.type(box('Email address'), '.uk')
    expect(screen.queryByTestId('mailbox-tried')).toBeNull()
    await user.selectOptions(box('Security'), 'starttls')
    await user.click(screen.getByRole('button', { name: 'Add it' }))
    await waitFor(() => expect(callsTo(bridge, 'mailboxes.save')).toMatchObject([{ values: { address: 'office@alder.example.uk', username: 'alder', port: 1993, security: 'starttls' } }]))
  })

  it('can be tried first, and what was found goes once it no longer holds', async () => {
    let answer = ok({ inbox: 1204, sent: 'Sent Items' })
    const { user } = await open([], { 'mailboxes.try': () => answer })
    await user.click(screen.getByRole('button', { name: 'Add a mailbox' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Try it' }))
    expect(await screen.findByText('Signed in. The Inbox has 1,204 messages, and what is sent is kept in Sent Items.')).toBeTruthy()
    await user.type(box(/^What you call it/), 'Office')
    expect(screen.getByTestId('mailbox-tried')).toBeTruthy()
    await user.type(box('Server'), '2')
    expect(screen.queryByTestId('mailbox-tried')).toBeNull()
    answer = ok({ inbox: 1, sent: null })
    await user.click(screen.getByRole('button', { name: 'Try it' }))
    expect(await screen.findByText('Signed in. The Inbox has 1 message. The server doesn’t say where sent mail is kept, so only the Inbox is read.')).toBeTruthy()
    answer = refuse('unavailable', 'The mail server didn’t accept the password.')
    await user.click(screen.getByRole('button', { name: 'Try it' }))
    expect(await screen.findByText('The mail server didn’t accept the password.')).toBeTruthy()
    answer = refuse('invalid', 'The port is a number, usually 993.', 'port')
    await user.click(screen.getByRole('button', { name: 'Try it' }))
    expect(await screen.findByText('The port is a number, usually 993.')).toBeTruthy()
    expect(screen.queryByTestId('mailbox-tried')).toBeNull()
  })
})

describe('changing one', () => {
  it('keeps the password that isn’t typed, says what is refused under its box, and can pause it', async () => {
    let refused = true
    const { bridge, user } = await open([mailbox()], { 'mailboxes.save': () => (refused ? refuse('invalid', 'Type the password again.', 'password') : ok(mailbox())) })
    await user.click(screen.getByRole('row', { name: 'Change Office' }))
    expect(screen.queryByLabelText(/^How far back/)).toBeNull()
    await user.click(screen.getByRole('switch', { name: /^Pause it/ }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Type the password again.')).toBeTruthy()
    // It goes as soon as the box is typed in.
    await user.type(box(/^Password/), 'x')
    expect(screen.queryByText('Type the password again.')).toBeNull()
    await user.clear(box(/^Password/))
    refused = false
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(told).toEqual(['Saved']))
    const { id: _id, service: _service, account: _account, readFrom: _from, lastCheckedAt: _at, lastReadAt: _read, problem: _problem, ...values } = mailbox({ paused: true })
    expect(callsTo(bridge, 'mailboxes.save').at(-1)).toEqual({ id: 1, values: { ...values, password: null } })
  })

  it('is stopped only once that is confirmed', async () => {
    const { bridge, user } = await open([mailbox()], { 'mailboxes.remove': () => ok(undefined) })
    await user.click(screen.getByRole('row', { name: 'Change Office' }))
    await user.click(screen.getByRole('button', { name: 'Stop reading it' }))
    const question = await screen.findByRole('alertdialog')
    expect(question.textContent).toContain('What came from it stays on the records')
    await user.click(within(question).getByRole('button', { name: 'Cancel' }))
    expect(callsTo(bridge, 'mailboxes.remove')).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Stop reading it' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stop reading it' }))
    await waitFor(() => expect(told).toEqual(['Office is no longer read']))
    expect(callsTo(bridge, 'mailboxes.remove')).toEqual([{ id: 1 }])
  })
})
