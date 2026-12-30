/**
 * The messages domain's first tables as migration 1501_messages makes them
 * (docs/05_Schema.md §6.7.11 to §6.7.13): the domain's range, the three
 * STRICT tables with their instant triggers, and what a single row can and
 * cannot hold: above all that a dismissed message holds nothing of its sender
 * or its text. Everyone here is made up; the number is one of Ofcom's for
 * drama.
 */
import { describe, expect, it } from 'vitest'
import { openMemoryDatabase } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS, MIGRATION_GROUPS } from '@main/db/migrations'
import { MESSAGE_FILES_INSTANTS, MESSAGE_SENDERS_INSTANTS, MESSAGES_INSTANTS } from '@main/db/migrations/1500_messages/1501_messages'
import { DOCUMENT_CATEGORIES } from '@shared/domain/comms'
import { MESSAGE_CHANNELS, MESSAGE_FILE_STATES, MESSAGE_SOURCES } from '@shared/domain/messages'

type Db = ReturnType<typeof openMemoryDatabase>
type Row = Record<string, unknown>

const GOOD = '2026-12-30T10:15:30.250Z'
const NOT_AN_INSTANT = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/
const REFUSED = /CHECK constraint failed/
const SHA = 'b4'.repeat(32)

function insert(db: Db, table: string, row: Row): number {
  const columns = Object.keys(row)
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  return Number(db.prepare(sql).run(...columns.map((c) => row[c])).lastInsertRowid)
}

const HELD: Row = { channel: 'email', sender_name: 'Ann Lee', sender_address: 'ann.lee@example.com', sender_key: 'ann.lee@example.com', subject: 'Help with a return', body: 'Can you help?', sent_at: GOOD, delete_on: '2027-03-30' }
const DISMISSED: Row = { channel: 'email', state: 'dismissed', outside_id: '<1@example.com>', decided_at: GOOD }

/** A migrated database with a person, a client, an enquiry, and ways to add a message, a file and a sender. */
function setUp() {
  const db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  db.prepare("INSERT INTO users (id, username, name, role) VALUES (1, 'pat.partner', 'Pat Partner', 'partner')").run()
  const client = insert(db, 'clients', { code: 'CL0041', name: 'Alder Joinery Ltd', type: 'company', status: 'active' })
  const enquiry = insert(db, 'enquiries', { name: 'Harbour Test Ltd' })
  const filed: Row = { ...HELD, body: null, state: 'filed', delete_on: null, decided_at: GOOD, client_id: client }
  const message = (row: Row = {}): number => insert(db, 'messages', { ...HELD, ...row })
  const file = (row: Row): number => insert(db, 'message_files', { file_name: 'P60 2026.pdf', size_bytes: 2048, sha256: SHA, ...row })
  const sender = (row: Row = {}): number => insert(db, 'message_senders', { channel: 'email', sender_key: 'ann.lee@example.com', shown_as: 'Ann.Lee@example.com', rule: 'blocked', ...row })
  const get = (table: string, id: number): Row => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row
  const count = (table: string): number => Number(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get())
  return { db, client, enquiry, filed, message, file, sender, get, count }
}

describe('the messages domain’s migrations', () => {
  it('have the range 1500 to 1599, apart from every other domain’s, and start with 1501_messages', () => {
    const group = MIGRATION_GROUPS.find((g) => g.domain === 'messages')
    expect(group).toMatchObject({ from: 1500, to: 1599 })
    expect(group?.migrations[0]?.id).toBe('1501_messages')
    for (const other of MIGRATION_GROUPS) if (other.domain !== 'messages') expect(other.to < 1500 || other.from > 1599, other.domain).toBe(true)
  })

  it('make three STRICT tables in 1501_messages and change nothing that was there', () => {
    const shape = (upTo: string): Map<string, string> => {
      const db = openMemoryDatabase()
      migrate(db, MIGRATIONS.filter((m) => m.id < upTo))
      const all = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string; sql: string }>
      return new Map(all.map((t) => [t.name, t.sql]))
    }
    const was = shape('1500')
    const is = shape('1502')
    const made = [...is.keys()].filter((name) => !was.has(name)).sort()
    expect(made).toEqual(['message_files', 'message_senders', 'messages'])
    for (const [name, sql] of was) expect(is.get(name), name).toBe(sql)
    for (const name of made) expect(is.get(name)).toMatch(/\) STRICT$/)
  })

  it.each([
    ['messages', MESSAGES_INSTANTS],
    ['message_files', MESSAGE_FILES_INSTANTS],
    ['message_senders', MESSAGE_SENDERS_INSTANTS]
  ] as const)('give %s its own pair of instant triggers, over every time it holds', (table, instants) => {
    const { db } = setUp()
    const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
    expect([...instants].sort()).toEqual(columns.filter((c) => c.endsWith('_at')).sort())
    const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name").pluck().all(table)
    expect(triggers).toEqual([`${table}_instant_insert`, `${table}_instant_update`])
  })
})

