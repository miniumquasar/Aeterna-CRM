import { beforeEach, describe, expect, it } from 'vitest'
import { manager, practice, staff, type Practice } from './helpers'

describe('a client’s further references', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
  })

  it('adds a reference checked by its own rule, tidied when it passes, kept with a note and an issue when it fails', async () => {
    const eori = await p.ok('staff', 'references.saveIdentifier', { values: { clientId: alder, kind: 'eori_gb', value: 'gb 123 456 782 000' } })
    expect(eori.identifier).toMatchObject({ kind: 'eori_gb', kindLabel: 'EORI number (GB)', value: 'GB123456782000', status: 'active', note: null, categoryLabel: 'Customs and trade' })
    expect(eori.note).toBeNull()
    const bad = await p.ok('staff', 'references.saveIdentifier', { values: { clientId: alder, kind: 'duty_deferment_account', value: '12345' } })
    expect(bad.identifier.note).toEqual({ verdict: 'invalid', note: 'A duty deferment account number is 7 digits.' })
    expect(bad.note).toBe('The duty deferment account number doesn’t pass its check, so it was saved as entered and flagged under Issues.')
    expect(p.issues()).toEqual([{ dedupe_key: `reference:client_identifier:${bad.identifier.id}:value`, status: 'open', title: 'The duty deferment account number of Alder Bakeries Ltd doesn’t pass its check' }])
    // This domain's own kinds are advisory: unusual, never refused, no issue.
    const ppt = await p.ok('staff', 'references.saveIdentifier', { values: { clientId: alder, kind: 'plastic_packaging_tax', value: 'PPT-12' } })
    expect(ppt.identifier.note?.verdict).toBe('unusual')
    expect(p.issues()).toHaveLength(1)
    // The audit entry names the client and the kind.
    expect(p.audit('references.addIdentifier')[0]).toMatchObject({ actor_name: 'Sam Staff', client_id: alder, summary: 'Added the EORI number (GB) of Alder Bakeries Ltd' })
    // Corrected: the issue resolves itself.
    await p.ok('staff', 'references.saveIdentifier', { id: bad.identifier.id, values: { value: '1234567' } })
    expect(p.issues()[0].status).toBe('resolved')
  })

  it('keeps one of each kind unless the kind repeats, and lets a reference be closed', async () => {
    await p.ok('manager', 'references.saveIdentifier', { values: { clientId: cedar, kind: 'trs_reference', value: 'XTRUST1234567890' } })
    expect((await p.refused('manager', 'references.saveIdentifier', { values: { clientId: cedar, kind: 'trs_reference', value: 'XTRUST0987654321' } })).message).toBe('Cedar Consulting Ltd already has a trust Registration Service reference. Edit that one instead.')
    const a = await p.ok('manager', 'references.saveIdentifier', { values: { clientId: cedar, kind: 'sdlt_utrn', value: 'ABCDE123456', context: '12 High Street, completed 3 Mar 2026', issuedOn: '2026-03-03' } })
    const b = await p.ok('manager', 'references.saveIdentifier', { values: { clientId: cedar, kind: 'sdlt_utrn', value: 'ABCDE654321', context: 'Unit 4, completed 9 Sep 2026' } })
    expect((await p.refused('manager', 'references.saveIdentifier', { values: { clientId: cedar, kind: 'sdlt_utrn', value: 'ABCDE654321' } })).code).toBe('conflict')
    const closed = await p.ok('manager', 'references.saveIdentifier', { id: a.identifier.id, values: { status: 'closed', notes: 'Property sold.' } })
    expect(closed.identifier).toMatchObject({ status: 'closed', notes: 'Property sold.', context: '12 High Street, completed 3 Mar 2026' })
    const sheet = await p.ok('manager', 'references.forClient', { clientId: cedar })
    expect(sheet.identifiers.map((i) => [i.kind, i.status])).toEqual([
      ['sdlt_utrn', 'active'],
      ['trs_reference', 'active'],
      ['sdlt_utrn', 'closed']
    ])
    await p.ok('manager', 'references.removeIdentifier', { id: b.identifier.id })
    expect((await p.ok('manager', 'references.forClient', { clientId: cedar })).identifiers).toHaveLength(2)
    expect((await p.refused('manager', 'references.saveIdentifier', { id: a.identifier.id, values: { issuedOn: '2026-03-03', validTo: '2026-01-01' } })).field).toBe('validTo')
  })

  it('scopes staff to their own clients, and refuses the wrong kind of reference', async () => {
    expect((await p.refused('staff', 'references.saveIdentifier', { values: { clientId: cedar, kind: 'eori_gb', value: 'GB123456782000' } })).code).toBe('forbidden')
    expect((await p.refused('staff', 'references.forClient', { clientId: cedar })).code).toBe('forbidden')
    expect((await p.refused('staff', 'references.saveIdentifier', { values: { clientId: alder, kind: 'ico_registration', value: 'ZA123456' } })).message).toBe('That isn’t a client reference type.')
    expect((await p.refused('staff', 'references.saveIdentifier', { values: { clientId: alder, kind: 'made_up', value: 'X' } })).field).toBe('kind')
    expect((await p.refused('staff', 'references.removeIdentifier', { id: 123 })).code).toBe('not_found')
    const mine = await p.ok('staff', 'references.saveIdentifier', { values: { clientId: alder, kind: 'cis_contractor_reference', value: '123/ab45678' } })
    expect(mine.identifier.value).toBe('123/AB45678')
    expect((await p.refused('staff', 'references.removeIdentifier', { id: mine.identifier.id + 100 })).code).toBe('not_found')
  })
})
