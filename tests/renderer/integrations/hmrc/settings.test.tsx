// @vitest-environment jsdom
/**
 * Settings → HMRC with a fake main process (07 §30.1): the section is listed
 * for managers and partners, and draws its loading, empty, error and
 * connected states; a partner connects with the agent reference number they
 * type, and pastes in the HMRC block that came with the licence key. Made-up
 * data only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { roleAtLeast, type Role } from '@shared/domain/roles'
import { HMRC_CONNECT_NOTICE, type HmrcConnectionInfo, type HmrcConnectionStatus, type HmrcLicenceSecretResult, type HmrcSettingsInfo } from '@shared/contracts/hmrc'
import HmrcSection from '@renderer/screens/settings/HmrcSection'
import { SETTINGS_SECTIONS } from '@renderer/screens/settings/sections'
import { Toaster } from '@renderer/components/ui'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../../clients/kit'

const settings: HmrcSettingsInfo = {
  environment: 'sandbox',
  sandbox: { clientId: 'sandbox-client-id', clientSecret: { set: true, hint: null } },
  production: { clientId: null, clientSecret: { set: false, hint: null } },
  canChange: true,
  development: false
}

const connection: HmrcConnectionInfo = {
  id: 7,
  environment: 'sandbox',
  arn: 'XARN1234567',
  scopes: ['read:vat', 'write:vat'],
  grantedAt: '2026-10-01T09:00:00.000Z',
  grantExpiresAt: '2028-04-01T09:00:00.000Z',
  authorityEndsOn: '2028-04-01' as HmrcConnectionInfo['authorityEndsOn'],
  lastRefreshedAt: null,
  status: 'connected',
  connectedBy: { id: 1, name: 'Pat Partner' }
}

function status(over: Partial<HmrcConnectionStatus> = {}): HmrcConnectionStatus {
  return { environment: 'sandbox', connections: [], configured: true, canConnect: true, productionNeedsLicence: true, connecting: false, ...over }
}

function bridge(table: Record<string, Answer>): ReturnType<typeof installBridge> {
  return installBridge({ 'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }), 'hmrcConnection.settings': () => ok(settings), ...table })
}

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the HMRC section in Settings', () => {
  it('is listed, after Companies House, for managers and partners only', () => {
    const section = SETTINGS_SECTIONS.find((s) => s.id === 'hmrc')
    expect(section?.title).toBe('HMRC')
    const ids = SETTINGS_SECTIONS.map((s) => s.id)
    expect(ids.indexOf('hmrc')).toBe(ids.indexOf('companiesHouse') + 1)
    const sees = (role: Role): boolean => roleAtLeast(role, section?.minRole ?? 'partner')
    expect([sees('staff'), sees('manager'), sees('partner')]).toEqual([false, true, true])
  })

  it('says it is reading the connection while the answers are on their way', async () => {
    bridge({ 'hmrcConnection.status': () => new Promise(() => undefined) })
    renderWithApp(<HmrcSection />)
    expect(await screen.findByText('Reading the HMRC connection…')).toBeTruthy()
  })

  it('says when it isn’t connected, with the connect notice above the button', async () => {
    bridge({ 'hmrcConnection.status': () => ok(status()) })
    renderWithApp(<HmrcSection />)
    expect(await screen.findByText('Not connected to HMRC')).toBeTruthy()
    expect(screen.getByTestId('hmrc-environment').textContent).toBe('Sandbox')
    expect(screen.getByTestId('hmrc-account').textContent).toBe('No agent services account is connected.')
    const notice = screen.getByTestId('hmrc-connect-notice')
    expect(notice.textContent).toBe(HMRC_CONNECT_NOTICE)
    expect(notice.compareDocumentPosition(screen.getByTestId('hmrc-connect')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('hmrc-credentials').textContent).toContain('sandbox-client-id')
    expect(screen.queryByTestId('hmrc-replace-credentials')).toBeNull()
  })

  it('says the settings couldn’t be read, and tries again', async () => {
    let fail = true
    const fake = bridge({ 'hmrcConnection.status': () => (fail ? refuse('unavailable', 'The database is busy.') : ok(status())) })
    const user = userEvent.setup()
    renderWithApp(<HmrcSection />)
    // The Diagnostics and API log below say their own channels aren't answered here, each in an alert of its own.
    const alert = within((await screen.findByText('The HMRC settings couldn’t be read')).closest('[role="alert"]') as HTMLElement)
    expect(alert.getByText('The database is busy.')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Not connected to HMRC')).toBeTruthy()
    expect(callsTo(fake, 'hmrcConnection.status').length).toBe(2)
  })

  it('shows a connected agent services account with its card and the Manage authority link', async () => {
    bridge({ 'hmrcConnection.status': () => ok(status({ connections: [connection] })) })
    renderWithApp(<HmrcSection />)
    const card = within(await screen.findByTestId('hmrc-connection-7'))
    expect(screen.getByTestId('hmrc-account').textContent).toBe('Agent services account XARN1234567.')
    expect(card.getAllByText('Connected').length).toBe(2) // the state's badge and the Connected item's label
    expect(card.getByText('read:vat, write:vat')).toBeTruthy()
    expect(card.getByText(/^Authority ends on /)).toBeTruthy()
    expect(card.getByText(/^By Pat Partner, /)).toBeTruthy()
    expect(card.getByRole('link', { name: /Manage authority/ }).getAttribute('href')).toBe('https://test-www.tax.service.gov.uk/applications-manage-authority')
    expect(screen.queryByText('Not connected to HMRC')).toBeNull()
  })

  it('connects the agent reference number a partner types', async () => {
    const fake = bridge({ 'hmrcConnection.status': () => ok(status()), 'hmrcConnection.connect': () => ok(connection) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <HmrcSection />
        <Toaster />
      </>
    )
    await user.type(await screen.findByTestId('hmrc-arn'), 'xarn 1234567')
    await user.click(screen.getByTestId('hmrc-connect'))
    await waitFor(() => expect(callsTo(fake, 'hmrcConnection.connect')).toEqual([{ arn: 'XARN1234567' }]))
    expect(await screen.findByText('Connected to HMRC')).toBeTruthy()
  })

  describe('the HMRC block that came with the licence key', () => {
    const BLOCK = 'AETERNA-HMRC-BLOCK made-up-text'
    const taken = (outcome: HmrcLicenceSecretResult['outcome']): HmrcLicenceSecretResult => ({ outcome, generation: 3, settings })

    function renderSection(table: Record<string, Answer>): ReturnType<typeof installBridge> {
      const fake = bridge({ 'hmrcConnection.status': () => ok(status()), ...table })
      renderWithApp(
        <>
          <HmrcSection />
          <Toaster />
        </>
      )
      return fake
    }

    async function pasteAndSave(user: ReturnType<typeof userEvent.setup>): Promise<void> {
      await user.click(await screen.findByTestId('hmrc-enter-block'))
      await user.type(screen.getByTestId('hmrc-block'), BLOCK)
      await user.click(screen.getByTestId('hmrc-save-block'))
    }

    it('takes a partner’s block in, says so with its generation, and empties the box', async () => {
      const fake = renderSection({ 'hmrcConnection.enterLicenceSecret': () => ok(taken('replaced')) })
      const user = userEvent.setup()
      await pasteAndSave(user)
      await waitFor(() => expect(callsTo(fake, 'hmrcConnection.enterLicenceSecret')).toEqual([{ block: BLOCK }]))
      expect(await screen.findByText('The HMRC secret is taken in')).toBeTruthy()
      expect(screen.getByText(/generation 3/)).toBeTruthy()
      expect(screen.queryByTestId('hmrc-block')).toBeNull()
      await user.click(screen.getByTestId('hmrc-enter-block'))
      expect((screen.getByTestId('hmrc-block') as HTMLTextAreaElement).value).toBe('')
    })

    it('says when the block is already in use', async () => {
      renderSection({ 'hmrcConnection.enterLicenceSecret': () => ok(taken('same')) })
      await pasteAndSave(userEvent.setup())
      expect(await screen.findByText('This HMRC block is already in use')).toBeTruthy()
      expect(screen.queryByTestId('hmrc-block')).toBeNull()
    })

    it('shows a refusal’s sentence under the box, and keeps what was pasted', async () => {
      const sentence = 'This HMRC block was made for another licence key.'
      renderSection({ 'hmrcConnection.enterLicenceSecret': () => refuse('invalid', sentence, 'block') })
      await pasteAndSave(userEvent.setup())
      expect(await screen.findByText(sentence)).toBeTruthy()
      const box = screen.getByTestId('hmrc-block') as HTMLTextAreaElement
      expect(box.value).toBe(BLOCK)
      expect(box.getAttribute('aria-invalid')).toBe('true')
    })

    it('gives a manager the read-only line and no box', async () => {
      installBridge({
        'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
        'hmrcConnection.settings': () => ok({ ...settings, canChange: false }),
        'hmrcConnection.status': () => ok(status({ canConnect: false }))
      })
      renderWithApp(<HmrcSection />)
      expect(await screen.findByText('Supplied with your licence. They can’t be changed here.')).toBeTruthy()
      expect(screen.queryByTestId('hmrc-enter-block')).toBeNull()
      expect(screen.queryByTestId('hmrc-block')).toBeNull()
    })
  })
})
