import { resolve } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import { createBaseDatabase } from '../../scripts/base-schema'
import { applyMigrations } from '../../src/main/db/migrate'
import type { SourceRef } from '../../src/main/import/core/canonical'

/** The live v5 schema. Override with CRM_DATABASE_TS when running outside the repo. */
export const DATABASE_TS = process.env.CRM_DATABASE_TS ?? resolve(__dirname, '../../src/main/database.ts')

export function baseDb(): InstanceType<typeof Database> {
  const db = new Database(':memory:')
  createBaseDatabase(db, DATABASE_TS)
  return db
}

export function freshDb(): InstanceType<typeof Database> {
  const db = baseDb()
  applyMigrations(db)
  return db
}

export const SRC: SourceRef = { sheet: 'Test', row: 2, id: 'T-1' }

export const changes = (db: InstanceType<typeof Database>): number =>
  (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
