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
 * where the row came from and the kind word, never the value (P5.17). The
 * rows are made by hand, sealed as the import seals them; no real client data.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { HELD_PAYLOAD_CONTEXT } from '@main/import/core/project'
import { heldList, heldSummary, maskEmail, maskUserId, revealHeld } from '@main/import/held'
import { clearSelections, forgetSelection, lastPasswordsCounts, rememberSelection } from '@main/import/selections'
import { previewPasswords } from '@main/import/service'
import { encryptField } from '@main/security/field-crypto'
import type { Db } from '@main/db/connection'
import { IMPORT_TOKEN_MINUTES } from '@shared/contracts/import'
import type { WorkbookLoginOutcome } from '@shared/contracts/references'
import { fixtureFile, freshDb, manager, NOW, partner, staff } from './helpers'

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
      loginsWaiting: null
    })
  })

  it('has nothing to count on a practice the import held nothing back from', () => {
    const { db } = freshDb()
    expect(heldSummary(db, partner)).toMatchObject({ counts: { email: { held: 0 }, login: { held: 0 } }, nextExpiry: null, loginsWaiting: null })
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
