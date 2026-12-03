// @vitest-environment jsdom
/**
 * The client file's HMRC tab and its Request authorisation dialog with a
 * fake main process (07 §30.2, §30.4): the tab draws its not connected, not
 * authorised and authorised states, and the dialog walks from the service to
 * the client's link, or to HMRC's refusal as a sentence. The identity
 * confirmation sits under the authorisation and HMRC's suggestions open the
 * VAT section (C10.12): held until the business is confirmed, then applied
 * one at a time. A VAT number another live client holds opens the VAT
 * section with the choice of filing client (C10.12c, 07 §27.4). Made-up data
 * only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { MergeInput, MergeResult } from '@shared/contracts/comms'
import { HMRC_AUTHORISATION_TEMPLATE, fillMergeFields } from '@shared/domain/comms'
import type { CivilDate } from '@shared/domain/dates'
import type {
  HmrcAuthorisationRequestInfo,
  HmrcClientAuthorisation,
  HmrcClientIdentity,
  HmrcClientSuggestions,
  HmrcRefreshClientResult,
  HmrcRelationshipInfo,
  HmrcRequestAuthorisationResult,
  HmrcSharedVatNumber,
  HmrcSuggestionInfo
} from '@shared/contracts/hmrc'
import ClientHmrcTab from '@renderer/screens/hmrc/ClientHmrcTab'
import { CLIENT_FILE_TABS } from '@renderer/screens/clients/clientFileTabs'
import { Toaster } from '@renderer/components/layout/Toaster'
import { useRouter } from '@renderer/stores/router'
import { callsTo, client, installBridge, ok, PARTNER, refuse, renderWithApp, type Answer } from '../../clients/kit'

const STAFF = { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' as const }
const MANAGER = { id: 2, username: 'max.manager', name: 'Max Manager', role: 'manager' as const }
const CONNECTION = { id: 7, arn: 'XARN1234567', status: 'connected' as const }
const LINK = 'https://test-www.tax.service.gov.uk/agent-client-relationships/appoint-someone-to-deal-with-HMRC-for-you/ABCDE123'

function authorisation(over: Partial<HmrcClientAuthorisation> = {}): HmrcClientAuthorisation {
  return { environment: 'sandbox', clientId: 1, connections: [CONNECTION], requests: [], relationships: [], connected: true, canDeauthorise: true, ...over }
}

function relationship(over: Partial<HmrcRelationshipInfo> = {}): HmrcRelationshipInfo {
  return {
    service: 'MTD-VAT',
    agentType: 'main',
    connection: { id: 7, arn: 'XARN1234567' },
    state: 'ok',
    stateSince: '2026-10-01T09:00:00.000Z',
    lastAttemptAt: '2026-11-02T10:15:00.000Z',
    lastGoodAt: '2026-11-02T10:15:00.000Z',
    failuresInARow: 0,
    lastErrorCode: null,
    ...over
  }
}

function request(over: Partial<HmrcAuthorisationRequestInfo> = {}): HmrcAuthorisationRequestInfo {
  return {
    id: 41,
    invitationId: 'ABCDE123',
    service: 'MTD-VAT',
    agentType: 'main',
    connection: { id: 7, arn: 'XARN1234567' },
    status: 'pending',
    clientLink: LINK,
    expiresOn: '2026-12-09' as CivilDate,
    createdAt: '2026-11-09T09:00:00.000Z',
    updatedAt: '2026-11-09T09:00:00.000Z',
    ...over
  }
}

const record = client({ vatNumber: 'GB999999973', vatRegisteredOn: '2020-04-01' as CivilDate, address: { line1: '1 Mill Lane', line2: null, town: 'Leeds', county: null, postcode: 'LS1 4AB', country: null } })

function bridge(table: Record<string, Answer>, actor: { id: number; username: string; name: string; role: 'staff' | 'manager' | 'partner' } = PARTNER): ReturnType<typeof installBridge> {
  return installBridge({
    'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor, firmName: 'Alder & Birch LLP' }),
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    'clients.get': () => ok(record),
    ...table
  })
}

function renderTab(): ReturnType<typeof renderWithApp> {
  return renderWithApp(
    <>
      <ClientHmrcTab clientId={1} />
      <Toaster />
    </>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

describe('the client file’s HMRC tab', () => {
  it('is registered as a client file tab for staff and up', () => {
    const tab = CLIENT_FILE_TABS.find((t) => t.id === 'hmrc')
    expect(tab?.title).toBe('HMRC')
    expect(tab?.minRole ?? 'staff').toBe('staff')
  })

  it('says it is reading the record while the answers are on their way', async () => {
    bridge({ 'hmrcAgent.authorisation': () => new Promise(() => undefined) })
    renderTab()
    expect(await screen.findByText('Reading the client’s HMRC record…')).toBeTruthy()
  })

  it('says how to connect when not connected, with the Settings button for a manager', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation({ connections: [], connected: false })) }, MANAGER)
    renderTab()
    expect(await screen.findByText('Not connected to HMRC')).toBeTruthy()
    expect(screen.getByTestId('client-hmrc-account').textContent).toBe('No agent services account is connected')
    await waitFor(() => expect(screen.getByRole('button', { name: /Open Settings → HMRC/ })).toBeTruthy())
    expect(screen.queryByTestId('client-hmrc-authorisation')).toBeNull()
    expect(screen.queryByRole('button', { name: /Refresh from HMRC/ })).toBeNull()
  })

  it('tells staff to ask a manager or partner when not connected, without the Settings button', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation({ connections: [], connected: false, canDeauthorise: false })) }, STAFF)
    renderTab()
    expect(await screen.findByText(/Ask a manager or partner\./)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Open Settings → HMRC/ })).toBeNull()
  })

  it('offers Request authorisation when nothing is authorised or waiting', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation()) })
    renderTab()
    const section = within(await screen.findByTestId('client-hmrc-authorisation'))
    expect(section.getByText('Not authorised')).toBeTruthy()
    expect(section.getByRole('button', { name: 'Request authorisation' })).toBeTruthy()
    const vat = within(screen.getByTestId('client-hmrc-MTD-VAT'))
    expect(vat.getByText('Not checked yet')).toBeTruthy()
    expect(vat.getByText(/not checked with HMRC yet/)).toBeTruthy()
    expect(vat.getByRole('button', { name: 'Request authorisation…' })).toBeTruthy()
    expect(within(screen.getByTestId('client-hmrc-MTD-IT')).getByRole('button', { name: 'Request authorisation…' })).toBeTruthy()
    expect(screen.getByTestId('client-hmrc-account').textContent).toBe('Agent services account XARN1234567')
  })

  it('shows an authorised service with its connection and check time, and a waiting request with Cancel request', async () => {
    bridge({
      'hmrcAgent.authorisation': () =>
        ok(authorisation({ relationships: [relationship()], requests: [request({ id: 42, service: 'MTD-IT', agentType: 'supporting', invitationId: 'FGHIJ456' })] }))
    })
    renderTab()
    const vat = within(await screen.findByTestId('client-hmrc-MTD-VAT'))
    expect(vat.getByText('Authorised')).toBeTruthy()
    expect(vat.getByText('XARN1234567')).toBeTruthy()
    expect(vat.getByText(/checked /)).toBeTruthy()
    expect(vat.getByRole('button', { name: 'De-authorise' })).toBeTruthy()
    expect(vat.queryByRole('button', { name: /Request authorisation/ })).toBeNull()
    const incomeTax = within(screen.getByTestId('client-hmrc-MTD-IT'))
    expect(incomeTax.getByText('Waiting for the client')).toBeTruthy()
    expect(incomeTax.getByText('Supporting agent')).toBeTruthy()
    expect(incomeTax.getByText(/the client’s link expires on/)).toBeTruthy()
    expect(incomeTax.getByRole('button', { name: 'Cancel request' })).toBeTruthy()
    expect(screen.queryByText('Not authorised')).toBeNull()
  })

  it('hides De-authorise from someone who may not de-authorise', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation({ relationships: [relationship()], canDeauthorise: false })) }, STAFF)
    renderTab()
    const vat = within(await screen.findByTestId('client-hmrc-MTD-VAT'))
    expect(vat.getByText('Authorised')).toBeTruthy()
    expect(vat.queryByRole('button', { name: 'De-authorise' })).toBeNull()
  })

  it('de-authorises Income Tax by naming the client only, with no reveal of the NINO (P8.29h)', async () => {
    const fake = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation({ relationships: [relationship({ service: 'MTD-IT', agentType: 'supporting' })] })),
      'clients.reveal': () => ok({ value: 'AB123456C', display: 'AB 12 34 56 C' }),
      'hmrcAgent.deauthorise': () => ok({ result: 'deauthorised' })
    })
    renderTab()
    const user = userEvent.setup()
    await user.click(within(await screen.findByTestId('client-hmrc-MTD-IT')).getByRole('button', { name: 'De-authorise' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'De-authorise' }))
    expect(await screen.findByText('De-authorised at HMRC')).toBeTruthy()
    expect(callsTo(fake, 'hmrcAgent.deauthorise')).toEqual([{ service: 'MTD-IT', agentType: 'supporting', clientId: 1, connectionId: 7 }])
    expect(callsTo(fake, 'clients.reveal')).toEqual([])
  })

  it('de-authorises VAT with the record’s VAT number, and reveals nothing', async () => {
    const fake = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation({ relationships: [relationship()] })),
      'hmrcAgent.deauthorise': () => ok({ result: 'deauthorised' })
    })
    renderTab()
    const user = userEvent.setup()
    await user.click(within(await screen.findByTestId('client-hmrc-MTD-VAT')).getByRole('button', { name: 'De-authorise' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'De-authorise' }))
    await waitFor(() => expect(callsTo(fake, 'hmrcAgent.deauthorise')).toHaveLength(1))
    expect(callsTo(fake, 'hmrcAgent.deauthorise')).toEqual([{ service: 'MTD-VAT', vrn: 'GB999999973', clientId: 1, connectionId: 7 }])
    expect(callsTo(fake, 'clients.reveal')).toEqual([])
  })

  it('gives HMRC’s answer on a row as its sentence and what to do, with the code only as a small line', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation({ relationships: [relationship({ state: 'not_found', lastGoodAt: null, failuresInARow: 1, lastErrorCode: 'CLIENT_REGISTRATION_NOT_FOUND' })] })) })
    renderTab()
    const answer = within(await screen.findByTestId('client-hmrc-MTD-VAT-answer'))
    expect(answer.getByText('HMRC has no registration for this client’s details.')).toBeTruthy()
    expect(answer.getByText('Check the details on the client’s record and try again.')).toBeTruthy()
    expect(answer.getByText('HMRC’s code: CLIENT_REGISTRATION_NOT_FOUND')).toBeTruthy()
    expect(screen.queryByText(/HMRC’s answer:/)).toBeNull()
  })

  it('falls back to a plain refusal for a code the app doesn’t know, never “couldn’t be reached”', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation({ relationships: [relationship({ state: 'not_authorised', lastGoodAt: null, failuresInARow: 1, lastErrorCode: 'SOMETHING_NEW_FROM_HMRC' })] })) })
    renderTab()
    const answer = within(await screen.findByTestId('client-hmrc-MTD-VAT-answer'))
    expect(answer.getByText('HMRC could not accept the request.')).toBeTruthy()
    expect(answer.getByText('Tell your software supplier, quoting the code shown in Diagnostics.')).toBeTruthy()
    expect(answer.getByText('HMRC’s code: SOMETHING_NEW_FROM_HMRC')).toBeTruthy()
    expect(answer.queryByText(/could not be reached/)).toBeNull()
  })

  it('offers Open the client’s record for a row with no identifier on the record, which opens the client file (P8.59h)', async () => {
    const user = userEvent.setup()
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation({ relationships: [relationship({ state: 'missing_identifier', lastGoodAt: null })] })) })
    renderTab()
    const row = within(await screen.findByTestId('client-hmrc-MTD-VAT'))
    expect(row.getByText('No identifier on the record')).toBeTruthy()
    expect(row.queryByRole('button', { name: 'Request authorisation…' })).toBeNull()
    await user.click(row.getByRole('button', { name: 'Open the client’s record' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1 } })
    useRouter.getState().reset()
  })
})

describe('the Request authorisation dialog', () => {
  it('walks a VAT request from the service to the client’s link, with Copy and the expiry', async () => {
    const sent: HmrcRequestAuthorisationResult = { request: request(), recovered: false, authorisation: authorisation({ requests: [request()] }) }
    const fake = bridge({ 'hmrcAgent.authorisation': () => ok(authorisation()), 'hmrcAgent.request': () => ok(sent) })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByRole('button', { name: 'Request authorisation' }))
    const dialog = await screen.findByTestId('hmrc-request-authorisation')
    expect(dialog.getAttribute('data-step')).toBe('choose')
    expect(within(dialog).getByText('XARN1234567')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(dialog.getAttribute('data-step')).toBe('facts'))
    expect((within(dialog).getByRole('textbox', { name: /VAT registration number/ }) as HTMLInputElement).value).toBe('GB999999973')
    expect(within(dialog).getByText(/From the client’s record; change it here/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Send to HMRC' }))
    const result = within(await screen.findByTestId('hmrc-request-result'))
    expect(callsTo(fake, 'hmrcAgent.request')).toEqual([{ service: 'MTD-VAT', vrn: 'GB999999973', vatRegistrationDate: '2020-04-01', clientId: 1, connectionId: 7 }])
    expect(result.getByTestId('hmrc-request-link').textContent).toBe(LINK)
    expect(result.getByText(/^Expires on /)).toBeTruthy()
    expect(result.getByText(/HMRC has the request\./)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Email it to the client' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await navigator.clipboard.readText()).toBe(LINK)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByTestId('hmrc-request-authorisation')).toBeNull())
  })

  it('says a waiting request was recovered and gives its link', async () => {
    const sent: HmrcRequestAuthorisationResult = { request: request(), recovered: true, authorisation: authorisation({ requests: [request()] }) }
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation()), 'hmrcAgent.request': () => ok(sent) })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByRole('button', { name: 'Request authorisation' }))
    await user.click(await screen.findByRole('button', { name: 'Next' }))
    await user.click(await screen.findByRole('button', { name: 'Send to HMRC' }))
    const result = within(await screen.findByTestId('hmrc-request-result'))
    expect(result.getByText(/was already waiting for Alder Bakeries Ltd at HMRC/)).toBeTruthy()
    expect(result.getByTestId('hmrc-request-link').textContent).toBe(LINK)
  })

  it('shows HMRC’s refusal as a sentence on the fact it concerns, and goes back to change it', async () => {
    const sentence = 'The VAT registration date doesn’t match the one HMRC holds for this VAT number.'
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation()), 'hmrcAgent.request': () => refuse('invalid_input', sentence, 'vatRegistrationDate') })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByRole('button', { name: 'Request authorisation' }))
    await user.click(await screen.findByRole('button', { name: 'Next' }))
    await user.click(await screen.findByRole('button', { name: 'Send to HMRC' }))
    const refused = within(await screen.findByTestId('hmrc-request-refused'))
    expect(refused.getByText('HMRC refused the request')).toBeTruthy()
    expect(refused.getByText(sentence)).toBeTruthy()
    expect(refused.getByText(/Check the detail against the client’s papers/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Change the details' }))
    const dialog = screen.getByTestId('hmrc-request-authorisation')
    await waitFor(() => expect(dialog.getAttribute('data-step')).toBe('facts'))
    expect(within(dialog).getByText(sentence)).toBeTruthy()
  })

  it('confirms the postcode before an Income Tax request, and refuses to send until it is confirmed', async () => {
    const itRequest = request({ service: 'MTD-IT', agentType: 'main' })
    const fake = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation()),
      'hmrcAgent.request': () => ok({ request: itRequest, recovered: false, authorisation: authorisation({ requests: [itRequest] }) })
    })
    const user = userEvent.setup()
    renderTab()
    await user.click(await within(await screen.findByTestId('client-hmrc-MTD-IT')).findByRole('button', { name: 'Request authorisation…' }))
    const dialog = await screen.findByTestId('hmrc-request-authorisation')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(dialog.getAttribute('data-step')).toBe('facts'))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(within(dialog).getByText('Enter the client’s National Insurance number.')).toBeTruthy()
    await user.type(within(dialog).getByRole('textbox', { name: /National Insurance number/ }), 'AB123456C')
    expect((within(dialog).getByRole('textbox', { name: /Postcode/ }) as HTMLInputElement).value).toBe('LS1 4AB')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(dialog.getAttribute('data-step')).toBe('confirm'))
    await user.click(screen.getByRole('button', { name: 'Send to HMRC' }))
    expect(within(dialog).getByText('Confirm this is the postcode HMRC holds for the client.')).toBeTruthy()
    expect(callsTo(fake, 'hmrcAgent.request')).toEqual([])
    await user.click(within(dialog).getByRole('checkbox', { name: /This is the postcode HMRC holds/ }))
    await user.click(screen.getByRole('button', { name: 'Send to HMRC' }))
    expect(await screen.findByTestId('hmrc-request-result')).toBeTruthy()
    expect(callsTo(fake, 'hmrcAgent.request')).toEqual([{ service: 'MTD-IT', nino: 'AB123456C', postcode: 'LS1 4AB', agentType: 'main', clientId: 1, connectionId: 7 }])
  })
})

describe('emailing the client’s link', () => {
  const FIRM = { firm_name: 'Alder & Birch LLP', firm_phone: '0113 496 0000', greeting: 'Dear Alder Bakeries Ltd,', your_name: 'Pat Partner' }

  /** A fake templates.merge that fills `template` the way main does, with the long expiry date. */
  function merge(template: { subject: string; body: string }): (req: unknown) => unknown {
    return (req) => {
      const r = req as MergeInput
      const values: Record<string, string> = { ...FIRM, hmrc_authorisation_link: r.values?.hmrc_authorisation_link ?? '', hmrc_authorisation_expires_on: r.values?.hmrc_authorisation_expires_on === '2026-12-09' ? '9 December 2026' : '' }
      const result: MergeResult = { subject: fillMergeFields(template.subject, values), body: fillMergeFields(template.body, values), unfilled: [], values }
      return ok(result)
    }
  }

  async function walkToLink(table: Record<string, Answer>): Promise<ReturnType<typeof installBridge>> {
    const sent: HmrcRequestAuthorisationResult = { request: request(), recovered: false, authorisation: authorisation({ requests: [request()] }) }
    const fake = bridge({ 'hmrcAgent.authorisation': () => ok(authorisation()), 'hmrcAgent.request': () => ok(sent), ...table })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByRole('button', { name: 'Request authorisation' }))
    await user.click(await screen.findByRole('button', { name: 'Next' }))
    await user.click(await screen.findByRole('button', { name: 'Send to HMRC' }))
    await screen.findByTestId('hmrc-request-result')
    await user.click(screen.getByRole('button', { name: 'Email it to the client' }))
    return fake
  }

  const opened = (open: { mock: { calls: unknown[][] } }): { to: string; subject: string; body: string } => {
    const url = String(open.mock.calls[0]?.[0])
    const [to, query] = url.replace(/^mailto:/, '').split('?')
    const params = new URLSearchParams(query?.replace(/\+/g, '%2B'))
    return { to: decodeURIComponent(to ?? ''), subject: params.get('subject') ?? '', body: params.get('body') ?? '' }
  }

  it('fills the saved template with the client, the link and the expiry, and opens the mail app with it', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const fake = await walkToLink({ 'templates.merge': merge(HMRC_AUTHORISATION_TEMPLATE) })
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1))
    expect(callsTo(fake, 'templates.merge')).toEqual([{ clientId: 1, templateKey: 'hmrc_authorisation_request', values: { hmrc_authorisation_link: LINK, hmrc_authorisation_expires_on: '2026-12-09' } }])
    const mail = opened(open)
    expect(mail.to).toBe(record.email)
    expect(mail.subject).toBe('Please authorise Alder & Birch LLP with HMRC')
    expect(mail.body.startsWith('Dear Alder Bakeries Ltd,')).toBe(true)
    expect(mail.body).toContain(LINK)
    expect(mail.body).toContain('The link works until 9 December 2026.')
    expect(mail.body).toContain('0113 496 0000')
    expect(mail.body).not.toContain('{')
  })

  it('uses the practice’s own wording when it has changed the template', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const changed = { subject: 'HMRC: one click from you, please', body: 'Hello from {firm_name}. Click {hmrc_authorisation_link} before {hmrc_authorisation_expires_on}.' }
    await walkToLink({ 'templates.merge': merge(changed) })
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1))
    const mail = opened(open)
    expect(mail.subject).toBe('HMRC: one click from you, please')
    expect(mail.body).toBe(`Hello from Alder & Birch LLP. Click ${LINK} before 9 December 2026.`)
  })

  it('shows the merge’s sentence and opens nothing when the template can’t be filled', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await walkToLink({ 'templates.merge': () => refuse('not_found', 'There’s no template called hmrc_authorisation_request.') })
    expect(await screen.findByText('The email couldn’t be written')).toBeTruthy()
    expect(screen.getByText('There’s no template called hmrc_authorisation_request.')).toBeTruthy()
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByTestId('hmrc-request-result')).toBeTruthy()
  })
})

