import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AUDIT_HEAD_KEY,
  AUDIT_KEYED_ACTION,
  GENESIS_HASH,
  SYSTEM_ACTOR,
  changedFields,
  entryHash,
  entryMac,
  recordChange,
  startKeyedChain,
  startNewKeyedStretch,
  useAuditKey,
  verifyAuditChain
} from '@main/access/audit'
import { actorFor, addClient, createTestDb } from '../helpers/db'

function entries(db: ReturnType<typeof createTestDb>['db']): Array<Record<string, unknown>> {
  return db.prepare('SELECT * FROM audit_log ORDER BY id').all() as Array<Record<string, unknown>>
}

/**
 * Puts a row with a switch-over's action and entity at `id`, outside the app
 * and linked to nothing: hashed with SHA-256, as someone without an audit key
 * can write it, or keyed with `key`, as a switch-over under another key is.
 */
function plantSwitchOver(db: ReturnType<typeof createTestDb>['db'], id: number, key: Buffer | null = null): void {
  const row: Parameters<typeof entryHash>[0] = {
    id,
    created_at: '2026-10-20T10:00:00.000Z',
    actor_kind: 'system',
    actor_id: null,
    actor_name: SYSTEM_ACTOR.name,
    action: AUDIT_KEYED_ACTION,
    entity: 'audit_log',
    entity_id: null,
    client_id: null,
    summary: 'The audit log is keyed from this entry on',
    before_json: null,
    after_json: null,
    prev_hash: 'a'.repeat(64)
  }
  db.prepare(
    `INSERT INTO audit_log (id, created_at, actor_kind, actor_id, actor_name, action, entity, entity_id, client_id, summary, before_json, after_json, prev_hash, hash)
     VALUES (@id, @created_at, @actor_kind, @actor_id, @actor_name, @action, @entity, @entity_id, @client_id, @summary, @before_json, @after_json, @prev_hash, @hash)`
  ).run({ ...row, hash: key ? entryMac(row, key) : entryHash(row) })
}

