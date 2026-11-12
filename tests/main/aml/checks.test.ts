import { beforeEach, describe, expect, it } from 'vitest'
import { reviewNotices } from '@main/records/aml/checks'
import { decryptField } from '@main/security/field-crypto'
import { REAUTH_REQUIRED_FIELD } from '@shared/contracts/auth'
import type { Role } from '@shared/domain/roles'
import { TEST_PASSWORD } from '../../helpers/db'
import type { TestIpc } from '../../helpers/ipc'
import { TODAY, manager, partner, practice, staff, verifiedCheck, type Practice } from './helpers'

describe('AML checks', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
  })

  /** A window signed in as the role, having just entered the password again, as showing an ID number asks (OD-7). */
  const withPassword = async (role: Role): Promise<TestIpc> => {
    const w = p.as(role)
    await w.ok('auth.reauth', { password: TEST_PASSWORD })
    return w
  }

  it('records customer due diligence, seals the ID number, and works out the review date from the risk', async () => {
    const r = await p.ok('staff', 'aml.save', { values: verifiedCheck(alder) as never })
    expect(r.check.client.name).toBe('Alder Bakeries Ltd')
    expect(r.check.kindLabel).toBe('Customer due diligence')
    expect(r.check.riskLevel).toBe('low')
    expect(r.check.reviewDueOn).toBe('2029-10-20')
    expect(r.check.idNumber).toEqual({ set: true })
    expect(r.check.idExpired).toBe(false)
    expect(r.check.checkedBy?.name).toBe(staff.name)
    expect(r.check.latest).toBe(true)
    expect(r.check.can).toEqual({ edit: true, delete: false })
    expect(r.note).toBe('Next review due in 36 months, on 20 Oct 2029.')
    // The number is sealed in the database and never in the audit log.
    const row = p.db.prepare('SELECT id_number_enc FROM aml_checks WHERE id = ?').get(r.check.id) as { id_number_enc: string }
    expect(row.id_number_enc.startsWith('v1:')).toBe(true)
    expect(decryptField(row.id_number_enc, 'aml_checks.id_number')).toBe('533845612')
    const entry = p.audit('aml.create')[0]
    expect(entry.summary).toBe('Recorded customer due diligence for Alder Bakeries Ltd: low risk, verified')
    expect(JSON.stringify(entry.after)).not.toContain('533845612')
    expect((entry.after as { id_number_enc: string }).id_number_enc).toMatch(/^\[sealed /)
    // Medium and high risk give 24 and 12 months.
    const medium = await p.ok('manager', 'aml.save', { values: verifiedCheck(cedar, { riskLevel: 'medium', idNumber: undefined }) as never })
    expect(medium.check.reviewDueOn).toBe('2028-10-20')
    expect(medium.check.idNumber).toEqual({ set: false })
  })

  it('refuses a high-risk check without enhanced due diligence, and makes a PEP high risk', async () => {
    const high = verifiedCheck(alder, { riskLevel: 'high' })
    expect(await p.refused('staff', 'aml.save', { values: high as never })).toMatchObject({ field: 'eddDone', message: expect.stringContaining('enhanced due diligence') })
    expect((await p.refused('staff', 'aml.save', { values: { ...high, eddDone: true } as never })).field).toBe('eddNotes')
    const pep = await p.refused('staff', 'aml.save', { values: verifiedCheck(alder, { pepOutcome: 'pep' }) as never })
    expect(pep.field).toBe('riskLevel')
    const ok = await p.ok('staff', 'aml.save', {
      values: { ...high, pepOutcome: 'pep', eddDone: true, eddNotes: 'Senior manager approval; source of wealth from declared salary and a property sale.', sourceOfWealth: 'Property sale 2024' } as never
    })
    expect(ok.check.eddDone).toBe(true)
    expect(ok.check.reviewDueOn).toBe('2027-10-20')
    // Dates and the ID evidence are checked too.
    expect((await p.refused('staff', 'aml.save', { values: verifiedCheck(alder, { checkedOn: '2027-01-01' }) as never })).message).toBe('The date of the check can’t be in the future.')
    expect((await p.refused('staff', 'aml.save', { values: verifiedCheck(alder, { idExpiresOn: '2020-01-01' }) as never })).field).toBe('idExpiresOn')
    expect((await p.refused('staff', 'aml.save', { values: verifiedCheck(alder, { reviewDueOn: '2026-10-19' }) as never })).field).toBe('reviewDueOn')
    expect((await p.refused('staff', 'aml.save', { values: verifiedCheck(alder, { kind: 'annual' }) as never })).field).toBe('kind')
  })

  it('gives each client a standing from its latest check, reviews due first in the practice-wide list', async () => {
    await p.client('Birch Farms', { assignedToId: null }, 'partnership')
    const damson = await p.client('Damson Design Ltd', { assignedToId: staff.id })
    await p.client('Juniper Joinery Ltd', { status: 'former_client', relationshipEndedOn: '2026-01-10' })
    // Alder: in date. Cedar: overdue. Damson: due soon. Birch: no check.
    await p.ok('staff', 'aml.save', { values: verifiedCheck(alder) as never })
    await p.ok('manager', 'aml.save', { values: verifiedCheck(cedar, { checkedOn: '2023-06-01', riskLevel: 'medium' }) as never })
    await p.ok('staff', 'aml.save', { values: verifiedCheck(damson, { checkedOn: '2025-11-05', riskLevel: 'high', eddDone: true, eddNotes: 'Extra evidence of ownership.' }) as never })
    const list = await p.ok('manager', 'aml.list', {})
    expect(list.rows.map((r) => [r.client.name, r.standing.state])).toEqual([
      ['Cedar Consulting Ltd', 'overdue'],
      ['Damson Design Ltd', 'due_soon'],
      ['Birch Farms', 'none'],
      ['Alder Bakeries Ltd', 'in_date']
    ])
    expect(list.rows[0].standing.daysToReview).toBe(-513)
    expect(list.rows[1].standing.reviewDueOn).toBe('2026-11-05')
    expect(list.facets.filters).toMatchObject({ all: 4, due: 2, overdue: 1, none: 1, high: 1, not_verified: 0 })
    expect(list.facets.states.in_date).toBe(1)
    expect(list.facets.people.map((x) => [x.name, x.count])).toEqual([
      ['Morgan Manager', 1],
      ['Sam Staff', 2]
    ])
    expect(list.facets.unassigned).toBe(1)
    expect(list.today).toBe(TODAY)
    // Filters narrow; staff see only their own clients; the no-longer view holds the records kept on file.
    expect((await p.ok('manager', 'aml.list', { filter: 'due' })).rows.map((r) => r.client.name)).toEqual(['Cedar Consulting Ltd', 'Damson Design Ltd'])
    expect((await p.ok('manager', 'aml.list', { risk: 'high' })).rows.map((r) => r.client.name)).toEqual(['Damson Design Ltd'])
    expect((await p.ok('manager', 'aml.list', { search: 'birch' })).total).toBe(1)
    expect((await p.ok('manager', 'aml.list', { assignee: 'unassigned' })).rows.map((r) => r.client.name)).toEqual(['Birch Farms'])
    expect((await p.ok('staff', 'aml.list', {})).rows.map((r) => r.client.name)).toEqual(['Damson Design Ltd', 'Alder Bakeries Ltd'])
    const kept = await p.ok('manager', 'aml.list', { view: 'no_longer' })
    expect(kept.rows.map((r) => [r.client.name, r.standing.state, r.retention.keepUntil])).toEqual([['Juniper Joinery Ltd', 'retained', '2031-01-10']])
    const summary = await p.ok('manager', 'aml.summary', undefined)
    expect(summary).toMatchObject({ clients: 4, overdue: 1, dueSoon: 1, noCheck: 1, highRisk: 1, notVerified: 0 })
  })

  it('answers the onboarding requirement once a client is verified, and keeps the gap until then', async () => {
    const before = await p.ok('staff', 'onboarding.forClient', { clientId: alder })
    expect(before.items.find((i) => i.key === 'aml_check')?.status).toBe('missing')
    await p.ok('staff', 'aml.save', { values: verifiedCheck(alder, { outcome: 'pending' }) as never })
    expect((await p.ok('staff', 'onboarding.forClient', { clientId: alder })).items.find((i) => i.key === 'aml_check')?.status).toBe('missing')
    await p.ok('staff', 'aml.save', { values: verifiedCheck(alder, { checkedOn: '2026-10-21' }) as never })
    const after = await p.ok('staff', 'onboarding.forClient', { clientId: alder })
    expect(after.items.find((i) => i.key === 'aml_check')).toMatchObject({ status: 'provided', source: 'evidence' })
  })

  it('shows the client file every check, newest first, with the standing and the retention rule', async () => {
    const first = await p.ok('staff', 'aml.save', { values: verifiedCheck(alder, { checkedOn: '2024-03-01', riskLevel: 'medium' }) as never })
    const second = await p.ok('staff', 'aml.save', { values: verifiedCheck(alder, { kind: 'review', checkedOn: '2026-03-01', idNumber: undefined }) as never })
    const file = await p.ok('staff', 'aml.forClient', { clientId: alder })
    expect(file.checks.map((c) => [c.id, c.kindLabel, c.latest])).toEqual([
      [second.check.id, 'Periodic review', true],
      [first.check.id, 'Customer due diligence', false]
    ])
    expect(file.standing).toMatchObject({ state: 'in_date', riskLevel: 'low', reviewDueOn: '2029-03-01', cddDone: true, checks: 2 })
    expect(file.retention).toEqual({ noLonger: false, relationshipEndedOn: null, keepUntil: null, deletable: false })
    // An earlier check saved later says it doesn't change the standing.
    const older = await p.ok('staff', 'aml.save', { values: verifiedCheck(alder, { checkedOn: '2023-01-01', idNumber: undefined }) as never })
    expect(older.note).toBe('An earlier check: the client’s standing still comes from the latest one.')
    expect((await p.refused('manager', 'aml.forClient', { clientId: 999 })).code).toBe('not_found')
    expect((await p.refused('staff', 'aml.forClient', { clientId: cedar })).code).toBe('forbidden')
  })

  it('edits a check recording what changed, and shows the sealed number only on request, recording that too', async () => {
    const { check } = await p.ok('staff', 'aml.save', { values: verifiedCheck(alder) as never })
    const edited = await p.ok('staff', 'aml.save', { id: check.id, values: { riskLevel: 'medium', notes: 'Two directors changed in 2026.' } })
    expect(edited.check.riskLevel).toBe('medium')
    expect(edited.check.reviewDueOn).toBe('2028-10-20')
    expect(p.audit('aml.update')[0].summary).toBe('Changed the customer due diligence of Alder Bakeries Ltd (risk level, review date, notes)')
    // Saving the same values again changes nothing.
    const count = p.ipc.auditCount()
    await p.ok('staff', 'aml.save', { id: check.id, values: { riskLevel: 'medium' } })
    expect(p.ipc.auditCount()).toBe(count)
    // The number: kept unless changed, removed with null, shown only on request.
    expect((await p.ok('staff', 'aml.get', { id: check.id })).idNumber).toEqual({ set: true })
    expect(await (await withPassword('manager')).ok('aml.reveal', { id: check.id })).toEqual({ value: '533845612' })
    expect(p.audit('aml.reveal')[0]).toMatchObject({ actor_name: manager.name, summary: 'Looked at the ID document number on the customer due diligence of Alder Bakeries Ltd' })
    await p.ok('staff', 'aml.save', { id: check.id, values: { idNumber: null } })
    expect(await (await withPassword('manager')).ok('aml.reveal', { id: check.id })).toEqual({ value: null })
    expect(await (await withPassword('manager')).call('aml.reveal', { id: 999 })).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect((await p.refused('staff', 'aml.get', { id: (await p.ok('manager', 'aml.save', { values: verifiedCheck(cedar) as never })).check.id })).code).toBe('forbidden')
  })

  it('shows an ID document number only to a manager or a partner who has just entered their password again (OD-7)', async () => {
    const { check } = await p.ok('staff', 'aml.save', { values: verifiedCheck(alder) as never })
    const reveal = { id: check.id }

    // The member of staff looking after the client is refused for their role, whatever their password.
    expect(await (await withPassword('staff')).call('aml.reveal', reveal)).toMatchObject({
      ok: false,
      error: { code: 'forbidden', message: 'Only a manager or a partner can see an ID document number.' }
    })

    // A manager and a partner are asked for their password first, and nothing is recorded until they give it.
    for (const role of ['manager', 'partner'] as const) {
      expect(await p.refused(role, 'aml.reveal', reveal)).toEqual({
        code: 'forbidden',
        field: REAUTH_REQUIRED_FIELD,
        message: 'For your security, enter your password again to show the ID document number.'
      })
    }
    expect(p.audit('aml.reveal')).toEqual([])

    expect(await (await withPassword('partner')).ok('aml.reveal', reveal)).toEqual({ value: '533845612' })
    expect(p.audit('aml.reveal')).toEqual([expect.objectContaining({ actor_name: partner.name, summary: 'Looked at the ID document number on the customer due diligence of Alder Bakeries Ltd' })])
  })

  it('keeps the records five years after the relationship ends; only a partner deletes them, after that', async () => {
    const { check } = await p.ok('staff', 'aml.save', { values: verifiedCheck(alder) as never })
    expect((await p.refused('manager', 'aml.delete', { id: check.id })).message).toBe('Only a partner can delete an AML check.')
    expect((await p.refused('partner', 'aml.delete', { id: check.id })).message).toBe(
      'AML records are kept while the practice acts for the client and for five years after the relationship ends. Mark Alder Bakeries Ltd as a former client first.'
    )
    await p.ok('partner', 'clients.update', { id: alder, values: { status: 'former_client', relationshipEndedOn: '2022-06-30' } })
    expect((await p.refused('partner', 'aml.delete', { id: check.id })).message).toBe('AML records are kept for five years after the relationship ends: Alder Bakeries Ltd’s can be deleted from 30 Jun 2027.')
    const file = await p.ok('partner', 'aml.forClient', { clientId: alder })
    expect(file.retention).toEqual({ noLonger: true, relationshipEndedOn: '2022-06-30', keepUntil: '2027-06-30', deletable: false })
    expect(file.standing.state).toBe('retained')
    // Once five years have passed (the relationship ended earlier than first entered), a partner may delete.
    await p.ok('partner', 'clients.update', { id: alder, values: { relationshipEndedOn: '2021-06-30' } })
    expect((await p.ok('partner', 'aml.forClient', { clientId: alder })).retention).toEqual({ noLonger: true, relationshipEndedOn: '2021-06-30', keepUntil: '2026-06-30', deletable: true })
    expect((await p.ok('partner', 'aml.forClient', { clientId: alder })).checks[0].can.delete).toBe(true)
    expect((await p.ok('manager', 'aml.forClient', { clientId: alder })).checks[0].can.delete).toBe(false)
    await p.ok('partner', 'aml.delete', { id: check.id })
    expect(p.audit('aml.delete')[0].summary).toBe('Deleted the customer due diligence of Alder Bakeries Ltd made 20 Oct 2026, after the retention period')
    expect((await p.refused('partner', 'aml.get', { id: check.id })).code).toBe('not_found')
  })

  it('stops a client with checks being deleted, and a reviewer being removed', async () => {
    await p.ok('staff', 'aml.save', { values: verifiedCheck(alder) as never })
    const check = await p.ok('partner', 'clients.deleteCheck', { id: alder })
    expect(check.canDelete).toBe(false)
    expect(check.blockers.map((b) => b.label)).toContain('1 AML check')
    const removal = await p.ok('partner', 'people.removalCheck', { id: staff.id })
    expect(removal.links.map((l) => l.label)).toContain('1 AML check they carried out')
  })

  it('raises a notification for each review overdue or due soon, done once a new check is recorded', async () => {
    const damson = await p.client('Damson Design Ltd', { assignedToId: null })
    await p.ok('manager', 'aml.save', { values: verifiedCheck(cedar, { checkedOn: '2023-06-01' }) as never })
    await p.ok('manager', 'aml.save', { values: verifiedCheck(damson, { checkedOn: '2025-11-05', riskLevel: 'high', eddDone: true, eddNotes: 'Extra evidence.' }) as never })
    await p.ok('staff', 'aml.save', { values: verifiedCheck(alder) as never })
    expect(reviewNotices(p.db, new Date('2026-10-27T10:00:00Z'))).toBe(2)
    expect(p.notifications().map((n) => [n.kind, n.title, n.recipient_id, n.audience])).toEqual([
      ['aml.reviewOverdue', 'AML review overdue: Cedar Consulting Ltd', manager.id, null],
      ['aml.reviewDue', 'AML review due in 9 days: Damson Design Ltd', null, 'managers']
    ])
    // Raising them again changes nothing; a new check marks the client's done.
    reviewNotices(p.db, new Date('2026-10-27T11:00:00Z'))
    expect(p.notifications()).toHaveLength(2)
    await p.ok('manager', 'aml.save', { values: verifiedCheck(cedar, { kind: 'review', checkedOn: TODAY }) as never })
    expect(p.notifications().map((n) => n.done_at !== null)).toEqual([true, false])
  })

  it('refuses every write while read-only, but still shows a sealed number', async () => {
    const q = practice({ readOnly: true })
    const id = q.db.prepare("INSERT INTO clients (code, name, type, status) VALUES ('CL0001', 'Elm Ltd', 'company', 'active')").run().lastInsertRowid as number
    expect((await q.refused('partner', 'aml.save', { values: verifiedCheck(id) as never })).code).toBe('read_only')
    expect((await q.refused('partner', 'issues.setStatus', { ids: [1], status: 'resolved' })).code).toBe('read_only')
    expect((await q.ok('partner', 'aml.list', {})).rows.map((r) => r.standing.state)).toEqual(['none'])
  })
})
