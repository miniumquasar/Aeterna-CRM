// @vitest-environment jsdom
/**
 * Settings → HMRC → Diagnostics and API log with a fake main process (07
 * §30.1, §26.4, §26.7): today's figures, Test connection, the
 * fraud-prevention header check in its sandbox form (HMRC's Test API) and its
 * production form (the Developer Hub link), the deprecation notices with their
 * dates, and the API log's filters, paging and CSV export. Each view is drawn
 * from its hook, as the HMRC section draws it, and the section itself draws
 * both after the connection, for a manager and for a partner. Made-up data
 * only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HmrcApiLogEntryInfo, HmrcApiLogPage, HmrcConnectionStatus, HmrcConnectionTest, HmrcDiagnostics, HmrcEnvironmentName, HmrcHeadersTest, HmrcSettingsInfo } from '@shared/contracts/hmrc'
import { Toaster } from '@renderer/components/layout/Toaster'
import { toast } from '@renderer/stores/toast'
import { DiagnosticsView } from '@renderer/screens/hmrc/settings/DiagnosticsView'
import { ApiLogView } from '@renderer/screens/hmrc/settings/ApiLogView'
import { HMRC_API_LOG_PAGE, HMRC_DEVELOPER_HUB_URL, useHmrcApiLog, useHmrcDiagnostics } from '@renderer/screens/hmrc/settings/useHmrcDiagnostics'
import HmrcSection from '@renderer/screens/settings/HmrcSection'
import { SETTINGS_SECTIONS } from '@renderer/screens/settings/sections'
import { roleAtLeast } from '@shared/domain/roles'
import { PARTNER, callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../../clients/kit'

function Diagnostics(): JSX.Element {
  return <DiagnosticsView {...useHmrcDiagnostics()} />
}

function ApiLog(): JSX.Element {
  return <ApiLogView {...useHmrcApiLog()} />
}

function diagnostics(over: Partial<HmrcDiagnostics> = {}): HmrcDiagnostics {
  return { environment: 'sandbox', requestsToday: 12, throttledToday: 0, deprecations: [], asAt: '2026-11-02T10:00:00.000Z', ...over }
}

function connectionTest(environment: HmrcEnvironmentName = 'sandbox'): HmrcConnectionTest {
  return {
    environment,
    connectionId: 7,
    checks: [
      { endpoint: 'world', path: '/hello/world', result: 'passed', message: 'Hello World', outcome: null, errorCode: null, detail: null },
      { endpoint: 'application', path: '/hello/application', result: 'failed', message: null, outcome: 'The application’s credentials were refused.', errorCode: 'INVALID_CREDENTIALS', detail: null },
      { endpoint: 'user', path: '/hello/user', result: 'not-run', message: null, outcome: null, errorCode: null, detail: null }
    ],
    testedAt: '2026-11-02T10:05:00.000Z'
  }
}

const LOCAL_HEADERS: HmrcHeadersTest['local'] = {
  headers: [
    { header: 'Gov-Client-Device-ID', collected: true, reason: null, agreed: false },
    { header: 'Gov-Client-Public-Port', collected: false, reason: 'A desktop app behind a router can’t see its public port.', agreed: true },
    { header: 'Gov-Client-MAC-Addresses', collected: false, reason: 'No network adapter could be read.', agreed: false }
  ],
  blocked: false,
  blockedBy: []
}

function sandboxHeaders(over: Partial<HmrcHeadersTest> = {}): HmrcHeadersTest {
  return {
    environment: 'sandbox',
    connectionMethod: 'DESKTOP_APP_DIRECT',
    local: LOCAL_HEADERS,
    validation: {
      code: 'POTENTIALLY_INVALID_HEADERS',
      message: 'At least one header is potentially invalid',
      specVersion: '3.3',
      headers: [
        { header: 'gov-client-device-id', result: 'valid', messages: [], sent: true },
        { header: 'gov-client-public-port', result: 'warning', messages: ['Header is missing.'], sent: false }
      ]
    },
    feedback: [
      {
        api: 'vat-mtd',
        nothingHeld: false,
        requests: [{ code: 'VALID_HEADERS', message: 'All headers appear to be valid', specVersion: '3.3', headers: [], path: '/organisations/vat/{vrn}/obligations', method: 'GET', requestTimestamp: '2026-11-01T09:00:00.000Z' }]
      },
      { api: 'agent-authorisation', nothingHeld: true, requests: [] }
    ],
    problem: null,
    developerHubLink: false,
    testedAt: '2026-11-02T10:06:00.000Z',
    ...over
  }
}

function productionHeaders(): HmrcHeadersTest {
  return { ...sandboxHeaders(), environment: 'production', validation: null, feedback: [], developerHubLink: true }
}

function entry(id: number, over: Partial<HmrcApiLogEntryInfo> = {}): HmrcApiLogEntryInfo {
  return {
    id,
    environment: 'sandbox',
    requestedAt: '2026-11-02T09:30:00.000Z',
    api: 'vat',
    apiVersion: '1.0',
    method: 'GET',
    pathTemplate: '/organisations/vat/{vrn}/obligations',
    status: 200,
    errorCode: null,
    correlationId: `corr-${id}`,
    durationMs: 240,
    attempt: 1,
    connectionMethod: 'DESKTOP_APP_DIRECT',
    omittedHeaders: [],
    deprecation: null,
    sunset: null,
    testScenario: null,
    runId: null,
    connection: { id: 7, arn: 'XARN1234567' },
    person: { id: 1, name: 'Pat Partner' },
    client: { id: 12, code: 'CL0012', name: 'Birch Joinery Ltd' },
    ...over
  }
}

function logPage(entries: HmrcApiLogEntryInfo[], over: Partial<HmrcApiLogPage> = {}): HmrcApiLogPage {
  return {
    environment: 'sandbox',
    entries,
    total: entries.length,
    nextBeforeId: null,
    apis: [
      { api: 'vat', count: 40 },
      { api: 'agent-authorisation', count: 3 }
    ],
    statuses: [
      { status: 200, count: 38 },
      { status: 429, count: 4 },
      { status: null, count: 1 }
    ],
    errorCodes: [{ errorCode: 'MESSAGE_THROTTLED_OUT', count: 4 }],
    clients: [{ id: 12, code: 'CL0012', name: 'Birch Joinery Ltd', count: 20 }],
    ...over
  }
}

/** The list channel's request with no filter chosen. */
const UNFILTERED = { from: null, to: null, api: null, status: null, errorCode: null, clientId: null, limit: HMRC_API_LOG_PAGE }

