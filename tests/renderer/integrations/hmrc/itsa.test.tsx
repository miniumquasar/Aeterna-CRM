// @vitest-environment jsdom
/**
 * The client file's Income Tax section with a fake main process (07 §30.2
 * *Income Tax*; C11.13): the status for this year and next, the businesses
 * with "Reporting annually until {date}", the quarterly updates and the tax
 * return, and for a main agent the in-year estimate with HMRC's disclaimer,
 * the account with payments on account, and the penalties; for a supporting
 * agent the chip, and none of the main agent's parts. Until a manager or
 * partner has confirmed the person HMRC returns (OD-74 (b)), the section
 * opens with the confirmation: HMRC's businesses beside the record's income
 * sources, main's warning and recommended action, and **This is the client**,
 * or why not. Each business shows HMRC's year-to-date income, expenses and
 * profit or loss, for a supporting agent too (OD-73 (a)), or "No figures
 * from HMRC yet". Made-up data only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CivilDate } from '@shared/domain/dates'
import type { HmrcClientIdentity, HmrcClientItsa, HmrcItsaYearToDateInfo } from '@shared/contracts/hmrc'
import { Toaster } from '@renderer/components/layout/Toaster'
import ClientHmrcTab from '@renderer/screens/hmrc/ClientHmrcTab'
import { IncomeTaxView } from '@renderer/screens/hmrc/itsa/IncomeTaxView'
import { itsaAgentChip, itsaPointsLine, itsaYearToDateRow, useIncomeTax } from '@renderer/screens/hmrc/itsa/useIncomeTax'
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

const CONFIRMED_AT = '2026-11-10T09:30:00.000Z'
const FEED_WAITS = 'Confirm the person HMRC returns first.'

/** `hmrcSync.identity` for `MTD-IT`: confirmed unless told otherwise. No NINO and no business id, as main sends it. */
function identity(over: Partial<HmrcClientIdentity> = {}): HmrcClientIdentity {
  return {
    environment: 'sandbox',
    clientId: 1,
    service: 'MTD-IT',
    clientName: 'Rowan Alder (ALD002)',
    hmrcBusinessName: null,
    seenAt: null,
    namesMatch: false,
    confirmed: true,
    confirmedAt: CONFIRMED_AT,
    canConfirm: false,
    reason: null,
    shared: null,
    basis: 'facts',
    hmrcRegisteredOn: null,
    facts: [{ id: 'authorisation', label: 'Authorisation', record: null, hmrc: 'Authorised', agreement: 'match' }],
    warning: null,
    possibleMatches: [],
    otherPossibleMatches: 0,
    recommended: { action: 'confirm', sentence: 'Confirm that this is the client if HMRC’s businesses are theirs.' },
    itsa: {
      businesses: [
        { typeLabel: 'Self-employment', tradingName: 'Alder Joinery', startedOn: '2019-04-06', ceasedOn: null },
        { typeLabel: 'UK property', tradingName: null, startedOn: '2026-06-01', ceasedOn: null }
      ],
      incomeSources: [
        { label: 'Self-employment', detail: 'Joinery' },
        { label: 'UK property', detail: null }
      ],
      feedWaits: null,
      listKey: 'key-1'
    },
    ...over
  }
}

/** Not confirmed yet, as a manager or partner sees it. */
function unconfirmed(over: Partial<HmrcClientIdentity> = {}): HmrcClientIdentity {
  const base = identity({ confirmed: false, confirmedAt: null, canConfirm: true })
  return { ...base, itsa: base.itsa ? { ...base.itsa, feedWaits: FEED_WAITS } : null, ...over }
}

const isItsaIdentity = (req: unknown): boolean => (req as { service?: string }).service === 'MTD-IT'

