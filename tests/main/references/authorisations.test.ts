import { beforeEach, describe, expect, it } from 'vitest'
import { authorisationNotices, authorisationsProvided } from '@main/references/authorisations'
import { manager, practice, staff, type Practice } from './helpers'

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
    expect(await p.ok('staff', 'references.revealAuthorisationCode', { id: a.id })).toEqual({ code: 'AB12CD34' })
    expect(p.audit('references.revealAuthorisationCode')[0].summary).toBe('Looked at the posted PAYE for employers code of Alder Bakeries Ltd')
    // Another client's code is out of reach for staff; a manager sees it.
    expect((await p.refused('staff', 'references.revealAuthorisationCode', { id: a.id + 100 })).code).toBe('not_found')
    expect((await p.ok('manager', 'references.revealAuthorisationCode', { id: a.id })).code).toBe('AB12CD34')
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
    expect((await p.refused('staff', 'references.revealAuthorisationCode', { id: a.id })).code).toBe('not_found')
  })
})