describe('a held message', () => {
  it('has its sender, its key and the day it is deleted, and no decision', () => {
    const { message, client, enquiry, get } = setUp()
    expect(get('messages', message())).toMatchObject({ state: 'held', direction: 'incoming', source: 'hand', outside_id: null, decided_at: null, client_id: null, enquiry_id: null })
    for (const part of ['sender_address', 'sender_key', 'delete_on']) expect(() => message({ [part]: null }), part).toThrow(REFUSED)
    for (const blank of ['sender_address', 'sender_key']) expect(() => message({ [blank]: '  ' }), blank).toThrow(REFUSED)
    expect(() => message({ decided_at: GOOD })).toThrow(REFUSED)
    expect(() => message({ client_id: client })).toThrow(REFUSED)
    expect(() => message({ enquiry_id: enquiry })).toThrow(REFUSED)
    expect(() => message({ decided_by: 1 })).toThrow(REFUSED)
  })

  it('comes by each channel and in each way the shared lists name, and by no other', () => {
    const { message } = setUp()
    for (const channel of MESSAGE_CHANNELS) message({ channel, sender_address: '07700 900123', sender_key: '447700900123' })
    for (const source of MESSAGE_SOURCES) message({ source })
    expect(() => message({ channel: 'sms' })).toThrow(REFUSED)
    expect(() => message({ source: 'fax' })).toThrow(REFUSED)
    expect(() => message({ direction: 'sideways' })).toThrow(REFUSED)
    expect(() => message({ state: 'read' })).toThrow(REFUSED)
  })

  it('needs no name, subject, text or time', () => {
    const { message } = setUp()
    message({ sender_name: null, subject: null, body: null, sent_at: null })
  })

  it('refuses a day that is not one, and a time that is not an instant', () => {
    const { message } = setUp()
    expect(() => message({ delete_on: '2027-02-30' })).toThrow(REFUSED)
    for (const bad of ['2026-12-30', 'this morning']) expect(() => message({ sent_at: bad }), bad).toThrow(NOT_AN_INSTANT)
  })
})

describe('an outside id', () => {
  it('is held once for its channel, whatever became of the message', () => {
    const { message, db } = setUp()
    message({ outside_id: '<1@example.com>' })
    expect(() => message({ outside_id: '<1@example.com>' })).toThrow(/UNIQUE constraint failed/)
    expect(() => insert(db, 'messages', DISMISSED)).toThrow(/UNIQUE constraint failed/)
    message({ channel: 'whatsapp', outside_id: '<1@example.com>' })
    message({ outside_id: null })
    message({ outside_id: null })
    expect(() => message({ outside_id: ' ' })).toThrow(REFUSED)
  })
})

describe('a message once it is decided', () => {
  it('names a client or an enquiry when it is filed, and leaves its text to the entry that has it', () => {
    const { db, filed, enquiry } = setUp()
    insert(db, 'messages', filed)
    insert(db, 'messages', { ...filed, client_id: null, enquiry_id: enquiry })
    expect(() => insert(db, 'messages', { ...filed, client_id: null })).toThrow(REFUSED)
    expect(() => insert(db, 'messages', { ...filed, body: 'Can you help?' })).toThrow(REFUSED)
    expect(() => insert(db, 'messages', { ...filed, delete_on: '2027-03-30' })).toThrow(REFUSED)
    expect(() => insert(db, 'messages', { ...filed, decided_at: null })).toThrow(REFUSED)
    expect(() => insert(db, 'messages', { ...filed, sender_key: null })).toThrow(REFUSED)
  })

  it('holds nothing of its sender, its text or whom it was about when it is dismissed', () => {
    const { db, client, enquiry, get } = setUp()
    const id = insert(db, 'messages', { ...DISMISSED, decided_by: 1 })
    expect(get('messages', id)).toMatchObject({ channel: 'email', outside_id: '<1@example.com>', decided_by: 1 })
    const refused: Row = { sender_name: 'Ann Lee', sender_address: 'ann.lee@example.com', sender_key: 'ann.lee@example.com', subject: 'Help', body: 'Can you help?', sent_at: GOOD, client_id: client, enquiry_id: enquiry }
    for (const [column, value] of Object.entries(refused)) expect(() => insert(db, 'messages', { ...DISMISSED, outside_id: null, [column]: value }), column).toThrow(REFUSED)
    expect(() => insert(db, 'messages', { ...DISMISSED, outside_id: null, decided_at: null })).toThrow(REFUSED)
  })

  it('goes with the client or the enquiry it was filed under, and its files with it', () => {
    const { db, filed, enquiry, client, file, count } = setUp()
    file({ message_id: insert(db, 'messages', filed), state: 'filed' })
    file({ message_id: insert(db, 'messages', { ...filed, client_id: null, enquiry_id: enquiry }), state: 'kept', category: 'identity' })
    db.prepare('DELETE FROM clients WHERE id = ?').run(client)
    expect([count('messages'), count('message_files')]).toEqual([1, 1])
    db.prepare('DELETE FROM enquiries WHERE id = ?').run(enquiry)
    expect([count('messages'), count('message_files')]).toEqual([0, 0])
  })
})

