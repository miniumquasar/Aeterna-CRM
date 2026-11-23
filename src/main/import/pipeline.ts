/**
 * The import pipeline: the only entry point the IPC layer (and tests) use.
 *
 *   previewImport    extract → project → plan → report. Read-only, always.
 *   commitPreviewed  re-extract and re-plan inside one transaction; writes
 *                    only if the plan's fingerprint equals the reviewed one,
 *                    then has compliance work out the deadlines of every
 *                    client written.
 *   undoImport       undo the most recent import (engine.ts), then work the
 *                    touched clients' deadlines and reference flags out again.
 *   workbookLogins   the Credentials sheet as the vault's loader takes it,
 *                    each row matched to the client the import linked.
 */
import type { ImportCommitResult, ImportReport, ImportUndoResult } from '@shared/contracts/import'
import type { WorkbookLoginRow } from '@shared/contracts/references'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { activePeople, firmName } from '../auth'
import type { Db } from '../db/connection'
import { UserFacingError } from '../ipc/errors'
import { CLIENT_REFERENCE_COLUMNS, referenceInSentence, storedCheck, clientRow } from '../records/clients/rows'
import { settleReference } from '../records/clients/reference-issues'
import { regenerateAllDeadlines } from '../records/compliance'
import { detectAdapter } from './adapters'
import type { CanonicalBundle, ImportAdapter, SourceFile } from './core/canonical'
import { commitImport, planImport, undoImport as undoInEngine, type Plan } from './core/engine'
import { project, type Projection } from './core/project'
import { buildReport, renderMarkdown } from './core/report'

export { describeFile } from './core/xlsx'
export { FingerprintMismatchError, UndoBlockedError, undoRefusal, listImportBatches } from './core/engine'

/**
 * What a partner chose to leave out of an import (07 §5, OD-22): clients by
 * the workbook's CLIENT_ID, and optional sheets by name (never a required
 * one). Each list is sorted and without repeats, so two equal sets compare
 * equal.
 */
export interface ImportOmission {
  clientKeys: string[]
  sheets: string[]
}

export interface ImportRunOptions {
  /** The practice's calendar day; defaults to today. Fixed in tests for reproducible plans. */
  today?: CivilDate
  /** Clients and sheets left out on purpose; the preview's set is replayed at commit. */
  omit?: ImportOmission
}

export interface PreviewResult {
  adapter: ImportAdapter
  bundle: CanonicalBundle
  projection: Projection
  plan: Plan
  report: ImportReport
  markdown: string
}

async function resolveAdapter(file: SourceFile): Promise<ImportAdapter> {
  const adapter = await detectAdapter(file)
  if (!adapter) throw new UserFacingError('invalid', `${file.name} isn’t laid out like the master workbook, so it can’t be imported. Choose the workbook itself, not a copy saved in another format.`)
  return adapter
}

async function extractAndProject(db: Db, file: SourceFile, opts: ImportRunOptions, now: Date) {
  const adapter = await resolveAdapter(file)
  const today = opts.today ?? todayInLondon(now)
  const bundle = await adapter.extract(file, { today, firmName: firmName(db) })
  const people = activePeople(db).map((p) => ({ id: p.id, name: p.name }))
  const projection = project(bundle, { today, people })
  return { adapter, bundle, projection, today }
}

/** The dry run. Never writes to the database. */
export async function previewImport(db: Db, file: SourceFile, opts: ImportRunOptions = {}, now: Date = new Date()): Promise<PreviewResult> {
  const { adapter, bundle, projection, today } = await extractAndProject(db, file, opts, now)
  const plan = planImport(db, bundle.sourceSystem, projection.intents)
  const report = buildReport({ bundle, projection, plan, today, now })
  return { adapter, bundle, projection, plan, report, markdown: renderMarkdown(report) }
}

/** Commits exactly the previewed plan (or refuses with FingerprintMismatchError), then works out the deadlines. */
export async function commitPreviewed(db: Db, actor: Actor, file: SourceFile, expectedFingerprint: string, opts: ImportRunOptions, now: Date = new Date()): Promise<ImportCommitResult> {
  const { adapter, bundle, projection, today } = await extractAndProject(db, file, opts, now)
  return db.transaction((): ImportCommitResult => {
    const done = commitImport(db, actor, bundle.sourceSystem, projection.intents, expectedFingerprint, { adapter: { id: adapter.id, version: adapter.version }, file: bundle.file, today }, now)
    const touched = new Set(done.clientIds)
    const deadlines = touched.size ? regenerateAllDeadlines(db, { actor, now, trigger: 'import' }, (row) => touched.has(row.id)) : { clients: 0, added: 0, removed: 0, updated: 0 }
    return { batchId: done.batchId, totals: done.totals, clientMatching: done.clientMatching, deadlines: { clients: deadlines.clients, added: deadlines.added } }
  })()
}

/** The flags beside a client's references, worked out afresh from what the record holds now. */
function resettleClientReferences(db: Db, actor: Actor, clientId: number, now: Date): void {
  const row = clientRow(db, clientId)
  if (!row) return
  for (const [field, spec] of Object.entries(CLIENT_REFERENCE_COLUMNS)) {
    settleReference(db, { entity: 'client', entityId: clientId, field: spec.column, clientId, what: referenceInSentence(field as keyof typeof CLIENT_REFERENCE_COLUMNS) }, storedCheck(row, field as keyof typeof CLIENT_REFERENCE_COLUMNS), actor.id, now)
  }
}

/** Undoes the most recent import, then brings the touched clients' deadlines and reference flags back in line. */
export function undoImport(db: Db, actor: Actor, batchId: number, now: Date = new Date()): ImportUndoResult {
  return db.transaction((): ImportUndoResult => {
    const done = undoInEngine(db, actor, batchId, now)
    const touched = new Set(done.clientIds)
    for (const id of touched) resettleClientReferences(db, actor, id, now)
    if (touched.size) regenerateAllDeadlines(db, { actor, now, trigger: 'import' }, (row) => touched.has(row.id))
    return { batchId: done.batchId, reverted: done.reverted }
  })()
}

/**
 * The Credentials sheet's rows for the vault's loader, each matched to the
 * client the import linked (or the client whose record keeps the workbook
 * id). Passwords are carried here and nowhere else.
 */
export async function workbookLogins(db: Db, file: SourceFile, opts: ImportRunOptions = {}, now: Date = new Date()): Promise<{ rows: WorkbookLoginRow[]; unmatched: string[] }> {
  const adapter = await resolveAdapter(file)
  const bundle = await adapter.extract(file, { today: opts.today ?? todayInLondon(now), firmName: firmName(db) })
  const linked = new Map<string, number>()
  for (const r of db.prepare("SELECT external_key, entity_id FROM import_links WHERE source_system = ? AND entity_table = 'clients'").all(bundle.sourceSystem) as Array<{ external_key: string; entity_id: number }>) linked.set(r.external_key, r.entity_id)
  for (const r of db.prepare('SELECT id, legacy_ref FROM clients WHERE legacy_ref IS NOT NULL').all() as Array<{ id: number; legacy_ref: string }>) if (!linked.has(r.legacy_ref)) linked.set(r.legacy_ref, r.id)
  const unmatched = new Set<string>()
  const rows = bundle.logins.map((l) => {
    const clientId = l.clientRef ? (linked.get(l.clientRef) ?? null) : null
    if (clientId === null && l.clientRef) unmatched.add(l.clientRef)
    return { ...l, clientId }
  })
  return { rows, unmatched: [...unmatched].sort() }
}
