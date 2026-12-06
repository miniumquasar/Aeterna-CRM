/**
 * P4.17 (D-11): hold file size and line length at the level the tree had when the test landed.
 *
 * What counts: every file git lists in the working copy (tracked, or new and not ignored:
 * `git ls-files --cached --others --exclude-standard`) whose name ends in one of CODE_EXTENSIONS,
 * outside `docs/` and `recovered-from-claude-chat/` (D-13), less GENERATED (written by a command,
 * never by hand). JSON (fixtures and the lock file), Markdown and files with no extension (the
 * hook in `.githooks/`) are not counted. A line is what an editor shows: the text split at each
 * line feed, a carriage return before it left out and nothing counted after a final line feed;
 * its length is in characters (code points), so an accented letter counts once.
 *
 * Two rules, each named with the file and line that breaks it:
 *  - No file passes MAX_LINES (800). The files already over it are held in LARGE_FILES at the
 *    length they had, and may not grow; one that falls to 800 or fewer leaves the list in the same
 *    commit, and a task that shortens one may lower its figure (docs/06_Plan.md, rule 8).
 *  - No line over MAX_LINE_LENGTH (250) is added. LONG_LINES holds, for each file that has any,
 *    how many it has; a file may not gain one, and a task that shortens some lowers the figure in
 *    the same commit (rule 8). Nothing may raise either list.
 *
 * It is a test, not a lint rule, so that a pass with "no lint warnings" keeps meaning something.
 * It reads the files when it runs, so it is related to no source file: the pre-commit hook and the
 * gate run it when it changes, and the full run at each merge runs it against everything.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')
const MAX_LINES = 800
const MAX_LINE_LENGTH = 250
const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.css', '.html', '.py', '.sh', '.yml', '.yaml'] as const
const SKIPPED_FOLDERS = ['docs/', 'recovered-from-claude-chat/'] as const
/** Written by a command: `UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts` (OD-60). */
const GENERATED: readonly string[] = ['src/main/db/schema.generated.ts']

/** The files over MAX_LINES on 2 Dec 2026, each with its length then. Lower a figure, never raise one. */
const LARGE_FILES: Readonly<Record<string, number>> = {
  'scripts/release/windows-acceptance.mjs': 845,
  'src/main/app/auto-close.ts': 949,
  'src/main/app/lease.ts': 879,
  'src/main/import/adapters/master-workbook.ts': 1274,
  'src/main/integrations/hmrc/notices.ts': 1025,
  'src/main/integrations/hmrc/preview.ts': 1058,
  'src/main/integrations/hmrc/sync/facts.ts': 1209,
  'src/main/integrations/hmrc/sync/service.ts': 2021,
  'src/main/integrations/hmrc/sync/store.ts': 1035,
  'src/main/ipc/hmrc.ts': 2913,
  'src/main/records/clients/clients.ts': 802,
  'src/main/records/clients/registers.ts': 1010,
  'src/main/records/compliance/deadlines.ts': 1964,
  'src/main/records/compliance/health.ts': 991,
  'src/main/records/compliance/stop.ts': 866,
  'src/main/references/vault.ts': 1101,
  'src/renderer/src/screens/system/DesignGallery.tsx': 1114,
  'src/shared/contracts/clients.ts': 839,
  'src/shared/contracts/compliance.ts': 1182,
  'src/shared/contracts/hmrc.ts': 1955,
  'src/shared/domain/accounting-periods.ts': 872,
  'src/shared/domain/deadline-plan.ts': 1509,
  'src/shared/domain/deadlines.ts': 1878,
  'src/shared/theme/palettes.ts': 846,
  'tests/main/app/auto-close.test.ts': 1018,
  'tests/main/app/lease-strict.test.ts': 937,
  'tests/main/audit.test.ts': 811,
  'tests/main/compliance/deadlines.test.ts': 2047,
  'tests/main/compliance/health.test.ts': 1051,
  'tests/main/compliance/hmrc-facts.test.ts': 904,
  'tests/main/import/workbook.test.ts': 1744,
  'tests/main/integrations/hmrc/faults.test.ts': 2986,
  'tests/main/integrations/hmrc/handlers.test.ts': 3284,
  'tests/main/integrations/hmrc/itsa-sync.test.ts': 1512,
  'tests/main/integrations/hmrc/matrix.test.ts': 920,
  'tests/main/integrations/hmrc/notices.test.ts': 1085,
  'tests/main/integrations/hmrc/preview.test.ts': 845,
  'tests/main/integrations/hmrc/sync.test.ts': 1205,
  'tests/main/migrate.test.ts': 1399,
  'tests/main/release/packaging.test.ts': 856,
  'tests/main/schema.test.ts': 1155,
  'tests/main/startup-sync-guard.test.ts': 1176,
  'tests/renderer/import/corrections.test.tsx': 982,
  'tests/renderer/integrations/hmrc/client.test.tsx': 816,
  'tests/shared/compliance/deadline-plan.test.ts': 2003,
  'tests/shared/compliance/deadlines.test.ts': 1393,
  'tools/licence-generator/commands.ts': 873
}

