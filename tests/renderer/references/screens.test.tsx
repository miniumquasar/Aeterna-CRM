// @vitest-environment jsdom
/**
 * The references domain's screens with a fake main process: Practice details
 * (the firm's references, identifiers by category with renewal countdowns,
 * what is waiting on clients), the client file's References tab (the record's
 * references, further references, authorisations, permission, stored logins
 * with the unlock box and the client-present tick on a reveal), Settings →
 * Vault (setting up, the switch) and the setup step. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AgentAuthorisation, ClientIdentifier, ClientReferenceSheet, PracticeIdentifier, PracticeOverview, VaultEntry, VaultStatus } from '@shared/contracts/references'
import PracticeScreen from '@renderer/screens/practice/PracticeScreen'
import ClientReferencesTab from '@renderer/screens/practice/ClientReferencesTab'
import VaultSection from '@renderer/screens/settings/VaultSection'
import VaultStep from '@renderer/screens/setup/VaultStep'
import { referencesSearchProvider } from '@renderer/screens/practice/searchProvider'
import { useRouter } from '@renderer/stores/router'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'
import { licenceStatus } from '../licence/fixtures'

const TODAY = '2026-10-27'
const PASSPHRASE_TYPED = 'correct horse battery staple'

function vault(over: Partial<VaultStatus> = {}): VaultStatus {
  return {
    setUp: true,
    unlocked: false,
    locksAt: null,
    keyVersion: 1,
    governmentSignIn: { allowed: true, changedBy: 'Pat Partner', changedAt: '2026-10-01T09:00:00.000Z' },
    sheet: { availableUntil: null, last: { at: '2026-10-01T09:05:00.000Z', by: 'Pat Partner', method: 'print', keyVersion: 1 }, outOfDate: false },
    pausedUntil: null,
    counts: { logins: 2, clientsWithPermission: 1, toFollowUp: 1 },
    can: { manage: true, setUp: false, administer: true },
    ...over
  }
}

function practiceIdentifier(over: Partial<PracticeIdentifier>): PracticeIdentifier {
  return {
    id: 1,
    kind: 'agent_reference_number',
    kindLabel: 'Agent reference number (ARN)',
    category: 'agent',
    categoryLabel: 'HMRC agent identity',
    issuerLabel: 'HMRC',
    value: 'XARN1234567',
    issuer: null,
    context: null,
    issuedOn: null,
    renewalDue: null,
    validTo: null,
    note: null,
    notes: null,
    renewal: { state: 'none', days: null, words: null },
    updatedAt: '2026-10-20T10:00:00.000Z',
    updatedBy: 'Pat Partner',
    ...over
  }
}

function authorisation(over: Partial<AgentAuthorisation>): AgentAuthorisation {
  return {
    id: 5,
    clientId: 1,
    service: 'corporation_tax',
    serviceLabel: 'Corporation Tax',
    serviceShort: 'CT',
    method: 'online_code',
    methodLabel: 'Online authorisation (code posted to the client)',
    status: 'code_posted',
    statusLabel: 'Code posted',
    requestedOn: '2026-09-01',
    codePostedOn: '2026-09-05',
    codeReceivedOn: null,
    authorisedOn: null,
    expiresOn: '2026-10-05',
    removedOn: null,
    notes: null,
    codeHeld: false,
    codeStatus: 'overdue',
    overdue: true,
    updatedAt: '2026-09-05T10:00:00.000Z',
    updatedBy: 'Sam Staff',
    ...over
  }
}

function overview(over: Partial<PracticeOverview> = {}): PracticeOverview {
  return {
    today: TODAY,
    firm: { details: { name: 'Alder & Birch LLP', tradingName: null, addressLine1: '1 High Street', addressLine2: null, town: 'Leeds', county: null, postcode: 'LS1 1AA', country: 'United Kingdom', email: 'office@alderbirch.example', phone: null, website: null, companyNumber: null, vatNumber: 'GB999999973', utr: null, payeRef: null, updatedAt: null }, warnings: {}, canEdit: true },
    fromFirm: [
      { kind: 'firm_company_number', kindLabel: 'Company number', field: 'companyNumber', value: null, display: null, warning: null },
      { kind: 'firm_vat_number', kindLabel: 'VAT number', field: 'vatNumber', value: 'GB999999973', display: 'GB 999 9999 73', warning: null }
    ],
    identifiers: [
      practiceIdentifier({}),
      practiceIdentifier({ id: 2, kind: 'ico_registration', kindLabel: 'ICO registration number', category: 'regulation', categoryLabel: 'Regulation and insurance', issuerLabel: 'Information Commissioner’s Office', value: 'ZA123456', renewalDue: '2026-11-20', renewal: { state: 'due_soon', days: 24, words: 'Due in 24 days' } }),
      practiceIdentifier({ id: 3, kind: 'pii_policy', kindLabel: 'Professional indemnity insurance policy', category: 'regulation', categoryLabel: 'Regulation and insurance', issuerLabel: 'Insurer', value: 'PI-2026-0042', issuer: 'Hiscox', renewalDue: '2026-10-01', renewal: { state: 'overdue', days: -26, words: 'Overdue by 26 days' } })
    ],
    counts: { held: 4, dueSoon: 1, overdue: 1 },
    waiting: [{ ...authorisation({}), client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' }, assignee: { id: 3, name: 'Sam Staff' } }],
    logins: [],
    vault: vault(),
    canEdit: true,
    ...over
  }
}

function identifier(over: Partial<ClientIdentifier> = {}): ClientIdentifier {
  return { id: 9, clientId: 1, kind: 'eori_gb', kindLabel: 'EORI number (GB)', category: 'trade', categoryLabel: 'Customs and trade', issuerLabel: 'HMRC', value: 'GB123456782000', issuer: null, context: null, issuedOn: null, validTo: null, status: 'active', note: null, notes: null, updatedAt: '2026-10-20T10:00:00.000Z', updatedBy: 'Sam Staff', ...over }
}

function login(over: Partial<VaultEntry> = {}): VaultEntry {
  return {
    id: 20,
    owner: 'client',
    clientId: 1,
    kind: 'government_sign_in',
    kindLabel: 'Government sign-in',
    platform: 'HMRC Government Gateway',
    loginId: '112233445566',
    url: null,
    flags: [],
    notes: null,
    secrets: [{ id: 31, field: 'password', fieldLabel: 'Password', label: '', revealCount: 0, lastRevealedAt: null, lastRevealedBy: null, current: true, updatedAt: '2026-10-20T10:00:00.000Z' }],
    updatedAt: '2026-10-20T10:00:00.000Z',
    updatedBy: 'Morgan Manager',
    ...over
  }
}

function sheet(over: Partial<ClientReferenceSheet> = {}): ClientReferenceSheet {
  return {
    client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', type: 'company', noLonger: null },
    today: TODAY,
    core: [
      { key: 'companyNumber', label: 'Company number', value: '01234567', display: '01234567', sealed: null, source: 'Client record', note: null },
      { key: 'ctUtr', label: 'Corporation Tax UTR', value: '1234567890', display: '12345 67890', sealed: null, source: 'Client record', note: { verdict: 'invalid', note: 'Those 10 digits don’t pass the UTR check.' } },
      { key: 'vatNumber', label: 'VAT number', value: null, display: null, sealed: null, source: 'Client record', note: null },
      { key: 'chAuthCode', label: 'Companies House authentication code', value: null, display: null, sealed: { kind: 'client', id: 1, field: 'chAuthCode', set: true }, source: 'Client record', note: null }
    ],
    derived: [],
    identifiers: [identifier()],
    authorisations: [authorisation({})],
    consent: { active: { id: 2, clientId: 1, givenOn: '2026-10-20', method: 'signed_agreement', methodLabel: 'Signed agreement', evidence: 'Permissions folder', scope: null, notes: null, recordedBy: { id: 2, name: 'Morgan Manager' }, recordedAt: '2026-10-20T10:00:00.000Z', withdrawnOn: null, withdrawnBy: null, active: true }, history: [] },
    logins: [login()],
    vault: vault({ unlocked: true, locksAt: '2026-10-27T10:15:00.000Z' }),
    can: { edit: true, manage: true },
    ...over
  }
}

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('Practice details', () => {
  it('shows the firm’s references, the identifiers by group with their renewal countdowns, and what is waiting on clients', async () => {
    installBridge({ 'practice.overview': () => ok(overview()) })
    renderWithApp(<PracticeScreen />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Practice details' })).toBeTruthy()
    expect(await screen.findByText('GB 999 9999 73')).toBeTruthy()
    expect(screen.getByText('Renewals overdue').parentElement?.parentElement?.textContent).toContain('1')
    expect(screen.getByRole('heading', { name: 'HMRC agent identity' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Regulation and insurance' })).toBeTruthy()
    expect(screen.getByText('Due in 24 days')).toBeTruthy()
    expect(screen.getByText('Overdue by 26 days')).toBeTruthy()
    const waiting = within(screen.getByRole('table', { name: 'Authorisations waiting on clients' }))
    expect(waiting.getByText('Alder Bakeries Ltd')).toBeTruthy()
    expect(waiting.getByText('Code posted, overdue')).toBeTruthy()
    const user = userEvent.setup()
    await user.click(waiting.getByRole('row', { name: /Open Alder Bakeries Ltd’s references/ }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1, tab: 'references' } })
  })

  it('says what to do when nothing is recorded yet, and opens the dialog to add a reference', async () => {
    installBridge({ 'practice.overview': () => ok(overview({ identifiers: [], counts: { held: 1, dueSoon: 0, overdue: 0 }, waiting: [] })) })
    const user = userEvent.setup()
    renderWithApp(<PracticeScreen />)
    expect(await screen.findByText('No identifiers recorded yet')).toBeTruthy()
    expect(screen.getByText('Nothing waiting on clients')).toBeTruthy()
    await user.click(screen.getByTestId('practice-add'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Add one of the practice’s references')).toBeTruthy()
    expect(within(dialog).getByRole('combobox', { name: 'Group' })).toBeTruthy()
  })
})

describe('the client file’s References tab', () => {
  it('lists the record’s references with notes, the further references, the authorisations, the permission and the stored logins', async () => {
    const bridge = installBridge({ 'references.forClient': () => ok(sheet()), 'vault.reveal': () => ok({ value: 'gateway-secret', field: 'password', fieldLabel: 'Password', clientPresent: true }) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ClientReferencesTab clientId={1} />
        <Toaster />
      </>
    )
    expect(await screen.findByText('On the client record')).toBeTruthy()
    expect(screen.getByText('12345 67890')).toBeTruthy()
    expect(screen.getByRole('img', { name: /Doesn’t pass its check/ })).toBeTruthy()
    expect(screen.getByText('Not held: VAT number.')).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Further references' })).getByText('EORI number (GB)')).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Agent authorisations' })).getByText('Code posted, overdue')).toBeTruthy()
    expect(screen.getByText('Given 20 Oct 2026')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Withdraw permission' })).toBeTruthy()
    // The stored login: the client-present tick, then the secret shown and recorded.
    expect(screen.getByText('HMRC Government Gateway')).toBeTruthy()
    await user.click(screen.getByRole('checkbox', { name: 'Client present' }))
    await user.click(screen.getByRole('button', { name: /Show the password/ }))
    expect(await screen.findByText('gateway-secret')).toBeTruthy()
    expect(callsTo(bridge, 'vault.reveal')).toEqual([{ secretId: 31, clientPresent: true }])
  })

  it('offers the unlock box while locked, and refuses a wrong passphrase in words', async () => {
    const bridge = installBridge({ 'references.forClient': () => ok(sheet({ vault: vault({ unlocked: false }) })), 'vault.unlock': () => refuse('invalid', 'That passphrase isn’t right.', 'passphrase') })
    const user = userEvent.setup()
    renderWithApp(<ClientReferencesTab clientId={1} />)
    expect(await screen.findByText('Unlock the vault to show')).toBeTruthy()
    await user.type(screen.getByTestId('vault-passphrase'), 'guess')
    await user.click(screen.getByTestId('vault-unlock'))
    expect(await screen.findByText('That passphrase isn’t right.')).toBeTruthy()
    expect(callsTo(bridge, 'vault.unlock')).toEqual([{ passphrase: 'guess' }])
  })

  it('still unlocks the vault once the licence has lapsed, since unlocking only records the look', async () => {
    const bridge = installBridge({
      'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2026-10-01', graceEndsOn: '2026-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })),
      'references.forClient': () => ok(sheet({ vault: vault({ unlocked: false }) })),
      'vault.unlock': () => ok(vault({ unlocked: true, locksAt: '2026-10-27T10:15:00.000Z' }))
    })
    const user = userEvent.setup()
    renderWithApp(<ClientReferencesTab clientId={1} />)
    await user.type(await screen.findByTestId('vault-passphrase'), PASSPHRASE_TYPED)
    await waitFor(() => expect(callsTo(bridge, 'licence.status').length).toBeGreaterThan(0))
    expect(screen.getByTestId('vault-unlock').getAttribute('aria-disabled')).not.toBe('true')
    await user.click(screen.getByTestId('vault-unlock'))
    await waitFor(() => expect(callsTo(bridge, 'vault.unlock')).toEqual([{ passphrase: PASSPHRASE_TYPED }]))
  })

  it('lets a partner withdraw a client’s permission once the licence has lapsed, while recording one stays closed', async () => {
    const given = sheet().consent.active!
    let withdrawn = false
    const bridge = installBridge({
      'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2026-10-01', graceEndsOn: '2026-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })),
      'references.forClient': () => ok(withdrawn ? sheet({ consent: { active: null, history: [{ ...given, withdrawnOn: TODAY, withdrawnBy: { id: 1, name: 'Pat Partner' }, active: false }] }, logins: [] }) : sheet()),
      'vault.withdrawConsent': () => {
        withdrawn = true
        return ok({ consent: { ...given, withdrawnOn: TODAY, withdrawnBy: { id: 1, name: 'Pat Partner' }, active: false }, removedLogins: 1 })
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ClientReferencesTab clientId={1} />
        <Toaster />
      </>
    )
    // The licence has been read as read-only once the tab's other saves say so.
    await waitFor(() => expect(screen.getByTestId('authorisation-add').getAttribute('data-read-only')).toBe('true'))
    const withdraw = screen.getByTestId('consent-withdraw')
    expect(withdraw.getAttribute('aria-disabled')).not.toBe('true')
    expect(withdraw.getAttribute('data-read-only')).toBeNull()
    await user.click(withdraw)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Withdraw permission' }))
    await waitFor(() => expect(callsTo(bridge, 'vault.withdrawConsent')).toEqual([{ clientId: 1 }]))
    expect(await screen.findByText('Permission withdrawn')).toBeTruthy()
    // Recording a fresh permission is a plain save, so it stays a WriteButton and explains itself instead.
    const record = await screen.findByTestId('consent-record')
    expect(record.getAttribute('aria-disabled')).toBe('true')
    await user.click(record)
    expect(await screen.findByText('Nothing can be changed while AETERNA CRM is read-only')).toBeTruthy()
    expect(callsTo(bridge, 'vault.recordConsent')).toEqual([])
  })

  it('opens the authorisation dialog from a row, with the posted code’s standing', async () => {
    installBridge({ 'references.forClient': () => ok(sheet()) })
    const user = userEvent.setup()
    renderWithApp(<ClientReferencesTab clientId={1} />)
    await screen.findByText('On the client record')
    await user.click(screen.getByRole('row', { name: 'Open the Corporation Tax authorisation' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Corporation Tax authorisation')).toBeTruthy()
    expect(within(dialog).getByText('Code overdue')).toBeTruthy()
    expect(within(dialog).getByPlaceholderText('Code from the letter')).toBeTruthy()
  })

  it('asks for the password when showing a posted code needs it, tries once more, and stays quiet when cancelled', async () => {
    let answered = 0
    const bridge = installBridge({
      'references.forClient': () => ok(sheet({ authorisations: [authorisation({ codeHeld: true })] })),
      'references.revealAuthorisationCode': () => (answered === 0 ? refuse('forbidden', 'For your security, enter your password again to show the authorisation code.', 'reauth') : ok({ code: 'AB12CD34' })),
      'auth.reauth': () => {
        answered++
        return ok({ until: new Date(Date.now() + 300_000).toISOString() })
      }
    })
    const { ReauthHost } = await import('@renderer/components/session/ReauthDialog')
    renderWithApp(
      <>
        <ClientReferencesTab clientId={1} />
        <ReauthHost />
        <Toaster />
      </>
    )
    const user = userEvent.setup()
    await screen.findByText('On the client record')
    await user.click(screen.getByRole('row', { name: 'Open the Corporation Tax authorisation' }))
    const dialog = await screen.findByRole('dialog')

    // Cancelled: the code stays hidden, and no error is shown.
    await user.click(within(dialog).getByRole('button', { name: /Show the code/ }))
    const question = (await screen.findByText('To show the authorisation code, confirm it’s you.')).closest('[role="dialog"]') as HTMLElement
    await user.click(within(question).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByTestId('reauth-password')).toBeNull())
    expect(screen.queryByText('AB12CD34')).toBeNull()
    expect(screen.queryByText('The code couldn’t be shown')).toBeNull()
    expect(callsTo(bridge, 'references.revealAuthorisationCode')).toHaveLength(1)

    // Answered: the code is asked for again and shown.
    await user.click(within(screen.getByRole('dialog', { name: /Corporation Tax authorisation/ })).getByRole('button', { name: /Show the code/ }))
    await user.type(await screen.findByTestId('reauth-password'), 'a made-up password{Enter}')
    expect(await screen.findByText('AB12CD34')).toBeTruthy()
    expect(callsTo(bridge, 'references.revealAuthorisationCode')).toHaveLength(3)
    expect(screen.queryByText('The code couldn’t be shown')).toBeNull()
  })

  it('still shows any other refusal of a posted code as an error', async () => {
    installBridge({
      'references.forClient': () => ok(sheet({ authorisations: [authorisation({ codeHeld: true })] })),
      'references.revealAuthorisationCode': () => refuse('forbidden', 'Only a manager or a partner can see an authorisation code.')
    })
    renderWithApp(
      <>
        <ClientReferencesTab clientId={1} />
        <Toaster />
      </>
    )
    const user = userEvent.setup()
    await screen.findByText('On the client record')
    await user.click(screen.getByRole('row', { name: 'Open the Corporation Tax authorisation' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /Show the code/ }))
    expect(await screen.findByText('The code couldn’t be shown')).toBeTruthy()
    expect(screen.getByText('Only a manager or a partner can see an authorisation code.')).toBeTruthy()
  })

  it('says what a client with nothing recorded needs', async () => {
    installBridge({ 'references.forClient': () => ok(sheet({ core: [], identifiers: [], authorisations: [], consent: { active: null, history: [] }, logins: [], vault: vault({ setUp: false, keyVersion: 0, can: { manage: false, setUp: false, administer: false } }), can: { edit: true, manage: false } })) })
    renderWithApp(<ClientReferencesTab clientId={1} />)
    expect(await screen.findByText('No references held on the client record yet')).toBeTruthy()
    expect(screen.getByText('No further references yet')).toBeTruthy()
    expect(screen.getByText('No agent authorisations recorded')).toBeTruthy()
    expect(screen.queryByText('Permission to hold sign-in details')).toBeNull()
    expect(screen.getByText(/A partner sets the vault up once/)).toBeTruthy()
  })

  it('marks the further reference a data issue points at and brings it into view, and ignores a recordId it doesn’t hold', async () => {
    // jsdom draws no layout, so it has no scrollIntoView: record which elements are asked to come into view.
    const proto = HTMLElement.prototype as { scrollIntoView?: HTMLElement['scrollIntoView'] }
    const original = proto.scrollIntoView
    const scrolled: HTMLElement[] = []
    proto.scrollIntoView = function (this: HTMLElement): void {
      scrolled.push(this)
    }
    try {
      installBridge({ 'references.forClient': () => ok(sheet({ identifiers: [identifier(), identifier({ id: 10, kind: 'eori_xi', kindLabel: 'EORI number (XI)', value: 'XI123456782000' })] })) })
      useRouter.getState().navigate('clientFile', { clientId: 1, tab: 'references', recordId: 10 })
      renderWithApp(<ClientReferencesTab clientId={1} />)
      const row = await screen.findByRole('row', { name: 'Open the EORI number (XI)' })
      expect(row.getAttribute('aria-current')).toBe('true')
      expect(screen.getByRole('row', { name: 'Open the EORI number (GB)' }).getAttribute('aria-current')).toBeNull()
      expect(scrolled.length).toBeGreaterThan(0)
      expect(scrolled.every((el) => el === row)).toBe(true)
      cleanup()
      scrolled.length = 0

      // A record that isn't one of this client's further references: nothing is marked or scrolled to.
      useRouter.getState().navigate('clientFile', { clientId: 1, tab: 'references', recordId: 77 })
      renderWithApp(<ClientReferencesTab clientId={1} />)
      const table = await screen.findByRole('table', { name: 'Further references' })
      expect(within(table).getAllByRole('row').filter((r) => r.hasAttribute('aria-current'))).toHaveLength(0)
      expect(scrolled).toHaveLength(0)
      cleanup()

      // Another client's file names its own records, not this client's.
      useRouter.getState().navigate('clientFile', { clientId: 2, tab: 'references', recordId: 10 })
      renderWithApp(<ClientReferencesTab clientId={1} />)
      expect((await screen.findByRole('row', { name: 'Open the EORI number (XI)' })).hasAttribute('aria-current')).toBe(false)
      expect(scrolled).toHaveLength(0)
    } finally {
      if (original) proto.scrollIntoView = original
      else delete proto.scrollIntoView
    }
  })
})

describe('Settings → Vault', () => {
  it('sets the vault up with a passphrase typed twice', async () => {
    const bridge = installBridge({ 'vault.status': () => ok(vault({ setUp: false, keyVersion: 0, counts: { logins: 0, clientsWithPermission: 0, toFollowUp: 0 }, can: { manage: true, setUp: true, administer: true }, sheet: { availableUntil: null, last: null, outOfDate: false }, governmentSignIn: { allowed: false, changedBy: null, changedAt: null } })), 'vault.setUp': () => ok(vault()) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <VaultSection />
        <Toaster />
      </>
    )
    await screen.findByText('Not set up')
    await user.type(screen.getByTestId('vault-new-passphrase'), 'correct horse battery staple')
    await user.type(screen.getByTestId('vault-new-passphrase-again'), 'correct horse battery')
    await user.click(screen.getByTestId('vault-set-up'))
    expect(await screen.findByText('The two passphrases don’t match.')).toBeTruthy()
    await user.type(screen.getByTestId('vault-new-passphrase-again'), ' staple')
    await user.click(screen.getByTestId('vault-set-up'))
    await waitFor(() => expect(callsTo(bridge, 'vault.setUp')).toEqual([{ passphrase: 'correct horse battery staple', confirm: 'correct horse battery staple' }]))
  })

  it('switches storing government sign-ins on after a confirmation', async () => {
    const bridge = installBridge({ 'vault.status': () => ok(vault({ governmentSignIn: { allowed: false, changedBy: null, changedAt: null } })), 'vault.setGovernmentSignIn': () => ok(vault()) })
    const user = userEvent.setup()
    renderWithApp(<VaultSection />)
    await user.click(await screen.findByRole('switch', { name: 'Store HMRC and GOV.UK sign-in details for this practice' }))
    await user.click(await screen.findByRole('button', { name: 'Allow them' }))
    await waitFor(() => expect(callsTo(bridge, 'vault.setGovernmentSignIn')).toEqual([{ allowed: true }]))
    expect(screen.getByText('1 login to follow up')).toBeTruthy()
  })
})

describe('the setup step and Go to…', () => {
  it('lets the first partner choose the passphrase, then asks before carrying on without printing', async () => {
    let status = vault({ setUp: false, keyVersion: 0, counts: { logins: 0, clientsWithPermission: 0, toFollowUp: 0 }, can: { manage: true, setUp: true, administer: true }, sheet: { availableUntil: null, last: null, outOfDate: false } })
    installBridge({
      'vault.status': () => ok(status),
      'vault.setUp': () => {
        status = vault({ unlocked: true, locksAt: '2026-10-27T10:15:00.000Z', sheet: { availableUntil: '2026-10-27T10:30:00.000Z', last: null, outOfDate: false } })
        return ok(status)
      }
    })
    const user = userEvent.setup()
    let went = 0
    renderWithApp(
      <>
        <VaultStep status={{ setupNeeded: false, setupComplete: false, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat', role: 'partner' }, firmName: 'Alder & Birch LLP' }} draft={{ firmName: 'Alder & Birch LLP' }} updateDraft={() => undefined} next={() => void (went += 1)} back={() => undefined} isFirst={false} />
        <Toaster />
      </>
    )
    expect(await screen.findByRole('button', { name: 'Skip for now' })).toBeTruthy()
    await user.type(await screen.findByTestId('vault-new-passphrase'), 'correct horse battery staple')
    await user.type(screen.getByTestId('vault-new-passphrase-again'), 'correct horse battery staple')
    await user.click(screen.getByTestId('vault-set-up'))
    expect(await screen.findByTestId('vault-step-print')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('Carry on without printing?')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Go back' }))
    expect(went).toBe(0)
  })

  it('finds whose a reference is', async () => {
    installBridge({
      'references.lookup': () => ok([{ id: 'client:1:utr', owner: { kind: 'client', id: 1, code: 'CL0001', name: 'Ann Alder', type: 'individual', noLonger: null }, kindLabel: 'Self Assessment UTR', value: '1234567802', display: '12345 67802', where: 'Client record' }])
    })
    expect(await referencesSearchProvider.search('12', { role: 'partner', dev: false, navigate: () => undefined })).toEqual([])
    const results = await referencesSearchProvider.search('12345 67802', { role: 'partner', dev: false, navigate: () => undefined })
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ title: 'Ann Alder', subtitle: 'Self Assessment UTR 12345 67802 · Client record', hint: 'CL0001' })
    results[0].perform({ role: 'partner', dev: false, navigate: (id, params) => useRouter.getState().navigate(id, params) })
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1, tab: 'references' } })
  })
})
