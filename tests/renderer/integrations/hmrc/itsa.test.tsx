// @vitest-environment jsdom
/**
 * The client file's Income Tax section with a fake main process (07 §30.2
 * *Income Tax*; C11.13): the status for this year and next, the businesses
 * with "Reporting annually until {date}", the quarterly updates and the tax
 * return, and for a main agent the in-year estimate with HMRC's disclaimer,
 * the account with payments on account, and the penalties; for a supporting
 * agent the chip, and none of the main agent's parts. Made-up data only, and
 * never a call to HMRC.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CivilDate } from '@shared/domain/dates'
import type { HmrcClientItsa } from '@shared/contracts/hmrc'
import ClientHmrcTab from '@renderer/screens/hmrc/ClientHmrcTab'
import { IncomeTaxView } from '@renderer/screens/hmrc/itsa/IncomeTaxView'
import { itsaAgentChip, itsaPointsLine, useIncomeTax } from '@renderer/screens/hmrc/itsa/useIncomeTax'
import { callsTo, client, installBridge, ok, refuse, renderWithApp, type Answer } from '../../clients/kit'

const SEEN = '2026-11-09T10:15:00.000Z'
const DISCLAIMER =
  'This calculation is only based on information HMRC have received about your income and expenses to 9 November 2026. This may change as we receive further information about you during the tax year.'

function itsa(over: Partial<HmrcClientItsa> = {}): HmrcClientItsa {
  return {
    environment: 'sandbox',
    clientId: 1,
    available: true,
    hasNino: true,
    authorised: true,
    agentType: 'main',
    taxYear: '2026-27',
    thisYear: { taxYear: '2026-27', status: 'mtd_mandated', statusReason: 'Qualifying income over the threshold', submittedOn: SEEN, qualifyingIncomePence: 6_200_000, lastSeenAt: SEEN },
    nextYear: { taxYear: '2027-28', status: 'mtd_voluntary', statusReason: null, submittedOn: SEEN, qualifyingIncomePence: null, lastSeenAt: SEEN },
    businesses: [
      {
        id: 1,
        businessId: 'XAIS12345678901',
        typeOfBusiness: 'self_employment',
        tradingName: 'Alder Joinery',
        commencementDate: '2019-04-06' as CivilDate,
        cessationDate: null,
        accountingType: 'cash',
        quarterlyPeriodType: 'standard',
        reportingAnnuallyUntil: null,
        latency: null,
        lastSeenAt: SEEN
      },
      {
        id: 2,
        businessId: 'XPIS12345678902',
        typeOfBusiness: 'uk_property',
        tradingName: null,
        commencementDate: '2026-06-01' as CivilDate,
        cessationDate: null,
        accountingType: null,
        quarterlyPeriodType: null,
        reportingAnnuallyUntil: '2028-04-05' as CivilDate,
        latency: { endDate: '2028-04-05' as CivilDate, years: [{ taxYear: '2026-27', reporting: 'annual' }, { taxYear: '2027-28', reporting: 'annual' }] },
        lastSeenAt: SEEN
      }
    ],
    obligations: [
      {
        id: 31,
        kind: 'quarterly',
        taxYear: '2026-27',
        businessId: 'XAIS12345678901',
        typeOfBusiness: 'self_employment',
        periodStart: '2026-07-06' as CivilDate,
        periodEnd: '2026-10-05' as CivilDate,
        dueDate: '2026-11-07' as CivilDate,
        status: 'open',
        receivedOn: null,
        late: true,
        goneSince: null,
        lastSeenAt: SEEN
      },
      {
        id: 30,
        kind: 'quarterly',
        taxYear: '2026-27',
        businessId: 'XAIS12345678901',
        typeOfBusiness: 'self_employment',
        periodStart: '2026-04-06' as CivilDate,
        periodEnd: '2026-07-05' as CivilDate,
        dueDate: '2026-08-07' as CivilDate,
        status: 'fulfilled',
        receivedOn: '2026-08-01' as CivilDate,
        late: false,
        goneSince: null,
        lastSeenAt: SEEN
      },
      {
        id: 29,
        kind: 'tax_return',
        taxYear: '2026-27',
        businessId: null,
        typeOfBusiness: null,
        periodStart: '2026-04-06' as CivilDate,
        periodEnd: '2027-04-05' as CivilDate,
        dueDate: '2028-01-31' as CivilDate,
        status: 'open',
        receivedOn: null,
        late: false,
        goneSince: null,
        lastSeenAt: SEEN
      }
    ],
    estimate: {
      taxYear: '2026-27',
      calculatedAt: SEEN,
      calculatedOn: '2026-11-09' as CivilDate,
      outcome: 'processed',
      amounts: {
        totalIncomeReceivedPence: 4_000_000,
        totalTaxableIncomePence: 2_742_900,
        incomeTaxChargedPence: 548_580,
        totalNicsPence: 164_574,
        totalIncomeTaxAndNicsDuePence: 713_154,
        totalTaxDeductedPence: 0
      },
      disclaimer: DISCLAIMER
    },
    balance: {
      overduePence: 0,
      overdueSince: null,
      payableNowPence: 120_000,
      payableDueOn: '2027-01-31' as CivilDate,
      pendingPence: 0,
      pendingDueOn: null,
      totalBalancePence: 240_000,
      codedOutPence: 0,
      availableCreditPence: 0,
      paymentsOnAccount: [
        { taxYear: '2026-27', description: 'First payment on account', dueOn: '2027-01-31' as CivilDate, outstandingPence: 120_000 },
        { taxYear: '2026-27', description: 'Second payment on account', dueOn: '2027-07-31' as CivilDate, outstandingPence: 120_000 }
      ],
      retrievedAt: SEEN
    },
    payments: { count: 1, totalPaidPence: 50_000, unallocatedPence: 0, payments: [{ receivedOn: '2026-07-31' as CivilDate, amountPence: 50_000, method: 'Bank transfer' }], retrievedAt: SEEN },
    penalties: { activePoints: 2, inactivePoints: 0, threshold: 4, chargesPence: 0, lppPostedPence: 0, lppEstimatedPence: 0, lastSeenAt: SEEN },
    ...over
  }
}

const SUPPORTING: Partial<HmrcClientItsa> = { agentType: 'supporting', estimate: null, balance: null, payments: null, penalties: null }

function bridge(answer: Answer): ReturnType<typeof installBridge> {
  return installBridge({
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    'hmrcItsa.client': answer
  })
}

function Section({ clientId }: { clientId: number }): JSX.Element {
  return <IncomeTaxView {...useIncomeTax(clientId)} />
}

afterEach(() => cleanup())

describe('the Income Tax section', () => {
  it('shows a main agent everything: the years, the businesses, the obligations, the estimate with the disclaimer, the account and the penalties', async () => {
    const b = bridge(() => ok(itsa()))
    renderWithApp(<Section clientId={1} />)
    const section = await screen.findByTestId('client-itsa')
    expect(callsTo(b, 'hmrcItsa.client')).toEqual([{ clientId: 1 }])

    expect(within(screen.getByTestId('client-itsa-year-2026-27')).getByText('Making Tax Digital for Income Tax: required')).toBeTruthy()
    expect(within(screen.getByTestId('client-itsa-year-2026-27')).getByText('Qualifying income over the threshold')).toBeTruthy()
    expect(within(screen.getByTestId('client-itsa-year-2027-28')).getByText('Making Tax Digital for Income Tax: signed up voluntarily')).toBeTruthy()
    expect(screen.queryByTestId('client-itsa-agent-chip')).toBeNull()

    const joinery = screen.getByTestId('client-itsa-business-XAIS12345678901')
    expect(within(joinery).getByText('Alder Joinery')).toBeTruthy()
    expect(within(joinery).getByText('Quarterly, standard quarters')).toBeTruthy()
    const property = screen.getByTestId('client-itsa-business-XPIS12345678902')
    expect(within(property).getByText('UK property', { selector: 'span' })).toBeTruthy()
    expect(within(property).getByText(/Reporting annually until/).textContent).toMatch(/Reporting annually until .*2028/)

    const late = screen.getByTestId('client-itsa-obligation-31')
    expect(within(late).getByText(/Quarterly update · Alder Joinery/)).toBeTruthy()
    expect(within(late).getByText('Late')).toBeTruthy()
    expect(within(screen.getByTestId('client-itsa-obligation-30')).getByText(/Received by HMRC/)).toBeTruthy()
    expect(within(screen.getByTestId('client-itsa-obligation-29')).getByText(/Tax return · 2026-27/)).toBeTruthy()

    expect(screen.getByTestId('client-itsa-disclaimer').textContent).toBe(DISCLAIMER)
    expect(screen.getByTestId('client-itsa-estimate-due').textContent).toContain('7,131.54')
    expect(screen.getByTestId('client-itsa-balance').textContent).toContain('2,400.00')
    expect(within(screen.getByTestId('client-itsa-payments-on-account')).getByText(/First payment on account/)).toBeTruthy()
    expect(within(screen.getByTestId('client-itsa-payments')).getByText(/Bank transfer/)).toBeTruthy()
    expect(screen.getByTestId('client-itsa-points').textContent).toBe('2 of 4 points')

    // HMRC's Income Tax wording only (KB §F13).
    expect(section.textContent).not.toMatch(/latent|crystallis|EOPS|final declaration/i)
  })

  it('shows a supporting agent the chip and none of the main agent’s parts', async () => {
    bridge(() => ok(itsa(SUPPORTING)))
    renderWithApp(<Section clientId={1} />)
    const section = await screen.findByTestId('client-itsa')
    expect(screen.getByTestId('client-itsa-agent-chip').textContent).toBe('Supporting agent')
    expect(section.textContent).toContain('As a supporting agent')
    expect(screen.getByTestId('client-itsa-business-XAIS12345678901')).toBeTruthy()
    expect(screen.getByTestId('client-itsa-obligation-31')).toBeTruthy()
    for (const id of ['client-itsa-estimate', 'client-itsa-disclaimer', 'client-itsa-account', 'client-itsa-penalties']) expect(screen.queryByTestId(id)).toBeNull()
    expect(section.textContent).not.toMatch(/latent/i)
  })

  it('keeps the main agent’s parts hidden even if they reach the renderer for an agent that isn’t a confirmed main agent', async () => {
    bridge(() => ok(itsa({ agentType: null })))
    renderWithApp(<Section clientId={1} />)
    await screen.findByTestId('client-itsa')
    expect(screen.getByTestId('client-itsa-agent-chip').textContent).toBe('Agent type not confirmed')
    expect(screen.queryByTestId('client-itsa-estimate')).toBeNull()
    expect(screen.queryByTestId('client-itsa-account')).toBeNull()
  })

  it('shows next year only once HMRC has set it, and says when nothing has been read', async () => {
    bridge(() => ok(itsa({ thisYear: null, nextYear: null, businesses: [], obligations: [], estimate: null, balance: null, payments: null, penalties: null })))
    renderWithApp(<Section clientId={1} />)
    await screen.findByTestId('client-itsa')
    expect(within(screen.getByTestId('client-itsa-year-2026-27')).getByText('Not read from HMRC yet')).toBeTruthy()
    expect(screen.queryByTestId('client-itsa-year-2027-28')).toBeNull()
    expect(screen.getByText('No businesses on record')).toBeTruthy()
    expect(screen.getByText('No quarterly updates or tax return yet')).toBeTruthy()
    expect(screen.getByText('No estimate yet')).toBeTruthy()
  })

  it('says why nothing is read: not open in this copy, no NINO, or not authorised', async () => {
    bridge(() => ok(itsa({ available: false, authorised: false, agentType: null })))
    renderWithApp(<Section clientId={1} />)
    expect(await screen.findByText(/isn’t open to this copy yet/)).toBeTruthy()
    expect(screen.queryByTestId('client-itsa-agent-chip')).toBeNull()
    cleanup()

    bridge(() => ok(itsa({ hasNino: false, authorised: false, agentType: null })))
    renderWithApp(<Section clientId={1} />)
    expect(await screen.findByText(/no National Insurance number/)).toBeTruthy()
    cleanup()

    bridge(() => ok(itsa({ authorised: false, agentType: null, ...SUPPORTING })))
    renderWithApp(<Section clientId={1} />)
    expect(await screen.findByText(/isn’t authorised for Making Tax Digital for Income Tax/)).toBeTruthy()
  })

  it('shows HMRC’s refusal as a sentence with Try again', async () => {
    let fail = true
    const b = bridge(() => (fail ? refuse('forbidden', 'This client isn’t assigned to you.') : ok(itsa())))
    renderWithApp(<Section clientId={1} />)
    expect(await screen.findByText('The client’s Income Tax couldn’t be read')).toBeTruthy()
    fail = false
    await userEvent.setup().click(screen.getByRole('button', { name: /try again/i }))
    await screen.findByTestId('client-itsa')
    await waitFor(() => expect(callsTo(b, 'hmrcItsa.client').length).toBe(2))
  })
})

describe('the client’s HMRC tab', () => {
  it('draws the Income Tax section after the VAT section, for a main agent', async () => {
    installBridge({
      'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
      'clients.get': () => ok(client()),
      'hmrcItsa.client': () => ok(itsa())
    })
    renderWithApp(<ClientHmrcTab clientId={1} />)
    const section = await screen.findByTestId('client-itsa')
    const vat = screen.getByTestId('client-vat')
    expect(vat.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('client-itsa-disclaimer').textContent).toBe(DISCLAIMER)
    expect(screen.queryByTestId('client-itsa-agent-chip')).toBeNull()
  })

  it('draws it with the Supporting agent chip and without the main agent’s parts, for a supporting agent', async () => {
    installBridge({
      'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
      'clients.get': () => ok(client()),
      'hmrcItsa.client': () => ok(itsa(SUPPORTING))
    })
    renderWithApp(<ClientHmrcTab clientId={1} />)
    await screen.findByTestId('client-itsa')
    expect(screen.getByTestId('client-itsa-agent-chip').textContent).toBe('Supporting agent')
    expect(screen.queryByTestId('client-itsa-estimate')).toBeNull()
    expect(screen.queryByTestId('client-itsa-account')).toBeNull()
  })
})

describe('the Income Tax rules', () => {
  it('words the agent chip and the points line', () => {
    expect(itsaAgentChip(true, 'main')).toBeNull()
    expect(itsaAgentChip(false, 'supporting')).toBeNull()
    expect(itsaAgentChip(true, 'supporting')?.label).toBe('Supporting agent')
    expect(itsaPointsLine(null)).toBeNull()
    expect(itsaPointsLine({ activePoints: 1, inactivePoints: 0, threshold: null, chargesPence: 0, lppPostedPence: 0, lppEstimatedPence: 0, lastSeenAt: SEEN })).toBe('1 point')
  })
})
