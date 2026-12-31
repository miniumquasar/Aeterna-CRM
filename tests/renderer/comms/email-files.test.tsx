// @vitest-environment jsdom
/** What stage 3 adds to a client's conversation (block 11D): the files that came or went with an email, answering one, and the client's files with a new one. Everyone is made up. */
import { cleanup, fireEvent, screen, waitFor, within, type BoundFunctions, type queries } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import type { Communication, EmailSettings, EmailStatus } from '@shared/contracts/comms'
import type { ClientFile } from '@shared/contracts/files'
import { ClientConversation } from '@renderer/screens/comms/ClientConversation'
import { replyTo } from '@renderer/screens/comms/reply'
import EmailSection from '@renderer/screens/settings/EmailSection'
import { useCommsState } from '@renderer/screens/comms/commsState'
import { COMMS_LIMITS, DEFAULT_TEMPLATES, MOST_EMAIL_FILES } from '@shared/domain/comms'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, hearEvents, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../files/kit'

const MB = 1024 * 1024
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', noLonger: null }
const FROM_JO: Communication = {
  id: 21, client: CLIENT, channel: 'email', direction: 'incoming', subject: 'September statements', body: 'Hello,\n\nThey are attached.\nIs {this} all?', preview: 'Hello', status: 'logged', recipients: null, sentVia: null,
  messageId: '<a@alder.example>', error: null, templateKey: null, happenedAt: '2026-12-29T09:30:00.000Z', durationMinutes: null, withWhom: 'Jo Alder (jo@alder.example)', followUpOn: null, followUpDone: null, followUpState: 'none',
  followUpDaysLeft: null, author: null, createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z', can: { change: false, delete: true },
  files: [{ fileId: 5, name: 'Statement.pdf', sizeBytes: 2048, part: 'file' }, { fileId: null, name: 'Gone.pdf', sizeBytes: 10, part: 'file' }, { fileId: 6, name: 'September statements.eml', sizeBytes: 4096, part: 'email' }]
}
const status = (how: 'attached' | 'dragged' | 'refused' | null, over: Partial<EmailStatus> = {}): EmailStatus => ({
  method: 'smtp', sendsDirectly: true, from: 'Alder & Birch LLP <office@practice.example> via SMTP', ready: true, problem: null, canChange: true, ...(how ? { files: { how, mostBytes: 20 * MB } } : {}), ...over
})
const FILES: ClientFile[] = [
  file({ id: 31, fileName: 'Accounts 2026.pdf', folder: 'Accounts', sizeBytes: 12 * MB, modifiedAt: '2026-12-20T10:00:00.000Z' }),
  file({ id: 32, fileName: 'Tax return.pdf', folder: 'Tax', sizeBytes: 9 * MB, modifiedAt: '2026-12-22T10:00:00.000Z' }),
  file({ id: 33, fileName: 'Passport.jpg', folder: '', subFolder: null, state: 'sealed', sizeBytes: MB, modifiedAt: null, addedAt: '2026-12-01T10:00:00.000Z', documentId: 4 }),
  file({ id: 34, fileName: 'Lost.pdf', state: 'missing', missingSince: '2026-12-01T10:00:00.000Z' })
]
type Dialog = BoundFunctions<typeof queries>
const told: string[] = []

