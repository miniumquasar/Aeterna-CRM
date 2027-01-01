/**
 * The letters' tables as migration 1403_letters makes them (docs/05_Schema.md
 * §6.7.24 and §6.7.25): what one letter can and cannot hold. Everyone is made
 * up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { LETTERS_INSTANTS } from '@main/db/migrations/1400_intake/1403_letters'
import { createTestDb } from '../../../helpers/db'

const REFUSED = /CHECK constraint failed/
const AT = '2026-12-30T10:15:30.250Z'
const MADE = { state: 'ready', made_at: AT }
const SENT = { state: 'sent', made_at: AT, sent_on: '2026-12-30' }

let db: Db
let client = 0
let enquiry = 0
beforeEach(() => {
  db = createTestDb().db
  client = Number(db.prepare("INSERT INTO clients (code, name, type, status) VALUES ('CL0041', 'Alder Joinery Ltd', 'company', 'active')").run().lastInsertRowid)
  enquiry = Number(db.prepare("INSERT INTO enquiries (name) VALUES ('Harbour Test Ltd')").run().lastInsertRowid)
})
afterEach(() => void db.close())

function insert(table: string, row: Record<string, unknown>): number {
  const columns = Object.keys(row)
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid)
}
const letter = (row: Record<string, unknown> = {}): number => insert('letters', { kind: 'proposal', client_id: client, title: 'Hello', body: '', ...row })

describe('a letter’s record', () => {
  it('is for one client or one enquiry, and only a proposal for an enquiry', () => {
    letter()
    letter({ client_id: null, enquiry_id: enquiry })
    expect(() => letter({ enquiry_id: enquiry })).toThrow(REFUSED)
    expect(() => letter({ client_id: null })).toThrow(REFUSED)
    for (const kind of ['engagement', 'clearance']) {
      letter({ kind })
      expect(() => letter({ kind, client_id: null, enquiry_id: enquiry })).toThrow(REFUSED)
    }
    expect(() => letter({ kind: 'memo' })).toThrow(REFUSED)
    expect(() => letter({ title: ' ' })).toThrow(REFUSED)
  })

  it('has been made once it is no draft, sent once it was, and closed on a day', () => {
    letter(MADE)
    letter(SENT)
    for (const state of ['accepted', 'declined']) letter({ ...SENT, state, closed_on: '2027-01-02' })
    letter({ ...MADE, state: 'withdrawn', closed_on: '2027-01-02' })
    letter({ ...SENT, state: 'withdrawn', closed_on: '2027-01-02' })
    expect(() => letter({ made_at: AT })).toThrow(REFUSED)
    expect(() => letter({ state: 'ready' })).toThrow(REFUSED)
    expect(() => letter({ ...MADE, sent_on: '2026-12-30' })).toThrow(REFUSED)
    expect(() => letter({ ...SENT, sent_on: null })).toThrow(REFUSED)
    expect(() => letter({ ...SENT, state: 'accepted' })).toThrow(REFUSED)
    expect(() => letter({ ...SENT, closed_on: '2027-01-02' })).toThrow(REFUSED)
    expect(() => letter({ ...SENT, kind: 'engagement', state: 'declined', closed_on: '2027-01-02' })).toThrow(REFUSED)
  })

  it('goes with its client or its enquiry, and its lines with it', () => {
    const [one, two] = [letter(), letter({ client_id: null, enquiry_id: enquiry })]
    for (const id of [one, two]) insert('letter_lines', { letter_id: id, position: 0, service: 'vat', label: 'VAT', frequency: 'quarterly' })
    expect(() => insert('letter_lines', { letter_id: one, position: 0, service: 'vat', label: 'VAT', frequency: 'quarterly' })).toThrow(/UNIQUE/)
    expect(() => insert('letter_lines', { letter_id: one, position: 1, service: 'vat', label: 'VAT', frequency: 'daily' })).toThrow(REFUSED)
    expect(() => insert('letter_lines', { letter_id: one, position: 1, service: 'vat', label: 'VAT', frequency: 'annual', fee_pence: -1 })).toThrow(REFUSED)
    db.prepare('DELETE FROM clients').run()
    db.prepare('DELETE FROM enquiries').run()
    expect([db.prepare('SELECT count(*) FROM letters').pluck().get(), db.prepare('SELECT count(*) FROM letter_lines').pluck().get()]).toEqual([0, 0])
  })

  it('holds real instants alone', () => {
    const columns = (db.prepare('PRAGMA table_info(letters)').all() as Array<{ name: string }>).map((c) => c.name)
    expect([...LETTERS_INSTANTS].sort()).toEqual(columns.filter((c) => c.endsWith('_at')).sort())
    expect(() => letter({ state: 'ready', made_at: 'this morning' })).toThrow(/must be a real instant/)
  })
})
