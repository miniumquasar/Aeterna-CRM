/**
 * The held-rows service (07 §7.3): the summary counts each kind's rows by
 * state, gives the soonest deletion day of what is still held and, given the
 * last passwords preview's counts, the logins it waits on; the list gives a
 * held value only masked in the main process, never in clear, and its search
 * reaches the source ref, the workbook's CLIENT_ID and an email's domain,
 * nothing hidden; both are for partners only (OD-19 (a), OD-23). A chosen
 * file keeps its last passwords preview's outcome counts, and the latest live
 * one is what the summary's logins waiting counts (P5.16b). A partner can
 * open one held row in clear, and the look is recorded in the audit log with
 * where the row came from and the kind word, never the value (P5.17). A
 * partner can attach a held row to a client: an email address becomes the
 * client's contact (or the contact that already holds it), a login only takes
 * the client, and either way the row keeps no value and the attachment is
 * recorded without it (P5.18). A partner can discard up to 5,000 held rows at
 * once: each still held loses its value and is recorded without it, with one
 * more entry for the counts, the rest are skipped and counted, and a re-import
 * of the same workbook leaves the discarded rows as they are (P5.19). On its
 * retention date's next day (London) a row still held loses its value and
 * becomes expired, a row on its date is kept, and the app records one entry
 * with the count and nothing else, none when nothing expired (P5.20, OD-20;
 * 07 §7.4). The rows are made by hand, sealed as the import seals them, or
 * come from the fabricated workbook; no real client data.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@main/access/audit'
import { HELD_PAYLOAD_CONTEXT } from '@main/import/core/project'
import { FROM_EMAIL_DIRECTORY, attributeHeld, discardHeld, expireHeld, heldList, heldSummary, maskEmail, maskUserId, revealHeld } from '@main/import/held'
import { commitPreviewed, previewImport } from '@main/import/pipeline'
import { saveContact } from '@main/records/clients'
import { clearSelections, forgetSelection, lastPasswordsCounts, rememberSelection } from '@main/import/selections'
import { previewPasswords } from '@main/import/service'
import { encryptField } from '@main/security/field-crypto'
import type { Db } from '@main/db/connection'
import { HELD_DISCARD_MAX, HELD_RETENTION_DAYS, IMPORT_TOKEN_MINUTES } from '@shared/contracts/import'
import type { WorkbookLoginOutcome } from '@shared/contracts/references'
import { addDays } from '@shared/domain/dates'
import { addClient } from '../../helpers/db'
import { count, fixtureFile, freshDb, manager, NOW, partner, staff, TODAY } from './helpers'

const ADDRESS = 'jane.made-up@example.org'
const NAME = 'Jane Madeup'
const LOGIN_ID = 'ab-made-up-77'

interface Held {
  kind: 'email' | 'login'
  id: string
  row: number
  clientRef?: string | null
  matchWords?: string | null
  payload: Record<string, unknown>
  status?: 'held' | 'attributed' | 'discarded' | 'expired'
  expiresOn?: string
}

function hold(db: Db, h: Held): number {
  const status = h.status ?? 'held'
  const held = status === 'held'
  const r = db
    .prepare(
      `INSERT INTO import_held_rows (source_system, external_key, kind, source_sheet, source_row, source_id, client_ref, match_words, payload_enc, status, expires_on, resolved_at, resolved_by)
       VALUES ('test-source', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      `${h.kind}:${h.id}`,
      h.kind,
      h.kind === 'email' ? 'Email_Directory' : 'Credentials',
      h.row,
      h.id,
      h.clientRef ?? null,
      h.matchWords ?? null,
      held ? encryptField(JSON.stringify(h.payload), HELD_PAYLOAD_CONTEXT) : null,
      status,
      h.expiresOn ?? '2027-01-18',
      held ? null : NOW.toISOString(),
      held ? null : partner.id
    )
  return Number(r.lastInsertRowid)
}

const email = (id: string, row: number, address: string | null, extra: Partial<Held> = {}): Held => ({ kind: 'email', id, row, payload: { address, nameOnRecord: NAME, matchedTo: null, action: null, source: 'Inbox', notes: 'Met at the made-up fair' }, ...extra })
const login = (id: string, row: number, loginId: string | null, extra: Partial<Held> = {}): Held => ({ kind: 'login', id, row, payload: { platform: 'HMRC', loginId, lastVerified: null, notes: null }, ...extra })

describe('masking', () => {
  it('keeps the first character and the domain of an address, and two characters of a user ID, never the whole value', () => {
    expect(maskEmail('jane@example.org')).toBe('j•••@example.org')
    expect(maskEmail('j@example.org')).toBe('•••@example.org')
    expect(maskEmail('no-at-sign')).toBe('n•••')
    expect(maskUserId('ab12345')).toBe('ab•••')
    expect(maskUserId('ab')).toBe('a•••')
    expect(maskUserId('a')).toBe('•••')
  })
})

describe('heldList', () => {
  it('lists a held email masked, with where it came from, and never the address or the name in clear', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0457', 212, ADDRESS, { clientRef: 'C9999', matchWords: 'Unmatched' }))
    const listed = heldList(db, partner, { kind: 'email' })
    expect(listed).toEqual([
      { id, kind: 'email', sourceRef: 'Email_Directory row 212 (EM-0457)', clientRef: 'C9999', matchWords: 'Unmatched', status: 'held', expiresOn: '2027-01-18', resolvedAt: null, resolvedBy: null, masked: 'j•••@example.org' }
    ])
    const reply = JSON.stringify(listed)
    expect(reply).not.toContain(ADDRESS)
    expect(reply).not.toContain('jane.made-up')
    expect(reply).not.toContain(NAME)
    expect(reply).not.toContain('made-up fair')
  })

  it('masks a held user ID, and gives a resolved row no value and the person who resolved it', () => {
    const { db } = freshDb()
    hold(db, login('CRED-0005', 6, LOGIN_ID, { clientRef: 'C8888' }))
    hold(db, login('CRED-0006', 7, 'cd-other', { status: 'discarded' }))
    const listed = heldList(db, partner, { kind: 'login' })
    expect(listed.map((r) => [r.sourceRef, r.status, r.masked, r.resolvedBy])).toEqual([
      ['Credentials row 6 (CRED-0005)', 'held', 'ab•••', null],
      ['Credentials row 7 (CRED-0006)', 'discarded', null, { id: partner.id, name: 'Pat Partner' }]
    ])
    expect(listed[1].resolvedAt).toBe(NOW.toISOString())
    expect(JSON.stringify(listed)).not.toContain(LOGIN_ID)
    expect(heldList(db, partner, { kind: 'login', status: 'held' }).map((r) => r.sourceRef)).toEqual(['Credentials row 6 (CRED-0005)'])
    expect(heldList(db, partner, { kind: 'email' })).toEqual([])
  })

  it('searches the source ref, the CLIENT_ID and the domain, never the hidden part of a value', () => {
    const { db } = freshDb()
    hold(db, email('EM-0457', 212, ADDRESS, { clientRef: 'C9999' }))
    hold(db, email('EM-0458', 213, 'kim@other.example', { clientRef: 'C0007' }))
    const found = (search: string): string[] => heldList(db, partner, { kind: 'email', search }).map((r) => r.sourceRef)
    expect(found('row 212')).toEqual(['Email_Directory row 212 (EM-0457)'])
    expect(found('em-0458')).toEqual(['Email_Directory row 213 (EM-0458)'])
    expect(found('c0007')).toEqual(['Email_Directory row 213 (EM-0458)'])
    expect(found('EXAMPLE.ORG')).toEqual(['Email_Directory row 212 (EM-0457)'])
    expect(found('jane')).toEqual([])
    expect(found(NAME)).toEqual([])
    expect(found('Inbox')).toEqual([])
  })

  it('gives no masked form for a value that will not open', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0459', 214, ADDRESS))
    db.prepare('UPDATE import_held_rows SET payload_enc = ? WHERE id = ?').run(encryptField(JSON.stringify({ address: ADDRESS }), 'another.context'), id)
    expect(heldList(db, partner, { kind: 'email' })[0]).toMatchObject({ status: 'held', masked: null })
  })

  it('refuses a kind or a state it does not know', () => {
    const { db } = freshDb()
    expect(() => heldList(db, partner, { kind: 'phone' as never })).toThrow(expect.objectContaining({ code: 'invalid', field: 'kind' }))
    expect(() => heldList(db, partner, { kind: 'email', status: 'lost' as never })).toThrow(expect.objectContaining({ code: 'invalid', field: 'status' }))
  })
})

describe('heldSummary', () => {
  it('counts each kind by state and gives the soonest deletion day of what is still held', () => {
    const { db } = freshDb()
    hold(db, email('EM-0001', 2, 'a@example.org', { expiresOn: '2027-02-01' }))
    hold(db, email('EM-0002', 3, 'b@example.org', { expiresOn: '2027-01-18' }))
    hold(db, email('EM-0003', 4, 'c@example.org', { status: 'discarded', expiresOn: '2026-12-01' }))
    hold(db, email('EM-0004', 5, 'd@example.org', { status: 'expired', expiresOn: '2026-11-01' }))
    hold(db, login('CRED-0001', 2, 'ab1', { status: 'attributed' }))
    expect(heldSummary(db, partner)).toEqual({
      counts: {
        email: { held: 2, attributed: 0, discarded: 1, expired: 1 },
        login: { held: 0, attributed: 1, discarded: 0, expired: 0 }
      },
      nextExpiry: '2027-01-18',
      loginsWaiting: null,
      historic: { periods: 0, clients: 0 }
    })
  })

  it('has nothing to count on a practice the import held nothing back from', () => {
    const { db } = freshDb()
    expect(heldSummary(db, partner)).toMatchObject({ counts: { email: { held: 0 }, login: { held: 0 } }, nextExpiry: null, loginsWaiting: null, historic: { periods: 0, clients: 0 } })
  })

  it('counts the open periods kept as history across the practice, and the clients they belong to (P5.24a)', () => {
    const { db } = freshDb()
    const alder = addClient(db, { name: 'Alder Made-up Ltd' })
    const birch = addClient(db, { name: 'Birch Made-up Ltd', status: 'former_client' })
    const cedar = addClient(db, { name: 'Cedar Made-up Ltd' })
    const at = NOW.toISOString()
    const insert = db.prepare(
      `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, rule, status, historic, done_on, done_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'From the workbook', 'imported', 'workbook', ?, ?, ?, ?, ?, ?)`
    )
    // Two kept as history on Alder and one on Birch, a former client, whose file still lists it.
    insert.run(alder, 'accounts', '2022-03-31', '2022-12-31', 'open', 1, null, null, at, at)
    insert.run(alder, 'confirmation_statement', '2022-06-30', '2022-07-14', 'open', 1, null, null, at, at)
    insert.run(birch, 'accounts', '2021-03-31', '2021-12-31', 'open', 1, null, null, at, at)
    // Not counted: Cedar's live open row, and its filed one even with the flag left set.
    insert.run(cedar, 'accounts', '2025-03-31', addDays(TODAY, 30), 'open', 0, null, null, at, at)
    insert.run(cedar, 'confirmation_statement', '2023-06-30', '2023-07-14', 'filed', 1, '2023-07-10', at, at, at)
    expect(heldSummary(db, partner).historic).toEqual({ periods: 3, clients: 2 })
    // Treated as live work again, a row is no longer counted.
    db.prepare("UPDATE deadlines SET historic = 0 WHERE client_id = ? AND kind = 'accounts'").run(birch)
    expect(heldSummary(db, partner).historic).toEqual({ periods: 2, clients: 1 })
  })

  it('gives the logins the last passwords preview waits on', () => {
    const { db } = freshDb()
    const counts = { load: 4, stored: 1, needs_permission: 3, switch_off: 0, unknown_client: 2, duplicate: 1 }
    expect(heldSummary(db, partner, counts).loginsWaiting).toEqual({ needsPermission: 3, noClient: 2, switchOff: 0 })
  })
})

describe('who may see what the import held back', () => {
  it('refuses staff and managers, as partners only open Import corrections (OD-19 (a))', () => {
    const { db } = freshDb()
    hold(db, email('EM-0457', 212, ADDRESS))
    for (const actor of [staff, manager]) {
      expect(() => heldSummary(db, actor)).toThrow(expect.objectContaining({ code: 'forbidden', message: 'Only a partner can see what the import held back.' }))
      expect(() => heldList(db, actor, { kind: 'email' })).toThrow(expect.objectContaining({ code: 'forbidden' }))
    }
  })
})

describe('the last passwords preview, for the summary (P5.16b)', () => {
  beforeEach(() => clearSelections())

  const countsOf = (n: number): Record<WorkbookLoginOutcome, number> => ({ load: n, stored: 0, needs_permission: n, switch_off: 0, unknown_client: n, duplicate: 0 })
  const someFile = { path: 'made-up.xlsx', name: 'made-up.xlsx', size: 1, sha256: 'a'.repeat(64) }

  it('keeps a passwords preview’s counts on its chosen file, and the summary counts the logins it waits on', async () => {
    const { db } = freshDb()
    const s = rememberSelection(await fixtureFile(), NOW)
    expect(lastPasswordsCounts(NOW)).toBeNull()
    expect(heldSummary(db, partner, lastPasswordsCounts(NOW)).loginsWaiting).toBeNull()
    const previewed = await previewPasswords(db, partner, { token: s.token }, NOW)
    const counts = previewed.preview.counts
    expect(lastPasswordsCounts(NOW)).toEqual(counts)
    expect(heldSummary(db, partner, lastPasswordsCounts(NOW)).loginsWaiting).toEqual({ needsPermission: counts.needs_permission, noClient: counts.unknown_client, switchOff: counts.switch_off })
  }, 60_000)

  it('gives the later of two previews, none once its file is forgotten, and none after its token expires', () => {
    const a = rememberSelection(someFile, NOW)
    const b = rememberSelection(someFile, NOW)
    a.passwords = { fingerprint: 'a', counts: countsOf(1), at: NOW.getTime() + 1_000 }
    b.passwords = { fingerprint: 'b', counts: countsOf(2), at: NOW.getTime() }
    expect(lastPasswordsCounts(NOW)).toEqual(countsOf(1))
    forgetSelection(a.token)
    expect(lastPasswordsCounts(NOW)).toEqual(countsOf(2))
    b.passwords = null
    expect(lastPasswordsCounts(NOW)).toBeNull()
    const c = rememberSelection(someFile, NOW)
    c.passwords = { fingerprint: 'c', counts: countsOf(3), at: NOW.getTime() }
    expect(lastPasswordsCounts(new Date(NOW.getTime() + IMPORT_TOKEN_MINUTES * 60_000 + 1))).toBeNull()
  })
})

describe('revealHeld (P5.17)', () => {
  interface AuditEntry {
    actor_id: number | null
    action: string
    entity: string
    entity_id: string | null
    client_id: number | null
    summary: string | null
    before_json: string | null
    after_json: string | null
  }
  const looks = (db: Db): AuditEntry[] => db.prepare("SELECT actor_id, action, entity, entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE action = 'import.revealHeld' ORDER BY id").all() as AuditEntry[]

  it('shows a held email address in clear, and records the look without the address or the name on record', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0457', 212, ADDRESS, { clientRef: 'C9999' }))
    expect(revealHeld(db, partner, { id }, NOW)).toEqual({
      id,
      sourceRef: 'Email_Directory row 212 (EM-0457)',
      value: { kind: 'email', address: ADDRESS, nameOnRecord: NAME, matchedTo: null, action: null, source: 'Inbox', notes: 'Met at the made-up fair' }
    })
    const [look, ...more] = looks(db)
    expect(more).toEqual([])
    expect(look).toEqual({
      actor_id: partner.id,
      action: 'import.revealHeld',
      entity: 'import_held_row',
      entity_id: String(id),
      client_id: null,
      summary: 'Looked at the held email address from Email_Directory row 212 (EM-0457)',
      before_json: null,
      after_json: JSON.stringify({ shown: 'email address' })
    })
    for (const text of [look.summary, look.before_json, look.after_json]) {
      expect(text ?? '').not.toContain(ADDRESS)
      expect(text ?? '').not.toContain('jane.made-up')
      expect(text ?? '').not.toContain(NAME)
      expect(text ?? '').not.toContain('made-up fair')
    }
    // A look changes nothing: the row is still held, its value still sealed.
    expect(heldList(db, partner, { kind: 'email' })[0]).toMatchObject({ id, status: 'held', masked: 'j•••@example.org' })
  })

  it('shows a held user ID in clear, and records the look as a user ID without the value', () => {
    const { db } = freshDb()
    const id = hold(db, login('CRED-0005', 6, LOGIN_ID, { clientRef: 'C8888' }))
    expect(revealHeld(db, partner, { id }, NOW)).toEqual({ id, sourceRef: 'Credentials row 6 (CRED-0005)', value: { kind: 'login', platform: 'HMRC', loginId: LOGIN_ID, lastVerified: null, notes: null } })
    const [look] = looks(db)
    expect(look).toMatchObject({ summary: 'Looked at the held user ID from Credentials row 6 (CRED-0005)', before_json: null, after_json: JSON.stringify({ shown: 'user ID' }) })
    expect(JSON.stringify(look)).not.toContain(LOGIN_ID)
  })

  it('refuses a row that is no longer held, and records nothing', () => {
    const { db } = freshDb()
    const discarded = hold(db, email('EM-0460', 215, ADDRESS, { status: 'discarded' }))
    const attributed = hold(db, login('CRED-0007', 8, LOGIN_ID, { status: 'attributed' }))
    const expired = hold(db, email('EM-0461', 216, ADDRESS, { status: 'expired' }))
    for (const id of [discarded, attributed, expired]) expect(() => revealHeld(db, partner, { id }, NOW)).toThrow(expect.objectContaining({ code: 'conflict' }))
    expect(() => revealHeld(db, partner, { id: discarded }, NOW)).toThrow(expect.objectContaining({ code: 'conflict', message: 'This row was discarded and its value deleted, so there is nothing to show.' }))
    expect(() => revealHeld(db, partner, { id: 9_999 }, NOW)).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(looks(db)).toEqual([])
  })

  it('refuses a value that will not open with this database’s key as unavailable, and records nothing', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0459', 214, ADDRESS))
    db.prepare('UPDATE import_held_rows SET payload_enc = ? WHERE id = ?').run(encryptField(JSON.stringify({ address: ADDRESS }), 'another.context'), id)
    expect(() => revealHeld(db, partner, { id }, NOW)).toThrow(expect.objectContaining({ code: 'unavailable', message: expect.stringContaining('The held email address couldn’t be opened') }))
    expect(looks(db)).toEqual([])
  })

  it('refuses staff and managers before anything is opened or recorded, as OD-23 keeps it to partners', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0457', 212, ADDRESS))
    for (const actor of [staff, manager]) expect(() => revealHeld(db, actor, { id }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden', message: 'Only a partner can see what the import held back.' }))
    expect(() => revealHeld(db, partner, {} as never, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'id' }))
    expect(looks(db)).toEqual([])
  })
})

describe('attributeHeld (P5.18)', () => {
  interface HeldState {
    status: string
    payload_enc: string | null
    client_id: number | null
    contact_id: number | null
    resolved_at: string | null
    resolved_by: number | null
  }
  const stateOf = (db: Db, id: number): HeldState => db.prepare('SELECT status, payload_enc, client_id, contact_id, resolved_at, resolved_by FROM import_held_rows WHERE id = ?').get(id) as HeldState
  const attachments = (db: Db): Array<{ entity: string; entity_id: string | null; client_id: number | null; summary: string | null; before_json: string | null; after_json: string | null }> =>
    db.prepare("SELECT entity, entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE action = 'import.attributeHeld' ORDER BY id").all() as never
  const contactsOf = (db: Db, clientId: number): Array<{ id: number; name: string; role: string; position: string | null; email: string | null }> =>
    db.prepare('SELECT id, name, role, position, email FROM client_contacts WHERE client_id = ? ORDER BY id').all(clientId) as never

  it('makes a held email address the client’s contact, and the row keeps no value', () => {
    const { db } = freshDb()
    const clientId = addClient(db, { name: 'Alder Held Ltd', code: 'AH0001' })
    const id = hold(db, email('EM-0457', 212, ADDRESS, { clientRef: 'C9999' }))
    const done = attributeHeld(db, partner, { id, clientId }, NOW)
    const [contact, ...others] = contactsOf(db, clientId)
    expect(others).toEqual([])
    expect(contact).toEqual({ id: contact.id, name: NAME, role: 'contact', position: FROM_EMAIL_DIRECTORY, email: ADDRESS })
    expect(done).toEqual({ id, sourceRef: 'Email_Directory row 212 (EM-0457)', clientId, contactId: contact.id, contactReused: false })
    expect(stateOf(db, id)).toEqual({ status: 'attributed', payload_enc: null, client_id: clientId, contact_id: contact.id, resolved_at: NOW.toISOString(), resolved_by: partner.id })
    expect(heldList(db, partner, { kind: 'email' })[0]).toMatchObject({ id, status: 'attributed', masked: null, resolvedBy: { id: partner.id, name: 'Pat Partner' } })
    const [entry, ...more] = attachments(db)
    expect(more).toEqual([])
    expect(entry).toEqual({
      entity: 'import_held_row',
      entity_id: String(id),
      client_id: clientId,
      summary: 'Attached the held email address from Email_Directory row 212 (EM-0457) to Alder Held Ltd (AH0001)',
      before_json: null,
      after_json: JSON.stringify({ status: 'attributed', client_id: clientId, contact_id: contact.id })
    })
    for (const text of [entry.summary, entry.after_json]) {
      expect(text ?? '').not.toContain(ADDRESS)
      expect(text ?? '').not.toContain('jane.made-up')
      expect(text ?? '').not.toContain(NAME)
      expect(text ?? '').not.toContain('made-up fair')
    }
  })

  it('names the contact as it is told instead of the name on record', () => {
    const { db } = freshDb()
    const clientId = addClient(db)
    const id = hold(db, email('EM-0458', 213, ADDRESS))
    attributeHeld(db, partner, { id, clientId, name: '  Jane Given  ' }, NOW)
    expect(contactsOf(db, clientId).map((c) => [c.name, c.email])).toEqual([['Jane Given', ADDRESS]])
  })

  it('asks for a name when neither the request nor the workbook has one, and changes nothing', () => {
    const { db } = freshDb()
    const clientId = addClient(db)
    const id = hold(db, email('EM-0459', 214, ADDRESS, { payload: { address: ADDRESS, nameOnRecord: null } }))
    expect(() => attributeHeld(db, partner, { id, clientId }, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'name' }))
    expect(stateOf(db, id)).toMatchObject({ status: 'held', client_id: null })
    expect(contactsOf(db, clientId)).toEqual([])
    expect(attachments(db)).toEqual([])
  })

  it('uses the client’s contact that already holds the address rather than adding a second one', () => {
    const { db } = freshDb()
    const clientId = addClient(db)
    const existing = saveContact(db, partner, { clientId, values: { name: 'Jane M', role: 'director', email: 'JANE.Made-Up@example.org' } }, NOW)
    const id = hold(db, email('EM-0460', 215, ADDRESS))
    expect(attributeHeld(db, partner, { id, clientId }, NOW)).toMatchObject({ contactId: existing.id, contactReused: true })
    expect(contactsOf(db, clientId)).toEqual([{ id: existing.id, name: 'Jane M', role: 'director', position: null, email: 'JANE.Made-Up@example.org' }])
    expect(stateOf(db, id)).toMatchObject({ status: 'attributed', payload_enc: null, contact_id: existing.id })
  })

  it('gives a held login the client and no contact, and the row keeps no value', () => {
    const { db } = freshDb()
    const clientId = addClient(db, { name: 'Birch Login Ltd', code: 'BL0001' })
    const id = hold(db, login('CRED-0005', 6, LOGIN_ID, { clientRef: 'C8888' }))
    expect(attributeHeld(db, partner, { id, clientId, name: 'Ignored' }, NOW)).toEqual({ id, sourceRef: 'Credentials row 6 (CRED-0005)', clientId, contactId: null, contactReused: false })
    expect(stateOf(db, id)).toEqual({ status: 'attributed', payload_enc: null, client_id: clientId, contact_id: null, resolved_at: NOW.toISOString(), resolved_by: partner.id })
    expect(contactsOf(db, clientId)).toEqual([])
    const [entry] = attachments(db)
    expect(entry).toMatchObject({ summary: 'Attached the held user ID from Credentials row 6 (CRED-0005) to Birch Login Ltd (BL0001)', after_json: JSON.stringify({ status: 'attributed', client_id: clientId, contact_id: null }) })
    expect(JSON.stringify(entry)).not.toContain(LOGIN_ID)
  })

  it('refuses a second attribution of the same row, and rows discarded or expired, and changes nothing more', () => {
    const { db } = freshDb()
    const clientId = addClient(db)
    const otherId = addClient(db)
    const id = hold(db, email('EM-0461', 216, ADDRESS))
    attributeHeld(db, partner, { id, clientId }, NOW)
    expect(() => attributeHeld(db, partner, { id, clientId: otherId }, NOW)).toThrow(expect.objectContaining({ code: 'conflict', message: 'This row is already attached to a client.' }))
    expect(stateOf(db, id)).toMatchObject({ status: 'attributed', client_id: clientId })
    expect(contactsOf(db, otherId)).toEqual([])
    expect(attachments(db)).toHaveLength(1)
    const discarded = hold(db, email('EM-0462', 217, ADDRESS, { status: 'discarded' }))
    const expired = hold(db, login('CRED-0006', 7, LOGIN_ID, { status: 'expired' }))
    for (const gone of [discarded, expired]) expect(() => attributeHeld(db, partner, { id: gone, clientId }, NOW)).toThrow(expect.objectContaining({ code: 'conflict' }))
    expect(() => attributeHeld(db, partner, { id: 9_999, clientId }, NOW)).toThrow(expect.objectContaining({ code: 'not_found', message: 'That held row no longer exists.' }))
    expect(attachments(db)).toHaveLength(1)
  })

  it('refuses a client that does not exist as assertClientAccess does, and the row stays held', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0463', 218, ADDRESS))
    expect(() => attributeHeld(db, partner, { id, clientId: 9_999 }, NOW)).toThrow(expect.objectContaining({ code: 'not_found', message: 'That client no longer exists.' }))
    expect(stateOf(db, id)).toMatchObject({ status: 'held', client_id: null, resolved_at: null })
    expect(stateOf(db, id).payload_enc).not.toBeNull()
    expect(count(db, 'client_contacts')).toBe(0)
    expect(attachments(db)).toEqual([])
  })

  it('refuses staff, even on a client assigned to them, and managers, before anything changes', () => {
    const { db } = freshDb()
    const clientId = addClient(db, { assignedTo: staff.id })
    const id = hold(db, email('EM-0464', 219, ADDRESS))
    for (const actor of [staff, manager]) {
      expect(() => attributeHeld(db, actor, { id, clientId }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden', message: 'Only a partner can attach what the import held back to a client.' }))
    }
    expect(() => attributeHeld(db, partner, { id } as never, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'clientId' }))
    expect(stateOf(db, id)).toMatchObject({ status: 'held' })
    expect(count(db, 'client_contacts')).toBe(0)
    expect(attachments(db)).toEqual([])
  })

  it('refuses an address that will not open with this database’s key as unavailable, and changes nothing', () => {
    const { db } = freshDb()
    const clientId = addClient(db)
    const id = hold(db, email('EM-0465', 220, ADDRESS))
    db.prepare('UPDATE import_held_rows SET payload_enc = ? WHERE id = ?').run(encryptField(JSON.stringify({ address: ADDRESS }), 'another.context'), id)
    expect(() => attributeHeld(db, partner, { id, clientId }, NOW)).toThrow(expect.objectContaining({ code: 'unavailable' }))
    expect(stateOf(db, id)).toMatchObject({ status: 'held' })
    expect(contactsOf(db, clientId)).toEqual([])
    expect(attachments(db)).toEqual([])
  })
})

describe('discardHeld (P5.19)', () => {
  interface HeldState {
    status: string
    payload_enc: string | null
    client_id: number | null
    resolved_at: string | null
    resolved_by: number | null
  }
  interface DiscardEntry {
    actor_id: number | null
    entity: string
    entity_id: string | null
    client_id: number | null
    summary: string | null
    before_json: string | null
    after_json: string | null
  }
  const stateOf = (db: Db, id: number): HeldState => db.prepare('SELECT status, payload_enc, client_id, resolved_at, resolved_by FROM import_held_rows WHERE id = ?').get(id) as HeldState
  const discards = (db: Db): DiscardEntry[] =>
    db.prepare("SELECT actor_id, entity, entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE action = 'import.discardHeld' ORDER BY id").all() as DiscardEntry[]
  const wholeLog = (db: Db): string => JSON.stringify(db.prepare('SELECT * FROM audit_log').all())

  it('discards held rows, each counted once: the value is gone from the row and absent from every audit entry', () => {
    const { db } = freshDb()
    const a = hold(db, email('EM-0457', 212, ADDRESS, { clientRef: 'C9999' }))
    const b = hold(db, login('CRED-0005', 6, LOGIN_ID, { clientRef: 'C8888' }))
    expect(discardHeld(db, partner, { ids: [a, b, a] }, NOW)).toEqual({ discarded: 2, skipped: 0 })
    for (const id of [a, b]) expect(stateOf(db, id)).toEqual({ status: 'discarded', payload_enc: null, client_id: null, resolved_at: NOW.toISOString(), resolved_by: partner.id })
    expect(heldList(db, partner, { kind: 'email' })[0]).toMatchObject({ id: a, status: 'discarded', masked: null, resolvedBy: { id: partner.id, name: 'Pat Partner' } })
    expect(heldSummary(db, partner)).toMatchObject({ counts: { email: { held: 0, discarded: 1 }, login: { held: 0, discarded: 1 } }, nextExpiry: null })
    expect(discards(db)).toEqual([
      {
        actor_id: partner.id,
        entity: 'import_held_row',
        entity_id: String(a),
        client_id: null,
        summary: 'Discarded the held email address from Email_Directory row 212 (EM-0457)',
        before_json: JSON.stringify({ status: 'held' }),
        after_json: JSON.stringify({ status: 'discarded' })
      },
      {
        actor_id: partner.id,
        entity: 'import_held_row',
        entity_id: String(b),
        client_id: null,
        summary: 'Discarded the held user ID from Credentials row 6 (CRED-0005)',
        before_json: JSON.stringify({ status: 'held' }),
        after_json: JSON.stringify({ status: 'discarded' })
      },
      { actor_id: partner.id, entity: 'import_held_row', entity_id: null, client_id: null, summary: 'Discarded 2 rows the import held back', before_json: null, after_json: JSON.stringify({ discarded: 2, skipped: 0 }) }
    ])
    const log = wholeLog(db)
    for (const value of [ADDRESS, 'jane.made-up', NAME, 'made-up fair', LOGIN_ID]) expect(log).not.toContain(value)
  })

  it('skips and counts rows no longer held or no longer there, leaves them as they were, and records nothing when nothing was discarded', () => {
    const { db } = freshDb()
    const held = hold(db, email('EM-0458', 213, ADDRESS))
    const attributed = hold(db, email('EM-0459', 214, 'kim@other.example', { status: 'attributed' }))
    const discarded = hold(db, login('CRED-0006', 7, 'cd-other', { status: 'discarded' }))
    const expired = hold(db, email('EM-0460', 215, ADDRESS, { status: 'expired' }))
    const before = [attributed, discarded, expired].map((id) => stateOf(db, id))
    expect(discardHeld(db, partner, { ids: [attributed, discarded, expired, 9_999] }, NOW)).toEqual({ discarded: 0, skipped: 4 })
    expect(discards(db)).toEqual([])
    expect(discardHeld(db, partner, { ids: [held, attributed, 9_999] }, NOW)).toEqual({ discarded: 1, skipped: 2 })
    expect(stateOf(db, held)).toMatchObject({ status: 'discarded', payload_enc: null, resolved_by: partner.id })
    expect([attributed, discarded, expired].map((id) => stateOf(db, id))).toEqual(before)
    expect(discards(db).map((e) => [e.entity_id, e.summary, e.after_json])).toEqual([
      [String(held), 'Discarded the held email address from Email_Directory row 213 (EM-0458)', JSON.stringify({ status: 'discarded' })],
      [null, 'Discarded 1 row the import held back; 2 rows no longer held, left as they were', JSON.stringify({ discarded: 1, skipped: 2 })]
    ])
    // A second discard of the same row has nothing to do, and records nothing.
    expect(discardHeld(db, partner, { ids: [held] }, NOW)).toEqual({ discarded: 0, skipped: 1 })
    expect(discards(db)).toHaveLength(2)
  })

  it('takes 1 to 5,000 ids, each counted once, and refuses anything else before a row changes', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0461', 216, ADDRESS))
    const others = (n: number): number[] => Array.from({ length: n }, (_, i) => id + i + 1)
    expect(() => discardHeld(db, partner, { ids: [id, ...others(HELD_DISCARD_MAX)] }, NOW)).toThrow(
      expect.objectContaining({ code: 'invalid', field: 'ids', message: 'Choose at most 5,000 rows to discard at a time.' })
    )
    expect(() => discardHeld(db, partner, { ids: [] }, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'ids', message: 'Choose the rows to discard first.' }))
    expect(() => discardHeld(db, partner, {} as never, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'ids' }))
    for (const bad of [[id, 0], [-1], [1.5], ['1'], [null]]) {
      expect(() => discardHeld(db, partner, { ids: bad as never }, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'ids', message: 'Those rows couldn’t be read.' }))
    }
    expect(stateOf(db, id)).toMatchObject({ status: 'held', resolved_at: null })
    expect(stateOf(db, id).payload_enc).not.toBeNull()
    expect(discards(db)).toEqual([])
    // The cap counts each id once: 5,000 different ids, one of them twice, are taken.
    expect(discardHeld(db, partner, { ids: [id, ...others(HELD_DISCARD_MAX - 1), id] }, NOW)).toEqual({ discarded: 1, skipped: HELD_DISCARD_MAX - 1 })
    expect(stateOf(db, id)).toMatchObject({ status: 'discarded', payload_enc: null })
  })

  it('refuses staff and managers before anything changes', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0462', 217, ADDRESS))
    for (const actor of [staff, manager]) {
      expect(() => discardHeld(db, actor, { ids: [id] }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden', message: 'Only a partner can discard what the import held back.' }))
    }
    expect(stateOf(db, id)).toMatchObject({ status: 'held', resolved_at: null })
    expect(discards(db)).toEqual([])
  })

  it('stands after a re-import of the same workbook: the discarded rows stay discarded with no value, as their intents are insert-only', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const first = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, first.report.fingerprint, { today: TODAY }, NOW)
    const ids = db.prepare("SELECT id FROM import_held_rows WHERE status = 'held' ORDER BY id").pluck().all() as number[]
    expect(ids).toHaveLength(3)
    expect(discardHeld(db, partner, { ids }, NOW)).toEqual({ discarded: 3, skipped: 0 })
    const before = db.prepare('SELECT * FROM import_held_rows ORDER BY id').all()
    const again = await previewImport(db, file, { today: TODAY }, NOW)
    expect(again.plan.ops.filter((o) => o.table === 'import_held_rows').map((o) => o.action)).toEqual(['unchanged', 'unchanged', 'unchanged'])
    await commitPreviewed(db, partner, file, again.report.fingerprint, { today: TODAY }, NOW)
    expect(db.prepare('SELECT * FROM import_held_rows ORDER BY id').all()).toEqual(before)
    expect(count(db, 'import_held_rows', "status <> 'discarded' OR payload_enc IS NOT NULL")).toBe(0)
    expect(heldList(db, partner, { kind: 'email' }).map((r) => [r.status, r.masked])).toEqual([
      ['discarded', null],
      ['discarded', null]
    ])
  }, 60_000)
})

describe('expireHeld (P5.20)', () => {
  interface ExpiryState {
    status: string
    payload_enc: string | null
    resolved_at: string | null
    resolved_by: number | null
    updated_by: number | null
  }
  interface ExpiryEntry {
    actor_kind: string
    actor_id: number | null
    actor_name: string
    entity: string
    entity_id: string | null
    client_id: number | null
    summary: string | null
    before_json: string | null
    after_json: string | null
  }
  const stateOf = (db: Db, id: number): ExpiryState => db.prepare('SELECT status, payload_enc, resolved_at, resolved_by, updated_by FROM import_held_rows WHERE id = ?').get(id) as ExpiryState
  const expiries = (db: Db): ExpiryEntry[] =>
    db.prepare("SELECT actor_kind, actor_id, actor_name, entity, entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE action = 'import.expireHeld' ORDER BY id").all() as ExpiryEntry[]
  const allRows = (db: Db): unknown[] => db.prepare('SELECT * FROM import_held_rows ORDER BY id').all()
  /** Mid-morning on a day, when London's date and UTC's agree. */
  const dayAt = (date: string): Date => new Date(`${date}T10:00:00.000Z`)

  it('deletes the value of every held row past its date, keeps a row on its date or later, and records only the count, as the app', () => {
    const { db } = freshDb()
    const past = hold(db, email('EM-0470', 230, ADDRESS, { clientRef: 'C9999', expiresOn: addDays(TODAY, -1) }))
    const longPast = hold(db, login('CRED-0010', 11, LOGIN_ID, { clientRef: 'C8888', expiresOn: '2026-01-01' }))
    const onDate = hold(db, email('EM-0471', 231, 'kim@other.example', { expiresOn: TODAY }))
    const later = hold(db, login('CRED-0011', 12, 'cd-later', { expiresOn: addDays(TODAY, 1) }))
    expect(expireHeld(db, NOW)).toBe(2)
    for (const id of [past, longPast]) expect(stateOf(db, id)).toEqual({ status: 'expired', payload_enc: null, resolved_at: NOW.toISOString(), resolved_by: null, updated_by: null })
    for (const id of [onDate, later]) {
      expect(stateOf(db, id)).toMatchObject({ status: 'held', resolved_at: null, resolved_by: null })
      expect(stateOf(db, id).payload_enc).not.toBeNull()
    }
    expect(heldList(db, partner, { kind: 'email' }).map((r) => [r.sourceRef, r.status, r.masked, r.resolvedBy])).toEqual([
      ['Email_Directory row 230 (EM-0470)', 'expired', null, null],
      ['Email_Directory row 231 (EM-0471)', 'held', 'k•••@other.example', null]
    ])
    expect(heldSummary(db, partner)).toMatchObject({ counts: { email: { held: 1, expired: 1 }, login: { held: 1, expired: 1 } }, nextExpiry: TODAY })
    // One entry, recorded as the app, with the count and nothing else: no row, no client, no source ref, no value.
    expect(expiries(db)).toEqual([
      {
        actor_kind: 'system',
        actor_id: null,
        actor_name: SYSTEM_ACTOR.name,
        entity: 'import_held_row',
        entity_id: null,
        client_id: null,
        summary: 'Deleted the held values of 2 rows past their retention date',
        before_json: null,
        after_json: JSON.stringify({ expired: 2 })
      }
    ])
    const log = JSON.stringify(db.prepare('SELECT * FROM audit_log').all())
    for (const value of [ADDRESS, 'jane.made-up', NAME, 'made-up fair', LOGIN_ID, 'EM-0470', 'CRED-0010', 'C9999', 'C8888']) expect(log).not.toContain(value)
  })

  it('changes and records nothing when nothing held is past its date, leaves resolved rows alone, and takes a row on its date the day after', () => {
    const { db } = freshDb()
    const kept = hold(db, email('EM-0472', 232, ADDRESS, { expiresOn: TODAY }))
    const discarded = hold(db, email('EM-0473', 233, 'kim@other.example', { status: 'discarded', expiresOn: '2026-01-01' }))
    const attributed = hold(db, login('CRED-0012', 13, LOGIN_ID, { status: 'attributed', expiresOn: '2026-01-01' }))
    const before = allRows(db)
    expect(expireHeld(db, NOW)).toBe(0)
    expect(allRows(db)).toEqual(before)
    expect(expiries(db)).toEqual([])
    const resolved = [discarded, attributed].map((id) => stateOf(db, id))
    const tomorrow = dayAt(addDays(TODAY, 1))
    expect(expireHeld(db, tomorrow)).toBe(1)
    expect(stateOf(db, kept)).toEqual({ status: 'expired', payload_enc: null, resolved_at: tomorrow.toISOString(), resolved_by: null, updated_by: null })
    expect([discarded, attributed].map((id) => stateOf(db, id))).toEqual(resolved)
    expect(expiries(db).map((e) => [e.summary, e.after_json])).toEqual([['Deleted the held values of 1 row past its retention date', JSON.stringify({ expired: 1 })]])
    // A second run on the same day has nothing to do, and records nothing.
    expect(expireHeld(db, tomorrow)).toBe(0)
    expect(expiries(db)).toHaveLength(1)
  })

  it('reads today in London: a row due on 20 October is kept until midnight there, 23:00 UTC in summer time', () => {
    const { db } = freshDb()
    const id = hold(db, email('EM-0474', 234, ADDRESS, { expiresOn: TODAY }))
    expect(expireHeld(db, new Date(`${TODAY}T22:59:00.000Z`))).toBe(0)
    expect(stateOf(db, id).status).toBe('held')
    expect(expireHeld(db, new Date(`${TODAY}T23:00:00.000Z`))).toBe(1)
    expect(stateOf(db, id)).toMatchObject({ status: 'expired', payload_enc: null })
  })

  it('deletes the values an import held back the day after their 90 days are up (OD-20)', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const first = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, first.report.fingerprint, { today: TODAY }, NOW)
    expect(HELD_RETENTION_DAYS).toBe(90)
    const lastDay = addDays(TODAY, HELD_RETENTION_DAYS)
    expect(db.prepare("SELECT DISTINCT expires_on FROM import_held_rows WHERE status = 'held'").pluck().all()).toEqual([lastDay])
    expect(count(db, 'import_held_rows', "status = 'held'")).toBe(3)
    expect(expireHeld(db, dayAt(lastDay))).toBe(0)
    expect(count(db, 'import_held_rows', "status = 'held'")).toBe(3)
    expect(expireHeld(db, dayAt(addDays(lastDay, 1)))).toBe(3)
    expect(count(db, 'import_held_rows', "status = 'held' OR payload_enc IS NOT NULL")).toBe(0)
    expect(expiries(db).map((e) => e.after_json)).toEqual([JSON.stringify({ expired: 3 })])
  }, 60_000)
})