describe('the audit log', () => {
  it('records who did what, before and after, chained from the genesis hash', () => {
    const { db } = createTestDb()
    const clientId = addClient(db)
    recordChange(db, actorFor('manager'), { action: 'clients.update', entity: 'client', entityId: clientId, clientId, before: { name: 'Old' }, after: { name: 'New' } })
    recordChange(db, SYSTEM_ACTOR, { action: 'clients.companiesHouseUpdate', entity: 'client', entityId: clientId, clientId, summary: 'Status changed' })
    const [a, b] = entries(db)
    expect(a).toMatchObject({ id: 1, actor_kind: 'user', actor_id: 2, actor_name: 'Morgan Manager', action: 'clients.update', entity_id: String(clientId), client_id: clientId, prev_hash: GENESIS_HASH })
    expect(JSON.parse(a.before_json as string)).toEqual({ name: 'Old' })
    expect(b).toMatchObject({ id: 2, actor_kind: 'system', actor_id: null, actor_name: 'AETERNA CRM', prev_hash: a.hash })
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 2 })
  })

  it('never records secrets, and records sealed values only as a fingerprint', () => {
    const { db } = createTestDb()
    recordChange(db, actorFor('partner'), {
      action: 'users.update',
      entity: 'user',
      after: {
        password: 'hunter2hunter2',
        password_hash: 'scrypt$…',
        nino_enc: 'v1:abcdef',
        name: 'Pat',
        nino: 'QQ123456C',
        chAuthCode: 'ABC123',
        recovery_words: 'apple pear',
        vault: { backupCodes: ['1111'] }
      }
    })
    const after = JSON.parse(entries(db)[0].after_json as string)
    expect(after.password).toBe('[not recorded]')
    expect(after.password_hash).toBe('[not recorded]')
    expect(after.nino_enc).toMatch(/^\[sealed [0-9a-f]{8}\]$/)
    expect(after.name).toBe('Pat')
    expect(after.nino).toBe('[not recorded]')
    expect(after.chAuthCode).toBe('[not recorded]')
    expect(after.recovery_words).toBe('[not recorded]')
    expect(after.vault.backupCodes).toBe('[not recorded]')
    expect(entries(db)[0].after_json).not.toMatch(/QQ123456C|ABC123|apple|1111|hunter2/)
  })

  it('names an entry changed outside the app', () => {
    const { db } = createTestDb()
    for (let i = 0; i < 4; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i, after: { n: i } })
    expect(verifyAuditChain(db).ok).toBe(true)
    // Another tool, going around the app’s triggers:
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET after_json = '{\"n\":99}' WHERE id = 3").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'changed' })
  })

  it('notices entries removed outside the app', () => {
    const { db } = createTestDb()
    for (let i = 0; i < 4; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
    db.exec('DROP TRIGGER audit_log_append_only_delete')
    db.prepare('DELETE FROM audit_log WHERE id = 2').run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'missing_before' })
  })

  it('notices an entry rewritten with a fresh hash of its own', () => {
    const { db } = createTestDb()
    for (let i = 0; i < 3; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET prev_hash = ? WHERE id = 2").run('f'.repeat(64))
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'reordered' })
  })

  it('joins the caller’s transaction, so a failed write leaves no entry', () => {
    const { db } = createTestDb()
    expect(() =>
      db.transaction(() => {
        recordChange(db, actorFor('partner'), { action: 'clients.create', entity: 'client' })
        throw new Error('the write failed')
      })()
    ).toThrow('the write failed')
    expect(entries(db)).toHaveLength(0)
  })

  it('lists the fields that changed', () => {
    expect(changedFields({ a: 1, b: 'x', c: null }, { a: 1, b: 'y', d: 2 })).toEqual({ b: { before: 'x', after: 'y' }, d: { before: null, after: 2 } })
  })

  it('notices the newest entries removed outside the app, even after the app writes again', () => {
    const { db } = createTestDb()
    for (let i = 0; i < 4; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
    db.exec('DROP TRIGGER audit_log_append_only_delete')
    db.prepare('DELETE FROM audit_log WHERE id >= 3').run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'missing_at_end', message: expect.stringMatching(/Entries 3 to 4/) })
    recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: 9 })
    expect(entries(db).map((e) => e.id)).toEqual([1, 2, 5])
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 5, reason: 'missing_before' })
  })

  it('notices an entry added after the newest, hashed to fit', () => {
    const { db } = createTestDb()
    for (let i = 0; i < 2; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
    const last = entries(db)[1]
    const forged = {
      id: 3,
      created_at: '2026-10-20T10:00:00.000Z',
      actor_kind: 'user',
      actor_id: 1,
      actor_name: 'Pat Partner',
      action: 'invoices.delete',
      entity: 'invoice',
      entity_id: '7',
      client_id: null,
      summary: null,
      before_json: null,
      after_json: null,
      prev_hash: last.hash as string
    }
    db.prepare(
      `INSERT INTO audit_log (id, created_at, actor_kind, actor_id, actor_name, action, entity, entity_id, client_id, summary, before_json, after_json, prev_hash, hash)
       VALUES (@id, @created_at, @actor_kind, @actor_id, @actor_name, @action, @entity, @entity_id, @client_id, @summary, @before_json, @after_json, @prev_hash, @hash)`
    ).run({ ...forged, hash: entryHash(forged) })
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'added_outside' })
  })

  it('notices the newest entry rewritten with a fresh hash of its own', () => {
    const { db } = createTestDb()
    for (let i = 0; i < 3; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
    const last = entries(db)[2]
    db.exec('DROP TRIGGER audit_log_append_only_update')
    const rewritten = { ...last, summary: 'nothing to see' } as Parameters<typeof entryHash>[0] & { hash?: unknown }
    delete rewritten.hash
    db.prepare('UPDATE audit_log SET summary = ?, hash = ? WHERE id = 3').run('nothing to see', entryHash(rewritten))
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'changed' })
  })

  it('keeps the head in step with the newest entry, in the writer’s transaction', () => {
    const { db } = createTestDb()
    recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task' })
    const head = (): unknown => JSON.parse((db.prepare('SELECT value FROM app_meta WHERE key = ?').get(AUDIT_HEAD_KEY) as { value: string }).value)
    expect(head()).toEqual({ id: 1, hash: entries(db)[0].hash })
    expect(() =>
      db.transaction(() => {
        recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task' })
        throw new Error('the write failed')
      })()
    ).toThrow()
    expect(head()).toEqual({ id: 1, hash: entries(db)[0].hash })
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 1 })
  })
})