/** The lines over MAX_LINE_LENGTH on 2 Dec 2026, by file. Lower a figure, never raise one. */
const LONG_LINES: Readonly<Record<string, number>> = {
  'scripts/release/windows-acceptance.mjs': 10,
  'src/main/app/cross-domain.ts': 1,
  'src/main/app/window.ts': 1,
  'src/main/backup/service.ts': 1,
  'src/main/db/migrations/1200_integrations/1220_hmrc_payment_journeys.ts': 1,
  'src/main/db/migrations/1200_integrations/1231_hmrc_identity_fp.ts': 1,
  'src/main/db/migrations/1200_integrations/index.ts': 1,
  'src/main/email/transports.ts': 2,
  'src/main/import/adapters/master-workbook.ts': 15,
  'src/main/import/core/engine.ts': 7,
  'src/main/import/core/project.ts': 6,
  'src/main/import/core/report.ts': 1,
  'src/main/import/pipeline.ts': 2,
  'src/main/import/service.ts': 2,
  'src/main/integrations/assistant/context.ts': 4,
  'src/main/integrations/assistant/tools.ts': 2,
  'src/main/integrations/companies-house/client.ts': 1,
  'src/main/integrations/companies-house/preview.ts': 1,
  'src/main/integrations/companies-house/service.ts': 1,
  'src/main/integrations/hmrc/oauth/loopback.ts': 1,
  'src/main/integrations/hmrc/preview.ts': 1,
  'src/main/integrations/hmrc/relationships.ts': 2,
  'src/main/integrations/hmrc/vat-return.ts': 1,
  'src/main/ipc/analytics.ts': 1,
  'src/main/ipc/comms.ts': 1,
  'src/main/ipc/hmrc.ts': 1,
  'src/main/ipc/references.ts': 1,
  'src/main/records/analytics/practice-report.ts': 1,
  'src/main/records/analytics/risk.ts': 1,
  'src/main/records/analytics/security.ts': 1,
  'src/main/records/comms/communications.ts': 8,
  'src/main/records/comms/documents-folder.ts': 1,
  'src/main/records/comms/documents.ts': 1,
  'src/main/records/comms/templates.ts': 4,
  'src/main/records/compliance/facts.ts': 1,
  'src/main/records/compliance/health.ts': 1,
  'src/main/records/compliance/manual.ts': 2,
  'src/main/records/compliance/stop.ts': 1,
  'src/main/records/compliance/sweep.ts': 1,
  'src/main/records/insights/home.ts': 1,
  'src/main/records/work/invoices.ts': 4,
  'src/main/records/work/receipts.ts': 2,
  'src/main/records/work/settings.ts': 1,
  'src/main/records/work/wip.ts': 1,
  'src/main/references/authorisations.ts': 3,
  'src/main/references/identifiers.ts': 1,
  'src/main/references/practice.ts': 1,
  'src/main/references/sheet.ts': 2,
  'src/main/references/vault-sheet.ts': 2,
  'src/main/references/vault.ts': 8,
  'src/main/references/workbook.ts': 2,
  'src/renderer/index.html': 1,
  'src/renderer/src/components/charts/Charts.tsx': 2,
  'src/renderer/src/components/ui/SearchInput.tsx': 1,
  'src/renderer/src/components/ui/Tabs.tsx': 1,
  'src/renderer/src/navigation/routes.ts': 12,
  'src/renderer/src/screens/about/guides.ts': 4,
  'src/renderer/src/screens/aml/useIssueDialog.ts': 1,
  'src/renderer/src/screens/assistant/AssistantKitView.tsx': 1,
  'src/renderer/src/screens/assistant/AssistantScreenView.tsx': 1,
  'src/renderer/src/screens/clients/ClientEditDialogView.tsx': 2,
  'src/renderer/src/screens/clients/dialogs/ContactDialogView.tsx': 1,
  'src/renderer/src/screens/clients/dialogs/PayrollDialogs.tsx': 2,
  'src/renderer/src/screens/clients/dialogs/PensionDialog.tsx': 1,
  'src/renderer/src/screens/clients/tabs/OverviewTabView.tsx': 1,
  'src/renderer/src/screens/clients/tabs/RegistersTabView.tsx': 1,
  'src/renderer/src/screens/clients/useClientEditDialog.ts': 1,
  'src/renderer/src/screens/comms/ClientDocumentsTabView.tsx': 1,
  'src/renderer/src/screens/comms/CommsKitView.tsx': 1,
  'src/renderer/src/screens/comms/CommunicationsScreenView.tsx': 2,
  'src/renderer/src/screens/comms/useClientDocumentsTab.ts': 1,
  'src/renderer/src/screens/comms/useCommsKit.ts': 1,
  'src/renderer/src/screens/comms/useComposeDialog.ts': 2,
  'src/renderer/src/screens/comms/useLogDialog.ts': 1,
  'src/renderer/src/screens/companies-house/ChangesTab.tsx': 1,
  'src/renderer/src/screens/companies-house/ClientCompaniesHouseTabView.tsx': 6,
  'src/renderer/src/screens/companies-house/UpdateFromCompaniesHouseDialogView.tsx': 1,
  'src/renderer/src/screens/companies-house/kit.tsx': 1,
  'src/renderer/src/screens/companies-house/useUpdateFromCompaniesHouseDialog.ts': 1,
  'src/renderer/src/screens/companies-house/useWatch.ts': 1,
  'src/renderer/src/screens/compliance/DeadlinesScreenView.tsx': 1,
  'src/renderer/src/screens/compliance/periods/useAccountingPeriods.ts': 2,
  'src/renderer/src/screens/compliance/useClientAmlTab.ts': 1,
  'src/renderer/src/screens/compliance/useSubmissionDialog.ts': 1,
  'src/renderer/src/screens/data/DataExplorerView.tsx': 1,
  'src/renderer/src/screens/data/IssuesScreenView.tsx': 1,
  'src/renderer/src/screens/data/useDataExplorer.ts': 1,
  'src/renderer/src/screens/forecast/ForecastScreenView.tsx': 8,
  'src/renderer/src/screens/hmrc/settings/ApiLogView.tsx': 3,
  'src/renderer/src/screens/hmrc/settings/DiagnosticsView.tsx': 1,
  'src/renderer/src/screens/hmrc/settings/HmrcSettingsView.tsx': 2,
  'src/renderer/src/screens/hmrc/settings/ReportView.tsx': 2,
  'src/renderer/src/screens/hmrc/settings/ShadowView.tsx': 1,
  'src/renderer/src/screens/hmrc/vat/useVatReturn.ts': 1,
  'src/renderer/src/screens/home/HomeScreenView.tsx': 2,
  'src/renderer/src/screens/import/ImportFlowView.tsx': 5,
  'src/renderer/src/screens/import/ImportKitView.tsx': 4,
  'src/renderer/src/screens/import/ImportScreen.tsx': 3,
  'src/renderer/src/screens/import/LoginsTab.tsx': 2,
  'src/renderer/src/screens/import/PasswordsPanelView.tsx': 3,
  'src/renderer/src/screens/import/useHeldEmails.ts': 1,
  'src/renderer/src/screens/import/usePasswordsPanel.ts': 1,
  'src/renderer/src/screens/practice/ClientReferencesTabView.tsx': 4,
  'src/renderer/src/screens/practice/LoginDialogView.tsx': 1,
  'src/renderer/src/screens/practice/PracticeScreenView.tsx': 3,
  'src/renderer/src/screens/practice/useAuthorisationDialog.ts': 1,
  'src/renderer/src/screens/practice/useVaultPanel.ts': 1,
  'src/renderer/src/screens/reports/ReportsScreenView.tsx': 8,
  'src/renderer/src/screens/risk/RiskScreenView.tsx': 5,
  'src/renderer/src/screens/risk/useRiskScreen.ts': 1,
  'src/renderer/src/screens/security/AuditLogTabView.tsx': 2,
  'src/renderer/src/screens/security/OverviewTabView.tsx': 1,
  'src/renderer/src/screens/security/SignInHistoryView.tsx': 1,
  'src/renderer/src/screens/settings/BackupsSectionView.tsx': 1,
  'src/renderer/src/screens/settings/CompaniesHouseSectionView.tsx': 5,
  'src/renderer/src/screens/settings/DataFolderBlock.tsx': 1,
  'src/renderer/src/screens/settings/EmailSectionView.tsx': 1,
  'src/renderer/src/screens/settings/NotificationsSectionView.tsx': 4,
  'src/renderer/src/screens/settings/VaultSectionView.tsx': 2,
  'src/renderer/src/screens/settings/useBackupsSection.ts': 1,
  'src/renderer/src/screens/settings/useCompaniesHouseSection.ts': 1,
  'src/renderer/src/screens/settings/useEmailSection.ts': 1,
  'src/renderer/src/screens/settings/useVaultSection.ts': 1,
  'src/renderer/src/screens/setup/LicenceStepView.tsx': 2,
  'src/renderer/src/screens/setup/VaultStepView.tsx': 1,
  'src/renderer/src/screens/setup/useVaultStep.ts': 1,
  'src/renderer/src/screens/system/DesignGallery.tsx': 1,
  'src/renderer/src/screens/work/BillingSettingsDialogView.tsx': 1,
  'src/renderer/src/screens/work/ClientWorkTabView.tsx': 4,
  'src/renderer/src/screens/work/InvoicesTabView.tsx': 5,
  'src/renderer/src/screens/work/OwedTabView.tsx': 2,
  'src/renderer/src/screens/work/TasksScreenView.tsx': 1,
  'src/renderer/src/screens/work/WipScreenView.tsx': 4,
  'src/renderer/src/screens/work/billingState.ts': 1,
  'src/renderer/src/screens/work/useClientWorkTab.ts': 1,
  'src/renderer/src/screens/work/useInvoiceDialog.ts': 4,
  'src/renderer/src/screens/work/useInvoiceEditor.ts': 2,
  'src/renderer/src/screens/work/useReceiptDialog.ts': 3,
  'src/renderer/src/screens/work/useWipDialog.ts': 1,
  'src/renderer/src/styles/glass.css': 1,
  'src/shared/contracts/import-dictionary.ts': 72,
  'src/shared/domain/accounting-periods.ts': 4,
  'src/shared/domain/deadlines.ts': 3,
  'src/shared/domain/reference-types.ts': 2,
  'src/shared/domain/references.ts': 8,
  'src/shared/ipc/events.ts': 1,
  'tests/fixtures/workbook.ts': 3,
  'tests/main/access-matrix.test.ts': 1,
  'tests/main/access/hmrc.test.ts': 1,
  'tests/main/aml/issues.test.ts': 2,
  'tests/main/analytics/security.test.ts': 1,
  'tests/main/comms/email.test.ts': 4,
  'tests/main/comms/templates.test.ts': 1,
  'tests/main/compliance/hmrc-facts.test.ts': 1,
  'tests/main/compliance/stop.test.ts': 1,
  'tests/main/import/engine.test.ts': 3,
  'tests/main/import/explorer.test.ts': 2,
  'tests/main/import/held.test.ts': 1,
  'tests/main/import/ipc.test.ts': 1,
  'tests/main/import/workbook.test.ts': 24,
  'tests/main/insights/activity.test.ts': 1,
  'tests/main/insights/scheduler.test.ts': 1,
  'tests/main/integrations/assistant.test.ts': 3,
  'tests/main/integrations/handlers.test.ts': 3,
  'tests/main/integrations/helpers.ts': 4,
  'tests/main/integrations/hmrc/itsa-sync.test.ts': 1,
  'tests/main/integrations/hmrc/notices.test.ts': 1,
  'tests/main/integrations/hmrc/relationships.test.ts': 1,
  'tests/main/integrations/hmrc/vat.test.ts': 1,
  'tests/main/integrations/stream.test.ts': 1,
  'tests/main/integrations/watch.test.ts': 1,
  'tests/main/migrate.test.ts': 2,
  'tests/main/references/authorisations.test.ts': 2,
  'tests/main/references/identifiers.test.ts': 1,
  'tests/main/references/vault.test.ts': 1,
  'tests/main/release/packaging.test.ts': 1,
  'tests/main/schema.test.ts': 2,
  'tests/main/work/invoices.test.ts': 5,
  'tests/main/work/tasks.test.ts': 1,
  'tests/main/work/wip.test.ts': 1,
  'tests/renderer/aml/screens.test.tsx': 8,
  'tests/renderer/aml/screenshots.mjs': 4,
  'tests/renderer/analytics/screens.test.tsx': 1,
  'tests/renderer/analytics/screenshots.mjs': 1,
  'tests/renderer/backup/screens.test.tsx': 2,
  'tests/renderer/clients/screenshots.mjs': 1,
  'tests/renderer/comms/screens.test.tsx': 9,
  'tests/renderer/comms/screenshots.mjs': 4,
  'tests/renderer/compliance/deadline-editor.test.tsx': 3,
  'tests/renderer/compliance/periods.test.tsx': 1,
  'tests/renderer/compliance/screens.test.tsx': 10,
  'tests/renderer/compliance/submission-dialog.test.tsx': 2,
  'tests/renderer/import/screens.test.tsx': 15,
  'tests/renderer/insights/kit.test.ts': 1,
  'tests/renderer/insights/screens.test.tsx': 1,
  'tests/renderer/integrations/assistant.test.tsx': 1,
  'tests/renderer/integrations/companies-house.test.tsx': 2,
  'tests/renderer/integrations/hmrc/client.test.tsx': 1,
  'tests/renderer/integrations/hmrc/report.test.tsx': 1,
  'tests/renderer/integrations/hmrc/settings.test.tsx': 1,
  'tests/renderer/integrations/hmrc/shadow.test.tsx': 1,
  'tests/renderer/integrations/hmrc/vat.test.tsx': 2,
  'tests/renderer/integrations/screenshots.mjs': 8,
  'tests/renderer/licence/words.test.ts': 1,
  'tests/renderer/presenter-ratchet.test.ts': 2,
  'tests/renderer/references/screens.test.tsx': 9,
  'tests/renderer/references/screenshots.mjs': 2,
  'tests/renderer/work/screens.test.tsx': 2,
  'tests/renderer/work/screenshots.mjs': 1,
  'tests/shared/compliance/accounting-periods.test.ts': 3,
  'tests/shared/compliance/deadline-plan.test.ts': 13,
  'tests/shared/compliance/deadlines.test.ts': 2,
  'tests/shared/contract-reexports.test.ts': 1,
  'tests/shared/design/theme.test.ts': 1,
  'tests/shared/integrations/hmrc/errors.test.ts': 3,
  'tools/licence-generator/commands.ts': 1
}

