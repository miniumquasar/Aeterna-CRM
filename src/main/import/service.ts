/**
 * The import domain's handlers' logic: the status the Import screen, the
 * settings section and the setup step read; the file chosen behind a token;
 * the dry run; the commit of exactly what was previewed; undo; saving the
 * report; and the workbook's passwords, handed to the vault's loader after
 * the clients' permission.
 *
 * Import is for partners (OD-4 (b)), as its route and Settings → Import are:
 * every channel here but the status refuses a manager or a member of staff,
 * and the status tells them they can do nothing and lists no imports.
 */
import { writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { ImportBatch, ImportClientMatching, ImportCommitResult, ImportFileToken, ImportLeaveOutChoices, ImportLeftOut, ImportPasswordsPreview, ImportPreview, ImportSaveReportResult, ImportStatus, ImportTableStats, ImportUndoResult } from '@shared/contracts/import'
import type { WorkbookLoginLoadResult } from '@shared/contracts/references'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import { firmName } from '../auth'
import { backupPlatform } from '../backup/platform'
import type { Db } from '../db/connection'
import { UserFacingError } from '../ipc/errors'
import { record, requiredId, requiredText } from '../ipc/input'
import { licensedFileName } from '../licence/gate'
import { loadWorkbookLogins, previewWorkbookLogins, vaultStatus } from '../references'
import { writeFileAtomic } from '../system/atomic-write'
import { ADAPTERS, detectAdapter } from './adapters'
import { forgetWorkbook, HANDLED, REQUIRED_SHEETS } from './adapters/master-workbook'
import type { SourceFile } from './core/canonical'
import { commitPreviewed, describeFile, listImportBatches, previewImport, undoImport, workbookLogins, type ImportOmission, type PreviewResult } from './pipeline'
import { importPlatform } from './platform'
import { forgetSelection, rememberSelection, selectionFor } from './selections'

const emptyTotals = (): ImportTableStats => ({ insert: 0, update: 0, unchanged: 0, link: 0, conflicts: 0 })

const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])

/**
 * What a batch left out on purpose, from its statistics (`stats_json.omitted`,
 * 07 §5): empty lists for an import made before that was recorded, or whose
 * statistics can't be read.
 */
function leftOutOf(value: unknown): ImportLeftOut {
  const body: Record<string, unknown> = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const cascade: ImportLeftOut['cascade'] = []
  for (const c of Array.isArray(body.cascade) ? (body.cascade as unknown[]) : []) {
    const row: Record<string, unknown> = typeof c === 'object' && c !== null ? (c as Record<string, unknown>) : {}
    if (typeof row.table === 'string' && typeof row.label === 'string' && typeof row.count === 'number') cascade.push({ table: row.table, label: row.label, count: row.count })
  }
  return { clientKeys: textsOf(body.clientKeys), sheets: textsOf(body.sheets), cascade }
}

function toBatch(r: Record<string, unknown>, latestCommittedId: number | null, canCommit: boolean): ImportBatch {
  let stats: { totals?: ImportTableStats; clientMatching?: ImportClientMatching; omitted?: unknown } = {}
  try {
    stats = JSON.parse(String(r.stats_json ?? '{}')) as typeof stats
  } catch {
    stats = {}
  }
  const id = Number(r.id)
  const status = r.status === 'undone' ? 'undone' : 'committed'
  return {
    id,
    fileName: String(r.file_name),
    fileSha256: String(r.file_sha256),
    fileSize: Number(r.file_size),
    adapterLabel: ADAPTERS.find((a) => a.id === r.adapter_id)?.label ?? String(r.adapter_id),
    status,
    committedAt: String(r.committed_at),
    committedBy: typeof r.committed_by === 'number' && typeof r.committed_by_name === 'string' ? { id: r.committed_by, name: r.committed_by_name } : null,
    undoneAt: (r.undone_at as string | null) ?? null,
    undoneBy: typeof r.undone_by === 'number' && typeof r.undone_by_name === 'string' ? { id: r.undone_by, name: r.undone_by_name } : null,
    totals: stats.totals ?? emptyTotals(),
    clientMatching: stats.clientMatching ?? null,
    omitted: leftOutOf(stats.omitted),
    canUndo: canCommit && status === 'committed' && id === latestCommittedId
  }
}

