/**
 * The base schema for tests: the tables src/main/database.ts creates on a new
 * installation (its migrate() step), applied to a test database without
 * starting Electron. It is read from the source file itself, so the tests
 * always run against the live schema, never a copy of it.
 */
import { readFileSync } from 'node:fs'
import type { Database } from 'better-sqlite3-multiple-ciphers'

export interface BaseSchema {
  sql: string
  /** The user_version the app sets after creating the tables. */
  version: number
}

/** Reads the base schema out of database.ts. */
export function readBaseSchema(databaseTs: string): BaseSchema {
  const source = readFileSync(databaseTs, 'utf8')
  const version = Number(/const SCHEMA_VERSION\s*=\s*(\d+)/.exec(source)?.[1])
  if (!Number.isInteger(version)) throw new Error(`${databaseTs}: SCHEMA_VERSION not found`)
  const fn = source.indexOf('function migrate(')
  if (fn < 0) throw new Error(`${databaseTs}: migrate() not found`)
  // The template literal that creates the clients table is the base schema.
  let at = fn
  for (;;) {
    const open = source.indexOf('db.exec(`', at)
    if (open < 0) throw new Error(`${databaseTs}: the base schema's CREATE TABLE statements were not found`)
    const start = open + 'db.exec(`'.length
    const end = source.indexOf('`', start)
    const sql = source.slice(start, end)
    if (sql.includes('${')) throw new Error(`${databaseTs}: the base schema is not plain SQL`)
    if (/CREATE TABLE IF NOT EXISTS clients\s*\(/.test(sql)) return { sql, version }
    at = end + 1
  }
}

/** Creates the base tables in `db` and sets its user_version, as a new installation does. */
export function createBaseDatabase(db: Database, databaseTs: string): void {
  const { sql, version } = readBaseSchema(databaseTs)
  db.exec(sql)
  db.pragma(`user_version = ${version}`)
}