function bridge(table: Record<string, Answer>): ReturnType<typeof installBridge> {
  return installBridge({ 'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }), ...table })
}

function withToasts(ui: JSX.Element): JSX.Element {
  return (
    <>
      {ui}
      <Toaster />
    </>
  )
}

afterEach(() => {
  // The toasts are held app-wide, so one test's toast would still show in the next.
  const last = toast.info('')
  for (let id = 1; id <= last; id++) toast.dismiss(id)
  cleanup()
  delete window.aeterna
})

describe('the HMRC Diagnostics view', () => {
  it('says it is reading, then says when the figures couldn’t be read and tries again', async () => {
    let fail = true
    const fake = bridge({ 'hmrcConnection.diagnostics': () => (fail ? refuse('unavailable', 'The database is busy.') : ok(diagnostics())) })
    const user = userEvent.setup()
    renderWithApp(<Diagnostics />)
    expect(screen.getByText('Reading HMRC’s diagnostics…')).toBeTruthy()
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText('HMRC’s diagnostics couldn’t be read')).toBeTruthy()
    expect(alert.getByText('The database is busy.')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('hmrc-diagnostics')).toBeTruthy()
    expect(callsTo(fake, 'hmrcConnection.diagnostics').length).toBe(2)
  })

  it('shows today’s calls and 429s, with the slow-down hint only when HMRC asked', async () => {
    bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics({ requestsToday: 1234, throttledToday: 3 })) })
    renderWithApp(<Diagnostics />)
    const today = within(await screen.findByTestId('hmrc-today'))
    expect(today.getByText('1,234')).toBeTruthy()
    expect(today.getByText('3')).toBeTruthy()
    expect(today.getByText(/HMRC asked AETERNA CRM to slow down/)).toBeTruthy()
    expect(screen.getByText(/HMRC’s sandbox, as at 2 Nov 2026, 10:00\./)).toBeTruthy()
    cleanup()

    bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics({ throttledToday: 0 })) })
    renderWithApp(<Diagnostics />)
    expect(within(await screen.findByTestId('hmrc-today')).getByText('HMRC hasn’t asked AETERNA CRM to slow down today.')).toBeTruthy()
  })

  it('runs Test connection and shows each Hello World call, then re-reads the figures', async () => {
    const fake = bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics()), 'hmrcConnection.testConnection': () => ok(connectionTest()) })
    const user = userEvent.setup()
    renderWithApp(<Diagnostics />)
    await user.click(await screen.findByTestId('hmrc-test-connection'))
    const world = within(await screen.findByTestId('hmrc-hello-world'))
    expect(world.getByText('HMRC answers')).toBeTruthy()
    expect(world.getByText('/hello/world')).toBeTruthy()
    expect(world.getByText('Passed')).toBeTruthy()
    const application = within(screen.getByTestId('hmrc-hello-application'))
    expect(application.getByText('Failed')).toBeTruthy()
    expect(application.getByText('(INVALID_CREDENTIALS)')).toBeTruthy()
    expect(application.getByText(/The application’s credentials were refused\./)).toBeTruthy()
    expect(within(screen.getByTestId('hmrc-hello-user')).getByText('Not tried')).toBeTruthy()
    expect(within(screen.getByTestId('hmrc-connection-test')).getByText('Tested 2 Nov 2026, 10:05.')).toBeTruthy()
    expect(callsTo(fake, 'hmrcConnection.testConnection').length).toBe(1)
    await waitFor(() => expect(callsTo(fake, 'hmrcConnection.diagnostics').length).toBe(2))
  })

  it('says why Test connection failed', async () => {
    bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics()), 'hmrcConnection.testConnection': () => refuse('unavailable', 'HMRC couldn’t be reached.') })
    const user = userEvent.setup()
    renderWithApp(<Diagnostics />)
    await user.click(await screen.findByTestId('hmrc-test-connection'))
    expect(within(screen.getByTestId('hmrc-connection-test')).getByRole('alert').textContent).toBe('HMRC couldn’t be reached.')
    expect(screen.queryByTestId('hmrc-hello-world')).toBeNull()
  })

  it('doesn’t show another environment’s result as this one’s', async () => {
    bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics()), 'hmrcConnection.testConnection': () => ok(connectionTest('production')) })
    const user = userEvent.setup()
    renderWithApp(<Diagnostics />)
    await user.click(await screen.findByTestId('hmrc-test-connection'))
    await waitFor(() => expect(screen.getByTestId('hmrc-test-connection').hasAttribute('disabled')).toBe(false))
    expect(screen.queryByTestId('hmrc-hello-world')).toBeNull()
  })

  it('in the sandbox, checks the headers on this PC and shows HMRC’s Test API result, with no Developer Hub link', async () => {
    const fake = bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics()), 'hmrcConnection.testHeaders': () => ok(sandboxHeaders()) })
    const user = userEvent.setup()
    renderWithApp(<Diagnostics />)
    const card = within(await screen.findByTestId('hmrc-headers-test'))
    expect(card.getByText(/then asks HMRC’s sandbox test service to check them/)).toBeTruthy()
    await user.click(screen.getByTestId('hmrc-test-headers'))

    const local = await screen.findByTestId('hmrc-headers-local')
    const rows = within(local).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual([
      'Gov-Client-Device-IDCollected',
      'Gov-Client-Public-PortLeft out, as agreedA desktop app behind a router can’t see its public port.',
      'Gov-Client-MAC-AddressesNot collectedNo network adapter could be read.'
    ])
    expect(card.getByText('DESKTOP_APP_DIRECT')).toBeTruthy()

    const validation = within(screen.getByTestId('hmrc-headers-validation'))
    expect(validation.getByText('HMRC’s check of this request')).toBeTruthy()
    expect(validation.getByText(/At least one header is potentially invalid/)).toBeTruthy()
    expect(validation.getByText('(POTENTIALLY_INVALID_HEADERS)')).toBeTruthy()
    expect(validation.getByText('Specification 3.3.')).toBeTruthy()
    expect(validation.getByText('Valid')).toBeTruthy()
    expect(validation.getByText('Warning')).toBeTruthy()
    expect(validation.getByText('Not sent')).toBeTruthy()
    expect(validation.getByText('Header is missing.')).toBeTruthy()

    const vat = within(screen.getByTestId('hmrc-headers-feedback-vat-mtd'))
    expect(vat.getByText('/organisations/vat/{vrn}/obligations')).toBeTruthy()
    expect(vat.getByText(/All headers appear to be valid/)).toBeTruthy()
    expect(within(screen.getByTestId('hmrc-headers-feedback-agent-authorisation')).getByText('HMRC holds no recent requests to this API from the application.')).toBeTruthy()

    expect(screen.queryByTestId('hmrc-developer-hub')).toBeNull()
    expect(callsTo(fake, 'hmrcConnection.testHeaders').length).toBe(1)
  })

  it('in the sandbox, says why HMRC’s check couldn’t be made, and when HMRC calls are held on this PC', async () => {
    const blocked = sandboxHeaders({ local: { ...LOCAL_HEADERS, blocked: true, blockedBy: ['Gov-Client-MAC-Addresses'] }, validation: null, feedback: [], problem: 'HMRC’s test service didn’t answer.' })
    bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics()), 'hmrcConnection.testHeaders': () => ok(blocked) })
    const user = userEvent.setup()
    renderWithApp(<Diagnostics />)
    await user.click(await screen.findByTestId('hmrc-test-headers'))
    const card = within(screen.getByTestId('hmrc-headers-test'))
    expect(await card.findByText('HMRC calls are held on this PC')).toBeTruthy()
    expect(card.getByText(/could not be read on this PC: Gov-Client-MAC-Addresses\./)).toBeTruthy()
    expect(card.getByRole('alert').textContent).toBe('HMRC’s test service didn’t answer.')
    expect(screen.queryByTestId('hmrc-headers-validation')).toBeNull()
  })

  it('in production, checks the headers on this PC and links to the Developer Hub in place of HMRC’s Test API', async () => {
    bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics({ environment: 'production' })), 'hmrcConnection.testHeaders': () => ok(productionHeaders()) })
    const user = userEvent.setup()
    renderWithApp(<Diagnostics />)
    const card = within(await screen.findByTestId('hmrc-headers-test'))
    expect(screen.getByText(/HMRC’s production, as at/)).toBeTruthy()
    expect(card.getByText(/HMRC’s own check of production requests is on the Developer Hub\./)).toBeTruthy()
    // The link is there before the check is run, and stays after it.
    const link = within(screen.getByTestId('hmrc-developer-hub')).getByRole('link', { name: /Fraud prevention page on HMRC’s Developer Hub/ })
    expect(link.getAttribute('href')).toBe(HMRC_DEVELOPER_HUB_URL)
    expect(link.getAttribute('target')).toBe('_blank')

    await user.click(screen.getByTestId('hmrc-test-headers'))
    expect(within(await screen.findByTestId('hmrc-headers-local')).getAllByRole('listitem').length).toBe(3)
    expect(screen.queryByTestId('hmrc-headers-validation')).toBeNull()
    expect(screen.queryByText(/HMRC’s feedback on recent/)).toBeNull()
    expect(screen.getByTestId('hmrc-developer-hub')).toBeTruthy()
  })

  it('lists the deprecation notices with their dates, in each form HMRC sends them', async () => {
    const deprecations = [
      { api: 'vat', version: '1.0', deprecation: 'Sat, 01 Mar 2025 00:00:00 GMT', sunset: '@1767225600', lastSeenAt: '2026-11-02T08:15:00.000Z' },
      { api: 'agent-authorisation', version: '2.0', deprecation: 'true', sunset: null, lastSeenAt: '2026-10-30T12:00:00.000Z' }
    ]
    bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics({ deprecations })) })
    renderWithApp(<Diagnostics />)
    const card = within(await screen.findByTestId('hmrc-deprecations'))
    expect(card.getByText('2 API versions with a notice.')).toBeTruthy()
    const rows = within(card.getByRole('list', { name: 'Deprecation notices' })).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual([
      'vat 1.0Deprecated: 1 Mar 2025Retired from: 1 Jan 2026Last seen 2 Nov 2026, 08:15',
      'agent-authorisation 2.0Deprecated: AnnouncedRetired from: —Last seen 30 Oct 2026, 12:00'
    ])
  })

  it('says when HMRC has sent no deprecation notice', async () => {
    bridge({ 'hmrcConnection.diagnostics': () => ok(diagnostics()) })
    renderWithApp(<Diagnostics />)
    expect(within(await screen.findByTestId('hmrc-deprecations')).getByText('No deprecation notices')).toBeTruthy()
  })
})

