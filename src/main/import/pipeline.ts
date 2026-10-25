/**
 * Import pipeline — the only entry point the IPC layer and CLI use.
 *
 *   previewImport  : extract → project → plan → report.  Read-only, always.
 *   commitPreviewed: re-extract and re-plan inside one transaction; writes only
 *                    if the plan fingerprint equals the reviewed one.
 *   rollbackImport : undo the most recent committed batch (see engine).
 */

import { createHash } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { basename } from 'node:path'
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { ImportReport } from '../../shared/types'
import { detectAdapter, getAdapter } from './adapters'
import type { CanonicalBundle, ImportAdapter, SourceFile } from './core/canonical'
import { commitImport, planImport, type CommitResult, type Plan } from './core/engine'
import { project, type Projection } from './core/project'
import { buildReport, renderMarkdown } from './core/report'
import { todayIso, type IsoDate } from './core/rules'

export { rollbackImport, listImportBatches, FingerprintMismatchError, RollbackBlockedError } from './core/engine'

export interface ImportRunOptions {
  /** Force a specific adapter instead of auto-detection. */
  adapterId?: string
  /** The practice's calendar day; defaults to today. Fixed in tests for reproducible plans. */
  today?: IsoDate
  /** Write auth codes, personal codes and gateway user ids. Only when the DB is keyed. */
  includeSensitive?: boolean
}

export interface PreviewResult {
  bundle: CanonicalBundle
  projection: Projection
  plan: Plan
  report: ImportReport
  markdown: string
}

export async function describeFile(path: string): Promise<SourceFile> {
  const size = statSync(path).size
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('end', resolve).on('error', reject)
  })
  return { path, name: basename(path), size, sha256: hash.digest('hex') }
}

async function resolveAdapter(file: SourceFile, adapterId?: string): Promise<ImportAdapter> {
  const adapter = adapterId ? getAdapter(adapterId) : await detectAdapter(file)
  if (!adapter) throw new Error(adapterId ? `Unknown import adapter "${adapterId}"` : `No import adapter recognises ${file.name}`)
  return adapter
}

async function extractAndProject(file: SourceFile, opts: ImportRunOptions) {
  const adapter = await resolveAdapter(file, opts.adapterId)
  const today = opts.today ?? todayIso()
  const includeSensitive = opts.includeSensitive ?? false
  const bundle = await adapter.extract(file, { today })
  const projection = project(bundle, { today, includeSensitive })
  return { adapter, bundle, projection, today, includeSensitive }
}

/** Dry run. Never writes to the database. */
export async function previewImport(db: Database, file: SourceFile, opts: ImportRunOptions = {}): Promise<PreviewResult> {
  const { bundle, projection, today, includeSensitive } = await extractAndProject(file, opts)
  const plan = planImport(db, bundle.sourceSystem, projection.intents)
  const report = buildReport({ bundle, projection, plan, today, includeSensitive })
  return { bundle, projection, plan, report, markdown: renderMarkdown(report) }
}

/** Commits exactly the previewed plan, or throws FingerprintMismatchError. */
export async function commitPreviewed(
  db: Database, file: SourceFile, expectedFingerprint: string, committedBy: string | null, opts: ImportRunOptions = {}
): Promise<CommitResult> {
  const { adapter, bundle, projection, today, includeSensitive } = await extractAndProject(file, opts)
  return commitImport(db, bundle.sourceSystem, projection.intents, expectedFingerprint, {
    adapter: { id: adapter.id, version: adapter.version },
    file: bundle.file,
    options: { today, includeSensitive },
    committedBy
  })
}
