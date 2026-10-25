import Database from 'better-sqlite3-multiple-ciphers'
import { getLedger } from '../database'

const _dbPath = ''

export function getDbPath(): string { return _dbPath }

export function getDb(): Database.Database {
  return getLedger().db
}

export function logAction(
  userId: number | null,
  userName: string | null,
  action: string,
  tableName?: string,
  recordId?: string | number,
  oldValue?: unknown,
  newValue?: unknown
): void {
  // audit_log is the system of record. Written synchronously on the shared
  // connection, so a caller inside a transaction gets an atomic audit row.
  try {
    getDb()
      .prepare(
        `INSERT INTO audit_log (user_id, user_name, action, table_name, record_id, old_value, new_value)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        userName,
        action,
        tableName ?? null,
        recordId === undefined ? null : String(recordId),
        oldValue === undefined ? null : JSON.stringify(oldValue),
        newValue === undefined ? null : JSON.stringify(newValue)
      )
  } catch (err) {
    console.error('[audit] Failed to write audit_log:', err)
  }
}
