import { beforeEach, describe, expect, it } from 'vitest'
import { authorisationNotices, authorisationsProvided } from '@main/references/authorisations'
import { applyHmrcRelationship, hmrcAuthorisationServiceKey, hmrcAuthorisationStatus, type HmrcRelationshipState, type HmrcRequestStatus } from '@main/references'
import { REAUTH_REQUIRED_FIELD } from '@shared/contracts/auth'
import { actorFor } from '../../helpers/db'
import { manager, partner, practice, staff, type Practice } from './helpers'

describe('agent authorisations', () => {
  let p: Practice
  let alder: number
  let ann: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    ann = await p.client('Ann Alder', { assignedToId: manager.id }, 'individual')
  })

  it('records a request, a posted code and an authorisation, filling in the dates each implies', async () => {
    const requested = await p.ok('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'corporation_tax', method: 'online_code', status: 'requested' } })
    expect(requested.authorisation).toMatchObject({ service: 'corporation_tax', serviceLabel: 'Corporation Tax', serviceShort: 'CT', status: 'requested', statusLabel: 'Requested', requestedOn: '2026-10-27', expiresOn: '2026-11-17', codeStatus: 'none', codeHeld: false, overdue: false })
    expect(requested.note).toBe('The request stands until 17 Nov 2026.')
    const posted = await p.ok('staff', 'references.saveAuthorisation', { id: requested.authorisation.id, values: { status: 'code_posted', codePostedOn: '2026-10-20', expiresOn: null } })
    expect(posted.authorisation).toMatchObject({ status: 'code_posted', codePostedOn: '2026-10-20', expiresOn: '2026-11-19', codeStatus: 'waiting' })
    expect(posted.note).toBe('The code must be used by 19 Nov 2026, or HMRC will need to post another.')
    const active = await p.ok('staff', 'references.saveAuthorisation', { id: requested.authorisation.id, values: { status: 'active', codeReceivedOn: '2026-10-26' } })
    expect(active.authorisation).toMatchObject({ status: 'active', authorisedOn: '2026-10-27', codeReceivedOn: '2026-10-26', codeStatus: 'received' })
    expect(active.note).toBe('HMRC now deals with the practice for Corporation Tax.')
    expect(p.audit('references.addAuthorisation')[0].summary).toBe('Added the Corporation Tax authorisation of Alder Bakeries Ltd: requested')
    expect(p.audit('references.updateAuthorisation')).toHaveLength(2)
    // One row per service.
    expect((await p.refused('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'corporation_tax', status: 'requested' } })).message).toBe('Alder Bakeries Ltd already has a Corporation Tax authorisation. Edit that one instead.')
    // A method the service doesn't use, dates out of order, a future date.
    expect((await p.refused('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'vat', method: 'form_64_8', status: 'requested' } })).field).toBe('method')
    expect((await p.refused('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'vat', status: 'requested', requestedOn: '2026-10-20', expiresOn: '2026-10-19' } })).field).toBe('expiresOn')
    expect((await p.refused('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'vat', status: 'active', authorisedOn: '2027-01-01' } })).field).toBe('authorisedOn')
    expect((await p.refused('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'nonsense', status: 'active' } })).field).toBe('service')
    expect((await p.refused('staff', 'references.saveAuthorisation', { values: { clientId: ann, service: 'self_assessment', status: 'active' } })).code).toBe('forbidden')
  })

  it('answers the 64-8 onboarding requirement once an authorisation is active', async () => {
    const before = await p.ok('manager', 'onboarding.forClient', { clientId: ann })
    expect(before.items.find((i) => i.key === 'signed_64_8')?.status).toBe('missing')
    await p.ok('manager', 'references.saveAuthorisation', { values: { clientId: ann, service: 'self_assessment', method: 'asa_request', status: 'requested' } })
    expect(authorisationsProvided(p.db, [ann, alder])).toEqual(new Set())
    await p.ok('manager', 'references.saveAuthorisation', { id: (await p.ok('manager', 'references.forClient', { clientId: ann })).authorisations[0].id, values: { status: 'active' } })
    expect(authorisationsProvided(p.db, [ann, alder])).toEqual(new Set([ann]))
    const after = await p.ok('manager', 'onboarding.forClient', { clientId: ann })
    expect(after.items.find((i) => i.key === 'signed_64_8')).toMatchObject({ status: 'provided', source: 'evidence' })
  })

  it('lists what is waiting on clients, soonest first, and tells the assignee when a code runs out', async () => {
    await p.ok('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'paye', method: 'online_code', status: 'code_posted', codePostedOn: '2026-09-01' } })
    await p.ok('manager', 'references.saveAuthorisation', { values: { clientId: ann, service: 'self_assessment', method: 'asa_request', status: 'requested', requestedOn: '2026-10-25' } })
    await p.ok('manager', 'references.saveAuthorisation', { values: { clientId: ann, service: 'cgt_uk_property', method: 'asa_request', status: 'active' } })
    const all = (await p.ok('manager', 'practice.overview', undefined)).waiting
    expect(all.map((w) => [w.client.name, w.serviceShort, w.expiresOn, w.overdue, w.codeStatus, w.assignee?.name])).toEqual([
      ['Alder Bakeries Ltd', 'PAYE', '2026-10-01', true, 'overdue', 'Sam Staff'],
      ['Ann Alder', 'SA', '2026-11-15', false, 'none', 'Morgan Manager']
    ])
    expect((await p.ok('staff', 'practice.overview', undefined)).waiting.map((w) => w.client.name)).toEqual(['Alder Bakeries Ltd'])

    expect(authorisationNotices(p.db, p.now())).toBe(1)
    expect(p.notifications()).toEqual([expect.objectContaining({ kind: 'references.authorisationOverdue', title: 'Alder Bakeries Ltd: PAYE for employers code overdue', recipient_id: staff.id, done_at: null })])
    // Marked expired: the notice is done; a fresh code posted later raises it afresh only once it runs out.
    const id = all[0].id
    await p.ok('staff', 'references.saveAuthorisation', { id, values: { status: 'expired' } })
    expect(p.notifications()[0].done_at).not.toBeNull()
    expect(authorisationNotices(p.db, p.now())).toBe(0)
    await p.ok('staff', 'references.saveAuthorisation', { id, values: { status: 'code_posted', codePostedOn: '2026-10-27', expiresOn: null } })
    expect((await p.ok('staff', 'references.forClient', { clientId: alder })).authorisations[0]).toMatchObject({ status: 'code_posted', expiresOn: '2026-11-26', overdue: false })
    expect(authorisationNotices(p.db, p.now())).toBe(0)
    await p.ok('staff', 'references.removeAuthorisation', { id })
    expect((await p.ok('staff', 'references.forClient', { clientId: alder })).authorisations).toEqual([])
  })

  it('holds the posted code sealed in the vault, shows it with the look recorded, and clears it once used', async () => {
    const a = (await p.ok('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'paye', method: 'online_code', status: 'requested', requestedOn: '2026-10-10' } })).authorisation
    // The vault must be set up and unlocked.
    expect((await p.refused('staff', 'references.setAuthorisationCode', { id: a.id, code: 'ab12 cd34' })).code).toBe('locked')
    await p.setUpVault()
    const stored = await p.ok('staff', 'references.setAuthorisationCode', { id: a.id, code: 'ab12 cd34' })
    expect(stored).toMatchObject({ codeHeld: true, status: 'code_posted', codePostedOn: '2026-10-27', codeReceivedOn: '2026-10-27', expiresOn: '2026-11-26', codeStatus: 'received' })
    const row = p.db.prepare('SELECT code_enc, code_key_version FROM agent_authorisations WHERE id = ?').get(a.id) as { code_enc: string; code_key_version: number }
    expect(row.code_enc.startsWith('vault1:')).toBe(true)
    expect(row.code_key_version).toBe(1)
    expect(p.auditText()).not.toContain('AB12CD34')
    // Shown to a manager who has just entered their password again (OD-7), the look recorded.
    await p.reauth('manager')
    expect(await p.ok('manager', 'references.revealAuthorisationCode', { id: a.id })).toEqual({ code: 'AB12CD34' })
    expect(p.audit('references.revealAuthorisationCode')[0]).toMatchObject({ actor_name: manager.name, summary: 'Looked at the posted PAYE for employers code of Alder Bakeries Ltd' })
    expect((await p.refused('manager', 'references.revealAuthorisationCode', { id: a.id + 100 })).code).toBe('not_found')
    // Locked: the code stays stored but can't be shown.
    await p.ok('manager', 'vault.lock', undefined)
    expect((await p.refused('manager', 'references.revealAuthorisationCode', { id: a.id })).code).toBe('locked')
    // Later status changes keep the code; clearing it by hand needs no key.
    const active = await p.ok('staff', 'references.saveAuthorisation', { id: a.id, values: { status: 'active' } })
    expect(active.authorisation.codeHeld).toBe(true)
    await p.ok('manager', 'vault.unlock', { passphrase: 'correct horse battery staple' })
    expect((await p.ok('manager', 'references.revealAuthorisationCode', { id: a.id })).code).toBe('AB12CD34')
    await p.ok('manager', 'vault.lock', undefined)
    expect((await p.ok('staff', 'references.setAuthorisationCode', { id: a.id, code: null })).codeHeld).toBe(false)
    expect((await p.refused('manager', 'references.revealAuthorisationCode', { id: a.id })).code).toBe('not_found')
  })

  it('shows a posted code only to a manager or a partner who has just entered their password again (OD-7)', async () => {
    const a = (await p.ok('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'paye', method: 'online_code', status: 'requested', requestedOn: '2026-10-10' } })).authorisation
    await p.setUpVault()
    await p.ok('staff', 'references.setAuthorisationCode', { id: a.id, code: 'ab12 cd34' })
    const reveal = { id: a.id }

    // The member of staff looking after the client is refused for their role, whatever their password.
    await p.reauth('staff')
    expect(await p.refused('staff', 'references.revealAuthorisationCode', reveal)).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can see an authorisation code.' })

    // A manager and a partner are asked for their password first, and nothing is recorded until they give it.
    for (const role of ['manager', 'partner'] as const) {
      expect(await p.refused(role, 'references.revealAuthorisationCode', reveal)).toEqual({
        code: 'forbidden',
        field: REAUTH_REQUIRED_FIELD,
        message: 'For your security, enter your password again to show the authorisation code.'
      })
    }
    expect(p.audit('references.revealAuthorisationCode')).toEqual([])

    await p.reauth('partner')
    expect(await p.ok('partner', 'references.revealAuthorisationCode', reveal)).toEqual({ code: 'AB12CD34' })
    expect(p.audit('references.revealAuthorisationCode')).toEqual([expect.objectContaining({ actor_name: partner.name, summary: 'Looked at the posted PAYE for employers code of Alder Bakeries Ltd' })])
  })
})

describe('what HMRC says about an authorisation', () => {
  const request = (status: HmrcRequestStatus, extra: { requestedOn?: string; expiresOn?: string } = {}) => ({ kind: 'request' as const, clientId: 0, service: 'MTD-VAT' as const, agentType: 'main' as const, status, ...extra })
  const relationship = (state: HmrcRelationshipState) => ({ kind: 'relationship' as const, clientId: 0, service: 'MTD-VAT' as const, agentType: 'main' as const, state })

  it('maps each request status and relationship state onto the existing statuses', () => {
    // Each request status, from no record, a waiting one, an active one and an ended one (null: left as it is).
    const fromNone: Record<HmrcRequestStatus, string | null> = { pending: 'requested', partialauth: 'requested', accepted: 'active', expired: 'expired', rejected: null, cancelled: null, deauthorised: 'removed' }
    const fromRequested: Record<HmrcRequestStatus, string | null> = { pending: null, partialauth: null, accepted: 'active', expired: 'expired', rejected: 'not_requested', cancelled: 'not_requested', deauthorised: 'removed' }
    const fromActive: Record<HmrcRequestStatus, string | null> = { pending: null, partialauth: null, accepted: null, expired: null, rejected: null, cancelled: null, deauthorised: 'removed' }
    const fromRemoved: Record<HmrcRequestStatus, string | null> = { pending: 'requested', partialauth: 'requested', accepted: 'active', expired: null, rejected: null, cancelled: null, deauthorised: null }
    for (const [current, expected] of [[null, fromNone], ['requested', fromRequested], ['active', fromActive], ['removed', fromRemoved]] as const) {
      for (const [status, want] of Object.entries(expected)) expect([current, status, hmrcAuthorisationStatus(request(status as HmrcRequestStatus), current)]).toEqual([current, status, want])
    }
    // Each relationship state: ok authorises; not_authorised ends only an active one; the rest say nothing.
    const states: HmrcRelationshipState[] = ['unknown', 'ok', 'not_authorised', 'not_enrolled', 'insolvent', 'not_found', 'invalid_identifier', 'missing_identifier', 'no_obligations', 'shared_identifier']
    for (const state of states) {
      expect([state, hmrcAuthorisationStatus(relationship(state), null)]).toEqual([state, state === 'ok' ? 'active' : null])
      expect([state, hmrcAuthorisationStatus(relationship(state), 'requested')]).toEqual([state, state === 'ok' ? 'active' : null])
      expect([state, hmrcAuthorisationStatus(relationship(state), 'active')]).toEqual([state, state === 'not_authorised' ? 'removed' : null])
    }
    expect([hmrcAuthorisationServiceKey('MTD-VAT', 'main'), hmrcAuthorisationServiceKey('MTD-IT', 'main'), hmrcAuthorisationServiceKey('MTD-IT', 'supporting')]).toEqual(['vat', 'mtd_income_tax_main', 'mtd_income_tax_supporting'])
  })

  it('records a VAT request through to its end on agent_authorisations, as the system, with the dates each status implies', async () => {
    const p = practice()
    const alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    const row = () => p.db.prepare("SELECT method, status, requested_on, authorised_on, expires_on, removed_on, updated_by FROM agent_authorisations WHERE client_id = ? AND service = 'vat'").get(alder)

    const sent = applyHmrcRelationship(p.db, null, { ...request('pending', { requestedOn: '2026-10-26', expiresOn: '2026-11-16' }), clientId: alder }, p.now())
    expect(sent).toMatchObject({ service: 'vat', before: null, after: 'requested', changed: true })
    expect(row()).toEqual({ method: 'asa_request', status: 'requested', requested_on: '2026-10-26', authorised_on: null, expires_on: '2026-11-16', removed_on: null, updated_by: null })
    expect(p.audit('references.hmrcAuthorisation')[0]).toMatchObject({ actor_name: 'AETERNA CRM', client_id: alder, summary: 'HMRC: the VAT authorisation of Alder Bakeries Ltd is requested' })

    // HMRC saying the same again changes nothing and records nothing.
    expect(applyHmrcRelationship(p.db, null, { ...request('pending'), clientId: alder }, p.now())).toMatchObject({ authorisationId: sent.authorisationId, before: 'requested', after: 'requested', changed: false })
    expect(p.audit('references.hmrcAuthorisation')).toHaveLength(1)

    expect(applyHmrcRelationship(p.db, null, { ...request('accepted'), clientId: alder }, p.now())).toMatchObject({ before: 'requested', after: 'active', changed: true })
    expect(row()).toMatchObject({ status: 'active', authorised_on: '2026-10-27' })
    // A check that finds it authorised changes nothing; a request run out later doesn't undo it.
    expect(applyHmrcRelationship(p.db, null, { ...relationship('ok'), clientId: alder }, p.now()).changed).toBe(false)
    expect(applyHmrcRelationship(p.db, null, { ...request('expired'), clientId: alder }, p.now()).changed).toBe(false)

    // De-authorised by a person: removed, with the person recorded.
    const partner = actorFor('partner')
    expect(applyHmrcRelationship(p.db, partner, { ...request('deauthorised'), clientId: alder }, p.now())).toMatchObject({ before: 'active', after: 'removed' })
    expect(row()).toMatchObject({ status: 'removed', removed_on: '2026-10-27', updated_by: partner.id })
    expect(p.audit('references.hmrcAuthorisation').map((a) => a.actor_name)).toContain(partner.name)
  })

  it('ends an authorisation HMRC no longer holds, picks the Income Tax agent type, and leaves states that say nothing alone', async () => {
    const p = practice()
    const ann = await p.client('Ann Alder', { assignedToId: manager.id }, 'individual')
    const statusOf = (service: string) => (p.db.prepare('SELECT status FROM agent_authorisations WHERE client_id = ? AND service = ?').get(ann, service) as { status: string } | undefined)?.status ?? null

    // A rejected or cancelled request with no record makes none.
    expect(applyHmrcRelationship(p.db, null, { ...request('rejected'), clientId: ann, service: 'MTD-IT', agentType: 'supporting' }, p.now())).toMatchObject({ authorisationId: null, service: 'mtd_income_tax_supporting', changed: false })
    expect(statusOf('mtd_income_tax_supporting')).toBeNull()

    expect(applyHmrcRelationship(p.db, null, { ...relationship('ok'), clientId: ann, service: 'MTD-IT', agentType: 'supporting' }, p.now()).after).toBe('active')
    expect(statusOf('mtd_income_tax_supporting')).toBe('active')
    expect(statusOf('mtd_income_tax_main')).toBeNull()
    for (const state of ['unknown', 'not_enrolled', 'insolvent', 'not_found', 'invalid_identifier', 'missing_identifier', 'no_obligations', 'shared_identifier'] as const) {
      expect(applyHmrcRelationship(p.db, null, { ...relationship(state), clientId: ann, service: 'MTD-IT', agentType: null }, p.now()).changed).toBe(false)
    }
    // Authorisation lost, with the agent type unknown: the active record is the one ended.
    expect(applyHmrcRelationship(p.db, null, { ...relationship('not_authorised'), clientId: ann, service: 'MTD-IT', agentType: null }, p.now())).toMatchObject({ service: 'mtd_income_tax_supporting', before: 'active', after: 'removed' })
    expect(statusOf('mtd_income_tax_supporting')).toBe('removed')
    // Not authorised again: nothing more to end.
    expect(applyHmrcRelationship(p.db, null, { ...relationship('not_authorised'), clientId: ann, service: 'MTD-IT', agentType: 'supporting' }, p.now()).changed).toBe(false)
  })

  it('moves a request entered by hand on, and closes its overdue notice once it is no longer waiting', async () => {
    const p = practice()
    const alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    const entered = (await p.ok('staff', 'references.saveAuthorisation', { values: { clientId: alder, service: 'vat', status: 'requested', requestedOn: '2026-09-01' } })).authorisation
    expect(entered.method).toBeNull()
    expect(authorisationNotices(p.db, p.now())).toBe(1)
    expect(applyHmrcRelationship(p.db, null, { ...request('cancelled'), clientId: alder }, p.now())).toMatchObject({ authorisationId: entered.id, before: 'requested', after: 'not_requested' })
    expect(p.notifications()[0].done_at).not.toBeNull()
    const after = (await p.ok('staff', 'references.forClient', { clientId: alder })).authorisations[0]
    expect(after).toMatchObject({ id: entered.id, method: 'asa_request', status: 'not_requested', requestedOn: '2026-09-01' })
  })
})
