/**
 * Shared set-up for the import domain's tests: a practice database, a
 * fabricated master workbook in a temporary folder, and the pipeline on a
 * fixed practice day. No real client data anywhere.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'
import { actorFor, createTestDb, type TestDb } from '../../helpers/db'
import { FIXTURE_TODAY, fixtureSheets, writeFixtureWorkbook } from '../../fixtures/workbook'
import { describeFile } from '@main/import/pipeline'
import { forgetWorkbook } from '@main/import/adapters/master-workbook'
import type { SourceFile } from '@main/import/core/canonical'
import type { Db } from '@main/db/connection'

export const TODAY = FIXTURE_TODAY
export const NOW = new Date(`${TODAY}T10:00:00.000Z`)
export const partner = actorFor('partner')
export const manager = actorFor('manager')
export const staff = actorFor('staff')

const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** A temporary folder deleted when the file's tests end. */
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-import-test-'))
  dirs.push(d)
  return d
}

/** The fabricated workbook written to a temporary folder, described for the pipeline. */
export async function fixtureFile(name = 'master.xlsx', sheets = fixtureSheets()): Promise<SourceFile> {
  const path = await writeFixtureWorkbook(join(tempDir(), name), { sheets })
  forgetWorkbook()
  return describeFile(path)
}

export function freshDb(): TestDb {
  return createTestDb()
}

export const count = (db: Db, table: string, where = '1 = 1', ...params: unknown[]): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...params) as { n: number }).n

export const changes = (db: Db): number => (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

export function clientByLegacy(db: Db, legacy: string): Record<string, unknown> {
  const row = db.prepare('SELECT * FROM clients WHERE legacy_ref = ?').get(legacy) as Record<string, unknown> | undefined
  if (!row) throw new Error(`No client with workbook id ${legacy}`)
  return row
}
