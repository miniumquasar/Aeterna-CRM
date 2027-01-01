// @vitest-environment jsdom
/** Settings → Email while mailboxes at Microsoft 365 can be read (block 11I): the practice's registration there can be entered whichever way emails go out. Everyone is made up. */
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmailSettings } from '@shared/contracts/comms'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import EmailSection from '@renderer/screens/settings/EmailSection'
import { toast } from '@renderer/stores/toast'
import { callsTo, installBridge, ok, renderWithApp, type FakeBridge } from '../files/kit'

const SAVED: EmailSettings = {
  method: 'mail_app', fromName: 'Alder & Birch LLP', replyTo: null,
  smtp: { host: '', port: 587, security: 'starttls', username: '', from: '', hasPassword: false },
  microsoft365: { tenant: '', clientId: '', connected: false, account: null }, resend: { from: '', hasKey: false }, filesMb: 20
} as EmailSettings
const APP = '1a2b3c4d-0000-4000-8000-00000000abcd'

beforeEach(() => void vi.spyOn(toast, 'success').mockImplementation(() => 0))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

async function section(over: Partial<EmailSettings> = {}, switches = {}): Promise<FakeBridge> {
  const bridge = installBridge({ 'email.settings': () => ok({ ...SAVED, ...over }), 'email.saveSettings': () => ok({ ...SAVED, ...over }), 'groupMessages.settings': () => ok({ seconds: 20 }) })
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, clientFolders: true, enquiries: true, mailboxes: true, microsoftMailboxes: true, ...switches } }
  renderWithApp(<EmailSection />)
  await screen.findByRole('radio', { name: /^Your mail app/ })
  return bridge
}
const steps = (): string => screen.getByRole('list').textContent ?? ''

describe('the practice’s registration at Microsoft 365', () => {
  it('can be entered and saved while emails go out another way, with no sign-in for sending', async () => {
    const user = userEvent.setup()
    const bridge = await section()
    expect(screen.getByText(/^For reading mailboxes at Microsoft 365/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Sign in to Microsoft 365/ })).toBeNull()
    await user.type(screen.getByRole('textbox', { name: /^Tenant ID/ }), 'practice.onmicrosoft.example')
    await user.type(screen.getByRole('textbox', { name: 'Application (client) ID' }), APP)
    await user.click(screen.getByRole('button', { name: 'Save email settings' }))
    await waitFor(() => expect(callsTo(bridge, 'email.saveSettings')).toHaveLength(1))
    expect(callsTo(bridge, 'email.saveSettings')[0]).toMatchObject({ method: 'mail_app', microsoft365: { tenant: 'practice.onmicrosoft.example', clientId: APP } })
  })
  it('says which permissions the administrator allows for reading, and what comes next', async () => {
    const user = userEvent.setup()
    await section()
    await user.click(screen.getByRole('button', { name: /^How to register/ }))
    expect(steps()).toContain('Mail.Send and User.Read; and, to read mailboxes here, Mail.Read and Mail.Read.Shared.')
    expect(steps()).toContain('into the boxes above, then save.')
  })
  it('is one panel with the sign-in for sending when emails go out through Microsoft 365', async () => {
    const user = userEvent.setup()
    await section()
    await user.click(screen.getByRole('radio', { name: /Microsoft 365/ }))
    expect(screen.getAllByRole('textbox', { name: 'Application (client) ID' })).toHaveLength(1)
    expect(screen.queryByText(/^For reading mailboxes/)).toBeNull()
    expect(screen.getByRole('button', { name: /Sign in to Microsoft 365/ })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /^How to register/ }))
    expect(steps()).toContain('into the boxes above, then sign in.')
  })
  it('is as it was while such mailboxes can’t be read here', async () => {
    const user = userEvent.setup()
    await section({}, { microsoftMailboxes: false })
    expect(screen.queryByRole('textbox', { name: 'Application (client) ID' })).toBeNull()
    await user.click(screen.getByRole('radio', { name: /Microsoft 365/ }))
    await user.click(screen.getByRole('button', { name: /^How to register/ }))
    expect(steps()).toContain('Delegated: Mail.Send and User.Read. Then')
    expect(steps()).not.toContain('Mail.Read')
  })
})
