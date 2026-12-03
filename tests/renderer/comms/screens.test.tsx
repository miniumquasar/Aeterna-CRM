// @vitest-environment jsdom
/**
 * The comms screens with a fake main process: Communications (the
 * conversation list with follow-ups first, a client's timeline, writing an
 * email with a template and Suggest one, logging a call), the client file's
 * Documents tab, the Templates tab and Settings → Email. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientDocuments, ClientTimeline, Communication, ConversationList, EmailSettings, EmailStatus, EmailTemplate, MergeResult, SuggestResult } from '@shared/contracts/comms'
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
