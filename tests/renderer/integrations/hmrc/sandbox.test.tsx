// @vitest-environment jsdom
/**
 * The HMRC sandbox tools with a fake main process (07 §26.5, §29.9, §29.10):
 * drawn only in a development build (a packaged one draws nothing and calls
 * nothing), only for a partner, and only against the sandbox; the VAT
 * scenario picker, Create Test User with its dummy sign-in, and answering an
 * authorisation request. Made-up data only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HmrcConnectionStatus, HmrcSandboxScenarioInfo, HmrcSettingsInfo, HmrcTestUserInfo, HmrcTestUserServiceInfo } from '@shared/contracts/hmrc'
import { HMRC_VAT_SCENARIOS } from '@shared/contracts/hmrc'
import type { Role } from '@shared/domain/roles'
import { SandboxToolsView } from '@renderer/screens/hmrc/sandbox/SandboxToolsView'
import { useSandboxTools } from '@renderer/screens/hmrc/sandbox/useSandboxTools'
import HmrcSection from '@renderer/screens/settings/HmrcSection'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../../clients/kit'

function Tools({ development }: { development?: boolean }): JSX.Element {
  return <SandboxToolsView {...useSandboxTools(development)} />
}

function status(over: Partial<HmrcConnectionStatus> = {}): HmrcConnectionStatus {
  return { environment: 'sandbox', connections: [], configured: true, canConnect: true, productionNeedsLicence: true, connecting: false, ...over }
}

const SERVICES: HmrcTestUserServiceInfo[] = [
  { key: 'agent-services', name: 'Agent Services', allowedUserTypes: ['AGENT'] },
  { key: 'mtd-vat', name: 'MTD VAT', allowedUserTypes: ['ORGANISATION', 'INDIVIDUAL'] },
  { key: 'corporation-tax', name: 'Corporation Tax', allowedUserTypes: ['ORGANISATION'] }
]

function testUser(over: Partial<HmrcTestUserInfo> = {}): HmrcTestUserInfo {
  return {
    type: 'organisation',
    services: ['mtd-vat', 'corporation-tax'],
    userId: '945350439195',
    password: 'bLohysg8utsa',
    userFullName: 'Ida Newton',
    emailAddress: 'ida.newton@example.com',
    name: 'Company ABF123',
    identifiers: { arn: null, vrn: '666119668', vatRegistrationDate: '2026-01-01', nino: null, mtdItId: null, saUtr: null, ctUtr: '8888888888', crn: '12345678', empRef: null },
    createdAt: '2026-11-02T10:00:00.000Z',
    ...over
  }
}

const HMRC_CHANNELS = (b: ReturnType<typeof installBridge>): string[] => b.calls.map((c) => c.channel).filter((c) => c.startsWith('hmrc'))

function bridge(table: Record<string, Answer> = {}, role: Role = 'partner'): ReturnType<typeof installBridge> {
  let scenario: HmrcSandboxScenarioInfo = { vat: null, vatOptions: HMRC_VAT_SCENARIOS }
  return installBridge({
    'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat Partner', role }, firmName: 'Alder & Birch LLP' }),
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    'hmrcConnection.status': () => ok(status()),
    'hmrcSandbox.services': () => ok(SERVICES),
    'hmrcSandbox.scenario': () => ok(scenario),
    'hmrcSandbox.setScenario': (req) => {
      scenario = { ...scenario, vat: (req as { vat: string | null }).vat }
      return ok(scenario)
    },
    ...table
  })
}

/** Waits out the loading card, then holds that nothing at all is drawn. */
async function settledToNothing(container: HTMLElement): Promise<void> {
  await waitFor(() => expect(container.querySelector('[data-testid="hmrc-sandbox-tools"]')).toBeNull())
  // Give any late answer the chance to draw something.
  await new Promise((r) => setTimeout(r, 20))
  expect(container.querySelector('[data-testid="hmrc-sandbox-tools"]')).toBeNull()
  expect(screen.queryByText('Sandbox tools')).toBeNull()
  expect(container.innerHTML).toBe('')
}

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  delete window.aeterna
})

