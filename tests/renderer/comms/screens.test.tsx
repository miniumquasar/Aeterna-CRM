// @vitest-environment jsdom
/**
 * The comms screens with a fake main process: Communications (the
 * conversation list with follow-ups first, a client's timeline, writing an
 * email with a template and Suggest one, logging a call), the client file's
 * Documents tab, the Templates tab and Settings → Email. Made-up data only.
 *
 * The Documents tab on a Mac (block 9I): each row's own icon and drag out,
 * and the read-only note (P9.73i); Cmd+V outside a text box asks for a
 * name and files the clipboard (P9.73j); Open to edit and the edited
 * copies' banners, filed back or thrown away (P9.73k); File from scan inbox,
 * with the folder chosen in the same dialog and the name asked for (P9.73l). With
 * <html data-platform="win32"> the rows are checked against a snapshot
 * recorded before those changes, no Mac channel is called, no paste listener
 * is added and nothing offers Open to edit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientDocuments, ClientTimeline, EditedCopyView, InboxScan, ScanInboxState, Communication, ConversationList, EmailSettings, EmailStatus, EmailTemplate, MergeResult, SuggestResult } from '@shared/contracts/comms'
import { DEFAULT_TEMPLATES } from '@shared/domain/comms'
import ClientDocumentsTab from '@renderer/screens/comms/ClientDocumentsTab'
import CommunicationsScreen from '@renderer/screens/comms/CommunicationsScreen'
import TemplatesTab from '@renderer/screens/comms/TemplatesTab'
import { useCommsState } from '@renderer/screens/comms/commsState'
import EmailSection from '@renderer/screens/settings/EmailSection'
import { useRouter } from '@renderer/stores/router'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, renderWithApp } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', noLonger: null }
const SAM = { id: 3, name: 'Sam Staff' }

function item(over: Partial<Communication>): Communication {
  return {
    id: 10,
    client: CLIENT,
    channel: 'call',
    direction: 'outgoing',
    subject: null,
    body: 'Asked for the September bank statements.',
    preview: 'Asked for the September bank statements.',
    status: 'logged',
    recipients: null,
    sentVia: null,
    messageId: null,
    error: null,
    templateKey: null,
    happenedAt: '2026-10-26T09:00:00.000Z',
    durationMinutes: 12,
    withWhom: 'Jo Alder',
    followUpOn: '2026-10-25',
    followUpDone: null,
    followUpState: 'overdue',
    followUpDaysLeft: -2,
    author: SAM,
    createdAt: '2026-10-26T09:00:00.000Z',
    updatedAt: '2026-10-26T09:00:00.000Z',
    can: { change: true, delete: true },
    ...over
  }
}
const call = item({})
const email = item({ id: 11, channel: 'email', subject: 'Your accounts', body: 'Dear Jo,\n\nYour accounts are ready.', status: 'opened', sentVia: 'mail_app', recipients: 'jo@alder.example', happenedAt: '2026-10-20T10:00:00.000Z', followUpOn: null, followUpState: 'none', followUpDaysLeft: null, durationMinutes: null, withWhom: null, can: { change: false, delete: true } })
const conversations: ConversationList = {
  rows: [
    { client: CLIENT, lastAt: '2026-10-26T09:00:00.000Z', lastChannel: 'call', lastDirection: 'outgoing', lastSummary: 'Asked for the September bank statements.', lastAuthor: SAM, items: 2, openFollowUps: 1, overdueFollowUps: 1, nextFollowUpOn: '2026-10-25', attention: true },
    { client: { id: 2, code: 'CL0002', name: 'Cedar Consulting Ltd', noLonger: null }, lastAt: '2026-10-01T10:00:00.000Z', lastChannel: 'meeting', lastDirection: null, lastSummary: 'Year-end planning', lastAuthor: null, items: 1, openFollowUps: 0, overdueFollowUps: 0, nextFollowUpOn: null, attention: false }
  ],
  total: 2,
  attention: 1,
  today: TODAY
}
const timeline: ClientTimeline = {
  client: { ...CLIENT, email: 'office@alder.example', phone: '0113 496 0000', contacts: [{ id: 5, name: 'Jo Alder', role: 'director', email: 'jo@alder.example', phone: null, mobile: '07700 900123', isPrimary: true }] },
  items: [call, email],
  followUps: [call],
  today: TODAY
}
const status: EmailStatus = { method: 'mail_app', sendsDirectly: false, from: 'the mail app on this computer', ready: true, problem: null, canChange: true }
const templates: EmailTemplate[] = DEFAULT_TEMPLATES.map((t, i) => ({ id: i + 1, key: t.key, name: t.name, channel: t.channel, subject: t.subject, body: t.body, builtIn: true, changed: t.key === 'general_update', placeholders: ['{greeting}'], updatedAt: '2026-10-01T10:00:00.000Z', updatedBy: null }))
const merged: MergeResult = { subject: 'Our invoice INV-0001: payment reminder', body: 'Dear Jo\n\nA gentle reminder about invoice INV-0001.\n\nKind regards\nPat Partner', unfilled: [], values: { client_name: 'Alder Bakeries Ltd', greeting: 'Dear Jo' } }
const suggestions: SuggestResult = {
  client: CLIENT,
  suggestions: [
    { templateKey: 'fee_payment_reminder', templateName: 'Fee Payment Reminder', reason: 'Invoice INV-0001 for £1,200.00 was due on 1 Sep 2026: £1,200.00 is still owed, 56 days late.', urgency: 'overdue', subject: merged.subject, body: merged.body, unfilled: [] },
    { templateKey: 'general_update', templateName: 'General check-in', reason: 'Or just keep in touch.', urgency: 'routine', subject: 'Checking in', body: 'Dear Jo\n\nHello.', unfilled: [] }
  ]
}
const documents: ClientDocuments = {
  client: CLIENT,
  documents: [
    { id: 1, client: CLIENT, fileName: 'Accounts 2026.pdf', extension: 'pdf', category: 'accounts', categoryLabel: 'Accounts', sizeBytes: 245_000, note: null, opensDirectly: true, present: true, addedBy: SAM, addedAt: '2026-10-20T10:00:00.000Z', updatedAt: '2026-10-20T10:00:00.000Z', can: { change: true, delete: true } },
    { id: 2, client: CLIENT, fileName: 'passport.jpg', extension: 'jpg', category: 'identity', categoryLabel: 'Identity (AML)', sizeBytes: 1_200_000, note: 'Expires 2031', opensDirectly: true, present: false, addedBy: SAM, addedAt: '2026-09-01T10:00:00.000Z', updatedAt: '2026-09-01T10:00:00.000Z', can: { change: true, delete: true } }
  ],
  folder: 'C:\\Data\\documents\\CL0001',
  totalBytes: 1_445_000,
  canDelete: true
}
const settings: EmailSettings = {
  method: 'mail_app',
  fromName: 'Alder & Birch LLP',
  replyTo: null,
  smtp: { host: '', port: 587, security: 'starttls', username: '', from: '', hasPassword: false },
  microsoft365: { tenant: '', clientId: '', account: null, connected: false },
  resend: { from: '', hasKey: false },
  canChange: true
}

const base = {
  'comms.conversations': () => ok(conversations),
  'comms.timeline': () => ok(timeline),
  'email.status': () => ok(status),
  'templates.list': () => ok(templates),
  'templates.merge': () => ok(merged),
  'templates.suggest': () => ok(suggestions),
  'clients.search': () => ok([]),
  'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null })
}

beforeEach(() => {
  useRouter.getState().reset()
  useCommsState.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  delete document.documentElement.dataset.platform
  vi.restoreAllMocks()
})

describe('the Communications screen', () => {
  it('lists conversations with the client to follow up first, and opens one', async () => {
    installBridge(base)
    const user = userEvent.setup()
    renderWithApp(<CommunicationsScreen params={{}} />)
    const list = within(await screen.findByRole('list', { name: 'Conversations' }))
    const rows = list.getAllByTestId('conversation-row')
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Alder Bakeries Ltd'), expect.stringContaining('Cedar Consulting Ltd')])
    expect(within(rows[0]).getByText('1 overdue')).toBeTruthy()
    expect(screen.getByText('1 client to follow up')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Choose a client to see their conversation' })).toBeTruthy()
    await user.click(rows[0])
    expect(useRouter.getState().location).toEqual({ id: 'communications', params: { clientId: 1 } })
  })

  it('shows a client’s timeline with its follow-ups, and marks one done', async () => {
    const bridge = installBridge({ ...base, 'comms.completeFollowUp': () => ok(item({ followUpState: 'done', followUpDone: { at: '2026-10-27T10:00:00.000Z', by: SAM } })) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <CommunicationsScreen params={{ clientId: 1 }} />
        <Toaster />
      </>
    )
    expect(await screen.findByRole('heading', { name: /Alder Bakeries Ltd/ })).toBeTruthy()
    expect(screen.getByText('office@alder.example · 0113 496 0000 · 1 contact')).toBeTruthy()
    const items = screen.getAllByTestId('timeline-item')
    expect(items.length).toBe(3) // one in the follow-ups card, two in the conversation
    expect(screen.getAllByText('Follow-up 2 days overdue').length).toBe(2)
    expect(screen.getByText('Opened in the mail app')).toBeTruthy()
    expect(screen.getByText('Your accounts')).toBeTruthy()
    await user.click(screen.getAllByRole('button', { name: 'Follow-up done' })[0])
    await waitFor(() => expect(callsTo(bridge, 'comms.completeFollowUp')).toEqual([{ id: 10, done: true }]))
    expect(await screen.findByText('Followed up')).toBeTruthy()
  })

  it('writes an email from a template, with Suggest one saying why, and opens it in the mail app', async () => {
    const sent = item({ id: 12, channel: 'email', status: 'opened', sentVia: 'mail_app', subject: merged.subject, body: merged.body, recipients: 'jo@alder.example', followUpState: 'none', followUpOn: null })
    const bridge = installBridge({ ...base, 'email.send': () => ok({ outcome: 'opened', via: 'mail_app', communication: sent, error: null, onClipboard: false }) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <CommunicationsScreen params={{ clientId: 1, compose: 'email' }} />
        <Toaster />
      </>
    )
    expect(await screen.findByText(/It opens in the mail app on this computer/)).toBeTruthy()
    const dialog = within(screen.getByRole('dialog', { name: 'New email' }))
    // The link's request is answered once: the address names only the client.
    expect(useRouter.getState().location.params).toEqual({ clientId: 1 })
    expect((dialog.getByTestId('compose-to') as HTMLSelectElement).value).toBe('office@alder.example')
    await user.click(dialog.getByRole('button', { name: 'Suggest one' }))
    const box = within(await screen.findByTestId('compose-suggestions'))
    expect(box.getByText(/Invoice INV-0001 for £1,200.00 was due/)).toBeTruthy()
    await user.click(box.getAllByRole('button', { name: 'Use this' })[0])
    expect((dialog.getByTestId('compose-subject') as HTMLInputElement).value).toBe(merged.subject)
    expect(screen.getByTestId('compose-reason').textContent).toContain('Suggested because: Invoice INV-0001')
    await user.selectOptions(dialog.getByTestId('compose-to'), 'jo@alder.example')
    await user.click(dialog.getByRole('button', { name: 'Open in mail app' }))
    await waitFor(() => expect(callsTo(bridge, 'email.send')).toEqual([{ clientId: 1, to: 'jo@alder.example', cc: null, subject: merged.subject, body: merged.body, templateKey: 'fee_payment_reminder', followUpOn: null }]))
    expect(await screen.findByText('Opened in your mail app')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New email' })).toBeNull())
  })

  it('logs a call with a follow-up', async () => {
    const bridge = installBridge({ ...base, 'comms.log': (req) => ok(item({ ...(req as Partial<Communication>), id: 13 })) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <CommunicationsScreen params={{ clientId: 1 }} />
        <Toaster />
      </>
    )
    await user.click(await screen.findByRole('button', { name: 'Log a call' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Log a call' }))
    await user.type(dialog.getByTestId('log-body'), 'Agreed to send the statements by Friday.')
    await user.click(dialog.getByRole('button', { name: 'In a week' }))
    await user.click(dialog.getByRole('button', { name: 'Log it' }))
    await waitFor(() => expect(callsTo(bridge, 'comms.log')).toHaveLength(1))
    const sent = callsTo(bridge, 'comms.log')[0] as Record<string, unknown>
    expect(sent).toMatchObject({ clientId: 1, channel: 'call', direction: 'outgoing', body: 'Agreed to send the statements by Friday.', durationMinutes: null })
    expect(sent.followUpOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(await within(screen.getByRole('list', { name: 'Messages' })).findByText('Logged')).toBeTruthy()
  })
})

describe('the Templates tab', () => {
  it('lists the templates and offers Reset only for a changed built-in one', async () => {
    installBridge(base)
    const user = userEvent.setup()
    renderWithApp(<TemplatesTab />)
    const table = within(await screen.findByRole('table', { name: 'Templates' }))
    expect(table.getByText('Fee Payment Reminder')).toBeTruthy()
    expect(table.getByText('Built-in, changed')).toBeTruthy()
    await user.click(table.getByRole('row', { name: 'Open the template “General check-in”' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'General check-in' }))
    expect(dialog.getByRole('button', { name: 'Reset to original' })).toBeTruthy()
    expect(dialog.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect((dialog.getByTestId('template-body') as HTMLTextAreaElement).value).toContain('{greeting}')
  })
})

describe('the client file’s Documents tab', () => {
  it('lists documents, adds through the file dialog and opens one', async () => {
    const bridge = installBridge({
      'documents.list': () => ok(documents),
      'documents.add': () => ok({ added: [documents.documents[0]], skipped: [{ name: 'setup.exe', reason: 'Only files can be stored.' }], cancelled: false }),
      'documents.open': () => ok({ shownInFolder: false }),
      'licence.status': () => ok({ readOnly: false })
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ClientDocumentsTab clientId={1} />
        <Toaster />
      </>
    )
    const table = within(await screen.findByRole('table', { name: 'Documents' }))
    expect(table.getByText('Accounts 2026.pdf')).toBeTruthy()
    expect(table.getByText('Missing')).toBeTruthy()
    expect(table.getByText('Expires 2031')).toBeTruthy()
    await user.click(screen.getByTestId('documents-add'))
    await waitFor(() => expect(callsTo(bridge, 'documents.add')).toEqual([{ clientId: 1, category: 'general' }]))
    expect(await screen.findByText('1 document added')).toBeTruthy()
    expect(await screen.findByText('setup.exe wasn’t added')).toBeTruthy()
    await user.click(table.getByRole('row', { name: 'Open Accounts 2026.pdf' }))
    await waitFor(() => expect(callsTo(bridge, 'documents.open')).toEqual([{ id: 1 }]))
  })

  it('on a Mac gives each row in its folder a drag out and the Mac’s icon, and says opened copies are read-only (P9.73i)', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const bridge = installBridge({
      'documents.list': () => ok(documents),
      'documents.fileIcons': () => ok({ jpg: '', pdf: 'data:image/png;base64,cGRm' }),
      'documents.startDrag': () => ok(undefined),
      'documents.open': () => ok({ shownInFolder: false }),
      'licence.status': () => ok({ readOnly: false })
    })
    renderWithApp(<ClientDocumentsTab clientId={1} />)
    const table = within(await screen.findByRole('table', { name: 'Documents' }))
    // Each kind once, by extension only: no file name or path goes to main for an icon.
    await waitFor(() => expect(callsTo(bridge, 'documents.fileIcons')).toEqual([{ exts: ['jpg', 'pdf'] }]))
    expect(screen.getByTestId('documents-read-only-note').textContent).toBe('Opened copies are read-only; use Open to edit to change one.')
    const accounts = table.getByRole('row', { name: 'Open Accounts 2026.pdf' })
    await waitFor(() => expect(accounts.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,cGRm'))
    // Where the Mac gives no icon the row keeps the app's own.
    const passport = table.getByRole('row', { name: 'Open passport.jpg' })
    expect(passport.querySelector('img')).toBeNull()
    expect(passport.querySelector('svg.lucide-image')).not.toBeNull()
    // Only a document that is in its folder can be dragged out.
    const handles = screen.getAllByTestId('document-drag')
    expect(handles.map((h) => h.getAttribute('title'))).toEqual(['Drag Accounts 2026.pdf to Finder or Mail'])
    expect(accounts.contains(handles[0])).toBe(true)
    fireEvent.dragStart(handles[0])
    await waitFor(() => expect(callsTo(bridge, 'documents.startDrag')).toEqual([{ id: 1 }]))
    // Pressing the handle doesn't open the document; nothing offers Preview or Share (OD-143).
    fireEvent.click(handles[0])
    expect(callsTo(bridge, 'documents.open')).toEqual([])
    expect(screen.queryByRole('button', { name: /preview|share/i })).toBeNull()
  })

  it('on a Mac files what Cmd+V pastes on the tab under the name given, and leaves a paste in a text box alone (P9.73j)', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const pasted = { ...documents.documents[0], id: 3, fileName: 'Made-up screenshot.png', extension: 'png', category: 'general' as const, categoryLabel: 'General', sizeBytes: 4_000, note: null }
    let listed = documents
    const bridge = installBridge({
      'documents.list': () => ok(listed),
      'documents.fileIcons': () => ok({}),
      'documents.pasteFromClipboard': () => {
        listed = { ...documents, documents: [pasted, ...documents.documents] }
        return ok(pasted)
      },
      'licence.status': () => ok({ readOnly: false })
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ClientDocumentsTab clientId={1} />
        <Toaster />
      </>
    )
    await screen.findByRole('table', { name: 'Documents' })
    // A paste into a text box is the box's own.
    fireEvent.paste(screen.getByRole('combobox', { name: 'Category for new documents' }))
    const box = document.body.appendChild(document.createElement('input'))
    fireEvent.paste(box)
    box.remove()
    expect(screen.queryByTestId('documents-paste-name')).toBeNull()
    // On the tab itself it asks for a name first.
    fireEvent.paste(document.body)
    const name = await screen.findByTestId('documents-paste-name')
    await user.click(screen.getByTestId('documents-paste-save'))
    expect(await screen.findByText('Give the document a name.')).toBeTruthy()
    expect(callsTo(bridge, 'documents.pasteFromClipboard')).toEqual([])
    // A second paste while the dialog is open is the dialog's.
    fireEvent.paste(name)
    await user.type(name, 'Made-up screenshot')
    await user.click(screen.getByTestId('documents-paste-save'))
    await waitFor(() => expect(callsTo(bridge, 'documents.pasteFromClipboard')).toEqual([{ clientId: 1, name: 'Made-up screenshot' }]))
    expect(await screen.findByText('Document added')).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('documents-paste-name')).toBeNull())
    expect(await within(screen.getByRole('table', { name: 'Documents' })).findByText('Made-up screenshot.png')).toBeTruthy()
  })

  it('on a Mac ignores a paste on the tab while its list is loading, so no paste dialog opens once it arrives (P9.73z)', async () => {
    document.documentElement.dataset.platform = 'darwin'
    let arrive: (answer: unknown) => void = () => undefined
    const bridge = installBridge({
      'documents.list': () => new Promise((resolve) => (arrive = resolve)),
      'documents.fileIcons': () => ok({}),
      'documents.pasteFromClipboard': () => ok(documents.documents[0]),
      'licence.status': () => ok({ readOnly: false })
    })
    renderWithApp(<ClientDocumentsTab clientId={1} />)
    await waitFor(() => expect(callsTo(bridge, 'documents.list')).toHaveLength(1))
    fireEvent.paste(document.body)
    arrive(ok(documents))
    await screen.findByRole('table', { name: 'Documents' })
    // A paste now would ask for a name at once; the one made while loading was dropped, not held.
    await waitFor(() => expect(callsTo(bridge, 'documents.fileIcons')).toHaveLength(1))
    expect(screen.queryByTestId('documents-paste-name')).toBeNull()
    expect(callsTo(bridge, 'documents.pasteFromClipboard')).toEqual([])
  })

  it('on a Mac ignores a paste on the page while the Document dialog is open, so no second dialog opens (P9.73z)', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const bridge = installBridge({
      'documents.list': () => ok(documents),
      'documents.fileIcons': () => ok({}),
      'documents.pasteFromClipboard': () => ok(documents.documents[0]),
      'licence.status': () => ok({ readOnly: false })
    })
    const user = userEvent.setup()
    renderWithApp(<ClientDocumentsTab clientId={1} />)
    const table = within(await screen.findByRole('table', { name: 'Documents' }))
    await user.click(table.getByRole('button', { name: 'Change Accounts 2026.pdf' }))
    await screen.findByRole('dialog', { name: 'Document' })
    // The paste lands on the page body, outside the dialog, so only the tab's busy flag stops it.
    fireEvent.paste(document.body)
    expect(screen.queryByTestId('documents-paste-name')).toBeNull()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(callsTo(bridge, 'documents.pasteFromClipboard')).toEqual([])
  })

  it('on a Mac opens a document to edit, and files its saved copy back as a new version or discards it (P9.73k)', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const filed = { ...documents.documents[0], id: 4, fileName: 'Accounts 2026 (2).pdf' }
    let copies: EditedCopyView[] = []
    const bridge = installBridge({
      'documents.list': () => ok(documents),
      'documents.fileIcons': () => ok({}),
      'documents.openToEdit': () => {
        copies = [{ documentId: 1, clientId: 1, fileName: 'Accounts 2026.pdf', edited: false, madeAt: '2026-10-27T09:00:00.000Z' }]
        return ok(copies[0])
      },
      'documents.editedCopies': () => ok(copies),
      'documents.fileEditedCopy': () => {
        copies = []
        return ok(filed)
      },
      'documents.discardEditedCopy': () => {
        copies = []
        return ok(undefined)
      },
      'licence.status': () => ok({ readOnly: false })
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ClientDocumentsTab clientId={1} />
        <Toaster />
      </>
    )
    const table = within(await screen.findByRole('table', { name: 'Documents' }))
    await waitFor(() => expect(callsTo(bridge, 'documents.editedCopies')).toEqual([{ clientId: 1 }]))
    expect(screen.queryByTestId('edited-copy')).toBeNull()
    // Only a document in its folder can be opened to edit; pressing it doesn't open the read-only copy.
    expect(table.queryByRole('button', { name: 'Open passport.jpg to edit' })).toBeNull()
    await user.click(table.getByRole('button', { name: 'Open Accounts 2026.pdf to edit' }))
    await waitFor(() => expect(callsTo(bridge, 'documents.openToEdit')).toEqual([{ id: 1 }]))
    expect(callsTo(bridge, 'documents.open')).toEqual([])
    // Not saved yet: the banner shows, but there is nothing to file.
    const banner = await screen.findByTestId('edited-copy')
    expect(within(banner).getByText('Edited copy of Accounts 2026.pdf')).toBeTruthy()
    expect((within(banner).getByRole('button', { name: 'File as a new version' }) as HTMLButtonElement).disabled).toBe(true)
    // Saved in Preview, then back to the window: the copies are asked for again and it can be filed.
    copies = [{ ...copies[0], edited: true }]
    window.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect((within(screen.getByTestId('edited-copy')).getByRole('button', { name: 'File as a new version' }) as HTMLButtonElement).disabled).toBe(false))
    await user.click(within(screen.getByTestId('edited-copy')).getByRole('button', { name: 'File as a new version' }))
    await waitFor(() => expect(callsTo(bridge, 'documents.fileEditedCopy')).toEqual([{ id: 1 }]))
    expect(await screen.findByText('Filed as a new version')).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('edited-copy')).toBeNull())
    // A saved copy is thrown away only after asking.
    copies = [{ documentId: 1, clientId: 1, fileName: 'Accounts 2026.pdf', edited: true, madeAt: '2026-10-27T10:00:00.000Z' }]
    window.dispatchEvent(new Event('visibilitychange'))
    await user.click(within(await screen.findByTestId('edited-copy')).getByRole('button', { name: 'Discard' }))
    await user.click(await screen.findByRole('button', { name: 'Discard copy' }))
    await waitFor(() => expect(callsTo(bridge, 'documents.discardEditedCopy')).toEqual([{ id: 1 }]))
    await waitFor(() => expect(screen.queryByTestId('edited-copy')).toBeNull())
  })

  it('on a Mac files a scan from the scan inbox under the name asked for, and chooses the folder from the same dialog (P9.73l)', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const DAY = 86_400_000
    let state: ScanInboxState = { folder: null, syncedBy: null, warning: null }
    let waiting: InboxScan[] = [
      { name: 'Scan 2026-10-27.pdf', sizeBytes: 90_000, modifiedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), ageMs: 2 * 3_600_000 },
      { name: 'Scan 2026-10-24.pdf', sizeBytes: 80_000, modifiedAt: new Date(Date.now() - 3 * DAY).toISOString(), ageMs: 3 * DAY }
    ]
    const filed = { ...documents.documents[0], id: 5, fileName: 'Bank statement.pdf', category: 'general' as const, categoryLabel: 'General' }
    const bridge = installBridge({
      'documents.list': () => ok(documents),
      'documents.fileIcons': () => ok({}),
      'documents.editedCopies': () => ok([]),
      'scanInbox.get': () => ok(state),
      'scanInbox.list': () => ok(waiting),
      'scanInbox.chooseFolder': () => {
        state = { folder: '/Users/made-up/Scans', syncedBy: null, warning: null }
        return ok({ ...state, cancelled: false })
      },
      'scanInbox.file': () => {
        waiting = waiting.filter((x) => x.name !== 'Scan 2026-10-24.pdf')
        return ok({ document: filed, movedToBin: true })
      },
      'licence.status': () => ok({ readOnly: false })
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ClientDocumentsTab clientId={1} />
        <Toaster />
      </>
    )
    await screen.findByRole('table', { name: 'Documents' })
    // Before a folder is chosen nothing is listed; the folder is chosen from the same dialog.
    const open = await screen.findByTestId('scan-inbox-open')
    expect(open.textContent).toBe('File from scan inbox')
    expect(callsTo(bridge, 'scanInbox.list')).toEqual([])
    await user.click(open)
    expect(await screen.findByText('Choose the folder your scanner or Image Capture saves into.')).toBeTruthy()
    await user.click(screen.getByTestId('scan-inbox-choose'))
    await waitFor(() => expect(callsTo(bridge, 'scanInbox.chooseFolder')).toHaveLength(1))
    // Then the count, and the oldest scan's age.
    await waitFor(() => expect(screen.getByTestId('scan-inbox-open').textContent).toBe('File from scan inbox (2)'))
    expect(await screen.findByText('2 scans waiting; the oldest was saved 3 days ago.')).toBeTruthy()
    expect(screen.getByText('Folder: /Users/made-up/Scans')).toBeTruthy()
    // Filing asks for the name, offering the scan's own.
    await user.click(screen.getByRole('button', { name: 'File Scan 2026-10-24.pdf' }))
    const name = (await screen.findByTestId('scan-file-name')) as HTMLInputElement
    expect(name.value).toBe('Scan 2026-10-24')
    await user.clear(name)
    await user.click(screen.getByTestId('scan-file-save'))
    expect(await screen.findByText('Give the document a name.')).toBeTruthy()
    expect(callsTo(bridge, 'scanInbox.file')).toEqual([])
    await user.type(name, 'Bank statement')
    await user.click(screen.getByTestId('scan-file-save'))
    await waitFor(() => expect(callsTo(bridge, 'scanInbox.file')).toEqual([{ name: 'Scan 2026-10-24.pdf', clientId: 1, title: 'Bank statement' }]))
    expect(await screen.findByText('Scan filed')).toBeTruthy()
    // Back to the list, with the filed scan gone.
    await waitFor(() => expect(screen.getByTestId('scan-inbox-open').textContent).toBe('File from scan inbox (1)'))
    expect(screen.queryByTestId('scan-file-name')).toBeNull()
  })

  it('off a Mac adds no paste listener, so Cmd+V on the tab does nothing (P9.73j)', async () => {
    document.documentElement.dataset.platform = 'win32'
    const added = vi.spyOn(document, 'addEventListener')
    const bridge = installBridge({
      'documents.list': () => ok(documents),
      'licence.status': () => ok({ readOnly: false })
    })
    renderWithApp(<ClientDocumentsTab clientId={1} />)
    await screen.findByRole('table', { name: 'Documents' })
    expect(added.mock.calls.filter(([type]) => type === 'paste')).toEqual([])
    fireEvent.paste(document.body)
    expect(screen.queryByTestId('documents-paste-name')).toBeNull()
    expect(callsTo(bridge, 'documents.pasteFromClipboard')).toEqual([])
  })

  it('on Windows draws the rows exactly as before and asks for none of the Mac channels (P9.73i)', async () => {
    document.documentElement.dataset.platform = 'win32'
    const bridge = installBridge({
      'documents.list': () => ok(documents),
      'licence.status': () => ok({ readOnly: false })
    })
    renderWithApp(<ClientDocumentsTab clientId={1} />)
    const table = await screen.findByRole('table', { name: 'Documents' })
    // Recorded on the tab as it was before P9.73i, so a Mac change that reaches Windows fails here.
    expect(table.querySelector('tbody')).toMatchInlineSnapshot(`
      <tbody>
        <tr
          aria-label="Open Accounts 2026.pdf"
          class="group outline-none transition-colors duration-150 cursor-pointer hover:bg-fg/[0.035] focus-visible:bg-accent-soft [&:focus-visible>td:first-child]:shadow-[inset_3px_0_0_0_rgb(var(--focus))]"
          data-row="true"
          tabindex="0"
        >
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-left"
          >
            <span
              class="flex min-w-0 items-center gap-2.5"
            >
              <span
                aria-hidden="true"
                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text"
              >
                <svg
                  aria-hidden="true"
                  class="lucide lucide-file-text"
                  fill="none"
                  height="15"
                  stroke="currentColor"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.8"
                  viewBox="0 0 24 24"
                  width="15"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"
                  />
                  <path
                    d="M14 2v5a1 1 0 0 0 1 1h5"
                  />
                  <path
                    d="M10 9H8"
                  />
                  <path
                    d="M16 13H8"
                  />
                  <path
                    d="M16 17H8"
                  />
                </svg>
              </span>
              <span
                class="min-w-0"
              >
                <span
                  class="flex items-center gap-2"
                >
                  <span
                    class="truncate font-medium text-fg"
                  >
                    Accounts 2026.pdf
                  </span>
                </span>
              </span>
            </span>
          </td>
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-left"
          >
            <span
              class="inline-flex max-w-full items-center whitespace-nowrap rounded-full border font-medium leading-none h-5 gap-1 px-2 text-[11px] bg-fg/[0.07] text-fg-muted border-line/[0.14]"
            >
              <span
                class="truncate"
              >
                Accounts
              </span>
            </span>
          </td>
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-right hidden md:table-cell"
          >
            <span
              class="tabular text-fg-muted"
            >
              239 KB
            </span>
          </td>
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-left hidden lg:table-cell"
          >
            <span
              class="block min-w-0"
            >
              <span
                class="tabular block text-fg"
              >
                20 Oct 2026
              </span>
              <span
                class="inline-flex min-w-0 items-center gap-2"
              >
                <span
                  aria-hidden="true"
                  class="inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold tracking-[0.02em] ring-1 ring-line/15 h-6 w-6 text-[10px]"
                  style="background-image: linear-gradient(140deg, rgb(var(--chart-8) / 0.34), rgb(var(--chart-8) / 0.16)); color: rgb(var(--text));"
                >
                  SS
                </span>
                <span
                  class="truncate"
                >
                  Sam Staff
                </span>
              </span>
            </span>
          </td>
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-right"
          >
            <span
              class="flex justify-end gap-0.5"
              data-print="hide"
            >
              <span
                class="relative inline-flex"
              >
                <button
                  aria-label="Show Accounts 2026.pdf in its folder"
                  class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-ghost h-8 w-8 rounded-[10px]"
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    class="lucide lucide-external-link"
                    fill="none"
                    height="15"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.9"
                    viewBox="0 0 24 24"
                    width="15"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M15 3h6v6"
                    />
                    <path
                      d="M10 14 21 3"
                    />
                    <path
                      d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"
                    />
                  </svg>
                </button>
              </span>
              <span
                class="relative inline-flex"
              >
                <button
                  aria-label="Change Accounts 2026.pdf"
                  class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-ghost h-8 w-8 rounded-[10px]"
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    class="lucide lucide-pencil"
                    fill="none"
                    height="15"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.9"
                    viewBox="0 0 24 24"
                    width="15"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"
                    />
                    <path
                      d="m15 5 4 4"
                    />
                  </svg>
                </button>
              </span>
              <span
                class="relative inline-flex"
              >
                <button
                  aria-label="Delete Accounts 2026.pdf"
                  class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-ghost h-8 w-8 rounded-[10px]"
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    class="lucide lucide-trash lucide-trash-2"
                    fill="none"
                    height="15"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.9"
                    viewBox="0 0 24 24"
                    width="15"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M10 11v6"
                    />
                    <path
                      d="M14 11v6"
                    />
                    <path
                      d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"
                    />
                    <path
                      d="M3 6h18"
                    />
                    <path
                      d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"
                    />
                  </svg>
                </button>
              </span>
            </span>
          </td>
        </tr>
        <tr
          aria-label="Open passport.jpg"
          class="group outline-none transition-colors duration-150 cursor-pointer hover:bg-fg/[0.035] focus-visible:bg-accent-soft [&:focus-visible>td:first-child]:shadow-[inset_3px_0_0_0_rgb(var(--focus))]"
          data-row="true"
          tabindex="-1"
        >
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-left"
          >
            <span
              class="flex min-w-0 items-center gap-2.5"
            >
              <span
                aria-hidden="true"
                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text"
              >
                <svg
                  aria-hidden="true"
                  class="lucide lucide-image"
                  fill="none"
                  height="15"
                  stroke="currentColor"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.8"
                  viewBox="0 0 24 24"
                  width="15"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <rect
                    height="18"
                    rx="2"
                    ry="2"
                    width="18"
                    x="3"
                    y="3"
                  />
                  <circle
                    cx="9"
                    cy="9"
                    r="2"
                  />
                  <path
                    d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"
                  />
                </svg>
              </span>
              <span
                class="min-w-0"
              >
                <span
                  class="flex items-center gap-2"
                >
                  <span
                    class="truncate font-medium text-fg"
                  >
                    passport.jpg
                  </span>
                  <span
                    class="inline-flex max-w-full items-center whitespace-nowrap rounded-full border font-medium leading-none h-5 gap-1 px-2 text-[11px] bg-warning-soft text-warning border-warning/25"
                  >
                    <svg
                      aria-hidden="true"
                      class="lucide lucide-triangle-alert lucide-alert-triangle"
                      fill="none"
                      height="11"
                      stroke="currentColor"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2.2"
                      viewBox="0 0 24 24"
                      width="11"
                      xmlns="http://www.w3.org/2000/svg"
                    >
                      <path
                        d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"
                      />
                      <path
                        d="M12 9v4"
                      />
                      <path
                        d="M12 17h.01"
                      />
                    </svg>
                    <span
                      class="truncate"
                    >
                      Missing
                    </span>
                  </span>
                </span>
                <span
                  class="block truncate text-xs text-fg-muted "
                >
                  Expires 2031
                </span>
              </span>
            </span>
          </td>
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-left"
          >
            <span
              class="inline-flex max-w-full items-center whitespace-nowrap rounded-full border font-medium leading-none h-5 gap-1 px-2 text-[11px] bg-fg/[0.07] text-fg-muted border-line/[0.14]"
            >
              <span
                class="truncate"
              >
                Identity (AML)
              </span>
            </span>
          </td>
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-right hidden md:table-cell"
          >
            <span
              class="tabular text-fg-muted"
            >
              1.1 MB
            </span>
          </td>
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-left hidden lg:table-cell"
          >
            <span
              class="block min-w-0"
            >
              <span
                class="tabular block text-fg"
              >
                1 Sep 2026
              </span>
              <span
                class="inline-flex min-w-0 items-center gap-2"
              >
                <span
                  aria-hidden="true"
                  class="inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold tracking-[0.02em] ring-1 ring-line/15 h-6 w-6 text-[10px]"
                  style="background-image: linear-gradient(140deg, rgb(var(--chart-8) / 0.34), rgb(var(--chart-8) / 0.16)); color: rgb(var(--text));"
                >
                  SS
                </span>
                <span
                  class="truncate"
                >
                  Sam Staff
                </span>
              </span>
            </span>
          </td>
          <td
            class="border-b hairline text-fg group-last:border-b-0 h-8 px-3 py-1 text-right"
          >
            <span
              class="flex justify-end gap-0.5"
              data-print="hide"
            >
              <span
                class="relative inline-flex"
              >
                <button
                  aria-label="Show passport.jpg in its folder"
                  class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-ghost h-8 w-8 rounded-[10px]"
                  disabled=""
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    class="lucide lucide-external-link"
                    fill="none"
                    height="15"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.9"
                    viewBox="0 0 24 24"
                    width="15"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M15 3h6v6"
                    />
                    <path
                      d="M10 14 21 3"
                    />
                    <path
                      d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"
                    />
                  </svg>
                </button>
              </span>
              <span
                class="relative inline-flex"
              >
                <button
                  aria-label="Change passport.jpg"
                  class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-ghost h-8 w-8 rounded-[10px]"
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    class="lucide lucide-pencil"
                    fill="none"
                    height="15"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.9"
                    viewBox="0 0 24 24"
                    width="15"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"
                    />
                    <path
                      d="m15 5 4 4"
                    />
                  </svg>
                </button>
              </span>
              <span
                class="relative inline-flex"
              >
                <button
                  aria-label="Delete passport.jpg"
                  class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-ghost h-8 w-8 rounded-[10px]"
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    class="lucide lucide-trash lucide-trash-2"
                    fill="none"
                    height="15"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.9"
                    viewBox="0 0 24 24"
                    width="15"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M10 11v6"
                    />
                    <path
                      d="M14 11v6"
                    />
                    <path
                      d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"
                    />
                    <path
                      d="M3 6h18"
                    />
                    <path
                      d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"
                    />
                  </svg>
                </button>
              </span>
            </span>
          </td>
        </tr>
      </tbody>
    `)
    expect(screen.queryByTestId('documents-read-only-note')).toBeNull()
    expect(screen.queryAllByTestId('document-drag')).toEqual([])
    expect(callsTo(bridge, 'documents.fileIcons')).toEqual([])
    expect(callsTo(bridge, 'documents.startDrag')).toEqual([])
    // Open to edit and the edited copies are a Mac's only (P9.73k).
    expect(screen.queryByRole('button', { name: /to edit$/ })).toBeNull()
    expect(screen.queryByTestId('edited-copy')).toBeNull()
    expect(callsTo(bridge, 'documents.editedCopies')).toEqual([])
    expect(callsTo(bridge, 'documents.openToEdit')).toEqual([])
    // The scan inbox is a Mac's only (P9.73l).
    expect(screen.queryByTestId('scan-inbox-open')).toBeNull()
    expect(bridge.calls.filter((c) => c.channel.startsWith('scanInbox.'))).toEqual([])
  })
})

describe('Settings → Email', () => {
  it('shows the four ways, reveals the SMTP boxes and saves them', async () => {
    const bridge = installBridge({ 'email.settings': () => ok(settings), 'email.saveSettings': () => ok({ ...settings, method: 'smtp', smtp: { ...settings.smtp, host: 'smtp.example.org', from: 'office@alderbirch.example', hasPassword: true } }), 'licence.status': () => ok({ readOnly: false }) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <EmailSection />
        <Toaster />
      </>
    )
    expect(await screen.findByRole('radio', { name: /Your mail app · in use/ })).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: /SMTP server/ }))
    await user.type(screen.getByRole('textbox', { name: 'Server' }), 'smtp.example.org')
    await user.type(screen.getByRole('textbox', { name: 'Emails come from' }), 'office@alderbirch.example')
    await user.type(screen.getByLabelText('Password'), 'app-password-1234')
    await user.click(screen.getByTestId('email-save'))
    await waitFor(() => expect(callsTo(bridge, 'email.saveSettings')).toHaveLength(1))
    expect(callsTo(bridge, 'email.saveSettings')[0]).toMatchObject({ method: 'smtp', smtp: { host: 'smtp.example.org', port: 587, security: 'starttls', from: 'office@alderbirch.example', password: 'app-password-1234' } })
    expect(await screen.findByText('Email settings saved')).toBeTruthy()
  })
})