describe('the identity confirmation and HMRC’s suggestions on the tab', () => {
  const STAGGER: HmrcSuggestionInfo = {
    id: 'vatStagger',
    label: 'VAT periods',
    kind: 'change',
    problem: 'vat_stagger_conflict',
    from: 'Stagger 2 (periods ending May, Aug, Nov, Feb)',
    to: 'Stagger 1 (periods ending Apr, Jul, Oct, Jan)',
    message: 'HMRC’s VAT periods end in April, July, October and January.',
    action: 'Set VAT periods to stagger 1',
    value: 1,
    reminder: null
  }
  const REGISTERED: HmrcSuggestionInfo = {
    id: 'vatRegisteredOn',
    label: 'VAT registration date',
    kind: 'fill',
    problem: null,
    from: null,
    to: '1 April 2020',
    message: 'HMRC holds a VAT registration date the record leaves blank.',
    action: 'Set the registration date',
    value: '2020-04-01',
    reminder: null
  }

  function identity(over: Partial<HmrcClientIdentity> = {}): HmrcClientIdentity {
    return {
      environment: 'sandbox',
      clientId: 1,
      clientName: 'Alder Bakeries Ltd (ALD001)',
      hmrcBusinessName: 'ALDER BAKERIES LIMITED',
      seenAt: '2026-11-09T10:00:00.000Z',
      namesMatch: true,
      confirmed: false,
      confirmedAt: null,
      canConfirm: true,
      reason: null,
      ...over
    }
  }

  function suggestions(over: Partial<HmrcClientSuggestions> = {}): HmrcClientSuggestions {
    return { environment: 'sandbox', clientId: 1, identityConfirmed: false, suggestions: [STAGGER, REGISTERED], ...over }
  }

  it('draws the identity under the authorisation and the suggestions first in the VAT section', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation()), 'hmrcSync.identity': () => ok(identity()), 'hmrcSync.suggestions': () => ok(suggestions()) })
    renderTab()
    const card = await screen.findByTestId('client-hmrc-identity')
    const authorisationCard = await screen.findByTestId('client-hmrc-authorisation')
    expect(authorisationCard.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const vat = screen.getByTestId('client-vat')
    const first = await within(vat).findByTestId('client-hmrc-suggestions')
    expect(vat.firstElementChild).toBe(first)
    expect(card.compareDocumentPosition(vat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('holds the suggestions until the business is confirmed, then applies one and drops it from the list', async () => {
    let confirmed = false
    let current = suggestions()
    const fake = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation()),
      'hmrcSync.identity': () => ok(identity({ confirmed, confirmedAt: confirmed ? '2026-11-09T11:00:00.000Z' : null })),
      'hmrcSync.suggestions': () => ok(current),
      'hmrcSync.confirmIdentity': () => {
        confirmed = true
        current = suggestions({ identityConfirmed: true })
        return ok(identity({ confirmed: true, confirmedAt: '2026-11-09T11:00:00.000Z' }))
      },
      'hmrcSync.applySuggestion': () => {
        current = suggestions({ identityConfirmed: true, suggestions: [REGISTERED] })
        return ok(current)
      }
    })
    const user = userEvent.setup()
    renderTab()
    const card = within(await screen.findByTestId('client-hmrc-identity'))
    expect(card.getByTestId('client-hmrc-identity-hmrc').textContent).toContain('ALDER BAKERIES LIMITED')
    expect(await screen.findByTestId('client-hmrc-suggestions-locked')).toBeTruthy()
    const apply = (await screen.findByRole('button', { name: 'Set VAT periods to stagger 1' })) as HTMLButtonElement
    expect(apply.disabled).toBe(true)

    await user.click(card.getByRole('button', { name: 'This is the client' }))
    expect(callsTo(fake, 'hmrcSync.confirmIdentity')).toEqual([{ clientId: 1, businessName: 'ALDER BAKERIES LIMITED' }])
    expect(await screen.findByTestId('client-hmrc-identity-confirmed')).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('client-hmrc-suggestions-locked')).toBeNull())

    await user.click(screen.getByRole('button', { name: 'Set VAT periods to stagger 1' }))
    expect(callsTo(fake, 'hmrcSync.applySuggestion')).toEqual([{ clientId: 1, id: 'vatStagger', value: 1 }])
    await waitFor(() => expect(screen.queryByTestId('client-hmrc-suggestion-vatStagger')).toBeNull())
    expect(screen.getByTestId('client-hmrc-suggestion-vatRegisteredOn')).toBeTruthy()
    expect(await screen.findByText('Applied from HMRC')).toBeTruthy()
  })

  it('shows staff on their own client both, with the reason they can’t confirm', async () => {
    const reason = 'A manager or partner confirms the client’s identity.'
    bridge(
      {
        'hmrcAgent.authorisation': () => ok(authorisation({ canDeauthorise: false })),
        'hmrcSync.identity': () => ok(identity({ canConfirm: false, reason })),
        'hmrcSync.suggestions': () => ok(suggestions())
      },
      STAFF
    )
    renderTab()
    const card = within(await screen.findByTestId('client-hmrc-identity'))
    expect(card.getByText('ALDER BAKERIES LIMITED')).toBeTruthy()
    expect(card.getByTestId('client-hmrc-identity-reason').textContent).toBe(reason)
    expect(card.queryByRole('button', { name: 'This is the client' })).toBeNull()
    expect(await screen.findByTestId('client-hmrc-suggestion-vatStagger')).toBeTruthy()
    expect(screen.getByTestId('client-hmrc-suggestions-locked')).toBeTruthy()
  })
})

