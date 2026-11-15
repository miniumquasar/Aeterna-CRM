import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AUDIT_KEY_FILE, startAuditKey, type AuditKeyStartup } from '@main/access/audit-key'
import { AUDIT_HEAD_KEY, AUDIT_KEYED_ACTION, entryHash, recordChange, useAuditKey, verifyAuditChain } from '@main/access/audit'
import type { KeyProtector } from '@main/db/key-file'
import { actorFor, createTestDb } from '../helpers/db'

type Db = ReturnType<typeof createTestDb>['db']

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-audit-key-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  useAuditKey(null)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A key store for one account: it opens only what it sealed, as DPAPI does. */
function fakeKeyStore(account: string, over: Partial<KeyProtector> = {}): KeyProtector {
  const mark = `sealed-for-${account}:`
  return {
    available: () => true,
    protect: (plain) => Buffer.from(mark + [...plain].reverse().join(''), 'utf8'),
    unprotect: (sealed) => {
      const text = sealed.toString('utf8')
      if (!text.startsWith(mark)) throw new Error('The key store did not seal this.')
      return [...text.slice(mark.length)].reverse().join('')
    },
    ...over
  }
}

function start(db: Db, file: string, protector: KeyProtector | null): { outcome: ReturnType<typeof startAuditKey>; notices: Array<[string, string]> } {
  const notices: Array<[string, string]> = []
  const deps: AuditKeyStartup = { db, file, protector, now: new Date('2026-11-15T10:00:00Z'), notice: (level, message) => notices.push([level, message]), line: () => {} }
  return { outcome: startAuditKey(deps), notices }
}

function rows(db: Db): Array<Record<string, unknown>> {
  return db.prepare('SELECT * FROM audit_log ORDER BY id').all() as Array<Record<string, unknown>>
}

function write(db: Db, n: number): void {
  for (let i = 0; i < n; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
}

describe('the audit MAC key at start-up (OD-12)', () => {
  it('makes a sealed key on first run, keys the chain, and records the switch-over in the file', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    write(db, 2)
    const { outcome, notices } = start(db, file, fakeKeyStore('pat'))
    expect(outcome).toEqual({ state: 'keyed', created: true, keyedFromId: 3 })
    expect(notices).toEqual([])
    const text = readFileSync(file, 'utf8')
    const contents = JSON.parse(text)
    expect(contents).toMatchObject({ version: 1, keyedFromId: 3, createdAt: '2026-11-15T10:00:00.000Z' })
    expect(Buffer.from(contents.wrappedKey, 'base64').toString('utf8')).toMatch(/^sealed-for-pat:[0-9a-f]{64}$/)
    expect(text).not.toMatch(/"key"/)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readdirSync(join(file, '..'))).toEqual([AUDIT_KEY_FILE])
    expect(rows(db)[2]).toMatchObject({ id: 3, action: AUDIT_KEYED_ACTION })
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4 })
  })

  it('reads the same key on the next start and doesn’t record another switch-over', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    start(db, file, fakeKeyStore('pat'))
    write(db, 2)
    const before = readFileSync(file, 'utf8')
    useAuditKey(null)
    const { outcome } = start(db, file, fakeKeyStore('pat'))
    expect(outcome).toEqual({ state: 'keyed', created: false, keyedFromId: 1 })
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(rows(db).filter((r) => r.action === AUDIT_KEYED_ACTION)).toHaveLength(1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 3 })
  })

  it('reads a chain rewritten without its switch-over as unkeyed, and doesn’t cover it with a fresh one', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    write(db, 1)
    start(db, file, fakeKeyStore('pat'))
    write(db, 1)
    // Someone with only the database key: rewrite from the switch-over on as unkeyed, and clear the cache.
    db.exec('DROP TRIGGER audit_log_append_only_update')
    const all = rows(db)
    let prev = all[0].hash as string
    for (const r of all.slice(1)) db.prepare('UPDATE audit_log SET hash = ? WHERE id = ?').run(String(r.id).padStart(64, '0'), r.id)
    let last = { id: 0, hash: '' }
    for (const r of all.slice(1)) {
      const rest: Record<string, unknown> = { ...r, action: 'tasks.update', entity: 'task', prev_hash: prev }
      delete rest.hash
      const hash = entryHash(rest as unknown as Parameters<typeof entryHash>[0])
      db.prepare("UPDATE audit_log SET action = 'tasks.update', entity = 'task', prev_hash = ?, hash = ? WHERE id = ?").run(prev, hash, r.id)
      prev = hash
      last = { id: r.id as number, hash }
    }
    db.prepare('UPDATE app_meta SET value = ? WHERE key = ?').run(JSON.stringify(last), AUDIT_HEAD_KEY)
    db.prepare("DELETE FROM app_meta WHERE key = 'audit_keyed_from'").run()
    useAuditKey(null)
    start(db, file, fakeKeyStore('pat'))
    expect(rows(db).filter((r) => r.action === AUDIT_KEYED_ACTION)).toHaveLength(0)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'unkeyed' })
  })

  it('keys afresh, and says so, when the database is older than the recorded switch-over (a restored backup)', () => {
    const file = join(tempDir(), AUDIT_KEY_FILE)
    const first = createTestDb().db
    write(first, 3)
    start(first, file, fakeKeyStore('pat'))
    expect(JSON.parse(readFileSync(file, 'utf8')).keyedFromId).toBe(4)
    useAuditKey(null)
    const restored = createTestDb().db
    write(restored, 2)
    const { outcome, notices } = start(restored, file, fakeKeyStore('pat'))
    expect(outcome).toEqual({ state: 'keyed', created: false, keyedFromId: 3 })
    expect(notices).toEqual([['info', expect.stringMatching(/from before it was keyed/)]])
    expect(JSON.parse(readFileSync(file, 'utf8')).keyedFromId).toBe(3)
    expect(verifyAuditChain(restored)).toEqual({ ok: true, entries: 3 })
  })

  it('leaves the chain unkeyed where there is no key store', () => {
    const { db } = createTestDb()
    const dir = tempDir()
    const file = join(dir, AUDIT_KEY_FILE)
    write(db, 1)
    expect(start(db, file, null).outcome).toEqual({ state: 'no_key_store' })
    expect(start(db, file, fakeKeyStore('pat', { available: () => false })).outcome).toEqual({ state: 'no_key_store' })
    expect(readdirSync(dir)).toEqual([])
    write(db, 1)
    expect(rows(db).map((r) => r.action)).toEqual(['tasks.update', 'tasks.update'])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 2 })
  })

  it('never replaces a key this account can’t unseal, and says the keyed part can’t be checked here', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    start(db, file, fakeKeyStore('pat'))
    write(db, 1)
    const before = readFileSync(file, 'utf8')
    useAuditKey(null)
    const { outcome, notices } = start(db, file, fakeKeyStore('sam'))
    expect(outcome).toEqual({ state: 'locked' })
    expect(notices).toEqual([['warning', expect.stringMatching(/can’t be checked here/)]])
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 1, reason: 'key_unavailable' })
  })

  it('treats a damaged key file as one it can’t open, and leaves it alone', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    writeFileSync(file, '{ not json')
    const { outcome, notices } = start(db, file, fakeKeyStore('pat'))
    expect(outcome).toEqual({ state: 'locked' })
    expect(notices).toHaveLength(1)
    expect(readFileSync(file, 'utf8')).toBe('{ not json')
  })
})