/** Whether any import is still in place (the setup wizard's probe). */
export function importDone(db: Db): boolean {
  return !!db.prepare("SELECT 1 FROM import_batches WHERE status = 'committed' LIMIT 1").get()
}

export function importStatus(db: Db, actor: Actor): ImportStatus {
  const partner = roleAtLeast(actor.role, 'partner')
  const rows = partner ? listImportBatches(db) : []
  const latestCommittedId = (db.prepare("SELECT MAX(id) AS id FROM import_batches WHERE status = 'committed'").get() as { id: number | null }).id
  const batches = rows.map((r) => toBatch(r, latestCommittedId, partner))
  const total = (db.prepare('SELECT COUNT(*) AS n FROM clients').get() as { n: number }).n
  const imported = (db.prepare("SELECT COUNT(DISTINCT entity_id) AS n FROM import_links WHERE entity_table = 'clients'").get() as { n: number }).n
  return {
    imported: latestCommittedId !== null,
    latest: batches.find((b) => b.id === latestCommittedId) ?? null,
    batches,
    clients: { total, imported },
    can: { preview: partner, commit: partner }
  }
}

/** Opens the file dialog and remembers the chosen file behind a token. Null when cancelled. Partners only. */
export async function chooseFile(actor: Actor, now: Date): Promise<ImportFileToken | null> {
  requireRole(actor, 'partner', 'choose a workbook to import')
  const path = await importPlatform().chooseWorkbook()
  if (!path) return null
  forgetWorkbook()
  const file = await describeFile(path)
  const adapter = await detectAdapter(file)
  const sheets = adapter ? [] : await ADAPTERS[0].sheets(file)
  const s = rememberSelection(file, now)
  return { token: s.token, fileName: file.name, size: file.size, adapter: adapter ? { id: adapter.id, label: adapter.label } : null, sheets }
}

const tokenOf = (req: unknown): string => requiredText(record(req).token, 'token', 'The file')

/** The most clients and sheets one preview may leave out (07 §5). */
export const OMIT_MAX_CLIENT_KEYS = 500
export const OMIT_MAX_SHEETS = 20

function omittedList(value: unknown, field: 'clientKeys' | 'sheets', label: string, max: number): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new UserFacingError('invalid', `${label} must be a list.`, field)
  if (value.length > max) throw new UserFacingError('invalid', `${label} can name at most ${max.toLocaleString('en-GB')}.`, field)
  const out = new Set<string>()
  for (const v of value) {
    if (typeof v !== 'string' || v.trim() === '' || v.trim().length > 64) throw new UserFacingError('invalid', `${label} must each be a name of at most 64 characters.`, field)
    out.add(v.trim())
  }
  return [...out].sort()
}

/**
 * The clients and optional sheets a preview leaves out (OD-22), sorted and
 * without repeats so two equal sets compare equal. A required sheet, or a
 * sheet the workbook doesn't have, is refused.
 */
export function omissionOf(value: unknown): ImportOmission {
  if (value === undefined || value === null) return { clientKeys: [], sheets: [] }
  if (typeof value !== 'object' || Array.isArray(value)) throw new UserFacingError('invalid', 'What to leave out must name clients or sheets.', 'omit')
  const body = value as Record<string, unknown>
  const clientKeys = omittedList(body.clientKeys, 'clientKeys', 'The clients to leave out', OMIT_MAX_CLIENT_KEYS)
  const sheets = omittedList(body.sheets, 'sheets', 'The sheets to leave out', OMIT_MAX_SHEETS)
  const required = sheets.find((sheet) => REQUIRED_SHEETS.includes(sheet))
  if (required) throw new UserFacingError('invalid', `The ${required} sheet can’t be left out: the import needs it.`, 'sheets')
  const unknown = sheets.find((sheet) => !Object.hasOwn(HANDLED, sheet))
  if (unknown) throw new UserFacingError('invalid', `The workbook has no sheet called ${unknown}.`, 'sheets')
  return { clientKeys, sheets }
}

