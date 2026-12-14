/**
 * The import pipeline: the only entry point the IPC layer (and tests) use.
 *
 *   previewImport    extract → project → plan → report. Read-only, always.
 *                    What the run leaves out on purpose (07 §5) is applied
 *                    at each step: sheets by the adapter, clients by the
 *                    projector, and the set is bound into the plan.
 *   commitPreviewed  re-extract and re-plan inside one transaction; writes
 *                    only if the plan's fingerprint equals the reviewed one,
 *                    then settles the held email addresses the workbook
 *                    now matches to a contact (07 §7.2) and has compliance
 *                    work out the deadlines of every client written.
 *   undoImport       undo the most recent import (engine.ts), then work the
 *                    touched clients' deadlines and reference flags out again.
 *   workbookLogins   the Credentials sheet as the vault's loader takes it,
 *                    each row matched to the client the import linked, or
 *                    an orphan row to the client its held login was
 *                    attached to (07 §8 (2)).
 */
import type { ImportCommitResult, ImportOmission, ImportReport, ImportUndoResult } from '@shared/contracts/import'
import type { WorkbookLoginRow } from '@shared/contracts/references'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { activePeople, firmName, readFirm } from '../auth'
import type { Db } from '../db/connection'
import { UserFacingError } from '../ipc/errors'
import { CLIENT_REFERENCE_COLUMNS, referenceInSentence, storedCheck, clientRow } from '../records/clients/rows'
import { settleReference } from '../records/clients/reference-issues'
import { regenerateAllDeadlines } from '../records/compliance'
import { detectAdapter } from './adapters'
import type { ExtractOptions } from './adapters/master-workbook'
import type { CanonicalBundle, ImportAdapter, SourceFile } from './core/canonical'
import { commitImport, planImport, undoImport as undoInEngine, type Plan } from './core/engine'
import { project, type Projection } from './core/project'
import { buildReport, renderMarkdown } from './core/report'
import { attributeMatchedHeld } from './held'

export { describeFile } from './core/xlsx'
export { FingerprintMismatchError, UndoBlockedError, undoRefusal, listImportBatches } from './core/engine'

export type { ImportOmission } from '@shared/contracts/import'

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

/** The names Firm details give the practice: an agent field naming either is "own agent" (C6.10, P7.10f). */
function ownNames(db: Db): Pick<ExtractOptions, 'firmName' | 'firmTradingName'> {
  return { firmName: firmName(db), firmTradingName: readFirm(db)?.tradingName ?? null }
}

async function extractAndProject(db: Db, file: SourceFile, opts: ImportRunOptions, now: Date) {
  const adapter = await resolveAdapter(file)
  const today = opts.today ?? todayInLondon(now)
  // The sheets left out are the master workbook's, the one layout there is: the adapter doesn't read them.
  const extract: ExtractOptions = { today, ...ownNames(db), skipSheets: opts.omit?.sheets }
  const bundle = await adapter.extract(file, extract)
  const people = activePeople(db).map((p) => ({ id: p.id, name: p.name }))
  const projection = project(bundle, { today, people, omitClientKeys: opts.omit?.clientKeys })
  return { adapter, bundle, projection, today }
}

/** The dry run. Never writes to the database. */
export async function previewImport(db: Db, file: SourceFile, opts: ImportRunOptions = {}, now: Date = new Date()): Promise<PreviewResult> {
  const { adapter, bundle, projection, today } = await extractAndProject(db, file, opts, now)
  const plan = planImport(db, bundle.sourceSystem, projection.intents, { omitted: opts.omit })
  const report = buildReport({ bundle, projection, plan, today, now, omitted: opts.omit })
  return { adapter, bundle, projection, plan, report, markdown: renderMarkdown(report) }
}

/**
 * Commits exactly the previewed plan, with the omission it was previewed with
 * (or refuses with FingerprintMismatchError), then works out the deadlines.
 * What leaving the clients out also left out, as the projector counted it for
 * this run, goes to the batch and the audit entry with the omission, and the
 * result carries what the batch recorded. A held email address whose EMAIL_ID
 * the commit linked to a contact is marked attributed in the same transaction.
 */