describe('the HMRC sandbox tools: development builds only', () => {
  it('draws nothing in a packaged build and calls no HMRC channel', async () => {
    const b = bridge()
    const { container } = renderWithApp(<Tools development={false} />)
    // Give any query the chance to start.
    await new Promise((r) => setTimeout(r, 20))
    expect(container.querySelector('[data-testid="hmrc-sandbox-tools"]')).toBeNull()
    expect(screen.queryByText('Sandbox tools')).toBeNull()
    expect(HMRC_CHANNELS(b)).toEqual([])
  })

  it('follows the build when no flag is passed: hidden when the build is not a development one', async () => {
    vi.stubEnv('DEV', false)
    const b = bridge()
    renderWithApp(<Tools />)
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('hmrc-sandbox-tools')).toBeNull()
    expect(HMRC_CHANNELS(b)).toEqual([])
  })

  it('follows the build when no flag is passed: shown in a development build', async () => {
    vi.stubEnv('DEV', true)
    bridge()
    renderWithApp(<Tools />)
    expect(await screen.findByTestId('hmrc-sandbox-scenario')).toBeTruthy()
  })

  it('is a partner’s: for a manager it draws nothing, gives no reason and calls no sandbox channel', async () => {
    const b = bridge({}, 'manager')
    const { container } = renderWithApp(<Tools development />)
    await waitFor(() => expect(b.calls.some((c) => c.channel === 'auth.status')).toBe(true))
    await settledToNothing(container)
    expect(screen.queryByText('A partner uses the sandbox tools.')).toBeNull()
    expect(HMRC_CHANNELS(b)).toEqual([])
  })

  it('works only against the sandbox: on the live service it draws nothing, gives no reason and calls no sandbox channel', async () => {
    const b = bridge({ 'hmrcConnection.status': () => ok(status({ environment: 'production' })) })
    const { container } = renderWithApp(<Tools development />)
    await waitFor(() => expect(b.calls.some((c) => c.channel === 'hmrcConnection.status')).toBe(true))
    await settledToNothing(container)
    expect(screen.queryByText('On HMRC’s live service')).toBeNull()
    expect(HMRC_CHANNELS(b).filter((c) => c.startsWith('hmrcSandbox.'))).toEqual([])
  })

  it('shows a problem reading the environment, with a retry', async () => {
    let fail = true
    bridge({ 'hmrcConnection.status': () => (fail ? refuse('unavailable', 'No database.') : ok(status())) })
    renderWithApp(<Tools development />)
    expect(await screen.findByText('The sandbox tools couldn’t be read')).toBeTruthy()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByTestId('hmrc-sandbox-scenario')).toBeTruthy()
  })
})

describe('the scenario picker', () => {
  it('offers HMRC’s default and every scenario, and sets and clears the one sent', async () => {
    const b = bridge()
    renderWithApp(<Tools development />)
    const picker = (await screen.findByTestId('hmrc-sandbox-scenario')) as HTMLSelectElement
    await waitFor(() => expect(picker.options.length).toBe(HMRC_VAT_SCENARIOS.length + 1))
    expect(picker.value).toBe('DEFAULT')

    fireEvent.change(picker, { target: { value: 'QUARTERLY_ONE_MET' } })
    await waitFor(() => expect(picker.value).toBe('QUARTERLY_ONE_MET'))
    fireEvent.change(picker, { target: { value: 'DEFAULT' } })
    await waitFor(() => expect(picker.value).toBe('DEFAULT'))
    expect(callsTo(b, 'hmrcSandbox.setScenario')).toEqual([{ vat: 'QUARTERLY_ONE_MET' }, { vat: null }])
  })

  it('shows the main process’s refusal', async () => {
    bridge({ 'hmrcSandbox.setScenario': () => refuse('forbidden', 'The sandbox tools work only against HMRC’s sandbox.') })
    renderWithApp(<Tools development />)
    const picker = await screen.findByTestId('hmrc-sandbox-scenario')
    await waitFor(() => expect((picker as HTMLSelectElement).options.length).toBeGreaterThan(1))
    fireEvent.change(picker, { target: { value: 'INSOLVENT_TRADER' } })
    expect((await screen.findByTestId('hmrc-sandbox-scenario-error')).textContent).toContain('only against HMRC’s sandbox')
  })
})