/** True for a path the rules count (see the header). */
function counted(path: string): boolean {
  if (SKIPPED_FOLDERS.some((folder) => path.startsWith(folder)) || GENERATED.includes(path)) return false
  return CODE_EXTENSIONS.some((extension) => path.endsWith(extension))
}

/** The lines of a text as an editor shows them (see the header). */
function linesOf(text: string): string[] {
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
}

/** "1 line", "2 lines". */
function lines(n: number): string {
  return n === 1 ? '1 line' : `${n} lines`
}

interface Measure {
  readonly path: string
  readonly lines: number
  /** Each line over MAX_LINE_LENGTH: its number (from 1) and its length. */
  readonly long: readonly { readonly line: number; readonly length: number }[]
}

function measure(path: string, text: string): Measure {
  const long: { line: number; length: number }[] = []
  const all = linesOf(text)
  all.forEach((line, i) => {
    // A line no longer than the limit in UTF-16 units is no longer in characters either.
    const length = line.length > MAX_LINE_LENGTH ? [...line].length : line.length
    if (length > MAX_LINE_LENGTH) long.push({ line: i + 1, length })
  })
  return { path, lines: all.length, long }
}

/** What breaks the file-size rule, one sentence a file. */
function sizeProblems(measures: readonly Measure[], held: Readonly<Record<string, number>>): string[] {
  const problems: string[] = []
  const seen = new Map(measures.map((m) => [m.path, m.lines]))
  for (const m of measures) {
    const limit = held[m.path]
    if (limit === undefined && m.lines > MAX_LINES) {
      problems.push(`${m.path}: ${m.lines} lines; no file may pass ${MAX_LINES}. Split it.`)
    } else if (limit !== undefined && m.lines > limit) {
      problems.push(`${m.path}: ${m.lines} lines, more than the ${limit} it is held at; take lines out or split it.`)
    }
  }
  for (const [path, limit] of Object.entries(held)) {
    const lines = seen.get(path)
    if (lines === undefined) problems.push(`${path}: in LARGE_FILES (${limit}) but not counted any more; take it out of the list.`)
    else if (lines <= MAX_LINES) problems.push(`${path}: ${lines} lines now; take it out of LARGE_FILES.`)
  }
  return problems.sort()
}

