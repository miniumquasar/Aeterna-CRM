/**
 * One client through the real registry: adding (codes given automatically),
 * reading and changing with staff scoping, references kept and flagged,
 * sealed values, assignment, status, deletion refused while records the
 * practice must keep exist, and the stop dates kept to setStopDates. Made-up
 * data only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearClientChangeListeners,
  clearClientDeleteChecks,
  registerClientChangeListener,
  registerClientDeleteCheck,
  setStopDates,
  type ClientChange
} from '@main/records/clients'
import { addClientFrom } from '@main/records/clients/clients'
import { checkedCode, peekNextCode } from '@main/records/clients/codes'
import { REAUTH_REQUIRED_FIELD } from '@shared/domain/auth'
import { STOP_DATES_REFUSAL } from '@shared/contracts/clients'
import { TEST_PASSWORD } from '../../helpers/db'
import { NOW, manager, partner, practice, staff } from './helpers'

afterEach(() => {
  clearClientDeleteChecks()
  clearClientChangeListeners()
})

describe('adding a client', () => {
  it('gives codes in turn, never handing out a deleted client’s again', async () => {
    const p = practice()
    expect(await p.ok('partner', 'clients.nextCode', undefined)).toEqual({ code: 'CL0001' })
    const a = await p.ok('partner', 'clients.quickAdd', { name: 'Alder Ltd', type: 'company' })
    const b = await p.ok('partner', 'clients.quickAdd', { name: 'Birch LLP', type: 'llp' })
    expect([a.code, b.code]).toEqual(['CL0001', 'CL0002'])
    await p.ok('partner', 'clients.delete', { id: b.id })
    expect((await p.ok('partner', 'clients.quickAdd', { name: 'Cedar', type: 'individual' })).code).toBe('CL0003')
    // A code chosen in the app's own scheme moves the counter on.
    await p.ok('partner', 'clients.quickAdd', { name: 'Damson', type: 'individual', code: 'cl0010' })
    expect(await p.ok('partner', 'clients.nextCode', undefined)).toEqual({ code: 'CL0011' })
    const clash = await p.refused('partner', 'clients.quickAdd', { name: 'Elm', type: 'company', code: 'CL0001' })
    expect(clash).toMatchObject({ code: 'conflict', field: 'code', message: 'The code CL0001 is already used by Alder Ltd. Choose another.' })
    expect(p.audit('clients.create').map((e) => e.summary)).toEqual(['Added Alder Ltd (CL0001)', 'Added Birch LLP (CL0002)', 'Added Cedar (CL0003)', 'Added Damson (CL0010)'])
  })

  it('can check a code typed without taking it', async () => {
    const p = practice()
    await p.ok('partner', 'clients.quickAdd', { name: 'Alder Ltd', type: 'company' })
    expect(checkedCode(p.db, partner, ' cl0500 ', null)).toBe('CL0500')
    expect(peekNextCode(p.db)).toBe('CL0002')
    expect(() => checkedCode(p.db, partner, 'cl0001', null)).toThrow('The code CL0001 is already used by Alder Ltd. Choose another.')
    expect(() => checkedCode(p.db, staff, 'cl0001', null)).toThrow('already used by another client')
    expect(() => checkedCode(p.db, partner, 'a b', null)).toThrow(expect.objectContaining({ code: 'invalid', field: 'code' }))
  })

  it('makes a member of staff’s new client theirs, and lets a manager choose', async () => {
    const p = practice()
    const mine = await p.ok('staff', 'clients.quickAdd', { name: 'Fir Ltd', type: 'company', assignedToId: 2 })
    expect((await p.ok('staff', 'clients.get', { id: mine.id })).assignedTo).toEqual({ id: staff.id, name: 'Sam Staff' })
    const theirs = await p.ok('manager', 'clients.quickAdd', { name: 'Gorse Ltd', type: 'company', assignedToId: null, status: 'prospect' })
    expect(await p.ok('manager', 'clients.get', { id: theirs.id })).toMatchObject({ assignedTo: null, status: 'prospect' })
    expect(await p.refused('partner', 'clients.quickAdd', { name: '  ', type: 'company' })).toMatchObject({ field: 'name', message: 'Enter the client’s name.' })
    expect(await p.refused('partner', 'clients.quickAdd', { name: 'Hawthorn', type: 'shop' as never })).toMatchObject({ field: 'type' })
    expect(await p.refused('partner', 'clients.quickAdd', { name: 'Hawthorn', type: 'company', email: 'not an email' })).toMatchObject({ field: 'email' })
  })
})

describe('a client added from a list or from an enquiry', () => {
  it('is checked and flagged as any other is, and the log says where it came from', () => {
    const p = practice()
    const added = addClientFrom(p.db, partner, 'enquiry', { name: 'Kelp Ltd', type: 'company', status: 'onboarding', companyNumber: 'XX12', assignedToId: staff.id }, NOW)
    expect(added).toMatchObject({ code: 'CL0001', name: 'Kelp Ltd', notes: [expect.stringContaining('company number')] })
    expect(p.db.prepare('SELECT status, assigned_to, company_number FROM clients WHERE id = ?').get(added.id)).toEqual({ status: 'onboarding', assigned_to: staff.id, company_number: 'XX000012' })
    addClientFrom(p.db, partner, 'list', { name: 'Laurel Ltd', type: 'company' }, NOW)
    expect([p.audit('clients.create'), p.audit('clients.import')].map((entries) => entries.map((e) => e.summary))).toEqual([['Added Kelp Ltd (CL0001) from an enquiry'], ['Added Laurel Ltd (CL0002) from a pasted list']])
    expect(() => addClientFrom(p.db, partner, 'enquiry', { name: 'Another', type: 'company', companyNumber: 'xx12' }, NOW)).toThrow(/Kelp Ltd \(CL0001\)/)
  })
})

describe('seeing and changing a client', () => {
  it('keeps staff to their own clients', async () => {
    const p = practice()
    const theirs = await p.ok('partner', 'clients.quickAdd', { name: 'Ivy Ltd', type: 'company', assignedToId: 2 })
    expect(await p.refused('staff', 'clients.get', { id: theirs.id })).toMatchObject({ code: 'forbidden' })
    expect(await p.refused('staff', 'clients.update', { id: theirs.id, values: { notes: 'x' } })).toMatchObject({ code: 'forbidden' })
    expect(await p.refused('staff', 'clients.contacts', { clientId: theirs.id })).toMatchObject({ code: 'forbidden' })
    expect(await p.refused('partner', 'clients.get', { id: 9999 })).toMatchObject({ code: 'not_found', message: 'That client no longer exists.' })
    const page = await p.ok('staff', 'clients.list', {})
    expect(page.rows).toEqual([])
  })

  it('records each change with the values before and after, and nothing when nothing changed', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Juniper Ltd', type: 'company' })
    const saved = await p.ok('partner', 'clients.update', {
      id,
      values: { tradingName: 'Juniper Bakes', yearEnd: { month: 3, day: 31 }, address: { line1: '1 Park Row', postcode: 'ls14ap' }, email: 'office@juniper.example' }
    })
    expect(saved.client).toMatchObject({ tradingName: 'Juniper Bakes', yearEnd: { month: 3, day: 31 }, address: { line1: '1 Park Row', postcode: 'LS1 4AP' } })
    const [entry] = p.audit('clients.update')
    expect(entry.summary).toBe('Changed the trading name, year end, email and address')
    expect(entry.before).toMatchObject({ trading_name: null, year_end_month: null })
    expect(entry.after).toMatchObject({ trading_name: 'Juniper Bakes', year_end_month: 3, year_end_day: 31, postcode: 'LS1 4AP' })
    expect(entry.after).not.toHaveProperty('name')
    await p.ok('partner', 'clients.update', { id, values: { tradingName: 'Juniper Bakes' } })
    expect(p.audit('clients.update')).toHaveLength(1)
    expect(await p.refused('partner', 'clients.update', { id, values: { yearEnd: { month: 2, day: 30 } } })).toMatchObject({ field: 'yearEnd' })
    expect(await p.refused('partner', 'clients.update', { id, values: { incorporationDate: '2030-01-01' } })).toMatchObject({ field: 'incorporationDate', message: 'The incorporation date can’t be in the future.' })
  })

  it('stores a VAT registration date, even one still to come, refuses one that isn’t a date, and clears it', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Lime Ltd', type: 'company' })
    expect((await p.ok('partner', 'clients.get', { id })).vatRegisteredOn).toBeNull()
    const saved = await p.ok('partner', 'clients.update', { id, values: { vatRegisteredOn: '2030-04-01' } })
    expect(saved.client.vatRegisteredOn).toBe('2030-04-01')
    expect(p.audit('clients.update').map((e) => e.summary)).toEqual(['Changed the VAT registration date'])
    expect(await p.refused('partner', 'clients.update', { id, values: { vatRegisteredOn: '2026-02-30' } })).toMatchObject({ code: 'invalid', field: 'vatRegisteredOn' })
    expect(await p.refused('partner', 'clients.update', { id, values: { vatRegisteredOn: 'next April' } })).toMatchObject({ field: 'vatRegisteredOn' })
    expect((await p.ok('partner', 'clients.get', { id })).vatRegisteredOn).toBe('2030-04-01')
    const cleared = await p.ok('partner', 'clients.update', { id, values: { vatRegisteredOn: null } })
    expect(cleared.client.vatRegisteredOn).toBeNull()
  })

  it('keeps codes and assignment to managers and partners, and never removes a code', async () => {
    const p = practice()
    const { id } = await p.ok('manager', 'clients.quickAdd', { name: 'Kale Ltd', type: 'company', assignedToId: 3 })
    expect(await p.refused('staff', 'clients.update', { id, values: { code: 'KALE1' } })).toMatchObject({ code: 'forbidden', field: 'code' })
    expect(await p.refused('staff', 'clients.update', { id, values: { assignedToId: 2 } })).toMatchObject({ code: 'forbidden', field: 'assignedToId' })
    // Sending what is already there is fine.
    await p.ok('staff', 'clients.update', { id, values: { code: 'cl0001', assignedToId: 3, notes: 'Year end moved' } })
    expect(await p.refused('manager', 'clients.update', { id, values: { code: '  ' } })).toMatchObject({ field: 'code', message: expect.stringMatching(/not removed/) })
    expect((await p.ok('manager', 'clients.update', { id, values: { code: 'kale-01' } })).client.code).toBe('KALE-01')
    expect(await p.refused('manager', 'clients.update', { id, values: { partnerId: 2 } })).toMatchObject({ field: 'partnerId', message: 'Morgan Manager isn’t a partner. Choose one of the practice’s partners.' })
    expect((await p.ok('manager', 'clients.update', { id, values: { partnerId: 1 } })).client.partner).toEqual({ id: 1, name: 'Pat Partner' })
  })

  it('refuses a second client with the same company number, naming it', async () => {
    const p = practice()
    const a = await p.ok('partner', 'clients.quickAdd', { name: 'Larch Ltd', type: 'company' })
    await p.ok('partner', 'clients.update', { id: a.id, values: { companyNumber: '1234567' } })
    const b = await p.ok('partner', 'clients.quickAdd', { name: 'Larch Trading Ltd', type: 'company' })
    expect(await p.refused('partner', 'clients.update', { id: b.id, values: { companyNumber: '01234567' } })).toMatchObject({
      code: 'conflict',
      message: 'A client with this company number already exists: Larch Ltd (CL0001).'
    })
  })

  it('notes when the relationship ended, and clears it when the client comes back', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Maple Ltd', type: 'company' })
    expect((await p.ok('partner', 'clients.update', { id, values: { status: 'former_client' } })).client).toMatchObject({ relationshipEndedOn: '2026-10-20', noLonger: 'Former client' })
    expect((await p.ok('partner', 'clients.update', { id, values: { status: 'active' } })).client).toMatchObject({ relationshipEndedOn: null, noLonger: null })
    expect((await p.ok('partner', 'clients.update', { id, values: { status: 'ceased', relationshipEndedOn: '2026-03-31' } })).client.relationshipEndedOn).toBe('2026-03-31')
  })
})

describe('references', () => {
  it('saves a reference that passes in its tidy form, and keeps one that fails as entered with a data issue', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Nettle Ltd', type: 'company' })
    const good = await p.ok('partner', 'clients.update', { id, values: { utr: '12345 67802', vatNumber: '999 9999 73', payeRef: '123/ab45678', companyNumber: 'sc 123456' } })
    expect(good.client).toMatchObject({ utr: '1234567802', vatNumber: 'GB999999973', payeRef: '123/AB45678', companyNumber: 'SC123456', referenceNotes: {} })
    expect(good.notes).toEqual([])
    expect(p.issues(id)).toEqual([])

    const bad = await p.ok('partner', 'clients.update', { id, values: { utr: '22345 67802', accountsOfficeRef: '123PA001' } })
    expect(bad.client.utr).toBe('22345 67802')
    expect(bad.client.referenceNotes.utr).toEqual({ verdict: 'invalid', note: expect.stringMatching(/UTR check/) })
    expect(bad.notes).toEqual([
      'The UTR doesn’t pass its check, so it was saved as entered and flagged under Issues.',
      'The Accounts Office reference doesn’t pass its check, so it was saved as entered and flagged under Issues.'
    ])
    expect(p.issues(id)).toEqual([
      expect.objectContaining({ dedupe_key: `reference:client:${id}:utr`, status: 'open', title: 'The UTR doesn’t pass its check', field: 'utr' }),
      expect.objectContaining({ dedupe_key: `reference:client:${id}:accounts_office_ref`, status: 'open', field: 'accounts_office_ref' })
    ])
    // The issue never repeats the number itself.
    expect(JSON.stringify(p.issues(id))).not.toContain('22345')

    // Saving the same wrong value again changes nothing; correcting or clearing it resolves the issue.
    await p.ok('partner', 'clients.update', { id, values: { utr: '22345 67802' } })
    expect(p.issues(id).filter((i) => i.status === 'open')).toHaveLength(2)
    await p.ok('partner', 'clients.update', { id, values: { utr: '1234567802', accountsOfficeRef: null } })
    expect(p.issues(id).map((i) => i.status)).toEqual(['resolved', 'resolved'])
    // A wrong one again reopens it.
    await p.ok('partner', 'clients.update', { id, values: { utr: '2234567802' } })
    expect(p.issues(id)[0].status).toBe('open')
  })

  it('keeps an unusual-looking reference with a note but no issue', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Oak Ltd', type: 'company' })
    const r = await p.ok('partner', 'clients.update', { id, values: { companyNumber: 'QQ123456' } })
    expect(r.client.referenceNotes.companyNumber).toMatchObject({ verdict: 'unusual' })
    expect(r.notes[0]).toMatch(/^The company number looks unusual/)
    expect(p.issues(id)).toEqual([])
  })

  it('seals the NI number and authentication code, shows them only when asked, and records each look', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Jo Pine', type: 'individual', assignedToId: 3 })
    const saved = await p.ok('staff', 'clients.update', { id, values: { nino: 'ab 12 34 56 c' } })
    expect(saved.client.nino).toEqual({ set: true })
    expect(JSON.stringify(saved)).not.toContain('AB123456C')
    const stored = p.db.prepare('SELECT nino_enc FROM clients WHERE id = ?').get(id) as { nino_enc: string }
    expect(stored.nino_enc).toMatch(/^v1:/)
    // The audit log has a fingerprint, never the number.
    expect(JSON.stringify(p.audit('clients.update'))).not.toMatch(/AB123456C|AB 12 34 56 C/)
    expect(p.audit('clients.update')[0].after).toMatchObject({ nino_enc: expect.stringMatching(/^\[sealed [0-9a-f]{8}\]$/) })

    const manager = p.as('manager')
    await manager.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await manager.ok('clients.reveal', { kind: 'client', id, field: 'nino' })).toEqual({ value: 'AB123456C', display: 'AB 12 34 56 C' })
    expect(await p.ok('staff', 'clients.reveal', { kind: 'client', id, field: 'chAuthCode' })).toEqual({ value: null, display: null })
    expect(p.audit('clients.reveal')).toEqual([expect.objectContaining({ actor_name: 'Morgan Manager', summary: 'Looked at the National Insurance number of Jo Pine', client_id: id })])
    expect(JSON.stringify(p.audit('clients.reveal'))).not.toContain('AB123456C')

    // The same number sent again is no change; a wrong one is sealed and flagged without the number in the issue.
    await p.ok('staff', 'clients.update', { id, values: { nino: 'AB123456C' } })
    expect(p.audit('clients.update')).toHaveLength(1)
    await p.ok('staff', 'clients.update', { id, values: { nino: 'QQ123456A' } })
    expect(p.issues(id)).toEqual([expect.objectContaining({ field: 'nino_enc', title: 'The National Insurance number doesn’t pass its check', status: 'open' })])
    expect(JSON.stringify(p.issues(id))).not.toContain('QQ123456A')
    expect((await p.ok('staff', 'clients.get', { id })).referenceNotes.nino).toMatchObject({ verdict: 'invalid' })
    await p.ok('staff', 'clients.update', { id, values: { nino: null } })
    expect(p.issues(id)[0].status).toBe('resolved')
    expect((await p.ok('staff', 'clients.get', { id })).nino).toEqual({ set: false })
  })

  it('shows an NI number only to a manager or a partner who has just entered their password again (OD-7)', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Jo Pine', type: 'individual', assignedToId: 3 })
    await p.ok('staff', 'clients.update', { id, values: { nino: 'AB123456C' } })
    const reveal = { kind: 'client', id, field: 'nino' } as const

    // The member of staff looking after the client is refused for their role, whatever their password.
    const staffWindow = p.as('staff')
    await staffWindow.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await staffWindow.call('clients.reveal', reveal)).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a manager or a partner can see an NI number.' } })

    // A manager and a partner are asked for their password first, and nothing is recorded until they give it.
    for (const role of ['manager', 'partner'] as const) {
      expect(await p.refused(role, 'clients.reveal', reveal)).toEqual({
        code: 'forbidden',
        field: REAUTH_REQUIRED_FIELD,
        message: 'For your security, enter your password again to show the NI number.'
      })
    }
    expect(p.audit('clients.reveal')).toEqual([])

    const partnerWindow = p.as('partner')
    await partnerWindow.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await partnerWindow.ok('clients.reveal', reveal)).toEqual({ value: 'AB123456C', display: 'AB 12 34 56 C' })
    expect(p.audit('clients.reveal')).toEqual([expect.objectContaining({ actor_name: 'Pat Partner', summary: 'Looked at the National Insurance number of Jo Pine', client_id: id })])
  })

  it('lets nobody look at another member of staff’s client’s sealed values', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Quince', type: 'individual' })
    await p.ok('partner', 'clients.update', { id, values: { nino: 'AB123456C' } })
    expect(await p.refused('staff', 'clients.reveal', { kind: 'client', id, field: 'nino' })).toMatchObject({ code: 'forbidden' })
    expect(p.audit('clients.reveal')).toEqual([])
  })
})

describe('assigning and changing status in bulk', () => {
  it('assigns for managers and partners only, all or nothing, one audit entry per client', async () => {
    const p = practice()
    const ids = []
    for (const name of ['Rowan Ltd', 'Sorrel Ltd', 'Tansy Ltd']) ids.push((await p.ok('partner', 'clients.quickAdd', { name, type: 'company' })).id)
    const events: ClientChange[] = []
    registerClientChangeListener({ id: 'test.listen', onChange: (_db, change) => void events.push(change) })
    expect(await p.refused('staff', 'clients.assign', { ids, userId: 3 })).toMatchObject({ code: 'forbidden', message: 'Only a manager or a partner can assign clients.' })
    expect(await p.ok('manager', 'clients.assign', { ids: [...ids, ids[0]], userId: 3 })).toEqual({ changed: 3, unchanged: 0 })
    expect(await p.ok('manager', 'clients.assign', { ids, userId: 3 })).toEqual({ changed: 0, unchanged: 3 })
    expect(await p.refused('manager', 'clients.assign', { ids: [ids[0], 9999], userId: null })).toMatchObject({ code: 'not_found' })
    expect((await p.ok('staff', 'clients.list', {})).total).toBe(3)
    expect(p.audit('clients.assign').map((e) => e.summary)).toEqual(['Gave Rowan Ltd to Sam Staff', 'Gave Sorrel Ltd to Sam Staff', 'Gave Tansy Ltd to Sam Staff'])
    expect(events.filter((e) => e.kind === 'assigned')).toHaveLength(3)
    p.db.prepare('UPDATE users SET active = 0 WHERE id = 2').run()
    expect(await p.refused('partner', 'clients.assign', { ids, userId: 2 })).toMatchObject({ message: expect.stringMatching(/access is turned off/) })
  })

  it('changes status for staff on their own clients only', async () => {
    const p = practice()
    const mine = await p.ok('staff', 'clients.quickAdd', { name: 'Umber Ltd', type: 'company' })
    const theirs = await p.ok('partner', 'clients.quickAdd', { name: 'Vetch Ltd', type: 'company' })
    expect(await p.refused('staff', 'clients.setStatus', { ids: [mine.id, theirs.id], status: 'dormant' })).toMatchObject({ code: 'forbidden' })
    expect(await p.ok('staff', 'clients.setStatus', { ids: [mine.id], status: 'former_client' })).toEqual({ changed: 1, unchanged: 0 })
    expect(await p.ok('staff', 'clients.get', { id: mine.id })).toMatchObject({ status: 'former_client', relationshipEndedOn: '2026-10-20' })
    expect(p.audit('clients.setStatus')[0].summary).toBe('Changed the status from Active to Former client')
  })

  it('keeps a person who looks after clients from being removed', async () => {
    const p = practice()
    await p.ok('partner', 'clients.quickAdd', { name: 'Willow Ltd', type: 'company', assignedToId: 3 })
    const check = await p.ok('partner', 'people.removalCheck', { id: 3 })
    expect(check).toMatchObject({ canRemove: false })
    expect(JSON.stringify(check)).toContain('1 client they look after')
  })
})

describe('the stop dates', () => {
  const refusal = (field: string): object => ({ code: 'invalid', field, message: STOP_DATES_REFUSAL })

  it('are refused by clients.update for every role, the rest of the change with them', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Alder Stop Ltd', type: 'company', assignedToId: staff.id })
    for (const role of ['staff', 'manager', 'partner'] as const) {
      for (const field of ['ceasedOn', 'tradingCeasedOn'] as const) {
        expect(await p.refused(role, 'clients.update', { id, values: { notes: 'Closing down', [field]: '2026-10-01' } as never })).toMatchObject(refusal(field))
        expect(await p.refused(role, 'clients.update', { id, values: { [field]: null } as never })).toMatchObject(refusal(field))
      }
      // The columns' own names are no way round it.
      for (const column of ['ceased_on', 'trading_ceased_on']) {
        expect(await p.refused(role, 'clients.update', { id, values: { [column]: '2026-10-01' } as never })).toMatchObject(refusal(column))
      }
    }
    expect(await p.ok('partner', 'clients.get', { id })).toMatchObject({ ceasedOn: null, tradingCeasedOn: null, notes: null })
    expect(p.audit('clients.update')).toEqual([])
  })

  it('are set and cleared by setStopDates, for managers and partners, audited and announced', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Birch Stop Ltd', type: 'company', assignedToId: staff.id })
    const events: ClientChange[] = []
    registerClientChangeListener({ id: 'test.listen', onChange: (_db, change) => void events.push(change) })

    expect(() => setStopDates(p.db, staff, { clientId: id, ceasedOn: '2026-10-01' }, NOW)).toThrow(
      expect.objectContaining({ code: 'forbidden', message: 'Only a manager or a partner can stop a client’s deadlines.' })
    )
    expect(() => setStopDates(p.db, manager, { clientId: 9999, ceasedOn: '2026-10-01' }, NOW)).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(events).toEqual([])

    const set = setStopDates(p.db, manager, { clientId: id, ceasedOn: '2026-12-31', tradingCeasedOn: '2026-09-30' }, NOW)
    expect(set).toEqual({
      before: { ceasedOn: null, tradingCeasedOn: null },
      after: { ceasedOn: '2026-12-31', tradingCeasedOn: '2026-09-30' },
      changed: ['ceasedOn', 'tradingCeasedOn']
    })
    expect(await p.ok('partner', 'clients.get', { id })).toMatchObject({ ceasedOn: '2026-12-31', tradingCeasedOn: '2026-09-30' })
    expect(events).toEqual([{ kind: 'updated', clientId: id, fields: ['ceasedOn', 'tradingCeasedOn'] }])
    const [entry] = p.audit('clients.setStopDates')
    expect(entry).toMatchObject({ client_id: id, actor_name: 'Morgan Manager', summary: 'Set the date the business ceased to 31 December 2026 and set the date trading stopped to 30 September 2026' })
    expect(entry.before).toMatchObject({ ceased_on: null, trading_ceased_on: null })
    expect(entry.after).toMatchObject({ ceased_on: '2026-12-31', trading_ceased_on: '2026-09-30' })

    // Nothing changed: no entry, no announcement.
    expect(setStopDates(p.db, partner, { clientId: id, ceasedOn: '2026-12-31' }, NOW).changed).toEqual([])
    expect(p.audit('clients.setStopDates')).toHaveLength(1)
    expect(events).toHaveLength(1)

    // A date left out is kept; null clears it (the undo).
    const cleared = setStopDates(p.db, partner, { clientId: id, tradingCeasedOn: null }, NOW)
    expect(cleared).toEqual({ before: { ceasedOn: '2026-12-31', tradingCeasedOn: '2026-09-30' }, after: { ceasedOn: '2026-12-31', tradingCeasedOn: null }, changed: ['tradingCeasedOn'] })
    expect(p.audit('clients.setStopDates')[1].summary).toBe('Cleared the date trading stopped')
    expect(events[1]).toEqual({ kind: 'updated', clientId: id, fields: ['tradingCeasedOn'] })
  })

  it('refuses a ceased date before incorporation or more than 366 days ahead, and trading stopping after the business ceased', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Cedar Stop Ltd', type: 'company' })
    await p.ok('partner', 'clients.update', { id, values: { incorporationDate: '2020-05-01' } })
    const tryIt = (values: { ceasedOn?: string | null; tradingCeasedOn?: string | null }): unknown => {
      try {
        setStopDates(p.db, partner, { clientId: id, ...values } as never, NOW)
        return 'allowed'
      } catch (err) {
        return { ...(err as object), message: (err as Error).message }
      }
    }

    expect(tryIt({ ceasedOn: '2020-04-30' })).toMatchObject({
      code: 'invalid',
      field: 'ceasedOn',
      message: 'The date the business ceased can’t be before the company was incorporated (1 May 2020).'
    })
    expect(tryIt({ ceasedOn: '2027-10-22' })).toMatchObject({
      code: 'invalid',
      field: 'ceasedOn',
      message: 'The date the business ceased can be at most 366 days ahead, up to 21 October 2027.'
    })
    expect(tryIt({ tradingCeasedOn: '2020-01-01' })).toMatchObject({ code: 'invalid', field: 'tradingCeasedOn' })
    expect(tryIt({ ceasedOn: 'next spring' })).toMatchObject({ code: 'invalid', field: 'ceasedOn' })
    expect(tryIt({ ceasedOn: '2026-06-30', tradingCeasedOn: '2026-07-31' })).toMatchObject({
      code: 'invalid',
      field: 'tradingCeasedOn',
      message: 'Trading can’t stop after the business ceased. Check the two dates.'
    })
    // Nothing was written by the refusals.
    expect(await p.ok('partner', 'clients.get', { id })).toMatchObject({ ceasedOn: null, tradingCeasedOn: null })
    expect(p.audit('clients.setStopDates')).toEqual([])

    // The edges are allowed: the day of incorporation, and 366 days ahead (a DS01 already filed).
    expect(tryIt({ ceasedOn: '2020-05-01' })).toBe('allowed')
    expect(tryIt({ ceasedOn: '2027-10-21' })).toBe('allowed')
    // Moving the ceased date before a trading date already held is refused too.
    expect(tryIt({ tradingCeasedOn: '2027-06-30' })).toBe('allowed')
    expect(tryIt({ ceasedOn: '2027-03-31' })).toMatchObject({ code: 'invalid', field: 'ceasedOn', message: 'Trading can’t stop after the business ceased. Check the two dates.' })
    expect(await p.ok('partner', 'clients.get', { id })).toMatchObject({ ceasedOn: '2027-10-21', tradingCeasedOn: '2027-06-30' })
  })
})

describe('deleting a client', () => {
  it('is for managers and partners, refused while records the practice must keep exist, offering Former client', async () => {
    const p = practice()
    const { id } = await p.ok('partner', 'clients.quickAdd', { name: 'Yarrow Ltd', type: 'company', assignedToId: 3 })
    expect(await p.ok('staff', 'clients.deleteCheck', { id })).toEqual({ canDelete: false, blockers: [], reason: 'Only a manager or a partner can delete a client.', suggestFormer: true })
    expect(await p.refused('staff', 'clients.delete', { id })).toMatchObject({ code: 'forbidden' })

    registerClientDeleteCheck({ id: 'work.invoices', count: () => 3, describe: (n) => `${n} invoices` })
    expect(await p.ok('manager', 'clients.deleteCheck', { id })).toEqual({
      canDelete: false,
      blockers: [{ label: '3 invoices', count: 3 }],
      reason: 'Yarrow Ltd has records the practice must keep (3 invoices), so the client can’t be deleted.',
      suggestFormer: true
    })
    expect(await p.refused('manager', 'clients.delete', { id })).toMatchObject({ code: 'conflict', message: expect.stringMatching(/Mark them as a former client instead/) })
    clearClientDeleteChecks()

    // A table that points at clients without going with them stops it too, named from the schema.
    p.db.exec('CREATE TABLE hmrc_submissions (id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id))')
    p.db.prepare('INSERT INTO hmrc_submissions (client_id) VALUES (?)').run(id)
    expect((await p.ok('manager', 'clients.deleteCheck', { id })).blockers).toEqual([{ label: '1 hmrc submission record', count: 1 }])
    p.db.exec('DELETE FROM hmrc_submissions')

    await p.ok('partner', 'clients.saveContact', { clientId: id, values: { name: 'Ann Yarrow', role: 'director' } })
    await p.ok('partner', 'clients.saveService', { clientId: id, values: { service: 'accounts', frequency: 'annual', feePence: 120_000 } })
    await p.ok('partner', 'clients.update', { id, values: { utr: '2234567802' } })
    const events: ClientChange[] = []
    registerClientChangeListener({ id: 'test.listen', onChange: (_db, change) => void events.push(change) })
    await p.ok('manager', 'clients.delete', { id })
    expect(events).toContainEqual({ kind: 'deleting', clientId: id })
    expect(p.db.prepare('SELECT count(*) AS n FROM client_contacts').get()).toEqual({ n: 0 })
    const [entry] = p.audit('clients.delete')
    expect(entry.summary).toBe('Deleted Yarrow Ltd (CL0001)')
    expect(entry.before).toMatchObject({ name: 'Yarrow Ltd', code: 'CL0001' })
    expect(entry.after).toEqual({ records_removed: { client_contacts: 1, client_services: 1, data_issues: 1 } })
  })
})