describe('the keyed audit chain (OD-12)', () => {
  afterEach(() => useAuditKey(null))

  type Db = ReturnType<typeof createTestDb>['db']
  type Entry = Parameters<typeof entryHash>[0]

  function withoutHash(row: Record<string, unknown>): Entry {
    const { hash: _hash, ...rest } = row
    return rest as unknown as Entry
  }

  /** What someone holding only the database key can do: drop the triggers and recompute every hash from `fromId` on with plain SHA-256. */
  function rehashFrom(db: Db, fromId: number, edit: (row: Record<string, unknown>) => void = () => {}): void {
    db.exec('DROP TRIGGER IF EXISTS audit_log_append_only_update')
    let prev = fromId === 1 ? GENESIS_HASH : ((db.prepare('SELECT hash FROM audit_log WHERE id = ?').get(fromId - 1) as { hash: string }).hash)
    const rows = (db.prepare('SELECT * FROM audit_log WHERE id >= ? ORDER BY id').all(fromId) as Array<Record<string, unknown>>).map((r) => ({ ...r }))
    // Clear the old hashes first, so the UNIQUE column takes the new ones.
    for (const r of rows) db.prepare('UPDATE audit_log SET hash = ? WHERE id = ?').run(`${'0'.repeat(56)}${String(r.id).padStart(8, '0')}`, r.id)
    let last = { id: 0, hash: '' }
    for (const r of rows) {
      edit(r)
      r.prev_hash = prev
      const hash = entryHash(withoutHash(r))
      db.prepare('UPDATE audit_log SET action = ?, entity = ?, summary = ?, prev_hash = ?, hash = ? WHERE id = ?').run(r.action, r.entity, r.summary, prev, hash, r.id)
      prev = hash
      last = { id: r.id as number, hash }
    }
    db.prepare('UPDATE app_meta SET value = ? WHERE key = ?').run(JSON.stringify(last), AUDIT_HEAD_KEY)
  }

  function unkeyedThenKeyed(db: Db, key: Buffer): number {
    for (let i = 0; i < 2; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
    useAuditKey(key)
    const switchOver = startKeyedChain(db) as number
    for (let i = 0; i < 2; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: 10 + i })
    return switchOver
  }

  it('keys the entries from a recorded switch-over on with a MAC, and checks both parts', () => {
    const { db } = createTestDb()
    const key = randomBytes(32)
    const switchOver = unkeyedThenKeyed(db, key)
    expect(switchOver).toBe(3)
    const rows = entries(db)
    expect(rows[2]).toMatchObject({ id: 3, actor_kind: 'system', action: AUDIT_KEYED_ACTION, entity: 'audit_log', prev_hash: rows[1].hash })
    for (const r of rows.slice(0, 2)) expect(r.hash).toBe(entryHash(withoutHash(r)))
    for (const r of rows.slice(2)) {
      expect(r.hash).toBe(entryMac(withoutHash(r), key))
      expect(r.hash).not.toBe(entryHash(withoutHash(r)))
    }
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 5 })
    // Once, not again on the next start.
    expect(startKeyedChain(db)).toBe(3)
    expect(entries(db)).toHaveLength(5)
  })

  it('records the switch-over before the first keyed write when start-up hasn’t', () => {
    const { db } = createTestDb()
    useAuditKey(randomBytes(32))
    recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task' })
    expect(entries(db).map((e) => e.action)).toEqual([AUDIT_KEYED_ACTION, 'tasks.update'])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 2 })
  })

  it('refuses a keyed entry rewritten with only the database key', () => {
    const { db } = createTestDb()
    unkeyedThenKeyed(db, randomBytes(32))
    rehashFrom(db, 4, (r) => {
      if (r.id === 4) r.summary = 'nothing to see'
    })
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 4, reason: 'changed' })
  })

  it('refuses a keyed entry rewritten with a fresh hash of its own, as an unkeyed check would accept', () => {
    const { db } = createTestDb()
    unkeyedThenKeyed(db, randomBytes(32))
    db.exec('DROP TRIGGER audit_log_append_only_update')
    const last = entries(db)[3]
    db.prepare('UPDATE audit_log SET summary = ?, hash = ? WHERE id = 4').run('nothing to see', entryHash({ ...withoutHash(last), summary: 'nothing to see' }))
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 4, reason: 'changed' })
  })

  it('still names an unkeyed entry changed before the switch-over', () => {
    const { db } = createTestDb()
    unkeyedThenKeyed(db, randomBytes(32))
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = 2").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'changed' })
  })

  it('refuses a chain whose switch-over was taken out and the rest recomputed as unkeyed', () => {
    const { db } = createTestDb()
    unkeyedThenKeyed(db, randomBytes(32))
    rehashFrom(db, 3, (r) => {
      if (r.id === 3) {
        r.action = 'tasks.update'
        r.entity = 'task'
      }
    })
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, reason: 'unkeyed' })
  })

  it('refuses a fresh switch-over when the one recorded outside the database is gone', () => {
    const { db } = createTestDb()
    const key = randomBytes(32)
    unkeyedThenKeyed(db, key)
    rehashFrom(db, 3, (r) => {
      if (r.id === 3) {
        r.action = 'tasks.update'
        r.entity = 'task'
      }
    })
    db.prepare("DELETE FROM app_meta WHERE key = 'audit_keyed_from'").run()
    // The next start knows the switch-over was entry 3, so it doesn't record another to cover the rewrite.
    useAuditKey(key, 3)
    expect(startKeyedChain(db)).toBeNull()
    recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task' })
    expect(entries(db).filter((e) => e.action === AUDIT_KEYED_ACTION)).toHaveLength(0)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'unkeyed' })
  })

  it('names the keyed part gone, not its own entry changed, after a write to a chain cut back to before the recorded switch-over', () => {
    // As a database put back to before the chain was keyed, on a PC that holds the key and its switch-over's id (20).
    const { db } = createTestDb()
    for (let i = 0; i < 2; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
    const key = randomBytes(32)
    useAuditKey(key, 20)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, entries: 2, firstBadId: 20, reason: 'unkeyed' })
    // The write is keyed and records no fresh switch-over. Entry 3 is as the app wrote it, so the check goes on naming what is gone.
    expect(startKeyedChain(db)).toBeNull()
    recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: 9 })
    expect(entries(db).filter((e) => e.action === AUDIT_KEYED_ACTION)).toHaveLength(0)
    const [, , third] = entries(db) as Array<Parameters<typeof entryHash>[0] & { hash: string }>
    const { hash, ...rest } = third
    expect(hash).toBe(entryMac(rest, key))
    expect(verifyAuditChain(db)).toEqual({
      ok: false,
      entries: 3,
      firstBadId: 20,
      reason: 'unkeyed',
      message: 'The audit log’s keyed entries, from entry 20 on, are missing or were replaced outside the app.'
    })
    // A row put at entry 20 outside the app, with a switch-over's action and a plain hash, is not this PC's switch-over: the answer stays.
    plantSwitchOver(db, 20)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, entries: 3, firstBadId: 20, reason: 'unkeyed' })
    // An entry there under a key this PC doesn't hold is named changed, as before.
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare('UPDATE audit_log SET hash = ? WHERE id = 3').run(entryMac(rest, randomBytes(32)))
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'changed' })
    // And so is an entry written before any key and then edited.
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = 2").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'changed' })
  })

  it('refuses an entry keyed with another key', () => {
    const { db } = createTestDb()
    unkeyedThenKeyed(db, randomBytes(32))
    useAuditKey(randomBytes(32))
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'changed' })
  })

  it('says so when the chain is keyed and the key isn’t on this PC, after checking the unkeyed part', () => {
    const { db } = createTestDb()
    unkeyedThenKeyed(db, randomBytes(32))
    useAuditKey(null)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'key_unavailable' })
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = 1").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 1, reason: 'changed' })
  })

  it('refuses a key shorter than 32 bytes', () => {
    expect(() => useAuditKey(randomBytes(16))).toThrow()
  })
})

