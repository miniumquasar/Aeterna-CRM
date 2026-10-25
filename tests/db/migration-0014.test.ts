import { describe, expect, it } from 'vitest'
import { applyMigrations } from '../../src/main/db/migrate'
import { MIGRATIONS } from '../../src/main/db/migrations'
import { baseDb, freshDb } from '../import/helpers'

const EXPERIMENTAL = ['dids', 'homomorphic_shares', 'merkle_dag', 'verifiable_credentials', 'verifiable_plugins', 'zk_sessions']

/** The six tables exactly as earlier builds created them. */
const EARLIER_BUILD_DDL = `
CREATE TABLE dids (id INTEGER PRIMARY KEY AUTOINCREMENT, did TEXT NOT NULL UNIQUE, controller TEXT, key_type TEXT NOT NULL,
  public_key TEXT NOT NULL, private_key TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE verifiable_credentials (id INTEGER PRIMARY KEY AUTOINCREMENT, vc_id TEXT NOT NULL UNIQUE, issuer_did TEXT NOT NULL,
  subject_did TEXT NOT NULL, type TEXT NOT NULL, credential_data TEXT NOT NULL, proof TEXT NOT NULL, revoked INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE zk_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, session_token TEXT NOT NULL UNIQUE, challenge TEXT NOT NULL,
  verified INTEGER DEFAULT 0, did_reference TEXT, expires_at TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE homomorphic_shares (id INTEGER PRIMARY KEY AUTOINCREMENT, client_ref TEXT NOT NULL, ciphertext_buffer BLOB NOT NULL,
  param_scheme TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE merkle_dag (cid TEXT PRIMARY KEY, parent_cid TEXT, signature TEXT NOT NULL, payload_crdt TEXT NOT NULL, timestamp TEXT DEFAULT (datetime('now')));
CREATE TABLE verifiable_plugins (id INTEGER PRIMARY KEY AUTOINCREMENT, vc_id TEXT NOT NULL UNIQUE, wasm_blob BLOB NOT NULL,
  capabilities TEXT NOT NULL, status TEXT DEFAULT 'active', installed_at TEXT DEFAULT (datetime('now')));
`

const present = (db: ReturnType<typeof baseDb>): string[] =>
  (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${EXPERIMENTAL.map(() => '?').join(', ')}) ORDER BY name`)
    .all(...EXPERIMENTAL) as Array<{ name: string }>).map((r) => r.name)

describe('migration 0014 — experimental tables dropped', () => {
  it('drops all six from a database made by an earlier build, private key included', () => {
    const db = baseDb()
    applyMigrations(db, MIGRATIONS.filter((m) => m.id < '0014'))
    db.exec(EARLIER_BUILD_DDL)
    db.prepare("INSERT INTO dids (did, key_type, public_key, private_key) VALUES ('did:key:test', 'Ed25519', 'pub', 'plain-text-private-key')").run()
    expect(present(db)).toEqual(EXPERIMENTAL)

    expect(applyMigrations(db)).toEqual(['0014_drop_experimental', '0015_access_integrity', '0016_email_backups', '0017_setup', '0018_people', '0019_activity', '0020_audit_seals', '0021_no_longer_clients'])
    expect(present(db)).toEqual([])
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(applyMigrations(db)).toEqual([])
  })

  it('never creates them on a new installation', () => {
    expect(present(freshDb())).toEqual([])
  })
})
