import type { Migration } from '../migrate'

/**
 * 0013 — users and invites for username-and-password sign-in.
 *
 * A database from an earlier build may already have a `users` table (from the
 * old passkey sign-in). It is extended in place, keeping every person; anyone
 * without a password signs in after a partner resets theirs.
 */
export const migration0013: Migration = {
  id: '0013_users',
  description: 'Users with password sign-in, lockout and invites',
  up: `
CREATE TABLE IF NOT EXISTS user_invites (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash       TEXT NOT NULL UNIQUE,
  email           TEXT NOT NULL DEFAULT '',
  role            TEXT NOT NULL CHECK (role IN ('partner', 'manager', 'staff')),
  created_by      TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at      TEXT NOT NULL,
  used_at         TEXT,
  used_by_user_id INTEGER
);
`,
  run: {
    version: '1',
    apply(db) {
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()
      if (!exists) {
        db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  username             TEXT COLLATE NOCASE,
  name                 TEXT NOT NULL,
  email                TEXT NOT NULL DEFAULT '',
  role                 TEXT NOT NULL CHECK (role IN ('partner', 'manager', 'staff')),
  active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  password_hash        TEXT,
  failed_attempts      INTEGER NOT NULL DEFAULT 0,
  locked_until         TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  password_changed_at  TEXT,
  last_login           TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);`)
      } else {
        const have = new Set((db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name))
        const add: Array<[string, string]> = [
          ['username', 'TEXT COLLATE NOCASE'],
          ['email', "TEXT NOT NULL DEFAULT ''"],
          ['active', 'INTEGER NOT NULL DEFAULT 1'],
          ['password_hash', 'TEXT'],
          ['failed_attempts', 'INTEGER NOT NULL DEFAULT 0'],
          ['locked_until', 'TEXT'],
          ['must_change_password', 'INTEGER NOT NULL DEFAULT 0'],
          ['password_changed_at', 'TEXT'],
          ['last_login', 'TEXT'],
          ['created_at', 'TEXT'],
          ['updated_at', 'TEXT']
        ]
        for (const [col, type] of add) if (!have.has(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} ${type}`)
        // usernames for people from the old sign-in: the part of the email before @, made unique
        const people = db.prepare("SELECT id, email FROM users WHERE username IS NULL OR username = ''").all() as Array<{ id: number; email: string | null }>
        const taken = new Set((db.prepare('SELECT lower(username) AS u FROM users WHERE username IS NOT NULL').all() as Array<{ u: string }>).map((r) => r.u))
        for (const p of people) {
          const base = ((p.email ?? '').split('@')[0] || `user${p.id}`).toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 50) || `user${p.id}`
          let name = base.length >= 3 ? base : `${base}${p.id}`.padEnd(3, '0')
          for (let i = 2; taken.has(name); i++) name = `${base}${i}`
          taken.add(name)
          db.prepare('UPDATE users SET username = ? WHERE id = ?').run(name, p.id)
        }
      }
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username ON users(username COLLATE NOCASE)')
    }
  }
}