describe('the identity’s warning, possible matches and recommended action on the tab (OD-78 (c))', () => {
  const NO_NAME = 'HMRC’s VAT record gives no business name: decide on the VAT number, the registration date and the client’s authorisation.'
  const CHECK = 'Check the VAT number with HMRC (Check a UK VAT number) to see the name HMRC holds before confirming.'

  /** HMRC's VAT record as it is: no name, a registration date, an authorisation. */
  function nameless(over: Partial<HmrcClientIdentity> = {}): HmrcClientIdentity {
    return {
      environment: 'sandbox',
      clientId: 1,
      clientName: 'Alder Bakeries Ltd (ALD001)',
      hmrcBusinessName: null,
      seenAt: '2026-11-09T10:00:00.000Z',
      namesMatch: false,
      confirmed: false,
      confirmedAt: null,
      canConfirm: true,
      reason: null,
      shared: null,
      basis: 'facts',
      hmrcRegisteredOn: '2020-04-01',
      facts: [
        { id: 'name', label: 'Name', record: 'Alder Bakeries Ltd', hmrc: null, agreement: 'unknown' },
        { id: 'registrationDate', label: 'Registration date', record: null, hmrc: '1 April 2020', agreement: 'unknown' },
        { id: 'authorisation', label: 'Authorisation', record: null, hmrc: 'Authorised', agreement: 'match' }
      ],
      warning: NO_NAME,
      possibleMatches: [],
      otherPossibleMatches: 0,
      recommended: { action: 'checkWithHmrc', sentence: CHECK },
      ...over
    }
  }

  const noSuggestions: Answer = () => ok({ environment: 'sandbox', clientId: 1, identityConfirmed: false, suggestions: [] } satisfies HmrcClientSuggestions)

  it('draws a nameless identity with the facts, the warning in view and This is the client, and confirms with what was shown', async () => {
    let confirmed = false
    const fake = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation()),
      'hmrcSync.identity': () => ok(nameless(confirmed ? { confirmed: true, confirmedAt: '2026-11-09T11:00:00.000Z', canConfirm: false } : {})),
      'hmrcSync.suggestions': noSuggestions,
      'hmrcSync.confirmIdentity': () => {
        confirmed = true
        return ok(nameless({ confirmed: true, confirmedAt: '2026-11-09T11:00:00.000Z', canConfirm: false }))
      }
    })
    const user = userEvent.setup()
    renderTab()
    const card = within(await screen.findByTestId('client-hmrc-identity'))
    expect(screen.queryByText('No business name from HMRC yet')).toBeNull()
    const name = within(card.getByTestId('client-hmrc-identity-fact-name'))
    expect(name.getByText('Alder Bakeries Ltd')).toBeTruthy()
    expect(name.getByText('Not given by HMRC')).toBeTruthy()
    const registered = within(card.getByTestId('client-hmrc-identity-fact-registrationDate'))
    expect(registered.getByText('Not on the record')).toBeTruthy()
    expect(registered.getByText('1 April 2020')).toBeTruthy()
    const warning = card.getByTestId('client-hmrc-identity-warning')
    expect(warning.textContent).toBe(NO_NAME)
    expect(warning.getAttribute('role')).toBe('note')
    expect(card.getByTestId('client-hmrc-identity-recommended').textContent).toContain(CHECK)

    await user.click(card.getByRole('button', { name: 'This is the client' }))
    expect(callsTo(fake, 'hmrcSync.confirmIdentity')).toEqual([{ clientId: 1, businessName: null, registeredOn: '2020-04-01' }])
    expect(await screen.findByTestId('client-hmrc-identity-confirmed')).toBeTruthy()
  })

  it('runs the VAT number check from the recommended action and reads the identity again', async () => {
    let checked = false
    const named = nameless({
      hmrcBusinessName: 'ALDER BAKERIES LIMITED',
      namesMatch: true,
      basis: 'name',
      facts: [{ id: 'name', label: 'Name', record: 'Alder Bakeries Ltd', hmrc: 'ALDER BAKERIES LIMITED', agreement: 'match' }],
      warning: null,
      recommended: { action: 'confirm', sentence: 'Confirm that this is the client: everything known agrees.' }
    })
    const fake = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation()),
      'hmrcSync.identity': () => ok(checked ? named : nameless()),
      'hmrcSync.suggestions': noSuggestions,
      'hmrcVat.checkNumber': () => {
        checked = true
        return ok({
          outcome: 'match',
          name: 'ALDER BAKERIES LIMITED',
          address: { lines: ['1 Mill Lane'], postcode: 'LS1 4AB', countryCode: 'GB' },
          processingDate: null,
          consultationNumber: null,
          comparison: { recordName: 'match', companiesHouseName: 'unknown', recordPostcode: 'match', companiesHousePostcode: 'unknown', nameMismatch: false, postcodeMismatch: false },
          issueId: null,
          message: 'HMRC holds this VAT number for ALDER BAKERIES LIMITED.'
        })
      }
    })
    const user = userEvent.setup()
    renderTab()
    const card = within(await screen.findByTestId('client-hmrc-identity'))
    await user.click(card.getByRole('button', { name: 'Check with HMRC' }))
    expect(callsTo(fake, 'hmrcVat.checkNumber')).toEqual([{ clientId: 1 }])
    expect(await card.findByText('ALDER BAKERIES LIMITED')).toBeTruthy()
    await waitFor(() => expect(card.queryByTestId('client-hmrc-identity-warning')).toBeNull())
    expect(card.queryByRole('button', { name: 'Check with HMRC' })).toBeNull()
    expect(card.getByRole('button', { name: 'This is the client' })).toBeTruthy()
  })

  it('lists a possible match as a link to that client’s file, counts the ones not the person’s, and opens the client’s details', async () => {
    const sentence = 'Correct the VAT number: HMRC’s registration date fits Birch Holdings Ltd (BIR001), not this client.'
    bridge({
      'hmrcAgent.authorisation': () => ok(authorisation()),
      'hmrcSync.identity': () =>
        ok(
          nameless({
            possibleMatches: [{ id: 4, name: 'Birch Holdings Ltd (BIR001)', shares: ['name', 'registrationDate'], sharesText: 'The same name and HMRC’s registration date' }],
            otherPossibleMatches: 1,
            recommended: { action: 'correctVatNumber', sentence }
          })
        ),
      'hmrcSync.suggestions': noSuggestions
    })
    const user = userEvent.setup()
    renderTab()
    const card = within(await screen.findByTestId('client-hmrc-identity'))
    const match = within(card.getByTestId('client-hmrc-identity-match-4'))
    expect(match.getByText('The same name and HMRC’s registration date')).toBeTruthy()
    expect(card.getByTestId('client-hmrc-identity-matches-more').textContent).toContain('1 other client')
    expect(card.getByTestId('client-hmrc-identity-recommended').textContent).toContain(sentence)

    await user.click(card.getByRole('button', { name: 'Open the client’s details' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'hmrc', edit: 'references' } })

    await user.click(match.getByRole('button', { name: 'Open Birch Holdings Ltd (BIR001)' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 4 } })
    useRouter.getState().reset()
  })

  it('shows staff the facts, the warning and why they can’t confirm, with no button to confirm', async () => {
    const reason = 'Only a manager or partner can confirm the business HMRC returns.'
    bridge(
      {
        'hmrcAgent.authorisation': () => ok(authorisation({ canDeauthorise: false })),
        'hmrcSync.identity': () => ok(nameless({ canConfirm: false, reason })),
        'hmrcSync.suggestions': noSuggestions
      },
      STAFF
    )
    renderTab()
    const card = within(await screen.findByTestId('client-hmrc-identity'))
    expect(card.getByTestId('client-hmrc-identity-facts')).toBeTruthy()
    expect(card.getByTestId('client-hmrc-identity-warning').textContent).toBe(NO_NAME)
    expect(card.getByTestId('client-hmrc-identity-reason').textContent).toBe(reason)
    expect(card.queryByRole('button', { name: 'This is the client' })).toBeNull()
  })
})