describe('a log keyed on another PC before this PC’s stretch (07 §44.2, OD-86)', () => {
  afterEach(() => useAuditKey(null))

  type Db = ReturnType<typeof createTestDb>['db']

  function write(db: Db, n: number, from = 0): void {
    for (let i = 0; i < n; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: from + i })
  }

  /**
   * Entries 1–2 written before any key; 3 (the switch-over) to 5 keyed by key A
   * on the other PC; 6 (this PC's switch-over) to 8 keyed by key B. Then the
   * audit key is set as the next start on this PC sets it: key B, its
   * switch-over at 6, and the flag.
   */
  function restoredFromAnotherPc(db: Db): { own: number; b: Buffer } {
    write(db, 2)
    useAuditKey(randomBytes(32))
    startKeyedChain(db)
    write(db, 2, 10)
    const b = randomBytes(32)
    useAuditKey(b)
    const own = startNewKeyedStretch(db) as number
    write(db, 2, 20)
    useAuditKey(b, own, true)
    return { own, b }
  }

  it('checks the other PC’s stretch by its links and reports it as keyed elsewhere', () => {
    const { db } = createTestDb()
    expect(restoredFromAnotherPc(db).own).toBe(6)
    expect(entries(db).filter((e) => e.action === AUDIT_KEYED_ACTION).map((e) => e.id)).toEqual([3, 6])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 8, keyedElsewhere: { fromId: 3, toId: 5 } })
  })

  it('reads the other PC’s stretch as changed without the flag, as before', () => {
    const { db } = createTestDb()
    const { own, b } = restoredFromAnotherPc(db)
    // The same key and switch-over without the flag: the chain is one stretch, checked by key B from entry 3.
    useAuditKey(b, own)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'changed' })
  })

  it('names an entry of this PC’s stretch changed', () => {
    const { db } = createTestDb()
    restoredFromAnotherPc(db)
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = 7").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 7, reason: 'changed' })
  })

  it('notices an entry of the other PC’s stretch removed', () => {
    const { db } = createTestDb()
    restoredFromAnotherPc(db)
    db.exec('DROP TRIGGER audit_log_append_only_delete')
    db.prepare('DELETE FROM audit_log WHERE id = 4').run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 5, reason: 'missing_before' })
  })

  it('notices the link between the two stretches broken, from either side', () => {
    const { db } = createTestDb()
    restoredFromAnotherPc(db)
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare('UPDATE audit_log SET hash = ? WHERE id = 5').run('e'.repeat(64))
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 6, reason: 'reordered' })

    useAuditKey(null)
    const other = createTestDb().db
    restoredFromAnotherPc(other)
    other.exec('DROP TRIGGER audit_log_append_only_update')
    other.prepare('UPDATE audit_log SET prev_hash = ? WHERE id = 6').run('e'.repeat(64))
    expect(verifyAuditChain(other)).toMatchObject({ ok: false, firstBadId: 6, reason: 'reordered' })
  })

  it('names an entry written before any key changed', () => {
    const { db } = createTestDb()
    restoredFromAnotherPc(db)
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = 2").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'changed' })
  })

  it('refuses the chain when this PC’s switch-over was replaced', () => {
    const { db } = createTestDb()
    restoredFromAnotherPc(db)
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET action = 'tasks.update', entity = 'task' WHERE id = 6").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 6, reason: 'unkeyed' })
    // And no fresh switch-over is recorded to cover it.
    write(db, 1, 30)
    expect(entries(db).filter((e) => e.action === AUDIT_KEYED_ACTION).map((e) => e.id)).toEqual([3])
  })

  it('names this PC’s stretch gone, not its own entry changed, after a write to a chain cut back to before any key', () => {
    // This PC's key, its switch-over at 6 and the flag, and a database that holds only entries written before any key.
    const { db } = createTestDb()
    write(db, 2)
    useAuditKey(randomBytes(32), 6, true)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, entries: 2, firstBadId: 6, reason: 'unkeyed' })
    write(db, 1, 30)
    expect(entries(db).filter((e) => e.action === AUDIT_KEYED_ACTION)).toHaveLength(0)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, entries: 3, firstBadId: 6, reason: 'unkeyed' })
    // A switch-over under another key that stands at entry 6 is not this PC's: its stretch is still the one gone.
    plantSwitchOver(db, 6, randomBytes(32))
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, entries: 3, firstBadId: 6, reason: 'unkeyed' })
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = 1").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 1, reason: 'changed' })
  })

  it('without the switch-over’s id, starts this PC’s stretch at the newest switch-over', () => {
    const { db } = createTestDb()
    restoredFromAnotherPc(db)
    const key = randomBytes(32)
    // A different key reads entry 6 as changed: the newest switch-over is taken as this PC's, and checked.
    useAuditKey(key, null, true)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 6, reason: 'changed' })
  })

  it('checks every entry before this PC’s stretch by content when none was keyed before it', () => {
    const { db } = createTestDb()
    write(db, 2)
    const key = randomBytes(32)
    useAuditKey(key)
    expect(startNewKeyedStretch(db)).toBe(3)
    write(db, 1, 10)
    useAuditKey(key, 3, true)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4 })
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = 1").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 1, reason: 'changed' })
  })
})