describe('a message’s file', () => {
  it('is in each state the shared list names, and no other; kept only with what it will be stored under', () => {
    const { message, file } = setUp()
    const message_id = message()
    for (const state of MESSAGE_FILE_STATES) file({ message_id, state, category: state === 'kept' ? 'identity' : null })
    for (const category of DOCUMENT_CATEGORIES) file({ message_id, state: 'kept', category })
    expect(() => file({ message_id, state: 'kept' })).toThrow(REFUSED)
    expect(() => file({ message_id, state: 'opened' })).toThrow(REFUSED)
    expect(() => file({ message_id, state: 'kept', category: 'photos' })).toThrow(REFUSED)
  })

  it('has a name that is one part of a path, a size and a fingerprint', () => {
    const { message, file } = setUp()
    const message_id = message()
    for (const file_name of ['', ' ', '../P60.pdf', 'a/b.pdf']) expect(() => file({ message_id, file_name }), file_name).toThrow(REFUSED)
    expect(() => file({ message_id, size_bytes: -1 })).toThrow(REFUSED)
    for (const sha256 of ['abc', SHA.toUpperCase()]) expect(() => file({ message_id, sha256 }), sha256).toThrow(REFUSED)
  })

  it('names the file it became only once it is filed', () => {
    const { db, client, message, file } = setUp()
    const message_id = message()
    const folder = insert(db, 'file_folders', { client_id: client, folder_name: 'CL0041 Alder Joinery Ltd' })
    const client_file_id = insert(db, 'client_files', { folder_id: folder, rel_path: 'Incoming/P60.pdf', file_name: 'P60.pdf', size_bytes: 2048 })
    file({ message_id, state: 'filed', client_file_id })
    expect(() => file({ message_id, client_file_id })).toThrow(REFUSED)
  })
})

describe('a sender remembered or blocked', () => {
  it('is one for its channel and key', () => {
    const { sender } = setUp()
    sender()
    expect(() => sender()).toThrow(/UNIQUE constraint failed/)
    sender({ channel: 'whatsapp', sender_key: '447700900123', shown_as: '07700 900123' })
  })

  it('names a client when it is remembered and none when it is blocked', () => {
    const { sender, client } = setUp()
    sender({ rule: 'client', client_id: client })
    expect(() => sender({ sender_key: 'b@example.com', rule: 'client' })).toThrow(REFUSED)
    expect(() => sender({ sender_key: 'b@example.com', client_id: client })).toThrow(REFUSED)
    expect(() => sender({ sender_key: 'b@example.com', rule: 'ignored' })).toThrow(REFUSED)
    for (const column of ['sender_key', 'shown_as']) expect(() => sender({ sender_key: 'b@example.com', [column]: ' ' }), column).toThrow(REFUSED)
  })

  it('counts what it turned away only while it is blocked, and goes with its client', () => {
    const { db, sender, client, count } = setUp()
    sender({ turned_away: 3 })
    expect(() => sender({ sender_key: 'b@example.com', rule: 'client', client_id: client, turned_away: 1 })).toThrow(REFUSED)
    expect(() => sender({ sender_key: 'b@example.com', turned_away: -1 })).toThrow(REFUSED)
    sender({ sender_key: 'b@example.com', rule: 'client', client_id: client })
    db.prepare('DELETE FROM clients WHERE id = ?').run(client)
    expect(count('message_senders')).toBe(1)
  })
})