function bridge(answer: Answer, more: Record<string, Answer> = {}): ReturnType<typeof installBridge> {
  return installBridge({
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    'hmrcItsa.client': answer,
    'hmrcSync.identity': () => ok(identity()),
    ...more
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

describe('the year-to-date figures per business', () => {
  const YTD_DISCLAIMER = 'These figures are only based on information HMRC have received about your income and expenses to 9 November 2026.'
  const ytd = (over: Partial<HmrcItsaYearToDateInfo> = {}): HmrcItsaYearToDateInfo => ({
    taxYear: '2026-27',
    incomePence: 4_250_000,
    expensesPence: 1_310_050,
    netProfitPence: 2_939_950,
    netLossPence: 0,
    taxableProfitPence: 2_900_000,
    taxableLossPence: 0,
    asAt: SEEN,
    disclaimer: YTD_DISCLAIMER,
    ...over
  })
  /** The fixture's two businesses, the joinery with the summary given and the property with none. */
  const withJoinery = (y: HmrcItsaYearToDateInfo, over: Partial<HmrcClientItsa> = {}): HmrcClientItsa => {
    const base = itsa(over)
    return { ...base, businesses: base.businesses.map((b) => (b.id === 1 ? { ...b, yearToDate: y } : b)) }
  }

  it('shows income, expenses and the profit with “HMRC as at” and the disclaimer, and says when HMRC has given none', async () => {
    bridge(() => ok(withJoinery(ytd())))
    renderWithApp(<Section clientId={1} />)
    await screen.findByTestId('client-itsa')

    const joinery = within(screen.getByTestId('client-itsa-business-XAIS12345678901'))
    const figures = joinery.getByTestId('client-itsa-year-to-date')
    expect(figures.textContent).toMatch(/Year to date \(2026-27\) · HMRC as at .*2026/)
    expect(within(figures).getByText('Income').nextElementSibling?.textContent).toContain('42,500.00')
    expect(within(figures).getByText('Expenses').nextElementSibling?.textContent).toContain('13,100.50')
    expect(within(figures).getByText('Profit').nextElementSibling?.textContent).toContain('29,399.50')
    expect(within(figures).getByText('Taxable profit').nextElementSibling?.textContent).toContain('29,000.00')
    expect(within(figures).queryByText('Loss')).toBeNull()
    expect(joinery.getByTestId('client-itsa-year-to-date-disclaimer').textContent).toBe(YTD_DISCLAIMER)
    expect(joinery.queryByTestId('client-itsa-year-to-date-none')).toBeNull()

    const property = within(screen.getByTestId('client-itsa-business-XPIS12345678902'))
    expect(property.getByTestId('client-itsa-year-to-date-none').textContent).toBe('No figures from HMRC yet')
    expect(property.queryByTestId('client-itsa-year-to-date')).toBeNull()
  })

  it('shows a loss as HMRC’s loss figure, never a negative profit, and says “Not given” for a figure HMRC left out', async () => {
    bridge(() => ok(withJoinery(ytd({ incomePence: 500_000, expensesPence: null, netProfitPence: 0, netLossPence: 812_345, taxableProfitPence: 0, taxableLossPence: 812_345 }))))
    renderWithApp(<Section clientId={1} />)
    await screen.findByTestId('client-itsa')
    const figures = within(screen.getByTestId('client-itsa-business-XAIS12345678901')).getByTestId('client-itsa-year-to-date')
    const loss = screen.getByTestId('client-itsa-year-to-date-result')
    expect(within(figures).getByText('Loss').nextElementSibling).toBe(loss)
    expect(loss.textContent).toContain('8,123.45')
    expect(loss.textContent).not.toMatch(/[(−-]/)
    expect(within(figures).getByText('Taxable loss').nextElementSibling?.textContent).toContain('8,123.45')
    expect(within(figures).queryByText('Profit')).toBeNull()
    expect(within(figures).getByText('Expenses').nextElementSibling?.textContent).toBe('Not given')
  })

  it('shows a supporting agent the figures too, still without the main agent’s parts', async () => {
    bridge(() => ok(withJoinery(ytd(), SUPPORTING)))
    renderWithApp(<Section clientId={1} />)
    await screen.findByTestId('client-itsa')
    expect(screen.getByTestId('client-itsa-agent-chip').textContent).toBe('Supporting agent')
    expect(screen.getByTestId('client-itsa-year-to-date-result').textContent).toContain('29,399.50')
    expect(screen.getByTestId('client-itsa-year-to-date-disclaimer').textContent).toBe(YTD_DISCLAIMER)
    for (const id of ['client-itsa-estimate', 'client-itsa-disclaimer', 'client-itsa-account', 'client-itsa-penalties']) expect(screen.queryByTestId(id)).toBeNull()
  })

  it('says “No figures from HMRC yet” for every business when the record holds no summary', async () => {
    bridge(() => ok(itsa()))
    renderWithApp(<Section clientId={1} />)
    await screen.findByTestId('client-itsa')
    expect(screen.getAllByTestId('client-itsa-year-to-date-none')).toHaveLength(2)
    expect(screen.queryByTestId('client-itsa-year-to-date')).toBeNull()
  })

  it('reads a summary as a profit or a loss', () => {
    expect(itsaYearToDateRow(undefined)).toBeNull()
    expect(itsaYearToDateRow(ytd())).toMatchObject({ resultLabel: 'Profit', resultPence: 2_939_950, taxableLabel: 'Taxable profit', taxablePence: 2_900_000 })
    expect(itsaYearToDateRow(ytd({ netProfitPence: 0, netLossPence: 100, taxableProfitPence: 0, taxableLossPence: 0 }))).toMatchObject({ resultLabel: 'Loss', resultPence: 100, taxableLabel: 'Taxable profit', taxablePence: 0 })
  })
})

describe('the Income Tax identity confirmation', () => {
  it('opens the section with the confirmation until it is made: HMRC’s businesses beside the record, the warning and the recommended action', async () => {
    const warning = 'HMRC lists UK property, which is not among the record’s income sources. The same National Insurance number is on Rowan Alder (ALD009).'
    const sentence = 'Check the National Insurance number: it is on Rowan Alder (ALD009) too, and one person is one client.'
    const b = bridge(() => ok(itsa()), {
      'hmrcSync.identity': () =>
        ok(
          unconfirmed({
            warning,
            recommended: { action: 'checkWithHmrc', sentence },
            possibleMatches: [{ id: 9, name: 'Rowan Alder (ALD009)', shares: [], sharesText: 'has the same National Insurance number' }],
            otherPossibleMatches: 1
          })
        )
    })
    renderWithApp(<Section clientId={1} />)
    const card = await screen.findByTestId('client-itsa-identity')
    expect(callsTo(b, 'hmrcSync.identity')).toEqual([{ clientId: 1, service: 'MTD-IT' }])
    // First in the section, before the status.
    expect(screen.getByTestId('client-itsa').firstElementChild).toBe(card)
    expect(card.compareDocumentPosition(screen.getByTestId('client-itsa-status')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const record = within(screen.getByTestId('client-itsa-identity-record'))
    expect(record.getByText('Rowan Alder (ALD002)')).toBeTruthy()
    expect(record.getByText(/Joinery/)).toBeTruthy()
    expect(record.getByText('UK property')).toBeTruthy()
    const hmrc = screen.getByTestId('client-itsa-identity-hmrc')
    expect(hmrc.textContent).toMatch(/Alder Joinery · Self-employment · started .*2019/)
    expect(hmrc.textContent).toMatch(/UK property · started .*2026/)

    expect(screen.getByTestId('client-itsa-identity-warning').textContent).toBe(warning)
    expect(screen.getByTestId('client-itsa-identity-recommended').textContent).toBe(`Recommended: ${sentence}`)
    expect(within(screen.getByTestId('client-itsa-identity-match-9')).getByText('has the same National Insurance number')).toBeTruthy()
    expect(screen.getByTestId('client-itsa-identity-matches').textContent).toContain('1 other client that isn’t yours to open')
    expect(screen.getByTestId('client-itsa-identity-waits').textContent).toBe(FEED_WAITS)
    expect(within(card).getByRole('button', { name: 'This is the client' })).toBeTruthy()
    expect(screen.queryByTestId('client-itsa-identity-confirmed')).toBeNull()
    // The rest of the section is still drawn below, and no NINO or business id is in the confirmation.
    expect(screen.getByTestId('client-itsa-businesses')).toBeTruthy()
    expect(card.textContent).not.toMatch(/XAIS|XPIS|[A-Z]{2}\d{6}[A-D]/)
  })

  it('says so when HMRC has listed no business and the record has no income sources', async () => {
    bridge(() => ok(itsa()), {
      'hmrcSync.identity': () =>
        ok(unconfirmed({ canConfirm: false, reason: 'HMRC hasn’t returned the person’s businesses yet: refresh from HMRC first.', itsa: { businesses: [], incomeSources: [], feedWaits: FEED_WAITS, listKey: 'key-0' } }))
    })
    renderWithApp(<Section clientId={1} />)
    const card = await screen.findByTestId('client-itsa-identity')
    expect(within(card).getByText('No income sources on the record')).toBeTruthy()
    expect(within(card).getByText('No businesses from HMRC yet')).toBeTruthy()
    expect(screen.getByTestId('client-itsa-identity-reason').textContent).toMatch(/refresh from HMRC first/)
    expect(within(card).queryByRole('button', { name: 'This is the client' })).toBeNull()
  })

  it('confirms with the key of the list shown, then shows “Confirmed on” and the section as before', async () => {
    let confirmed = false
    const b = bridge(() => ok(itsa()), {
      'hmrcSync.identity': () => ok(confirmed ? identity() : unconfirmed()),
      'hmrcSync.confirmIdentity': () => {
        confirmed = true
        return ok(identity())
      }
    })
    renderWithApp(<Section clientId={1} />)
    const card = await screen.findByTestId('client-itsa-identity')
    await userEvent.setup().click(within(card).getByRole('button', { name: 'This is the client' }))
    expect((await screen.findByTestId('client-itsa-identity-confirmed')).textContent).toMatch(/^Confirmed on .*2026/)
    expect(callsTo(b, 'hmrcSync.confirmIdentity')).toEqual([{ clientId: 1, service: 'MTD-IT', listKey: 'key-1' }])
    await waitFor(() => expect(screen.queryByTestId('client-itsa-identity')).toBeNull())
    // The section is read again after the confirmation.
    await waitFor(() => expect(callsTo(b, 'hmrcItsa.client').length).toBe(2))
    expect(screen.getByTestId('client-itsa').firstElementChild).toBe(screen.getByTestId('client-itsa-status'))
    expect(screen.getByTestId('client-itsa-disclaimer').textContent).toBe(DISCLAIMER)
  })

  it('shows main’s refusal when HMRC’s list has changed, and reads the list again', async () => {
    const refusal = 'HMRC’s business list or the client’s details have changed since this was shown: look again before confirming.'
    const b = bridge(() => ok(itsa()), {
      'hmrcSync.identity': () => ok(unconfirmed()),
      'hmrcSync.confirmIdentity': () => refuse('conflict', refusal)
    })
    renderWithApp(
      <>
        <Section clientId={1} />
        <Toaster />
      </>
    )
    const card = await screen.findByTestId('client-itsa-identity')
    await userEvent.setup().click(within(card).getByRole('button', { name: 'This is the client' }))
    expect(await screen.findByText(refusal)).toBeTruthy()
    await waitFor(() => expect(callsTo(b, 'hmrcSync.identity').length).toBe(2))
    expect(screen.getByTestId('client-itsa-identity')).toBeTruthy()
    expect(screen.queryByTestId('client-itsa-identity-confirmed')).toBeNull()
  })

  it('shows a confirmed client “Confirmed on {date}” and no confirmation', async () => {
    bridge(() => ok(itsa()))
    renderWithApp(<Section clientId={1} />)
    expect((await screen.findByTestId('client-itsa-identity-confirmed')).textContent).toMatch(/^Confirmed on .*2026/)
    expect(screen.queryByTestId('client-itsa-identity')).toBeNull()
    expect(screen.queryByRole('button', { name: 'This is the client' })).toBeNull()
  })

  it('tells staff why they can’t confirm, with no button', async () => {
    const reason = 'Only a manager or partner can confirm the person HMRC returns.'
    const b = bridge(() => ok(itsa(SUPPORTING)), { 'hmrcSync.identity': () => ok(unconfirmed({ canConfirm: false, reason })) })
    renderWithApp(<Section clientId={1} />)
    const card = await screen.findByTestId('client-itsa-identity')
    expect(screen.getByTestId('client-itsa-identity-reason').textContent).toBe(reason)
    expect(within(card).queryByRole('button', { name: 'This is the client' })).toBeNull()
    expect(screen.getByTestId('client-itsa-identity-hmrc').textContent).toContain('Alder Joinery')
    expect(callsTo(b, 'hmrcSync.confirmIdentity')).toEqual([])
  })

  it('asks for no confirmation where there is no one to confirm: not authorised', async () => {
    const b = bridge(() => ok(itsa({ authorised: false, agentType: null, ...SUPPORTING })), { 'hmrcSync.identity': () => ok(unconfirmed()) })
    renderWithApp(<Section clientId={1} />)
    await screen.findByTestId('client-itsa')
    expect(screen.queryByTestId('client-itsa-identity')).toBeNull()
    expect(screen.queryByTestId('client-itsa-identity-confirmed')).toBeNull()
    expect(callsTo(b, 'hmrcSync.identity')).toEqual([])
  })

  it('keeps the section when the identity can’t be read, with Try again', async () => {
    let fail = true
    bridge(() => ok(itsa()), { 'hmrcSync.identity': () => (fail ? refuse('unavailable', 'HMRC’s record couldn’t be opened.') : ok(unconfirmed())) })
    renderWithApp(<Section clientId={1} />)
    expect(await screen.findByText('The person HMRC returns couldn’t be read')).toBeTruthy()
    expect(screen.getByTestId('client-itsa-status')).toBeTruthy()
    fail = false
    await userEvent.setup().click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByTestId('client-itsa-identity')).toBeTruthy()
  })
})

describe('the client’s HMRC tab', () => {
  it('opens the Income Tax section with its confirmation, asked for Income Tax beside the VAT identity', async () => {
    const b = installBridge({
      'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
      'clients.get': () => ok(client()),
      'hmrcItsa.client': () => ok(itsa()),
      'hmrcSync.identity': (req) => (isItsaIdentity(req) ? ok(unconfirmed()) : refuse('unavailable', 'Not answered in this test.'))
    })
    renderWithApp(<ClientHmrcTab clientId={1} />)
    const card = await screen.findByTestId('client-itsa-identity')
    expect(screen.getByTestId('client-itsa').contains(card)).toBe(true)
    expect(callsTo(b, 'hmrcSync.identity')).toContainEqual({ clientId: 1, service: 'MTD-IT' })
    expect(callsTo(b, 'hmrcSync.identity')).toContainEqual({ clientId: 1 })
  })

  it('draws the Income Tax section after the VAT section, for a main agent', async () => {
    installBridge({
      'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
      'clients.get': () => ok(client()),
      'hmrcItsa.client': () => ok(itsa()),
      'hmrcSync.identity': (req) => (isItsaIdentity(req) ? ok(identity()) : refuse('unavailable', 'Not answered in this test.'))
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
      'hmrcItsa.client': () => ok(itsa(SUPPORTING)),
      'hmrcSync.identity': (req) => (isItsaIdentity(req) ? ok(identity()) : refuse('unavailable', 'Not answered in this test.'))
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