describe('startNewKeyedStretch', () => {
  afterEach(() => useAuditKey(null))

  it('records one switch-over even when the chain already holds one, and keys the chain from it', () => {
    const { db } = createTestDb()
    recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task' })
    useAuditKey(randomBytes(32))
    expect(startKeyedChain(db)).toBe(2)
    useAuditKey(randomBytes(32))
    expect(startNewKeyedStretch(db)).toBe(3)
    const rows = entries(db)
    expect(rows).toHaveLength(3)
    expect(rows[2]).toMatchObject({ actor_kind: 'system', action: AUDIT_KEYED_ACTION, entity: 'audit_log', summary: 'The audit log is keyed on this PC from this entry on' })
    expect((db.prepare("SELECT value FROM app_meta WHERE key = 'audit_keyed_from'").get() as { value: string }).value).toBe('3')
    // From it on, as with the flag: no further switch-over, and the earlier stretch reported, not called changed.
    expect(startKeyedChain(db)).toBe(3)
    recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task' })
    expect(entries(db).filter((e) => e.action === AUDIT_KEYED_ACTION).map((e) => e.id)).toEqual([2, 3])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4, keyedElsewhere: { fromId: 2, toId: 2 } })
    // Each call records another.
    expect(startNewKeyedStretch(db)).toBe(5)
    expect(entries(db)).toHaveLength(5)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 5, keyedElsewhere: { fromId: 2, toId: 4 } })
  })

  it('records nothing without an audit key', () => {
    const { db } = createTestDb()
    useAuditKey(null)
    expect(startNewKeyedStretch(db)).toBeNull()
    expect(entries(db)).toHaveLength(0)
  })

  it('refuses to run inside another transaction', () => {
    const { db } = createTestDb()
    useAuditKey(randomBytes(32))
    expect(() => db.transaction(() => startNewKeyedStretch(db))()).toThrow()
    expect(entries(db)).toHaveLength(0)
  })
})

