// @vitest-environment jsdom
/**
 * Settings → HMRC with a fake main process (07 §30.1): the section is listed
 * for managers and partners, and draws its loading, empty, error and
 * connected states; a partner connects with the agent reference number they
 * type, and pastes in the HMRC block that came with the licence key; and it
 * places *Sync* (shadow mode and held changes) and *Coverage* (the report)
 * between the connection and the Diagnostics, with a partner's decisions and
 * a manager's read-only view. Made-up data only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { roleAtLeast, type Role } from '@shared/domain/roles'
import {
  HMRC_CONNECT_NOTICE,
  type HmrcConnectionInfo,
  type HmrcConnectionStatus,
  type HmrcHeldChanges,
  type HmrcLicenceSecretResult,
  type HmrcSettingsInfo,
  type HmrcShadowDiff,
  type HmrcSyncCoverage,
  type HmrcSyncStatus
} from '@shared/contracts/hmrc'
import HmrcSection from '@renderer/screens/settings/HmrcSection'
import { SETTINGS_SECTIONS } from '@renderer/screens/settings/sections'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../../clients/kit'

const settings: HmrcSettingsInfo = {
  environment: 'sandbox',
  sandbox: { clientId: 'sandbox-client-id', clientSecret: { set: true, hint: null }, changedAt: null },
  production: { clientId: null, clientSecret: { set: false, hint: null }, changedAt: null },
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

    it('says when the licence last changed the production credentials, and gives no date before it has', async () => {
      const production: HmrcSettingsInfo = {
        ...settings,
        environment: 'production',
        production: { clientId: 'production-client-id', clientSecret: { set: true, hint: null }, changedAt: '2027-02-01T09:30:00.000Z' }
      }
      bridge({ 'hmrcConnection.settings': () => ok(production), 'hmrcConnection.status': () => ok(status({ environment: 'production' })) })
      renderWithApp(<HmrcSection />)
      expect((await screen.findByTestId('hmrc-credentials-supplied')).textContent).toBe('Supplied with your licence; last changed 1 Feb 2027. They can’t be changed here.')
      cleanup()
      bridge({ 'hmrcConnection.settings': () => ok({ ...production, production: { ...production.production, changedAt: null } }), 'hmrcConnection.status': () => ok(status({ environment: 'production' })) })
      renderWithApp(<HmrcSection />)
      expect((await screen.findByTestId('hmrc-credentials-supplied')).textContent).toBe('Supplied with your licence. They can’t be changed here.')
      expect(screen.queryByText(/last changed/)).toBeNull()
    })
  })

  describe('Sync and Coverage', () => {
    const BIRCH = { id: 12, code: 'CL0012', name: 'Birch Joinery Ltd' }

    function syncStatus(canDecide: boolean): HmrcSyncStatus {
      return {
        environment: 'sandbox',
        asAt: '2026-11-02T10:00:00.000Z',
        statusLine: null,
        lastCompletedAt: null,
        runStale: false,
        fed: 1,
        amber: [],
        needsReconnect: false,
        stale: false,
        feed: { mode: 'off', pilot: [], resetAt: null, frozenIf: { off: 0, pilot: 0, all: 1 } },
        ledger: [{ client: BIRCH, looks: 12, since: '2026-10-10T07:00:00.000Z', days: 23, differences: 0, unexplained: 0, ready: true, why: null }],
        needs: { days: 14, looks: 10 },
        signOffs: [],
        canSyncAll: canDecide,
        canDecide
      }
    }

    const shadow = (canExplain: boolean): HmrcShadowDiff => ({ environment: 'sandbox', canExplain, results: [] })

    const held = (canDecide: boolean): HmrcHeldChanges => ({
      environment: 'sandbox',
      canDecide,
      clients: [
        {
          client: BIRCH,
          answers: 2,
          runIds: [42],
          diff: [{ kind: 'vat_return', periodEnd: '2025-12-31', change: 'closed', dueBefore: null, dueAfter: '2026-02-07', statusBefore: 'open', statusAfter: 'filed' }],
          steps: [{ deadlineId: 88, detail: 'Close the VAT return for the period ending 31 Dec 2025 as received' }]
        }
      ]
    })

    const coverage: HmrcSyncCoverage = {
      today: '2026-11-02' as HmrcSyncCoverage['today'],
      clients: 1,
      lines: [{ client: BIRCH, kind: 'vat_return', latest: { deadlineId: 1, periodEnd: '2026-09-30', dueDate: '2026-11-07', status: 'open', from: 'hmrc' }, next: { deadlineId: 2, periodEnd: '2026-12-31', dueDate: '2027-02-07', status: 'open', from: 'hmrc' }, reason: null }],
      unexplained: [],
      fedVat: [{ client: BIRCH, latest: 'hmrc', next: 'hmrc', ok: true }],
      pass: true
    }

    function renderAs(role: 'manager' | 'partner'): void {
      const partner = role === 'partner'
      installBridge({
        'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
        'auth.session': () => ok({ reauthUntil: null }),
        'hmrcConnection.settings': () => ok({ ...settings, canChange: partner }),
        'hmrcConnection.status': () => ok(status({ connections: [connection], canConnect: partner })),
        'hmrcSync.status': () => ok(syncStatus(partner)),
        'hmrcSync.shadowDiff': () => ok(shadow(partner)),
        'hmrcSync.held': () => ok(held(partner)),
        'hmrcSync.report': () => ok({ report: null }),
        'hmrcSync.coverage': () => ok(coverage),
        'hmrcConnection.diagnostics': () => ok({ environment: 'sandbox', requestsToday: 0, throttledToday: 0, deprecations: [], asAt: '2026-11-02T10:00:00.000Z' }),
        'hmrcApiLog.list': () => ok({ environment: 'sandbox', entries: [], total: 0, nextBeforeId: null, apis: [], statuses: [], errorCodes: [], clients: [] })
      })
      renderWithApp(<HmrcSection />)
    }

    /** The section's views in the order they are drawn. */
    function order(...testIds: string[]): void {
      const nodes = testIds.map((id) => screen.getByTestId(id))
      for (let i = 1; i < nodes.length; i++) expect(nodes[i - 1].compareDocumentPosition(nodes[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }

    it('draws shadow mode and the report after the connection and before the Diagnostics, with a partner’s sign-off and feed', async () => {
      renderAs('partner')
      const shadowView = within(await screen.findByTestId('hmrc-shadow'))
      await screen.findByTestId('hmrc-report')
      expect(await screen.findByTestId('hmrc-coverage')).toBeTruthy()
      await screen.findByTestId('hmrc-diagnostics')
      await screen.findByTestId('hmrc-api-log')
      order('hmrc-connection-7', 'hmrc-shadow', 'hmrc-report', 'hmrc-diagnostics', 'hmrc-api-log')
      expect(shadowView.getByText('What HMRC would change')).toBeTruthy()
      expect(shadowView.getByTestId('hmrc-sign-off-pilot')).toBeTruthy()
      expect(shadowView.getByTestId('hmrc-sign-off-all')).toBeTruthy()
      expect((shadowView.getByRole('radio', { name: 'Off (shadow mode)' }) as HTMLButtonElement).disabled).toBe(false)
      const heldCard = within(shadowView.getByTestId('hmrc-held-12'))
      expect(heldCard.getByRole('button', { name: 'Accept' })).toBeTruthy()
      expect(heldCard.getByRole('button', { name: 'Reject' })).toBeTruthy()
    })

    it('gives a manager the same views read-only, held changes with nothing to decide', async () => {
      renderAs('manager')
      const shadowView = within(await screen.findByTestId('hmrc-shadow'))
      await screen.findByTestId('hmrc-report')
      await screen.findByTestId('hmrc-diagnostics')
      await screen.findByTestId('hmrc-api-log')
      order('hmrc-connection-7', 'hmrc-shadow', 'hmrc-report', 'hmrc-diagnostics', 'hmrc-api-log')
      expect(shadowView.getByText(/A partner makes these decisions; you can see them\./)).toBeTruthy()
      for (const name of ['Off (shadow mode)', 'Pilot clients', 'Every client']) expect((shadowView.getByRole('radio', { name }) as HTMLButtonElement).disabled).toBe(true)
      expect(shadowView.queryByTestId('hmrc-sign-off-pilot')).toBeNull()
      expect(shadowView.queryByTestId('hmrc-sign-off-all')).toBeNull()
      const heldCard = within(shadowView.getByTestId('hmrc-held'))
      expect(heldCard.getByText(/A partner accepts or rejects them\./)).toBeTruthy()
      expect(heldCard.getByText('Close the VAT return for the period ending 31 Dec 2025 as received')).toBeTruthy()
      expect(heldCard.queryByRole('button', { name: 'Accept' })).toBeNull()
      expect(heldCard.queryByRole('button', { name: 'Reject' })).toBeNull()
    })

    it('shows HMRC’s as-at in the header once a look has finished, and nothing before the first', async () => {
      renderAs('partner')
      await screen.findByTestId('hmrc-account')
      await screen.findByTestId('hmrc-report')
      expect(screen.queryByTestId('hmrc-as-at')).toBeNull()
      cleanup()
      const s = syncStatus(true)
      installBridge({
        'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
        'auth.session': () => ok({ reauthUntil: null }),
        'hmrcConnection.settings': () => ok(settings),
        'hmrcConnection.status': () => ok(status({ connections: [connection] })),
        'hmrcSync.status': () => ok({ ...s, lastCompletedAt: '2026-11-02T07:42:00.000Z' }),
        'hmrcSync.shadowDiff': () => ok(shadow(true)),
        'hmrcSync.held': () => ok(held(true)),
        'hmrcSync.report': () => ok({ report: null }),
        'hmrcSync.coverage': () => ok(coverage),
        'hmrcConnection.diagnostics': () => ok({ environment: 'sandbox', requestsToday: 0, throttledToday: 0, deprecations: [], asAt: '2026-11-02T10:00:00.000Z' }),
        'hmrcApiLog.list': () => ok({ environment: 'sandbox', entries: [], total: 0, nextBeforeId: null, apis: [], statuses: [], errorCodes: [], clients: [] })
      })
      renderWithApp(<HmrcSection />)
      const asAt = await screen.findByTestId('hmrc-as-at')
      expect(asAt.textContent).toMatch(/^HMRC as at .*2 Nov 2026.*\.$/)
      expect(within(screen.getByTestId('hmrc-settings')).getByTestId('hmrc-as-at')).toBe(asAt)
    })

    /** Opens the environment switch's confirmation with `n` rows HMRC made that moving the feed to off (and so the switch) would freeze. */
    async function confirmSwitch(n: number): Promise<ReturnType<typeof within>> {
      const s = syncStatus(true)
      installBridge({
        'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
        'auth.session': () => ok({ reauthUntil: null }),
        'hmrcConnection.settings': () => ok(settings),
        'hmrcConnection.status': () => ok(status({ connections: [connection] })),
        'hmrcSync.status': () => ok({ ...s, feed: { ...s.feed, frozenIf: { ...s.feed.frozenIf, off: n } } }),
        'hmrcSync.shadowDiff': () => ok(shadow(true)),
        'hmrcSync.held': () => ok(held(true)),
        'hmrcSync.report': () => ok({ report: null }),
        'hmrcSync.coverage': () => ok(coverage),
        'hmrcConnection.diagnostics': () => ok({ environment: 'sandbox', requestsToday: 0, throttledToday: 0, deprecations: [], asAt: '2026-11-02T10:00:00.000Z' }),
        'hmrcApiLog.list': () => ok({ environment: 'sandbox', entries: [], total: 0, nextBeforeId: null, apis: [], statuses: [], errorCodes: [], clients: [] })
      })
      renderWithApp(<HmrcSection />)
      await userEvent.setup().click(await screen.findByRole('radio', { name: /Production/ }))
      return within(await screen.findByRole('alertdialog'))
    }

    it('says how many rows HMRC made a switch of environment would freeze', async () => {
      const dialog = await confirmSwitch(3)
      expect(dialog.getByText(/AETERNA CRM will talk to HMRC’s live service/)).toBeTruthy()
      expect(dialog.getByText(/3 rows HMRC made would be frozen\./)).toBeTruthy()
      await userEvent.setup().click(dialog.getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    })

    it('says nothing of frozen rows when a switch of environment would freeze none', async () => {
      const dialog = await confirmSwitch(0)
      expect(dialog.getByText(/AETERNA CRM will talk to HMRC’s live service/)).toBeTruthy()
      expect(dialog.queryByText(/would be frozen/)).toBeNull()
      await userEvent.setup().click(dialog.getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    })
  })
})