/** What breaks the line-length rule: each line of a file that gained one, and each figure to lower. */
function lengthProblems(measures: readonly Measure[], held: Readonly<Record<string, number>>): string[] {
  const problems: string[] = []
  const seen = new Map(measures.map((m) => [m.path, m.long.length]))
  for (const m of measures) {
    const limit = held[m.path] ?? 0
    const count = m.long.length
    if (count > limit) {
      const where = m.long.map((l) => `  ${m.path}:${l.line} (${l.length} characters)`).join('\n')
      problems.push(`${m.path}: ${lines(count)} over ${MAX_LINE_LENGTH} characters, held at ${limit}; shorten the one added:\n${where}`)
    } else if (count < limit) {
      const fix = count === 0 ? 'take it out of LONG_LINES' : `lower its figure in LONG_LINES to ${count}`
      problems.push(`${m.path}: ${lines(count)} over ${MAX_LINE_LENGTH} characters, fewer than ${limit}; ${fix}.`)
    }
  }
  for (const [path, limit] of Object.entries(held)) {
    if (!seen.has(path)) problems.push(`${path}: in LONG_LINES (${limit}) but not counted any more; take it out of the list.`)
  }
  return problems.sort()
}

/** The counted files of the working copy, read through git so that ignored output is passed over. */
function workingCopy(): Measure[] {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) throw new Error(`git ls-files failed: ${r.stderr}`)
  const paths = [...new Set(r.stdout.split('\0').filter((p) => p !== '' && counted(p)))].sort()
  const measures: Measure[] = []
  for (const path of paths) {
    const full = join(ROOT, path)
    // A file deleted but not yet staged is still in the index; it is not in the tree.
    const stat = statSync(full, { throwIfNoEntry: false })
    if (stat?.isFile()) measures.push(measure(path, readFileSync(full, 'utf8')))
  }
  return measures
}