const sameOmission = (a: ImportOmission, b: ImportOmission): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * What a preview offers to leave out (07 §5, OD-22): the optional sheets the
 * workbook has, in its order (the master workbook's, the one layout there
 * is; never a required one), and every client with an open or in-progress
 * issue that needs fixing, by CLIENT_ID, with how many. What the run leaves
 * out stays listed, so it can be brought back in; a client left out has
 * only the issues reading the workbook found, as its rows aren't checked.
 */
async function leaveOutChoices(run: PreviewResult, file: SourceFile, omit: ImportOmission): Promise<ImportLeaveOutChoices> {
  const present = (await run.adapter.sheets(file)).filter((name) => Object.hasOwn(HANDLED, name) && !REQUIRED_SHEETS.includes(name))
  const needsFixing = new Map<string, number>()
  for (const i of [...run.bundle.issues, ...run.bundle.findings, ...run.projection.findings]) {
    if (i.severity === 'error' && i.clientKey !== null && (i.status === 'open' || i.status === 'in_progress')) needsFixing.set(i.clientKey, (needsFixing.get(i.clientKey) ?? 0) + 1)
  }
  const names = new Map(run.bundle.clients.map((c) => [c.key, c.name]))
  const keys = [...new Set([...needsFixing.keys(), ...omit.clientKeys])].sort()
  return {
    sheets: [...present, ...omit.sheets.filter((name) => !present.includes(name))],
    clients: keys.map((key) => ({ key, name: names.get(key) ?? null, needsFixing: needsFixing.get(key) ?? 0 }))
  }
}

/** The dry run of the chosen file as it is on disk now, with what may be left out of it. Partners only. */
export async function preview(db: Db, actor: Actor, req: unknown, now: Date): Promise<ImportPreview> {
  requireRole(actor, 'partner', 'preview an import')
  const s = selectionFor(tokenOf(req), now)
  const omit = omissionOf(record(req).omit)
  const current = await describeFile(s.file.path)
  if (current.sha256 !== s.file.sha256) forgetWorkbook()
  s.file = current
  const run = await previewImport(db, s.file, { omit }, now)
  const canLeaveOut = await leaveOutChoices(run, s.file, omit)
  s.preview = { fingerprint: run.report.fingerprint, today: run.report.today, omit, markdown: run.markdown, sha256: s.file.sha256 }
  return { token: s.token, fingerprint: run.report.fingerprint, report: run.report, markdown: run.markdown, canLeaveOut }
}

/** Writes exactly the previewed plan. Partners only. */
export async function commit(db: Db, actor: Actor, req: unknown, now: Date): Promise<ImportCommitResult> {
  requireRole(actor, 'partner', 'import the workbook')
  const body = record(req)
  const s = selectionFor(body.token, now)
  const fingerprint = typeof body.fingerprint === 'string' ? body.fingerprint : ''
  if (!/^[0-9a-f]{64}$/.test(fingerprint) || !s.preview || s.preview.fingerprint !== fingerprint) throw new UserFacingError('conflict', 'Preview the workbook and check the report before importing it.')
  // The omission set is the preview's; a commit that names another is refused like a changed plan.
  if (body.omit !== undefined && !sameOmission(omissionOf(body.omit), s.preview.omit)) throw new UserFacingError('conflict', 'What to leave out has changed since the preview. Preview the workbook again.')
  // Against the file the report was made from: a passwords preview since then may have read a newer one.
  const current = await describeFile(s.file.path)
  if (current.sha256 !== s.preview.sha256) {
    forgetWorkbook()
    throw new UserFacingError('conflict', 'The workbook has changed since it was previewed. Preview it again.')
  }
  const done = await commitPreviewed(db, actor, current, fingerprint, { today: s.preview.today, omit: s.preview.omit }, now)
  s.preview = null
  return done
}