describe('a log written in stretches by several PCs (07 §58.3, §44.3, OD-108)', () => {
  afterEach(() => useAuditKey(null))

  type Db = ReturnType<typeof createTestDb>['db']
  type Pc = 'A' | 'B'

  const PCS: Record<Pc, { pcId: string; pc: string }> = {
    A: { pcId: 'A'.repeat(26), pc: 'PC-A' },
    B: { pcId: 'B'.repeat(26), pc: 'PC-B' }
  }

  function write(db: Db, n: number, from = 0): void {
    for (let i = 0; i < n; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: from + i })
  }

  function switchOvers(db: Db): number[] {
    return entries(db)
      .filter((e) => e.action === AUDIT_KEYED_ACTION)
      .map((e) => e.id as number)
  }

  /**
   * Entries 1–2 written before any key; then four leases, A, B, A, B, each
   * starting its PC's stretch and writing two entries: A's at 3–5 and 9–11,
   * B's at 6–8 and 12–14. Each PC's key is its own, and each keeps the list
   * of its own stretches, as P9.52a keeps it beside the key.
   */
  function alternating(db: Db): { keys: Record<Pc, Buffer>; stretches: Record<Pc, number[]> } {
    // No key yet, whatever an earlier database in the same test left set: entries 1–2 are written before any key.
    useAuditKey(null)
    write(db, 2)
    const keys: Record<Pc, Buffer> = { A: randomBytes(32), B: randomBytes(32) }
    const stretches: Record<Pc, number[]> = { A: [], B: [] }
    const leases: Pc[] = ['A', 'B', 'A', 'B']
    leases.forEach((pc, i) => {
      useAuditKey(keys[pc], null, false, stretches[pc])
      stretches[pc].push(startNewKeyedStretch(db, new Date(), PCS[pc]) as number)
      write(db, 2, 10 * (i + 1))
    })
    return { keys, stretches }
  }

  function checkedAs(pc: Pc, made: ReturnType<typeof alternating>): void {
    useAuditKey(made.keys[pc], null, false, made.stretches[pc])
  }

  function edit(db: Db, id: number): void {
    db.exec('DROP TRIGGER IF EXISTS audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = ?").run(id)
  }

  it('checks this PC’s stretches by their MAC and reports the other PC’s, with the PC each names', () => {
    const { db } = createTestDb()
    const made = alternating(db)
    expect(made.stretches).toEqual({ A: [3, 9], B: [6, 12] })
    expect(switchOvers(db)).toEqual([3, 6, 9, 12])
    expect(JSON.parse(entries(db)[5].after_json as string)).toEqual(PCS.B)
    checkedAs('A', made)
    expect(verifyAuditChain(db)).toEqual({
      ok: true,
      entries: 14,
      otherStretches: [
        { from: 6, to: 8, pc: 'PC-B' },
        { from: 12, to: 14, pc: 'PC-B' }
      ]
    })
    checkedAs('B', made)
    expect(verifyAuditChain(db)).toEqual({
      ok: true,
      entries: 14,
      otherStretches: [
        { from: 3, to: 5, pc: 'PC-A' },
        { from: 9, to: 11, pc: 'PC-A' }
      ]
    })
  })

  it('names an entry changed in either of this PC’s stretches, its switch-over included', () => {
    for (const id of [4, 5, 9, 11]) {
      const { db } = createTestDb()
      const made = alternating(db)
      edit(db, id)
      checkedAs('A', made)
      expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: id, reason: 'changed' })
    }
  })

  it('checks the other PC’s stretches by their links only: a change there is found on that PC', () => {
    const { db } = createTestDb()
    const made = alternating(db)
    edit(db, 13)
    checkedAs('A', made)
    expect(verifyAuditChain(db)).toMatchObject({ ok: true, otherStretches: [{ from: 6, to: 8 }, { from: 12, to: 14 }] })
    checkedAs('B', made)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 13, reason: 'changed' })
  })

  it('names an entry written before any key changed', () => {
    const { db } = createTestDb()
    const made = alternating(db)
    edit(db, 2)
    checkedAs('A', made)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'changed' })
  })

  it('notices an entry removed, in any stretch', () => {
    for (const id of [2, 4, 7, 10, 13]) {
      const { db } = createTestDb()
      const made = alternating(db)
      db.exec('DROP TRIGGER audit_log_append_only_delete')
      db.prepare('DELETE FROM audit_log WHERE id = ?').run(id)
      checkedAs('A', made)
      expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: id + 1, reason: 'missing_before' })
    }
  })

  it('notices a link broken, in any stretch and between them', () => {
    for (const id of [2, 4, 6, 9, 13]) {
      const { db } = createTestDb()
      const made = alternating(db)
      db.exec('DROP TRIGGER audit_log_append_only_update')
      db.prepare('UPDATE audit_log SET prev_hash = ? WHERE id = ?').run('e'.repeat(64), id)
      checkedAs('A', made)
      expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: id, reason: 'reordered' })
    }
  })

  it('notices the newest entries removed, in the other PC’s stretch', () => {
    const { db } = createTestDb()
    const made = alternating(db)
    db.exec('DROP TRIGGER audit_log_append_only_delete')
    db.prepare('DELETE FROM audit_log WHERE id >= 13').run()
    checkedAs('A', made)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 13, reason: 'missing_at_end' })
  })

  it('refuses the chain when one of this PC’s switch-overs was replaced, or is gone from it', () => {
    const { db } = createTestDb()
    const made = alternating(db)
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET action = 'tasks.update', entity = 'task' WHERE id = 9").run()
    checkedAs('A', made)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 9, reason: 'unkeyed' })

    const other = createTestDb().db
    const again = alternating(other)
    useAuditKey(again.keys.A, null, false, [...again.stretches.A, 20])
    expect(verifyAuditChain(other)).toMatchObject({ ok: false, firstBadId: 20, reason: 'unkeyed' })
  })

  it('names the stretch gone, not this PC’s own entry changed, after a write to a chain cut back to before any switch-over', () => {
    // A's key and its stretches (3 and 9), and a database that holds neither: an empty one first.
    const made = alternating(createTestDb().db)
    const empty = createTestDb().db
    checkedAs('A', made)
    expect(verifyAuditChain(empty)).toMatchObject({ ok: false, entries: 0, firstBadId: 3, reason: 'unkeyed' })
    // No new lease, so no stretch is started: the write is keyed and records no switch-over (P9.52a), and the check goes on naming the stretch.
    write(empty, 1)
    expect(switchOvers(empty)).toEqual([])
    expect(verifyAuditChain(empty)).toMatchObject({ ok: false, entries: 1, firstBadId: 3, reason: 'unkeyed' })
    // Rows put at entries 3 and 9 outside the app, with a switch-over's action and a plain hash, are not A's stretches: stretch 3 is still the first gone.
    plantSwitchOver(empty, 3)
    expect(verifyAuditChain(empty)).toMatchObject({ ok: false, entries: 1, firstBadId: 3, reason: 'unkeyed' })
    plantSwitchOver(empty, 9)
    expect(verifyAuditChain(empty)).toMatchObject({ ok: false, entries: 1, firstBadId: 3, reason: 'unkeyed' })

    // Then one cut back to the two entries written before any key, with stretch 9 in the list.
    useAuditKey(null)
    const cut = createTestDb().db
    write(cut, 2)
    useAuditKey(made.keys.A, null, false, [9])
    write(cut, 1, 40)
    expect(verifyAuditChain(cut)).toMatchObject({ ok: false, entries: 3, firstBadId: 9, reason: 'unkeyed' })
    // A later lease starts a stretch at 4; the one gone is still the one named, not the new one.
    expect(startNewKeyedStretch(cut, new Date(), PCS.A)).toBe(4)
    write(cut, 1, 50)
    expect(verifyAuditChain(cut)).toMatchObject({ ok: false, entries: 3, firstBadId: 9, reason: 'unkeyed' })
    // Once the app has written an entry 9 of its own, the stretch recorded at 9 is still the one gone: that row is no switch-over.
    write(cut, 4, 60)
    expect(switchOvers(cut)).toEqual([4])
    expect(verifyAuditChain(cut)).toMatchObject({ ok: false, entries: 3, firstBadId: 9, reason: 'unkeyed' })
    // An entry written before any key and then edited is still named changed.
    edit(cut, 2)
    expect(verifyAuditChain(cut)).toMatchObject({ ok: false, firstBadId: 2, reason: 'changed' })

    // The list is read from its lowest id up, however it came to be ordered: with 9 listed, a stretch started at 3, and a chain cut back to entry 1.
    useAuditKey(null)
    const order = createTestDb().db
    write(order, 2)
    useAuditKey(made.keys.A, null, false, [9])
    expect(startNewKeyedStretch(order, new Date(), PCS.A)).toBe(3)
    order.exec('DROP TRIGGER audit_log_append_only_delete')
    order.prepare('DELETE FROM audit_log WHERE id >= 2').run()
    order.prepare('UPDATE app_meta SET value = ? WHERE key = ?').run(JSON.stringify({ id: 1, hash: entries(order)[0].hash }), AUDIT_HEAD_KEY)
    expect(verifyAuditChain(order)).toMatchObject({ ok: false, entries: 1, firstBadId: 3, reason: 'unkeyed' })
    write(order, 1, 80)
    expect(switchOvers(order)).toEqual([])
    expect(verifyAuditChain(order)).toMatchObject({ ok: false, entries: 2, firstBadId: 3, reason: 'unkeyed' })

    // An entry with this PC's MAC when nothing it recorded is missing is named changed, as before: an empty list starts no stretch.
    useAuditKey(null)
    const none = createTestDb().db
    write(none, 1)
    useAuditKey(made.keys.A, null, false, [])
    write(none, 1, 70)
    expect(switchOvers(none)).toEqual([])
    expect(verifyAuditChain(none)).toMatchObject({ ok: false, entries: 2, firstBadId: 2, reason: 'changed' })
  })

  it('reports a stretch whose switch-over names no PC with pc null', () => {
    const { db } = createTestDb()
    write(db, 1)
    const a = randomBytes(32)
    useAuditKey(randomBytes(32), null, false, [])
    expect(startNewKeyedStretch(db)).toBe(2)
    write(db, 1, 10)
    useAuditKey(a, null, false, [])
    expect(startNewKeyedStretch(db, new Date(), PCS.A)).toBe(4)
    write(db, 1, 20)
    useAuditKey(a, null, false, [4])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 5, otherStretches: [{ from: 2, to: 3, pc: null }] })
  })

  it('writes into this PC’s newest stretch, adds a new stretch to the list, and records no switch-over of its own accord', () => {
    const { db } = createTestDb()
    const made = alternating(db)
    checkedAs('A', made)
    // B's stretch is the newest, so start-up starts A's (P9.52a); writes then go into it.
    expect(startKeyedChain(db)).toBe(9)
    expect(startNewKeyedStretch(db, new Date(), PCS.A)).toBe(15)
    write(db, 2, 90)
    expect(switchOvers(db)).toEqual([3, 6, 9, 12, 15])
    expect(verifyAuditChain(db)).toEqual({
      ok: true,
      entries: 17,
      otherStretches: [
        { from: 6, to: 8, pc: 'PC-B' },
        { from: 12, to: 14, pc: 'PC-B' }
      ]
    })
    edit(db, 16)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 16, reason: 'changed' })

    // With an empty list, no stretch is started by a write.
    useAuditKey(null)
    const other = createTestDb().db
    write(other, 1)
    useAuditKey(randomBytes(32), null, false, [])
    expect(startKeyedChain(other)).toBeNull()
    write(other, 1, 10)
    expect(switchOvers(other)).toEqual([])
  })

  it('leaves P9.8’s flag as it was without the list: the later stretches are checked by this PC’s key', () => {
    const { db } = createTestDb()
    const made = alternating(db)
    useAuditKey(made.keys.A, 9, true)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 12, reason: 'changed' })
  })

  it('refuses a list that doesn’t name entries', () => {
    expect(() => useAuditKey(randomBytes(32), null, false, [3, 0])).toThrow()
    expect(() => useAuditKey(randomBytes(32), null, false, [2.5])).toThrow()
  })
})