export async function commitPreviewed(db: Db, actor: Actor, file: SourceFile, expectedFingerprint: string, opts: ImportRunOptions, now: Date = new Date()): Promise<ImportCommitResult> {
  const { adapter, bundle, projection, today } = await extractAndProject(db, file, opts, now)
  return db.transaction((): ImportCommitResult => {
    const done = commitImport(db, actor, bundle.sourceSystem, projection.intents, expectedFingerprint, { adapter: { id: adapter.id, version: adapter.version }, file: bundle.file, today, omitted: opts.omit, cascade: projection.leftOut.cascade }, now)
    // A held email address the workbook has matched since is now a contact: the row is settled, not left held beside it.
    attributeMatchedHeld(db, actor, bundle.sourceSystem, now)
    const touched = new Set(done.clientIds)
    const deadlines = touched.size ? regenerateAllDeadlines(db, { actor, now, trigger: 'import' }, (row) => touched.has(row.id)) : { clients: 0, added: 0, removed: 0, updated: 0 }
    return { batchId: done.batchId, totals: done.totals, clientMatching: done.clientMatching, deadlines: { clients: deadlines.clients, added: deadlines.added }, omitted: done.omitted }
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
 * id). A row whose CLIENT_ID joins no client is the import's held login
 * (07 §7.2): left out while it is held, discarded or past its date, and,
 * once a partner has attached it to a client, matched to that client by its
 * CRED_ID like any other row (07 §8 (2)), so it is not unmatched. Passwords
 * are carried here and nowhere else: a held login never had one, so an
 * attached row's password is the workbook's, read now. What an import left
 * out does not narrow it: the sheet is read whole.
 */
export async function workbookLogins(db: Db, file: SourceFile, opts: ImportRunOptions = {}, now: Date = new Date()): Promise<{ rows: WorkbookLoginRow[]; unmatched: string[] }> {
  const adapter = await resolveAdapter(file)
  const extract: ExtractOptions = { today: opts.today ?? todayInLondon(now), ...ownNames(db), withOrphanLogins: true }
  const bundle = await adapter.extract(file, extract)
  const linked = new Map<string, number>()
  for (const r of db.prepare("SELECT external_key, entity_id FROM import_links WHERE source_system = ? AND entity_table = 'clients'").all(bundle.sourceSystem) as Array<{ external_key: string; entity_id: number }>) linked.set(r.external_key, r.entity_id)
  for (const r of db.prepare('SELECT id, legacy_ref FROM clients WHERE legacy_ref IS NOT NULL').all() as Array<{ id: number; legacy_ref: string }>) if (!linked.has(r.legacy_ref)) linked.set(r.legacy_ref, r.id)
  // A held login is keyed `login:<CRED_ID>`; one a partner attached names its client.
  const attached = new Map<string, number>()
  const attachedRows = db
    .prepare("SELECT external_key, client_id FROM import_held_rows WHERE source_system = ? AND kind = 'login' AND status = 'attributed' AND client_id IS NOT NULL")
    .all(bundle.sourceSystem) as Array<{ external_key: string; client_id: number }>
  for (const r of attachedRows) attached.set(r.external_key.replace(/^login:/, ''), r.client_id)
  // The adapter gives a row that joins a client that client's key; an orphan row keeps its CLIENT_ID as written.
  const workbookClients = new Set(bundle.clients.map((c) => c.key))
  const unmatched = new Set<string>()
  const rows: WorkbookLoginRow[] = []
  for (const l of bundle.logins) {
    const attachedTo = attached.get(l.credId)
    if (attachedTo !== undefined) {
      rows.push({ ...l, clientId: attachedTo })
      continue
    }
    // An orphan row not attached (held, discarded or past its date) is the import's to triage, not the loader's.
    if (l.clientRef === null || !workbookClients.has(l.clientRef)) continue
    const clientId = linked.get(l.clientRef) ?? null
    if (clientId === null) unmatched.add(l.clientRef)
    rows.push({ ...l, clientId })
  }
  return { rows, unmatched: [...unmatched].sort() }
}