describe('the HMRC API log view', () => {
  it('lists the calls, newest first, with their status, client and person', async () => {
    const entries = [
      entry(3, { status: 429, errorCode: 'MESSAGE_THROTTLED_OUT', attempt: 2, person: null, client: null }),
      entry(2, { status: null, correlationId: null, testScenario: 'QUARTERLY_NONE_MET', omittedHeaders: ['Gov-Client-Public-Port'], sunset: '@1767225600' }),
      entry(1)
    ]
    const fake = bridge({ 'hmrcApiLog.list': () => ok(logPage(entries)) })
    renderWithApp(<ApiLog />)
    const list = await screen.findByTestId('hmrc-api-log-entries')
    const rows = within(list).getAllByRole('listitem')
    expect(rows.length).toBe(3)
    expect(within(rows[0]).getByText('429')).toBeTruthy()
    expect(within(rows[0]).getByText('MESSAGE_THROTTLED_OUT')).toBeTruthy()
    expect(within(rows[0]).getByText(/try 2/)).toBeTruthy()
    expect(within(rows[0]).getByText('No client')).toBeTruthy()
    expect(within(rows[0]).getByText('The app itself')).toBeTruthy()
    expect(within(rows[1]).getByText('No answer')).toBeTruthy()
    expect(within(rows[1]).getByText(/scenario QUARTERLY_NONE_MET/)).toBeTruthy()
    expect(within(rows[1]).getByText(/left out: Gov-Client-Public-Port/)).toBeTruthy()
    expect(within(rows[1]).getByText(/deprecation notice/)).toBeTruthy()
    expect(within(rows[2]).getByText('200')).toBeTruthy()
    expect(within(rows[2]).getByText('Birch Joinery Ltd')).toBeTruthy()
    expect(within(rows[2]).getByText('Pat Partner')).toBeTruthy()
    expect(within(rows[2]).getByText('(corr-1)')).toBeTruthy()
    expect(screen.getByText('Showing 3 of 3 calls.')).toBeTruthy()
    expect(screen.queryByTestId('hmrc-api-log-more')).toBeNull()
    expect(callsTo(fake, 'hmrcApiLog.list')).toEqual([UNFILTERED])
  })

  it('says when there are no calls yet, and can’t be saved', async () => {
    bridge({ 'hmrcApiLog.list': () => ok(logPage([])) })
    renderWithApp(<ApiLog />)
    expect(await screen.findByText('No calls to HMRC yet')).toBeTruthy()
    expect(screen.getByTestId('hmrc-api-log-export').hasAttribute('disabled')).toBe(true)
  })

  it('says when the log couldn’t be read, and tries again', async () => {
    let fail = true
    const fake = bridge({ 'hmrcApiLog.list': () => (fail ? refuse('unavailable', 'The database is busy.') : ok(logPage([entry(1)]))) })
    const user = userEvent.setup()
    renderWithApp(<ApiLog />)
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText('The HMRC API log couldn’t be read')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('hmrc-api-log-entries')).toBeTruthy()
    expect(callsTo(fake, 'hmrcApiLog.list').length).toBe(2)
  })

  it('offers each filter’s choices with their counts', async () => {
    bridge({ 'hmrcApiLog.list': () => ok(logPage([entry(1)])) })
    renderWithApp(<ApiLog />)
    await screen.findByTestId('hmrc-api-log-entries')
    const options = (name: string): string[] => within(screen.getByRole('combobox', { name })).getAllByRole('option').map((o) => o.textContent ?? '')
    expect(options('API')).toEqual(['Every API', 'vat (40)', 'agent-authorisation (3)'])
    expect(options('Status')).toEqual(['Every status', '200 (38)', '429 (4)', 'No answer (1)'])
    expect(options('Error code')).toEqual(['Every error code', 'MESSAGE_THROTTLED_OUT (4)'])
    expect(options('Client')).toEqual(['Every client', 'Birch Joinery Ltd (CL0012, 20)'])
  })

  it('narrows the log by days, API, status, error code and client, and clears them', async () => {
    const fake = bridge({ 'hmrcApiLog.list': () => ok(logPage([entry(1)])) })
    const user = userEvent.setup()
    renderWithApp(<ApiLog />)
    await screen.findByTestId('hmrc-api-log-entries')
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
    expect(screen.getByTestId('hmrc-api-log-export').textContent).toBe('Save as CSV…')

    fireEvent.change(screen.getByLabelText('From day'), { target: { value: '2026-10-01' } })
    fireEvent.change(screen.getByLabelText('To day'), { target: { value: '2026-10-31' } })
    await user.selectOptions(screen.getByRole('combobox', { name: 'API' }), 'vat')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), '429')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Error code' }), 'MESSAGE_THROTTLED_OUT')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Client' }), '12')

    const all = { from: '2026-10-01', to: '2026-10-31', api: 'vat', status: 429, errorCode: 'MESSAGE_THROTTLED_OUT', clientId: 12, limit: HMRC_API_LOG_PAGE }
    await waitFor(() => expect(callsTo(fake, 'hmrcApiLog.list').at(-1)).toEqual(all))
    expect(screen.getByLabelText('To day').getAttribute('min')).toBe('2026-10-01')
    expect(screen.getByLabelText('From day').getAttribute('max')).toBe('2026-10-31')
    expect(screen.getByTestId('hmrc-api-log-export').textContent).toBe('Save these as CSV…')

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'API' }) as HTMLSelectElement).value).toBe(''))
    expect((screen.getByLabelText('From day') as HTMLInputElement).value).toBe('')
    expect(callsTo(fake, 'hmrcApiLog.list').at(-1)).toEqual(UNFILTERED)
  })

  it('asks for the calls no answer came back to', async () => {
    const fake = bridge({ 'hmrcApiLog.list': () => ok(logPage([entry(1)])) })
    const user = userEvent.setup()
    renderWithApp(<ApiLog />)
    await screen.findByTestId('hmrc-api-log-entries')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'none')
    await waitFor(() => expect(callsTo(fake, 'hmrcApiLog.list').at(-1)).toEqual({ ...UNFILTERED, status: 'none' }))
  })

  it('says when no call matches the filters, and clears them from there', async () => {
    const fake = bridge({ 'hmrcApiLog.list': (req) => ok((req as { api: string | null }).api ? logPage([]) : logPage([entry(1)])) })
    const user = userEvent.setup()
    renderWithApp(<ApiLog />)
    await screen.findByTestId('hmrc-api-log-entries')
    await user.selectOptions(screen.getByRole('combobox', { name: 'API' }), 'agent-authorisation')
    expect(await screen.findByText('No calls match')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Clear the choices' }))
    expect(await screen.findByTestId('hmrc-api-log-entries')).toBeTruthy()
    expect(callsTo(fake, 'hmrcApiLog.list').at(-1)).toEqual(UNFILTERED)
  })

  it('shows the next page after the last entry shown', async () => {
    const firstPage = Array.from({ length: HMRC_API_LOG_PAGE }, (_, i) => entry(250 - i))
    const fake = bridge({
      'hmrcApiLog.list': (req) => {
        const beforeId = (req as { beforeId?: number }).beforeId
        if (beforeId === undefined) return ok(logPage(firstPage, { total: 102, nextBeforeId: 151 }))
        return ok(logPage([entry(150), entry(149)], { total: 102, nextBeforeId: null }))
      }
    })
    const user = userEvent.setup()
    renderWithApp(<ApiLog />)
    expect(await screen.findByText(`Showing ${HMRC_API_LOG_PAGE} of 102 calls.`)).toBeTruthy()
    await user.click(screen.getByTestId('hmrc-api-log-more'))
    expect(await screen.findByText('Showing 102 of 102 calls.')).toBeTruthy()
    expect(callsTo(fake, 'hmrcApiLog.list').at(-1)).toEqual({ ...UNFILTERED, beforeId: 151 })
    expect(screen.queryByTestId('hmrc-api-log-more')).toBeNull()
  })

  it('says when the next page couldn’t be read', async () => {
    bridge({
      'hmrcApiLog.list': (req) => ((req as { beforeId?: number }).beforeId === undefined ? ok(logPage([entry(2)], { total: 2, nextBeforeId: 2 })) : refuse('unavailable', 'The database is busy.'))
    })
    const user = userEvent.setup()
    renderWithApp(<ApiLog />)
    await user.click(await screen.findByTestId('hmrc-api-log-more'))
    expect((await screen.findByRole('alert')).textContent).toBe('The database is busy.')
  })

  it('saves the matching calls as CSV under the filters chosen', async () => {
    const fake = bridge({ 'hmrcApiLog.list': () => ok(logPage([entry(1)])), 'hmrcApiLog.export': () => ok({ saved: true, path: 'C:\\Exports\\hmrc-api-log.csv', entries: 3 }) })
    const user = userEvent.setup()
    renderWithApp(withToasts(<ApiLog />))
    await screen.findByTestId('hmrc-api-log-entries')
    await user.selectOptions(screen.getByRole('combobox', { name: 'API' }), 'vat')
    await user.click(screen.getByTestId('hmrc-api-log-export'))
    expect(await screen.findByText('Saved 3 entries of the HMRC API log as CSV')).toBeTruthy()
    expect(screen.getByText('C:\\Exports\\hmrc-api-log.csv')).toBeTruthy()
    expect(callsTo(fake, 'hmrcApiLog.export')).toEqual([{ from: null, to: null, api: 'vat', status: null, errorCode: null, clientId: null }])
  })

  it('says nothing when the save is cancelled, and says why when it fails', async () => {
    let answer: unknown = ok({ saved: false, path: null, entries: 0 })
    const fake = bridge({ 'hmrcApiLog.list': () => ok(logPage([entry(1)])), 'hmrcApiLog.export': () => answer })
    const user = userEvent.setup()
    renderWithApp(withToasts(<ApiLog />))
    await user.click(await screen.findByTestId('hmrc-api-log-export'))
    await waitFor(() => expect(callsTo(fake, 'hmrcApiLog.export').length).toBe(1))
    await waitFor(() => expect(screen.getByTestId('hmrc-api-log-export').hasAttribute('disabled')).toBe(false))
    expect(screen.queryByText(/of the HMRC API log as CSV/)).toBeNull()

    answer = refuse('unavailable', 'The folder can’t be written to.')
    await user.click(screen.getByTestId('hmrc-api-log-export'))
    expect(await screen.findByText('The HMRC API log couldn’t be saved')).toBeTruthy()
    expect(screen.getByText('The folder can’t be written to.')).toBeTruthy()
  })
})