describe('the choice of filing client for a shared VAT number', () => {
  const ALDER = { id: 1, name: 'Alder Bakeries Ltd (ALD001)' }
  const BIRCH = { id: 4, name: 'Birch Holdings Ltd (BIR001)' }
  const REASON = 'A manager or partner chooses the client that files.'

  function shared(over: Partial<HmrcSharedVatNumber> = {}): HmrcSharedVatNumber {
    return { clients: [ALDER, BIRCH], filer: null, canChoose: true, reason: null, ...over }
  }

  function identity(over: Partial<HmrcClientIdentity> = {}): HmrcClientIdentity {
    return {
      environment: 'sandbox',
      clientId: 1,
      clientName: 'Alder Bakeries Ltd (ALD001)',
      hmrcBusinessName: 'ALDER BAKERIES LIMITED',
      seenAt: '2026-11-09T10:00:00.000Z',
      namesMatch: true,
      confirmed: true,
      confirmedAt: '2026-11-09T11:00:00.000Z',
      canConfirm: true,
      reason: null,
      shared: null,
      ...over
    }
  }

  const noSuggestions: Answer = () => ok({ environment: 'sandbox', clientId: 1, identityConfirmed: true, suggestions: [] } satisfies HmrcClientSuggestions)

  it('is absent when no other live client holds the VAT number', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation()), 'hmrcSync.identity': () => ok(identity()), 'hmrcSync.suggestions': noSuggestions })
    renderTab()
    expect(await screen.findByTestId('client-hmrc-identity')).toBeTruthy()
    expect(await screen.findByTestId('client-hmrc-suggestions')).toBeTruthy()
    expect(screen.queryByTestId('client-hmrc-vat-filer')).toBeNull()
  })

  it('shows the group with no filer before the suggestions, then names this client once it is chosen', async () => {
    let filer: HmrcSharedVatNumber['filer'] = null
    const fake = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation()),
      'hmrcSync.identity': () => ok(identity({ shared: shared({ filer }) })),
      'hmrcSync.suggestions': noSuggestions,
      'hmrcSync.chooseVatFiler': () => {
        filer = ALDER
        return ok({ filingClientId: 1, message: 'Alder Bakeries Ltd (ALD001) now files for the VAT number.' })
      }
    })
    const user = userEvent.setup()
    renderTab()
    const card = await screen.findByTestId('client-hmrc-vat-filer')
    const view = within(card)
    expect(view.getByTestId('client-hmrc-vat-filer-title').textContent).toBe('This VAT number is on 2 clients. Choose the one that files.')
    expect(view.getByTestId('client-hmrc-vat-filer-client-1').textContent).toContain('Alder Bakeries Ltd (ALD001)')
    expect(view.getByTestId('client-hmrc-vat-filer-client-4').textContent).toContain('Birch Holdings Ltd (BIR001)')
    expect(view.queryByTestId('client-hmrc-vat-filer-files')).toBeNull()
    expect(card.textContent).not.toContain('GB999999973')
    const vat = screen.getByTestId('client-vat')
    expect(vat.firstElementChild).toBe(card)
    expect(card.compareDocumentPosition(await within(vat).findByTestId('client-hmrc-suggestions')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.click(view.getByRole('button', { name: 'This client files' }))
    expect(callsTo(fake, 'hmrcSync.chooseVatFiler')).toEqual([{ clientId: 1 }])
    expect(await screen.findByTestId('client-hmrc-vat-filer-this')).toBeTruthy()
    expect(within(screen.getByTestId('client-hmrc-vat-filer-client-1')).getByTestId('client-hmrc-vat-filer-files')).toBeTruthy()
    expect(within(screen.getByTestId('client-hmrc-vat-filer')).queryByRole('button', { name: 'This client files' })).toBeNull()
    expect(await screen.findByText('Filing client chosen')).toBeTruthy()
  })

  it('marks another client named to file, and still offers this one', async () => {
    bridge({ 'hmrcAgent.authorisation': () => ok(authorisation()), 'hmrcSync.identity': () => ok(identity({ shared: shared({ filer: BIRCH }) })), 'hmrcSync.suggestions': noSuggestions })
    renderTab()
    const view = within(await screen.findByTestId('client-hmrc-vat-filer'))
    expect(within(view.getByTestId('client-hmrc-vat-filer-client-4')).getByTestId('client-hmrc-vat-filer-files')).toBeTruthy()
    expect(within(view.getByTestId('client-hmrc-vat-filer-client-1')).queryByTestId('client-hmrc-vat-filer-files')).toBeNull()
    expect((view.getByRole('button', { name: 'This client files' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows staff the reason and no live button, and sends nothing', async () => {
    const fake = bridge(
      {
        'hmrcAgent.authorisation': () => ok(authorisation({ canDeauthorise: false })),
        'hmrcSync.identity': () => ok(identity({ canConfirm: false, shared: shared({ canChoose: false, reason: REASON }) })),
        'hmrcSync.suggestions': noSuggestions
      },
      STAFF
    )
    const user = userEvent.setup()
    renderTab()
    const view = within(await screen.findByTestId('client-hmrc-vat-filer'))
    expect(view.getByTestId('client-hmrc-vat-filer-reason').textContent).toBe(REASON)
    const button = view.getByRole('button', { name: 'This client files' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    await user.click(button)
    expect(callsTo(fake, 'hmrcSync.chooseVatFiler')).toEqual([])
  })
})

describe('Refresh from HMRC on the client’s HMRC tab', () => {
  const added = (periodEnd: string, due: string): HmrcRefreshClientResult['diff'][number] => ({ kind: 'vat_return', periodEnd: periodEnd as CivilDate, change: 'added', dueBefore: null, dueAfter: due as CivilDate, statusBefore: null, statusAfter: 'open' })

  function refreshed(over: Partial<HmrcRefreshClientResult> = {}): HmrcRefreshClientResult {
    return {
      clientId: 1,
      runId: 12,
      outcome: 'completed',
      message: null,
      warning: null,
      clientOutcome: 'applied',
      diff: [added('2026-09-30', '2026-11-07'), added('2026-12-31', '2027-02-07'), { ...added('2026-06-30', '2026-08-07'), change: 'closed', dueBefore: '2026-08-07' as CivilDate, statusBefore: 'open', statusAfter: 'filed' }],
      nextRefreshAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      ...over
    }
  }

  const refreshButton = (): HTMLButtonElement => screen.getByRole('button', { name: /Refresh from HMRC/ })

  it('reads the client’s HMRC record and the waiting requests, shows the diff and holds the button for 5 minutes', async () => {
    const b = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation({ relationships: [relationship()] })),
      'hmrcSync.refreshClient': () => ok(refreshed()),
      'hmrcAgent.refresh': () => ok(authorisation({ relationships: [relationship()] }))
    })
    renderTab()
    await userEvent.click(await screen.findByRole('button', { name: /Refresh from HMRC/ }))
    const note = within(await screen.findByTestId('client-hmrc-refresh'))
    expect(note.getByText('2 periods added, 1 period closed.')).toBeTruthy()
    expect(note.getByText(/Refresh from HMRC again after/)).toBeTruthy()
    expect(callsTo(b, 'hmrcSync.refreshClient')).toEqual([{ clientId: 1 }])
    await waitFor(() => expect(callsTo(b, 'hmrcAgent.refresh')).toEqual([{ clientId: 1 }]))
    await waitFor(() => expect(refreshButton().disabled).toBe(true))
    expect(callsTo(b, 'hmrcAgent.authorisation').length).toBeGreaterThan(1)
  })

  it('says nothing changed when the diff is empty', async () => {
    bridge({
      'hmrcAgent.authorisation': () => ok(authorisation()),
      'hmrcSync.refreshClient': () => ok(refreshed({ diff: [], clientOutcome: 'unchanged' })),
      'hmrcAgent.refresh': () => ok(authorisation())
    })
    renderTab()
    await userEvent.click(await screen.findByRole('button', { name: /Refresh from HMRC/ }))
    expect(within(await screen.findByTestId('client-hmrc-refresh')).getByText('Nothing has changed at HMRC since the last look.')).toBeTruthy()
  })

  it('gives the 5-minute refusal’s sentence and disables the button', async () => {
    const sentence = 'This client was refreshed from HMRC less than 5 minutes ago. Try again after 10:20.'
    const b = bridge({
      'hmrcAgent.authorisation': () => ok(authorisation()),
      'hmrcSync.refreshClient': () => refuse('conflict', sentence, 'clientId'),
      'hmrcAgent.refresh': () => ok(authorisation())
    })
    renderTab()
    await userEvent.click(await screen.findByRole('button', { name: /Refresh from HMRC/ }))
    expect(within(await screen.findByTestId('client-hmrc-refresh')).getByText(sentence)).toBeTruthy()
    expect(refreshButton().disabled).toBe(true)
    expect(callsTo(b, 'hmrcAgent.refresh')).toEqual([])
  })
})
