/**
 * This installation's database key, kept in database-key.json beside the
 * database with owner-only permissions. Backups never contain it: a partner
 * prints it on the recovery sheet, and on a new computer (or if this file is
 * lost) it is typed back from that sheet.
 *
 * Kept as a plain file on purpose: an OS-keychain-wrapped key becomes
 * unreadable after a Windows profile reset or a move to a new PC, and then
 * the whole database is lost. Here the key travels with the app data.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { writeFileAtomic } from '../lib/atomic-write'

export interface DatabaseKeyRecord {
  /** The key the database is encrypted with; null while none is assigned yet. */
  key: string | null
  /** Set only during a key change, until it is verified. */
  pendingKey?: string
  origin: 'generated' | 'adopted'
}

export interface DatabaseKeyStore {
  read(): DatabaseKeyRecord | null
  write(record: DatabaseKeyRecord): void
}

/** 256 random bits, hex encoded. */
export const generateDatabaseKey = (): string => randomBytes(32).toString('hex')

export function databaseKeyFile(path: string): DatabaseKeyStore & { readonly path: string } {
  return {
    path,
    read() {
      try {
        const j = JSON.parse(readFileSync(path, 'utf8')) as Partial<DatabaseKeyRecord> & { version?: number }
        if (j.version !== 1) return null
        return {
          key: typeof j.key === 'string' && j.key ? j.key : null,
          pendingKey: typeof j.pendingKey === 'string' && j.pendingKey ? j.pendingKey : undefined,
          origin: j.origin === 'adopted' ? 'adopted' : 'generated'
        }
      } catch {
        return null
      }
    },
    write(record) {
      // Atomic, and retried through brief Windows antivirus locks: never half a key file.
      writeFileAtomic(path, JSON.stringify({ version: 1, ...record, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 })
    }
  }
}
