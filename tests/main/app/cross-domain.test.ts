/**
 * Where domains built side by side meet (src/main/app/cross-domain.ts):
 * Companies House red flags and agent authorisations scored on Risk, and
 * the vault described on Security → Overview. Made-up clients only. The
 * overview is read with the disk state given ('not-mac'), so fdesetup never
 * runs here, on any machine (P9.76l, pass 361).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RISK_POINTS } from '@shared/contracts/analytics'
import { riskReport, securityOverview } from '@main/records/analytics'
import { day, NOW, partner, practice, resetPlatform, type Practice } from '../analytics/helpers'

/** AML done, engagement letter recorded, the 64-8 marked provided: nothing else to score. */
async function tidy(p: Practice, id: number): Promise<void> {
  await p.aml(id)
  await p.ok('partner', 'clients.update', { id, values: { engagementLetterOn: day(-30), email: 'made.up@example.com', phone: '07000 000000' } })
  await p.ok('partner', 'onboarding.mark', { clientId: id, requirement: 'signed_64_8', status: 'provided' })
}

describe('Risk reads Companies House and the authorisations', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(resetPlatform)

  it('scores the daily check’s red flags on the Risk scale, opening the Companies House tab', async () => {
    const alder = await p.client('Alder Ltd', { companyNumber: '01234567' })
    await tidy(p, alder)
    p.db
      .prepare("INSERT INTO ch_company_state (company_number, status, status_detail, accounts_overdue, cs_overdue, has_insolvency_history, checked_at) VALUES ('01234567', 'active', 'active-proposal-to-strike-off', 1, 1, 0, ?)")
      .run(NOW.toISOString())
    const row = riskReport(p.db, partner, NOW).rows.find((r) => r.client.id === alder)
    expect(row?.reasons.filter((f) => f.source === 'companiesHouse').map((f) => [f.code, f.points])).toEqual([
      ['ch_strike_off', RISK_POINTS.strikeOff],
      ['ch_accounts', RISK_POINTS.chAccountsOverdue],
      ['ch_confirmation', RISK_POINTS.chConfirmationOverdue]
    ])
    expect(row?.reasons.find((f) => f.code === 'ch_strike_off')?.target).toEqual({ route: 'clientFile', params: { clientId: alder, tab: 'companiesHouse' }, label: 'Open Companies House' })
  })

  it('scores a request or posted code past its expiry, and one within a week of it', async () => {
    const alder = await p.client('Alder Ltd')
    const birch = await p.client('Birch Ltd')
    const cedar = await p.client('Cedar Ltd')
    for (const id of [alder, birch, cedar]) await tidy(p, id)
    await p.ok('partner', 'references.saveAuthorisation', { values: { clientId: alder, service: 'corporation_tax', method: 'online_code', status: 'code_posted', codePostedOn: day(-40), expiresOn: day(-10) } })
    await p.ok('partner', 'references.saveAuthorisation', { values: { clientId: birch, service: 'corporation_tax', method: 'online_code', status: 'requested', requestedOn: day(-15), expiresOn: day(3) } })
    await p.ok('partner', 'references.saveAuthorisation', { values: { clientId: cedar, service: 'corporation_tax', method: 'online_code', status: 'requested', requestedOn: day(-1), expiresOn: day(20) } })
    const report = riskReport(p.db, partner, NOW)
    const codes = (id: number): Array<[string, number]> =>
      (report.rows.find((r) => r.client.id === id)?.reasons ?? []).filter((f) => f.source === 'authorisations').map((f) => [f.code, f.points])
    expect(codes(alder)).toEqual([['authorisation_expired', RISK_POINTS.authorisationExpired]])
    expect(codes(birch)).toEqual([['authorisation_expiring', RISK_POINTS.authorisationExpiring]])
    expect(codes(cedar)).toEqual([])
    expect(report.sources).toEqual(expect.arrayContaining(['companiesHouse', 'authorisations']))
  })
})

describe('Security → Overview reads the vault', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(resetPlatform)

  it('says the vault isn’t set up until a partner sets it up, then describes it', async () => {
    expect(securityOverview(p.db, partner, NOW, 'not-mac').vault).toMatchObject({ tone: 'off', setUp: false })
    const passphrase = 'made up long passphrase for tests'
    await p.ok('partner', 'vault.setUp', { passphrase, confirm: passphrase })
    const tile = securityOverview(p.db, partner, NOW, 'not-mac').vault
    expect(tile).toMatchObject({ setUp: true, logins: 0, noUserId: 0, noPassword: 0 })
    expect(tile?.tone).not.toBe('off')
  })
})
