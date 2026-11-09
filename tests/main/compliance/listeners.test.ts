/**
 * The compliance listener on client changes (listeners.ts): a change to a
 * field deadlines come from works them out again straight away, the VAT
 * number and the NI number among them (C10.6b), and a change to any other
 * field does not (P8.56b). regenerateDeadlines is wrapped so each call is
 * counted while it still does its real work.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { regenerateDeadlines } from '@main/records/compliance/deadlines'
import { DEADLINE_FIELDS } from '@main/records/compliance/listeners'
import type * as Deadlines from '@main/records/compliance/deadlines'
import { practice, staff, type Practice } from './helpers'

vi.mock('@main/records/compliance/deadlines', async (importOriginal) => {
  const actual = await importOriginal<typeof Deadlines>()
  return { ...actual, regenerateDeadlines: vi.fn(actual.regenerateDeadlines) }
})

const regenerations = vi.mocked(regenerateDeadlines)

describe('compliance listener: which client changes rework deadlines', () => {
  let p: Practice
  let alder: number

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, companyNumber: '01234567', vatStagger: '1' }, ['vat'])
    regenerations.mockClear()
  })

  afterEach(() => {
    p.db.close()
  })

  it('counts the VAT number and the NI number among the fields deadlines come from', () => {
    expect(DEADLINE_FIELDS.has('vatNumber')).toBe(true)
    expect(DEADLINE_FIELDS.has('nino')).toBe(true)
  })

  it('reworks the deadlines once when the VAT number changes', async () => {
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: 'GB999999973' } })
    expect(regenerations).toHaveBeenCalledTimes(1)
    expect(regenerations.mock.calls[0][1]).toBe(alder)
  })

  it('reworks the deadlines once when the NI number changes', async () => {
    await p.ok('partner', 'clients.update', { id: alder, values: { nino: 'AB123456C' } })
    expect(regenerations).toHaveBeenCalledTimes(1)
    expect(regenerations.mock.calls[0][1]).toBe(alder)
  })

  it('reworks the deadlines once when the VAT number is corrected', async () => {
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: 'GB999999973' } })
    regenerations.mockClear()
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: 'GB111111112' } })
    expect(regenerations).toHaveBeenCalledTimes(1)
  })

  it('leaves the deadlines alone when an unrelated field changes', async () => {
    await p.ok('partner', 'clients.update', { id: alder, values: { phone: '01632 960123' } })
    expect(regenerations).not.toHaveBeenCalled()
  })

  it('leaves the deadlines alone when the VAT number is sent again unchanged', async () => {
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: 'GB999999973' } })
    regenerations.mockClear()
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: 'GB999999973' } })
    expect(regenerations).not.toHaveBeenCalled()
  })
})