describe('Create Test User', () => {
  it('makes an agent with the default services when none is chosen', async () => {
    const b = bridge({ 'hmrcSandbox.createTestUser': () => ok(testUser({ type: 'agent', services: ['agent-services'], identifiers: { ...testUser().identifiers, arn: 'XARN1234567', vrn: null, vatRegistrationDate: null, ctUtr: null, crn: null } })) })
    renderWithApp(<Tools development />)
    const services = await screen.findByTestId('hmrc-sandbox-services')
    expect(within(services).getByText('Agent Services')).toBeTruthy()
    expect(within(services).queryByText('MTD VAT')).toBeNull()
    await userEvent.click(screen.getByTestId('hmrc-sandbox-create-user'))
    const made = await screen.findByTestId('hmrc-sandbox-created-user')
    expect(within(made).getByText('XARN1234567')).toBeTruthy()
    expect(within(made).getByText('945350439195')).toBeTruthy()
    expect(within(made).getByText('bLohysg8utsa')).toBeTruthy()
    expect(callsTo(b, 'hmrcSandbox.createTestUser')).toEqual([{ type: 'agent' }])
  })

  it('makes an organisation for the services chosen, offering only the kind’s', async () => {
    const b = bridge({ 'hmrcSandbox.createTestUser': () => ok(testUser()) })
    renderWithApp(<Tools development />)
    await screen.findByTestId('hmrc-sandbox-services')
    fireEvent.change(screen.getByTestId('hmrc-sandbox-user-type'), { target: { value: 'organisation' } })
    const services = screen.getByTestId('hmrc-sandbox-services')
    expect(within(services).queryByText('Agent Services')).toBeNull()
    await userEvent.click(within(services).getByLabelText(/MTD VAT/))
    await userEvent.click(within(services).getByLabelText(/Corporation Tax/))
    await userEvent.click(screen.getByTestId('hmrc-sandbox-create-user'))
    const made = await screen.findByTestId('hmrc-sandbox-created-user')
    expect(within(made).getByText('666119668')).toBeTruthy()
    expect(within(made).getByText('12345678')).toBeTruthy()
    expect(callsTo(b, 'hmrcSandbox.createTestUser')).toEqual([{ type: 'organisation', services: ['mtd-vat', 'corporation-tax'] }])
  })

  it('shows why HMRC made no user', async () => {
    bridge({ 'hmrcSandbox.createTestUser': () => refuse('unavailable', 'HMRC made no sign-in for the test user. Try again.') })
    renderWithApp(<Tools development />)
    await screen.findByTestId('hmrc-sandbox-services')
    await userEvent.click(screen.getByTestId('hmrc-sandbox-create-user'))
    expect((await screen.findByTestId('hmrc-sandbox-create-error')).textContent).toBe('HMRC made no sign-in for the test user. Try again.')
    expect(screen.queryByTestId('hmrc-sandbox-created-user')).toBeNull()
  })
})

describe('answering an authorisation request', () => {
  it('sends accept or reject only for an id of letters and digits, and shows HMRC’s answer', async () => {
    const b = bridge({
      'hmrcSandbox.answerInvitation': (req) => {
        const r = req as { action: 'accept' | 'reject'; invitationId: string }
        return ok(r.action === 'accept' ? { ...r, result: 'done', detail: 'The client accepted the request.' } : { ...r, result: 'conflict', detail: 'The request was already settled.' })
      }
    })
    renderWithApp(<Tools development />)
    const id = await screen.findByTestId('hmrc-sandbox-invitation-id')
    const accept = screen.getByTestId('hmrc-sandbox-accept') as HTMLButtonElement
    expect(accept.disabled).toBe(true)
    await userEvent.type(id, 'CS5-AK7')
    expect(accept.disabled).toBe(true)
    await userEvent.clear(id)
    await userEvent.type(id, ' CS5AK7O8FPC43 ')
    expect(accept.disabled).toBe(false)

    await userEvent.click(accept)
    expect((await screen.findByTestId('hmrc-sandbox-invitation-answer')).textContent).toContain('The client accepted the request.')
    await userEvent.click(screen.getByTestId('hmrc-sandbox-reject'))
    await waitFor(() => expect(screen.getByTestId('hmrc-sandbox-invitation-answer').textContent).toContain('Already settled'))
    expect(callsTo(b, 'hmrcSandbox.answerInvitation')).toEqual([
      { action: 'accept', invitationId: 'CS5AK7O8FPC43' },
      { action: 'reject', invitationId: 'CS5AK7O8FPC43' }
    ])
  })
})

