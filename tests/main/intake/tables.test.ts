/**
 * The intake domain's first tables as migration 1401_enquiries makes them
 * (docs/05_Schema.md §6.7.9 and §6.7.10): the domain's range, the two STRICT
 * tables with their instant triggers, and what a single row can and cannot
 * hold. People, businesses and clients here are made up.
 */
import { describe, expect, it } from 'vitest'
import { openMemoryDatabase } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS, MIGRATION_GROUPS } from '@main/db/migrations'
import { ENQUIRIES_INSTANTS, ENQUIRY_ENTRIES_INSTANTS } from '@main/db/migrations/1400_intake/1401_enquiries'
import { ENQUIRY_ENTRY_KINDS, ENQUIRY_SOURCES, ENQUIRY_STATUSES, LOST_REASONS } from '@shared/domain/intake'

type Db = ReturnType<typeof openMemoryDatabase>
type Row = Record<string, unknown>

const GOOD = '2026-12-30T10:15:30.250Z'
const BAD_INSTANTS = ['2026-12-30', '2026-12-30T10:15:30Z', '2026-13-01T00:00:00.000Z', 'this morning']
const NOT_AN_INSTANT = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/
const REFUSED = /CHECK constraint failed/

function insert(db: Db, table: string, row: Row): number {
  const columns = Object.keys(row)
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  return Number(db.prepare(sql).run(...columns.map((c) => row[c])).lastInsertRowid)
}

/** A migrated database with two people, a client, and ways to add an enquiry and an entry. */
function setUp() {
  const db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  db.prepare("INSERT INTO users (id, username, name, role) VALUES (1, 'pat.partner', 'Pat Partner', 'partner'), (2, 'sam.staff', 'Sam Staff', 'staff')").run()
  const client = insert(db, 'clients', { code: 'CL0041', name: 'Alder Joinery Ltd', type: 'company', status: 'onboarding' })
  const enquiry = (row: Row = {}): number => insert(db, 'enquiries', { name: 'Harbour Test Ltd', ...row })
  const entry = (row: Row): number => insert(db, 'enquiry_entries', { kind: 'note', happened_at: GOOD, ...row })
  const get = (table: string, id: number): Row => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row
  const count = (table: string): number => Number(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get())
  return { db, client, enquiry, entry, get, count }
}

const LOST: Row = { status: 'lost', lost_reason: 'price', lost_on: '2026-12-30', erase_on: '2027-03-30' }

describe('the intake domain’s migrations', () => {
  it('have the range 1400 to 1499, apart from every other domain’s, and start with 1401_enquiries', () => {
    const group = MIGRATION_GROUPS.find((g) => g.domain === 'intake')
    expect(group).toMatchObject({ from: 1400, to: 1499 })
    expect(group?.migrations[0]?.id).toBe('1401_enquiries')
    for (const other of MIGRATION_GROUPS) if (other.domain !== 'intake') expect(other.to < 1400 || other.from > 1499, other.domain).toBe(true)
  })

  it('make two STRICT tables in 1401_enquiries and change nothing that was there', () => {
    const shape = (upTo: string): Map<string, string> => {
      const db = openMemoryDatabase()
      migrate(db, MIGRATIONS.filter((m) => m.id < upTo))
      const all = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string; sql: string }>
      return new Map(all.map((t) => [t.name, t.sql]))
    }
    const was = shape('1400')
    const is = shape('1402')
    expect([...is.keys()].filter((name) => !was.has(name)).sort()).toEqual(['enquiries', 'enquiry_entries'])
    for (const [name, sql] of was) expect(is.get(name), name).toBe(sql)
    for (const name of ['enquiries', 'enquiry_entries']) expect(is.get(name)).toMatch(/\) STRICT$/)
  })

  it.each([
    ['enquiries', ENQUIRIES_INSTANTS],
    ['enquiry_entries', ENQUIRY_ENTRIES_INSTANTS]
  ] as const)('give %s its own pair of instant triggers, over every time it holds', (table, instants) => {
    const { db } = setUp()
    const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
    expect([...instants].sort()).toEqual(columns.filter((c) => c.endsWith('_at')).sort())
    const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name").pluck().all(table)
    expect(triggers).toEqual([`${table}_instant_insert`, `${table}_instant_update`])
  })
})