export function undo(db: Db, actor: Actor, req: unknown, now: Date): ImportUndoResult {
  requireRole(actor, 'partner', 'undo an import')
  const batchId = requiredId(record(req).batchId, 'batchId', 'The import')
  return undoImport(db, actor, batchId, now)
}

/** Saves the last preview's report as a Markdown file the person chooses. Partners only. */
export async function saveReport(db: Db, actor: Actor, req: unknown, now: Date): Promise<ImportSaveReportResult> {
  requireRole(actor, 'partner', 'save the import report')
  const s = selectionFor(tokenOf(req), now)
  if (!s.preview) throw new UserFacingError('conflict', 'Preview the workbook first; the report is what gets saved.')
  const suggested = licensedFileName('Import preview', 'md', firmName(db), now)
  const path = await backupPlatform().chooseSavePath({ title: 'Save the import report', defaultPath: suggested, filters: [{ name: 'Markdown', extensions: ['md'] }] })
  if (!path) return { saved: false, path: null }
  try {
    writeFileAtomic(path, s.preview.markdown)
  } catch {
    writeFileSync(path, s.preview.markdown)
  }
  recordChange(db, actor, { action: 'import.saveReport', entity: 'import_batch', entityId: null, summary: `Saved the import report for ${s.file.name} as ${basename(path)}`, after: { file: s.file.name, sha256: s.preview.sha256, fingerprint: s.preview.fingerprint, saved_as: basename(path) } }, now)
  return { saved: true, path }
}

/** The Credentials sheet as the vault would load it: outcomes and counts, never a password. Partners only. */
export async function previewPasswords(db: Db, actor: Actor, req: unknown, now: Date): Promise<ImportPasswordsPreview> {
  requireRole(actor, 'partner', 'load the workbook’s passwords')
  const s = selectionFor(tokenOf(req), now)
  const current = await describeFile(s.file.path)
  if (current.sha256 !== s.file.sha256) forgetWorkbook()
  // The import's preview keeps the hash of its own file, so this never moves what a commit checks.
  s.file = current
  const { rows, unmatched } = await workbookLogins(db, s.file, {}, now)
  const preview = previewWorkbookLogins(db, actor, { sha256: s.file.sha256, rows }, now)
  s.passwords = { fingerprint: preview.fingerprint, counts: { ...preview.counts }, at: now.getTime() }
  return { token: s.token, preview, vault: vaultStatus(db, actor, now), unmatchedClientIds: unmatched }
}

/** Loads exactly the previewed passwords into the vault, through the references domain. Partners only. */
export async function loadPasswords(db: Db, actor: Actor, req: unknown, now: Date): Promise<WorkbookLoginLoadResult> {
  requireRole(actor, 'partner', 'load the workbook’s passwords')
  const body = record(req)
  const s = selectionFor(body.token, now)
  const fingerprint = typeof body.fingerprint === 'string' ? body.fingerprint : ''
  if (!s.passwords || s.passwords.fingerprint !== fingerprint) throw new UserFacingError('conflict', 'Preview the passwords again before loading them.')
  const current = await describeFile(s.file.path)
  if (current.sha256 !== s.file.sha256) {
    forgetWorkbook()
    throw new UserFacingError('conflict', 'The workbook has changed since the passwords were previewed. Preview them again.')
  }
  const { rows } = await workbookLogins(db, s.file, {}, now)
  const result = loadWorkbookLogins(db, actor, { sha256: s.file.sha256, rows }, fingerprint, now)
  s.passwords = null
  return result
}

/** Forgets a chosen file (after the screen is done with it). */
export function forgetFile(token: string): void {
  forgetSelection(token)
}

/** How many imports a person made (they can't be removed from the practice while any names them). */
export function countImportsBy(db: Db, userId: number): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM import_batches WHERE committed_by = ? OR undone_by = ?').get(userId, userId) as { n: number }).n
}