describe('file size and line length (P4.17)', () => {
  it('counts code outside the documents, the recovered folder and the generated schema', () => {
    expect(['src/a.ts', 'src/b.tsx', 'scripts/c.mjs', 'tools/d.py', '.github/workflows/e.yml', 'src/f.css'].filter(counted)).toHaveLength(6)
    expect(['docs/a.ts', 'README.md', 'package-lock.json', 'tests/fixtures/a.json', 'recovered-from-claude-chat/a.ts'].some(counted)).toBe(false)
    expect(counted('src/main/db/schema.generated.ts')).toBe(false)
  })

  it('measures lines as an editor shows them and length in characters', () => {
    expect(linesOf('a\nb\n')).toEqual(['a', 'b'])
    expect(linesOf('a\r\nb')).toEqual(['a', 'b'])
    expect(linesOf('')).toEqual([])
    // A face is one character but two UTF-16 units; a carriage return is not part of the line.
    const face = '\u{1F600}'
    const text = ['x'.repeat(250), face.repeat(250), `${'z'.repeat(250)}\r`, 'y'.repeat(251), face.repeat(251)].join('\n')
    expect(measure('f.ts', `${text}\n`)).toEqual({ path: 'f.ts', lines: 5, long: [{ line: 4, length: 251 }, { line: 5, length: 251 }] })
  })

  it('names a file that passes 800 lines, grows past its figure, or should leave the list', () => {
    const at = (path: string, lines: number): Measure => ({ path, lines, long: [] })
    expect(sizeProblems([at('a.ts', 800), at('b.ts', 900), at('c.ts', 901)], { 'b.ts': 900, 'c.ts': 905 })).toEqual([])
    expect(sizeProblems([at('a.ts', 801), at('b.ts', 901), at('c.ts', 700)], { 'b.ts': 900, 'c.ts': 905, 'd.ts': 850 })).toEqual([
      'a.ts: 801 lines; no file may pass 800. Split it.',
      'b.ts: 901 lines, more than the 900 it is held at; take lines out or split it.',
      'c.ts: 700 lines now; take it out of LARGE_FILES.',
      'd.ts: in LARGE_FILES (850) but not counted any more; take it out of the list.'
    ])
  })

  it('names each long line of a file that gained one, and each figure to lower', () => {
    const at = (path: string, ...lines: number[]): Measure => ({ path, lines: 10, long: lines.map((line) => ({ line, length: 260 })) })
    expect(lengthProblems([at('a.ts'), at('b.ts', 3)], { 'b.ts': 1 })).toEqual([])
    expect(lengthProblems([at('e.ts', 4, 5)], { 'e.ts': 3 })).toEqual(['e.ts: 2 lines over 250 characters, fewer than 3; lower its figure in LONG_LINES to 2.'])
    expect(lengthProblems([at('a.ts', 7), at('b.ts', 3, 9), at('c.ts')], { 'b.ts': 1, 'c.ts': 2, 'd.ts': 1 })).toEqual([
      'a.ts: 1 line over 250 characters, held at 0; shorten the one added:\n  a.ts:7 (260 characters)',
      'b.ts: 2 lines over 250 characters, held at 1; shorten the one added:\n  b.ts:3 (260 characters)\n  b.ts:9 (260 characters)',
      'c.ts: 0 lines over 250 characters, fewer than 2; take it out of LONG_LINES.',
      'd.ts: in LONG_LINES (1) but not counted any more; take it out of the list.'
    ])
  })

  const measures = workingCopy()

  it(`lets no file pass ${MAX_LINES} lines and holds the ${Object.keys(LARGE_FILES).length} larger ones where they were`, () => {
    const problems = sizeProblems(measures, LARGE_FILES)
    expect(problems, `file size (docs/06_Plan.md P4.17):\n${problems.join('\n')}`).toEqual([])
  })

  it(`adds no line over ${MAX_LINE_LENGTH} characters (${Object.values(LONG_LINES).reduce((a, b) => a + b, 0)} held)`, () => {
    const problems = lengthProblems(measures, LONG_LINES)
    expect(problems, `line length (docs/06_Plan.md P4.17):\n${problems.join('\n')}`).toEqual([])
  })
})