describe('an enquiry’s record', () => {
  it('needs a name and nothing else, and starts new', () => {
    const { enquiry, get } = setUp()
    expect(get('enquiries', enquiry())).toMatchObject({
      name: 'Harbour Test Ltd', type: null, status: 'new', source: 'other', owner_id: null, folder_id: null, client_id: null, lost_on: null, erase_on: null, won_at: null
    })
    for (const name of ['', '   ']) expect(() => enquiry({ name })).toThrow(REFUSED)
  })

  it('takes each source the shared list names and each client type, and no other', () => {
    const { enquiry } = setUp()
    for (const source of ENQUIRY_SOURCES) enquiry({ source })
    for (const type of ['company', 'llp', 'partnership', 'sole_trader', 'individual', 'trust', 'charity']) enquiry({ type })
    expect(() => enquiry({ source: 'fax' })).toThrow(REFUSED)
    expect(() => enquiry({ type: 'unknown' })).toThrow(REFUSED)
  })

  it('takes each status the shared list names, with what that status needs, and no other', () => {
    const { enquiry, client } = setUp()
    for (const status of ENQUIRY_STATUSES) enquiry(status === 'lost' ? LOST : status === 'won' ? { status, client_id: client, won_at: GOOD } : { status })
    expect(() => enquiry({ status: 'prospect' })).toThrow(REFUSED)
  })

  it('has its reason, the day it was lost and the day it is erased exactly while it is lost', () => {
    const { enquiry } = setUp()
    for (const lost_reason of LOST_REASONS) enquiry({ ...LOST, lost_reason })
    for (const part of ['lost_reason', 'lost_on', 'erase_on']) {
      expect(() => enquiry({ ...LOST, [part]: null }), `lost without ${part}`).toThrow(REFUSED)
      expect(() => enquiry({ [part]: LOST[part] }), `${part} while new`).toThrow(REFUSED)
    }
    enquiry({ ...LOST, lost_note: 'Went with a friend’s firm' })
    expect(() => enquiry({ lost_note: 'Maybe' })).toThrow(REFUSED)
    expect(() => enquiry({ ...LOST, lost_reason: 'too_far' })).toThrow(REFUSED)
  })

  it('is erased no earlier than it was lost, on real days', () => {
    const { enquiry } = setUp()
    enquiry({ ...LOST, erase_on: LOST.lost_on })
    expect(() => enquiry({ ...LOST, erase_on: '2026-12-29' })).toThrow(REFUSED)
    expect(() => enquiry({ ...LOST, erase_on: '2027-02-30' })).toThrow(REFUSED)
    expect(() => enquiry({ ...LOST, lost_on: '30/12/2026' })).toThrow(REFUSED)
  })

  it('names its client, and when it became one, exactly while it is won; one enquiry for a client', () => {
    const { enquiry, client } = setUp()
    expect(() => enquiry({ status: 'won' })).toThrow(REFUSED)
    expect(() => enquiry({ status: 'won', client_id: client })).toThrow(REFUSED)
    expect(() => enquiry({ client_id: client })).toThrow(REFUSED)
    expect(() => enquiry({ won_at: GOOD })).toThrow(REFUSED)
    enquiry({ status: 'won', client_id: client, won_at: GOOD })
    expect(() => enquiry({ status: 'won', client_id: client, won_at: GOOD })).toThrow(/UNIQUE constraint failed/)
  })

  it('has a folder no other enquiry has, and outlives its folder’s record', () => {
    const { db, enquiry, get } = setUp()
    const folder = insert(db, 'file_folders', { kind: 'enquiry', folder_name: 'Harbour Test Ltd' })
    const id = enquiry({ folder_id: folder })
    expect(() => enquiry({ name: 'Harbour Test Two', folder_id: folder })).toThrow(/UNIQUE constraint failed/)
    db.prepare('DELETE FROM file_folders WHERE id = ?').run(folder)
    expect(get('enquiries', id).folder_id).toBeNull()
  })

  it('keeps the person who owns it, and goes with the client it became', () => {
    const { db, enquiry, client, count } = setUp()
    const owned = enquiry({ owner_id: 2 })
    expect(() => db.prepare('DELETE FROM users WHERE id = 2').run()).toThrow(/FOREIGN KEY constraint failed/)
    db.prepare('UPDATE enquiries SET owner_id = NULL, created_by = 2 WHERE id = ?').run(owned)
    db.prepare('DELETE FROM users WHERE id = 2').run()
    enquiry({ status: 'won', client_id: client, won_at: GOOD })
    db.prepare('DELETE FROM clients WHERE id = ?').run(client)
    expect(count('enquiries')).toBe(1)
  })

  it('refuses a time that is not an instant', () => {
    const { db, enquiry, client } = setUp()
    const id = enquiry({ status: 'won', client_id: client, won_at: GOOD })
    for (const bad of BAD_INSTANTS) for (const column of ENQUIRIES_INSTANTS) expect(() => db.prepare(`UPDATE enquiries SET ${column} = ? WHERE id = ?`).run(bad, id), `${column} ${bad}`).toThrow(NOT_AN_INSTANT)
  })
})