describe('the HMRC section in Settings, with its Diagnostics and API log', () => {
  const MANAGER = { id: 2, username: 'max.manager', name: 'Max Manager', role: 'manager' as const }
  const sectionSettings: HmrcSettingsInfo = {
    environment: 'sandbox',
    sandbox: { clientId: 'sandbox-client-id', clientSecret: { set: true, hint: null }, changedAt: null },
    production: { clientId: null, clientSecret: { set: false, hint: null }, changedAt: null },
    canChange: false,
    development: false
  }
  const sectionStatus: HmrcConnectionStatus = { environment: 'sandbox', connections: [], configured: true, canConnect: false, productionNeedsLicence: true, connecting: false }

  for (const actor of [MANAGER, PARTNER]) {
    it(`draws the connection, then Diagnostics, then the API log, for a ${actor.role}`, async () => {
      expect(roleAtLeast(actor.role, SETTINGS_SECTIONS.find((s) => s.id === 'hmrc')?.minRole ?? 'partner')).toBe(true)
      const fake = bridge({
        'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor, firmName: 'Alder & Birch LLP' }),
        'hmrcConnection.settings': () => ok({ ...sectionSettings, canChange: actor.role === 'partner' }),
        'hmrcConnection.status': () => ok({ ...sectionStatus, canConnect: actor.role === 'partner' }),
        'hmrcConnection.diagnostics': () => ok(diagnostics({ requestsToday: 7 })),
        'hmrcApiLog.list': () => ok(logPage([entry(1)]))
      })
      renderWithApp(<HmrcSection />)
      const connection = await screen.findByTestId('hmrc-settings')
      const diagnosticsView = await screen.findByTestId('hmrc-diagnostics')
      const apiLog = await screen.findByTestId('hmrc-api-log')
      expect(within(await screen.findByTestId('hmrc-today')).getByText('7')).toBeTruthy()
      expect(await within(apiLog).findByTestId('hmrc-api-log-entries')).toBeTruthy()
      // 07 §30.1's order: the connection, Diagnostics, then the API log.
      expect(connection.compareDocumentPosition(diagnosticsView) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(diagnosticsView.compareDocumentPosition(apiLog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(callsTo(fake, 'hmrcConnection.diagnostics').length).toBe(1)
      expect(callsTo(fake, 'hmrcApiLog.list')).toEqual([UNFILTERED])
    })
  }
})