beforeEach(() => {
  told.length = 0
  useCommsState.getState().reset()
  for (const tone of ['success', 'warning', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

function conversation(table: Record<string, Answer> = {}, { items = [FROM_JO], how = 'attached' as 'attached' | 'dragged' | 'refused' | null, switches = {}, hear = (_: FakeBridge): void => undefined } = {}): FakeBridge {
  const contacts = [{ id: 5, name: 'Jo Alder', role: 'director', email: 'Jo@alder.example', phone: null, mobile: null, isPrimary: true }]
  const bridge = installBridge({
    'comms.timeline': () => ok({ client: { ...CLIENT, email: 'office@alder.example', phone: null, contacts }, items, followUps: [], today: '2026-12-30' }),
    'email.status': () => ok(status(how)), 'templates.list': () => ok([]), 'templates.merge': () => ok({ subject: '', body: '', unfilled: [], values: {} }),
    'files.list': () => ok(clientFiles({ files: FILES })), 'files.open': () => ok({}),
    'email.send': () => ok({ outcome: 'sent', via: 'smtp', communication: { ...FROM_JO, id: 22, recipients: 'Jo@alder.example' }, error: null, onClipboard: false }),
    ...table
  })
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, clientFolders: true, enquiries: true, mailboxes: true, ...switches } }
  hear(bridge)
  renderWithApp(<ClientConversation clientId={1} place="clientFile" />)
  return bridge
}
const compose = async (button = 'conversation-email'): Promise<Dialog> => {
  await userEvent.click(await screen.findByTestId(button))
  const dialog = await screen.findByRole('dialog', { name: 'New email' })
  await within(dialog).findByTestId('compose-body')
  return within(dialog)
}

describe('the files that came with an email', () => {
  it('are named, and open from the conversation; one the client no longer has is only named', async () => {
    const bridge = conversation({ 'files.open': (req) => ((req as { id: number }).id === 6 ? refuse('NOT_FOUND', 'It isn’t in the folder any more.') : ok({})) })
    const list = within(await screen.findByRole('list', { name: 'Files with it' }))
    await userEvent.click(list.getByRole('button', { name: 'Open Statement.pdf' }))
    expect(list.getByText('· not among the client’s files')).toBeTruthy()
    expect(list.queryByRole('button', { name: 'Open Gone.pdf' })).toBeNull()
    await userEvent.click(list.getByRole('button', { name: 'Open September statements.eml' }))
    await waitFor(() => expect(told).toEqual(['September statements.eml couldn’t be opened: It isn’t in the folder any more.']))
    expect(callsTo(bridge, 'files.open')).toEqual([{ id: 5 }, { id: 6 }])
  })

  it('are only named while client folders are off, and an email isn’t answered while no mailbox is read', async () => {
    conversation({}, { switches: { clientFolders: false, mailboxes: false } })
    expect(within(await screen.findByRole('list', { name: 'Files with it' })).queryByRole('button')).toBeNull()
    expect(screen.queryByTestId('timeline-reply')).toBeNull()
  })

  it('show again when a message is put on the record by itself', async () => {
    let send: ReturnType<typeof hearEvents> | undefined
    const bridge = conversation({}, { hear: (b) => void (send = hearEvents(b)) })
    await screen.findByTestId('timeline-reply')
    const before = callsTo(bridge, 'comms.timeline').length
    send?.('messages.changed', {})
    await waitFor(() => expect(callsTo(bridge, 'comms.timeline').length).toBeGreaterThan(before))
  })
})

describe('an answer to an email', () => {
  it('goes to whoever wrote it, with its subject and its words, and says which email it answers', async () => {
    const bridge = conversation()
    const dialog = await compose('timeline-reply')
    const body = dialog.getByTestId<HTMLTextAreaElement>('compose-body')
    expect(dialog.getByTestId<HTMLSelectElement>('compose-to').value).toBe('Jo@alder.example')
    expect(dialog.getByTestId<HTMLInputElement>('compose-subject').value).toBe('Re: September statements')
    expect(body.value).toMatch(/^\n\nOn 29 Dec 2026.*, Jo Alder \(jo@alder\.example\) wrote:\n> Hello,\n>\n> They are attached\.\n> Is \{this\} all\?$/)
    // What is quoted isn't something left to fill in, and isn't a message either.
    expect(dialog.queryByTestId('compose-blanks')).toBeNull()
    await userEvent.click(dialog.getByTestId('compose-send'))
    expect(await dialog.findByText('Write the message.')).toBeTruthy()
    await userEvent.type(body, 'Yes, thank you.', { initialSelectionStart: 0, initialSelectionEnd: 0 })
    await userEvent.click(dialog.getByTestId('compose-send'))
    await waitFor(() => expect(callsTo(bridge, 'email.send')).toHaveLength(1))
    expect(callsTo(bridge, 'email.send')[0]).toMatchObject({ clientId: 1, to: 'Jo@alder.example', subject: 'Re: September statements', body: expect.stringMatching(/^Yes, thank you\.\n\nOn /), answers: 21 })
    expect(callsTo(bridge, 'email.send')[0]).not.toHaveProperty('files')
  })

  it('gives way to a template without asking, until something has been written', async () => {
    const [t] = DEFAULT_TEMPLATES
    const template = { id: 1, key: t.key, name: t.name, channel: t.channel, subject: t.subject, body: t.body, builtIn: true, changed: false, placeholders: [], updatedAt: null }
    conversation({ 'templates.list': () => ok([template]), 'templates.merge': () => ok({ subject: 'From the template', body: 'Its own words.', unfilled: [], values: {} }) })
    const dialog = await compose('timeline-reply')
    const body = dialog.getByTestId<HTMLTextAreaElement>('compose-body')
    await userEvent.selectOptions(dialog.getByTestId('compose-template'), t.key)
    await waitFor(() => expect(body.value).toBe('Its own words.'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('goes to an address the client’s record doesn’t have, typed in for the person to check', async () => {
    conversation({}, { items: [{ ...FROM_JO, withWhom: 'Sam Reed (sam@elsewhere.example)' }] })
    const dialog = await compose('timeline-reply')
    expect(dialog.getByTestId<HTMLInputElement>('compose-to-other').value).toBe('sam@elsewhere.example')
  })

  it('doesn’t say Re: twice, and quotes no more than leaves room to write', () => {
    const start = replyTo({ subject: 'RE: Hello', body: 'x'.repeat(COMMS_LIMITS.body), withWhom: null, happenedAt: FROM_JO.happenedAt })
    expect([start.subject, start.to]).toEqual(['RE: Hello', null])
    expect(start.body.length).toBeLessThan(COMMS_LIMITS.body * 0.6)
    expect(replyTo({ ...FROM_JO, subject: 'x'.repeat(COMMS_LIMITS.subject), withWhom: 'Jo Alder ( Jo@Alder.Example )' })).toMatchObject({ subject: expect.stringMatching(new RegExp(`^.{${COMMS_LIMITS.subject}}$`)), to: 'jo@alder.example' })
    expect(replyTo({ subject: null, body: '', withWhom: 'jo@alder.example', happenedAt: FROM_JO.happenedAt })).toMatchObject({ subject: 'Re:', to: 'jo@alder.example' })
  })
})

describe('the client’s files with an email', () => {
  const write = async (dialog: Dialog): Promise<void> => {
    await userEvent.type(dialog.getByTestId('compose-subject'), 'Your accounts')
    await userEvent.type(dialog.getByTestId('compose-body'), 'They are attached.')
  }

  it('are found by name or folder, the newest first, and go by their numbers', async () => {
    const bridge = conversation()
    const dialog = await compose()
    expect(callsTo(bridge, 'files.list')).toEqual([])
    await userEvent.click(dialog.getByTestId('compose-files'))
    const list = within(dialog.getByTestId('compose-file-list'))
    const names = (await list.findAllByRole('checkbox')).map((box) => (box as HTMLInputElement).labels?.[0]?.textContent)
    expect(names).toEqual(['Tax return.pdf', 'Accounts 2026.pdf', 'Passport.jpg'].map((name) => expect.stringContaining(name)))
    await userEvent.type(list.getByRole('searchbox', { name: 'Find a file' }), 'ACCOUNTS pdf')
    expect(list.getAllByRole('checkbox')).toHaveLength(1)
    await userEvent.click(list.getByRole('checkbox'))
    await userEvent.clear(list.getByRole('searchbox'))
    await userEvent.click(list.getByRole('checkbox', { name: /Passport/ }))
    expect(dialog.getByText(/^2 files, 13(\.0)? MB\. A sealed file goes as an ordinary copy/)).toBeTruthy()
    await write(dialog)
    await userEvent.click(dialog.getByTestId('compose-send'))
    await waitFor(() => expect(callsTo(bridge, 'email.send')[0]).toMatchObject({ files: [31, 33] }))
    expect(callsTo(bridge, 'email.send')[0]).not.toHaveProperty('answers')
    expect(told).toEqual(['Email sent: To Jo@alder.example.'])
  })

  it('are found by the folder they are in, and one that is ticked again is left out', async () => {
    const bridge = conversation({ 'files.list': () => ok(clientFiles({ files: [...FILES, file({ id: 40, fileName: 'Letter.pdf', folder: 'Correspondence', sizeBytes: 10 })] })) })
    const dialog = await compose()
    await userEvent.click(dialog.getByTestId('compose-files'))
    await dialog.findAllByRole('checkbox')
    await userEvent.type(dialog.getByRole('searchbox', { name: 'Find a file' }), 'corresp')
    const box = dialog.getByRole('checkbox', { name: /Letter/ })
    await userEvent.click(box)
    expect(within(dialog.getByRole('list', { name: 'Attached' })).getByText('Letter.pdf')).toBeTruthy()
    await userEvent.click(box)
    expect(dialog.queryByRole('list', { name: 'Attached' })).toBeNull()
    await write(dialog)
    await userEvent.click(dialog.getByTestId('compose-send'))
    await waitFor(() => expect(callsTo(bridge, 'email.send')).toHaveLength(1))
    expect(callsTo(bridge, 'email.send')[0]).not.toHaveProperty('files')
  })

  it('are listed fifty at a time, and twenty of them are as many as one email takes', async () => {
    const many = Array.from({ length: 60 }, (_, i) => file({ id: 100 + i, fileName: `Receipt ${i}.pdf`, folder: 'Accounts', sizeBytes: 10 }))
    conversation({ 'files.list': () => ok(clientFiles({ files: many })) })
    const dialog = await compose()
    await userEvent.click(dialog.getByTestId('compose-files'))
    const boxes = (await dialog.findAllByRole('checkbox')) as HTMLInputElement[]
    expect([boxes.length, dialog.getByText(/^10 more files\./) !== null]).toEqual([50, true])
    for (const box of boxes.slice(0, MOST_EMAIL_FILES)) fireEvent.click(box)
    expect(dialog.getByText(/files is as many as one email takes/)).toBeTruthy()
    expect([boxes[0].disabled, boxes[MOST_EMAIL_FILES].disabled]).toEqual([false, true])
  })

  it('aren’t sent when they come to more than an email takes, until some are left out', async () => {
    const bridge = conversation()
    const dialog = await compose()
    await userEvent.click(dialog.getByTestId('compose-files'))
    await userEvent.click(await dialog.findByRole('checkbox', { name: /Tax return/ }))
    await userEvent.click(dialog.getByRole('checkbox', { name: /Accounts 2026/ }))
    await write(dialog)
    await userEvent.click(dialog.getByTestId('compose-send'))
    expect((await dialog.findAllByText(/Together they come to 21(\.0)? MB, and an email takes at most 20(\.0)? MB\. Leave some out\./)).length).toBe(2)
    expect(callsTo(bridge, 'email.send')).toEqual([])
    await userEvent.click(dialog.getByRole('button', { name: 'Leave out Tax return.pdf' }))
    await userEvent.click(dialog.getByTestId('compose-send'))
    await waitFor(() => expect(callsTo(bridge, 'email.send')[0]).toMatchObject({ files: [31] }))
  })

  it('are shown to drag in where the mail app sends, and it is said', async () => {
    conversation({ 'email.send': () => ok({ outcome: 'opened', via: 'mail_app', communication: FROM_JO, error: null, onClipboard: false, filesShown: true }) }, { how: 'dragged' })
    const dialog = await compose()
    await userEvent.click(dialog.getByTestId('compose-files'))
    await userEvent.click(await dialog.findByRole('checkbox', { name: /Tax return/ }))
    // The limit is of what the app sends itself, so more than it can be shown.
    await userEvent.click(dialog.getByRole('checkbox', { name: /Accounts 2026/ }))
    expect(dialog.getByText(/drag them into the email it opens/)).toBeTruthy()
    await write(dialog)
    await userEvent.click(dialog.getByTestId('compose-send'))
    await waitFor(() => expect(told).toEqual([expect.stringMatching(/^Opened in your mail app: Drag the files into the email from the window they are shown in\./)]))
  })

  it('say when the copy of what was sent isn’t in the client’s folder', async () => {
    conversation({ 'email.send': () => ok({ outcome: 'sent', via: 'smtp', communication: FROM_JO, error: null, onClipboard: false, copyNotKept: 'The client folders can’t be reached.' }) })
    const dialog = await compose()
    await write(dialog)
    await userEvent.click(dialog.getByTestId('compose-send'))
    await waitFor(() => expect(told).toEqual(['Email sent, but its copy isn’t in the client’s folder: The client folders can’t be reached. What it says is in the conversation.']))
  })

  it('aren’t offered where the way of sending takes none, nor while the app sends none', async () => {
    conversation({}, { how: 'refused' })
    expect((await compose()).getByText(/Files can’t go with an email this way/)).toBeTruthy()
    cleanup()
    conversation({}, { how: null })
    const dialog = await compose()
    expect([dialog.queryByTestId('compose-files'), dialog.queryByText(/Files can’t go/)]).toEqual([null, null])
  })

  it('say so when they can’t be read, and when there are none', async () => {
    conversation({ 'files.list': () => refuse('INTERNAL', 'The disk is asleep.') })
    let dialog = await compose()
    await userEvent.click(dialog.getByTestId('compose-files'))
    expect(await dialog.findByText('The client’s files couldn’t be loaded')).toBeTruthy()
    cleanup()
    conversation({ 'files.list': () => ok(clientFiles({ files: [] })) })
    dialog = await compose()
    await userEvent.click(dialog.getByTestId('compose-files'))
    expect(await dialog.findByText('No files yet')).toBeTruthy()
  })
})

describe('what files may come to, in Settings → Email', () => {
  const settings: EmailSettings = {
    method: 'smtp', fromName: 'Alder & Birch LLP', replyTo: null, smtp: { host: 'smtp.practice.example', port: 587, security: 'starttls', username: 'office', from: 'office@practice.example', hasPassword: true },
    microsoft365: { tenant: '', clientId: '', account: null, connected: false }, resend: { from: '', hasKey: false }, filesMb: 20, canChange: true
  }

  it('is changed there, and a refusal is said on its box', async () => {
    const bridge = installBridge({ 'email.settings': () => ok(settings), 'email.saveSettings': () => refuse('INVALID', 'It must be from 1 to 50.', 'filesMb') })
    renderWithApp(<EmailSection />)
    const box = await screen.findByTestId<HTMLInputElement>('email-files-mb')
    await userEvent.clear(box)
    await userEvent.type(box, '9x0')
    await userEvent.click(screen.getByTestId('email-save'))
    expect(await screen.findByText('It must be from 1 to 50.')).toBeTruthy()
    expect(callsTo(bridge, 'email.saveSettings')[0]).toMatchObject({ filesMb: 90 })
  })

  it('isn’t there while the app sends no files, and nothing about it is sent', async () => {
    const { filesMb: _none, ...before } = settings
    const bridge = installBridge({ 'email.settings': () => ok(before), 'email.saveSettings': () => ok(before) })
    renderWithApp(<EmailSection />)
    await userEvent.type(await screen.findByLabelText(/Name emails come from/), '!')
    expect(screen.queryByTestId('email-files-mb')).toBeNull()
    await userEvent.click(screen.getByTestId('email-save'))
    await waitFor(() => expect(callsTo(bridge, 'email.saveSettings')).toHaveLength(1))
    expect(callsTo(bridge, 'email.saveSettings')[0]).not.toHaveProperty('filesMb')
  })
})