describe('an entry on an enquiry’s timeline', () => {
  /** What each kind needs besides its time. */
  const NEEDS: Record<(typeof ENQUIRY_ENTRY_KINDS)[number], Row> = {
    email: { direction: 'incoming' },
    whatsapp: { direction: 'outgoing' },
    call: { direction: 'incoming' },
    meeting: {},
    note: {},
    step: { moved_to: 'contacted' }
  }

  it('is of each kind the shared list names, with what that kind needs, and of no other', () => {
    const { enquiry, entry } = setUp()
    const enquiry_id = enquiry()
    for (const kind of ENQUIRY_ENTRY_KINDS) entry({ enquiry_id, kind, ...NEEDS[kind] })
    expect(() => entry({ enquiry_id, kind: 'letter' })).toThrow(REFUSED)
    expect(() => entry({ enquiry_id: 999 })).toThrow(/FOREIGN KEY constraint failed/)
  })

  it('has a direction exactly when it is a message or a call', () => {
    const { enquiry, entry } = setUp()
    const enquiry_id = enquiry()
    for (const kind of ['email', 'whatsapp', 'call']) expect(() => entry({ enquiry_id, kind }), kind).toThrow(REFUSED)
    for (const kind of ['meeting', 'note']) expect(() => entry({ enquiry_id, kind, direction: 'incoming' }), kind).toThrow(REFUSED)
    expect(() => entry({ enquiry_id, kind: 'email', direction: 'sideways' })).toThrow(REFUSED)
  })

  it('names a status exactly when it is a step', () => {
    const { enquiry, entry } = setUp()
    const enquiry_id = enquiry()
    for (const moved_to of ENQUIRY_STATUSES) entry({ enquiry_id, kind: 'step', moved_to })
    expect(() => entry({ enquiry_id, kind: 'step' })).toThrow(REFUSED)
    expect(() => entry({ enquiry_id, kind: 'note', moved_to: 'contacted' })).toThrow(REFUSED)
    expect(() => entry({ enquiry_id, kind: 'step', moved_to: 'asleep' })).toThrow(REFUSED)
  })

  it('has a length only when it is a call or a meeting, and never less than none', () => {
    const { enquiry, entry } = setUp()
    const enquiry_id = enquiry()
    entry({ enquiry_id, kind: 'call', direction: 'outgoing', duration_minutes: 0 })
    entry({ enquiry_id, kind: 'meeting', duration_minutes: 45 })
    expect(() => entry({ enquiry_id, kind: 'meeting', duration_minutes: -1 })).toThrow(REFUSED)
    expect(() => entry({ enquiry_id, kind: 'note', duration_minutes: 5 })).toThrow(REFUSED)
  })

  it('goes with its enquiry, and keeps the person who wrote it', () => {
    const { db, enquiry, entry, count } = setUp()
    const enquiry_id = enquiry()
    entry({ enquiry_id, author_id: 2 })
    expect(() => db.prepare('DELETE FROM users WHERE id = 2').run()).toThrow(/FOREIGN KEY constraint failed/)
    db.prepare('DELETE FROM enquiries WHERE id = ?').run(enquiry_id)
    expect(count('enquiry_entries')).toBe(0)
    db.prepare('DELETE FROM users WHERE id = 2').run()
  })

  it('refuses a time that is not an instant', () => {
    const { enquiry, entry } = setUp()
    const enquiry_id = enquiry()
    for (const bad of BAD_INSTANTS) expect(() => entry({ enquiry_id, happened_at: bad }), bad).toThrow(NOT_AN_INSTANT)
  })
})
