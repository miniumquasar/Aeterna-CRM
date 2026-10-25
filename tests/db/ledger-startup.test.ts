/**
 * The real startup path — initializeLedger() from src/main/database.ts — with
 * Electron's app/dialog, electron-store and the legacy encryption service mocked.
 * Skipped where src/main/database.ts is absent (it lives only in the app repo).
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEV_ONLY_KEY, openWithKey } from '../../src/main/db/open-database'
import { createBaseDatabase } from '../../scripts/base-schema'

const DATABASE_TS = resolve(__dirname, '../../src/main/database.ts')
const state = vi.hoisted(() => ({ dir: '', errors: [] as Array<[string, string]> }))
vi.mock('electron', () => ({
  app: { getPath: () => state.dir },
  dialog: { showErrorBox: (title: string, message: string) => { state.errors.push([title, message]) } }
}))
vi.mock('electron-store', () => ({ default: class { get(): undefined { return undefined } } }))
vi.mock('../../src/main/services/encryption', () => ({
  SovereignEncryption: { unwrapDataKey: () => { throw new Error('no legacy key') } }
}))

const opens = (path: string, key: string | null): boolean => {
  try {
    openWithKey(path, key).close()
    return true
  } catch {
    return false
  }
}
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex')

describe.skipIf(!existsSync(DATABASE_TS))('initializeLedger (real startup path)', () => {
  let ledger: typeof import('../../src/main/database') | null = null
  const start = async (): Promise<typeof import('../../src/main/database')> => {
    vi.resetModules()
    ledger = await import('../../src/main/database')
    return ledger
  }
  beforeEach(() => {
    state.dir = mkdtempSync(join(tmpdir(), 'ledger-start-'))
    state.errors = []
    delete process.env.AETERNA_DB_KEY
  })
  afterEach(() => {
    ledger?.closeLedger()
    ledger = null
    delete process.env.AETERNA_DB_KEY
  })

  it('a fresh install gets its own key and the full schema', async () => {
    const h = (await start()).initializeLedger()
    expect(h).toMatchObject({ mode: 'encrypted', keySource: 'new' })
    expect(h.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('clients', 'compliance_periods', 'licence_markers')").get()).toEqual({ n: 3 })
    ledger!.closeLedger()
    const key = (JSON.parse(readFileSync(join(state.dir, 'database-key.json'), 'utf8')) as { key: string }).key
    expect(opens(join(state.dir, 'aeterna.db'), key)).toBe(true)
    expect(opens(join(state.dir, 'aeterna.db'), DEV_ONLY_KEY)).toBe(false)
  })

  it('an existing development-key database moves to its own key with its data', async () => {
    const path = join(state.dir, 'aeterna.db')
    const db = openWithKey(path, DEV_ONLY_KEY)
    createBaseDatabase(db, DATABASE_TS)
    db.prepare("INSERT INTO clients (ref, client_name) VALUES ('T1', 'Test Ltd')").run()
    db.close()
    const h = (await start()).initializeLedger()
    expect(h).toMatchObject({ mode: 'encrypted', keySource: 'key-file' })
    expect(h.db.prepare("SELECT client_name FROM clients WHERE ref = 'T1'").get()).toEqual({ client_name: 'Test Ltd' })
    expect(opens(path, DEV_ONLY_KEY)).toBe(false)
  })

  it('a database no key opens is reported as locked and left exactly as it was', async () => {
    const path = join(state.dir, 'aeterna.db')
    const db = openWithKey(path, 'a key this computer does not have')
    db.exec('CREATE TABLE precious (x)')
    db.close()
    const before = sha(path)
    const h = (await start()).initializeLedger()
    expect(h).toMatchObject({ mode: 'locked', path })
    expect(sha(path)).toBe(before)
    expect(readdirSync(state.dir).filter((f) => /corrupt|damaged/.test(f))).toEqual([])
    // No blocking box before the window: the sign-in screen explains it and unlocks with the recovery sheet.
    expect(state.errors).toEqual([])
    expect(h.notice).toMatch(/recovery sheet/)
  })

  it('AETERNA_DB_KEY stays user-managed: used as given, no key file written', async () => {
    process.env.AETERNA_DB_KEY = 'MY-OWN-KEY'
    const h = (await start()).initializeLedger()
    expect(h).toMatchObject({ mode: 'encrypted', keySource: 'env' })
    expect(existsSync(join(state.dir, 'database-key.json'))).toBe(false)
  })
})