describe('the sandbox tools in Settings → HMRC', () => {
  function settings(over: Partial<HmrcSettingsInfo> = {}): HmrcSettingsInfo {
    return {
      environment: 'sandbox',
      sandbox: { clientId: 'sandbox-client-id', clientSecret: { set: true, hint: '…a1b2' }, changedAt: null },
      production: { clientId: null, clientSecret: { set: false, hint: null }, changedAt: null },
      canChange: true,
      development: true,
      ...over
    }
  }

  /** The section with every HMRC channel it reads answered; the build kind and the environment come from the main process. */
  function section(opts: { role?: Role; development?: boolean; environment?: 'sandbox' | 'production' } = {}): ReturnType<typeof installBridge> {
    const environment = opts.environment ?? 'sandbox'
    return bridge(
      {
        'hmrcConnection.settings': () => ok(settings({ environment, development: opts.development ?? true, canChange: (opts.role ?? 'partner') === 'partner' })),
        'hmrcConnection.status': () => ok(status({ environment }))
      },
      opts.role ?? 'partner'
    )
  }

  const sandboxCalls = (b: ReturnType<typeof installBridge>): string[] => HMRC_CHANNELS(b).filter((c) => c.startsWith('hmrcSandbox.'))

  it('draws the tools last, after the API log, for a partner against the sandbox in a copy run from source', async () => {
    const b = section()
    renderWithApp(<HmrcSection />)
    const tools = await screen.findByTestId('hmrc-sandbox-tools')
    expect(await within(tools).findByTestId('hmrc-sandbox-scenario')).toBeTruthy()
    const apiLog = await screen.findByTestId('hmrc-api-log')
    // 07 §30.1's order: the API log, then the Sandbox tools, last.
    expect(apiLog.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(tools.parentElement?.lastElementChild).toBe(tools)
    await waitFor(() => expect(sandboxCalls(b)).toEqual(expect.arrayContaining(['hmrcSandbox.scenario', 'hmrcSandbox.services'])))
  })

  it('draws nothing of the tools for a manager, and calls no sandbox channel', async () => {
    const b = section({ role: 'manager' })
    renderWithApp(<HmrcSection />)
    expect(await screen.findByTestId('hmrc-api-log')).toBeTruthy()
    await waitFor(() => expect(b.calls.some((c) => c.channel === 'auth.status')).toBe(true))
    await waitFor(() => expect(screen.queryByTestId('hmrc-sandbox-tools')).toBeNull())
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('hmrc-sandbox-tools')).toBeNull()
    expect(screen.queryByText('Sandbox tools')).toBeNull()
    expect(screen.queryByText('A partner uses the sandbox tools.')).toBeNull()
    expect(screen.queryByTestId('hmrc-sandbox-scenario')).toBeNull()
    expect(screen.queryByTestId('hmrc-sandbox-invitation-id')).toBeNull()
    expect(sandboxCalls(b)).toEqual([])
  })

  it('draws nothing of the tools against HMRC’s live service, and calls no sandbox channel', async () => {
    const b = section({ environment: 'production' })
    renderWithApp(<HmrcSection />)
    expect(await screen.findByTestId('hmrc-api-log')).toBeTruthy()
    await waitFor(() => expect(b.calls.some((c) => c.channel === 'hmrcConnection.status')).toBe(true))
    await waitFor(() => expect(screen.queryByTestId('hmrc-sandbox-tools')).toBeNull())
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('hmrc-sandbox-tools')).toBeNull()
    expect(screen.queryByText('Sandbox tools')).toBeNull()
    expect(screen.queryByText('On HMRC’s live service')).toBeNull()
    expect(screen.queryByTestId('hmrc-sandbox-scenario')).toBeNull()
    expect(screen.queryByTestId('hmrc-sandbox-invitation-id')).toBeNull()
    expect(sandboxCalls(b)).toEqual([])
  })

  it('draws nothing of the tools in an installed copy, and makes no hmrcSandbox call', async () => {
    const b = section({ development: false })
    renderWithApp(<HmrcSection />)
    expect(await screen.findByTestId('hmrc-api-log')).toBeTruthy()
    expect(await screen.findByTestId('hmrc-settings')).toBeTruthy()
    // Give any query the chance to start.
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('hmrc-sandbox-tools')).toBeNull()
    expect(screen.queryByText('Sandbox tools')).toBeNull()
    expect(sandboxCalls(b)).toEqual([])
  })
})
