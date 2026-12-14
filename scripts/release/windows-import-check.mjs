#!/usr/bin/env node
/**
 * The import items of the hand check (docs/06_Plan.md P5.40 and P5.40a; Build order rule 5, docs/RELEASING.md
 * section 3), run on GitHub's Windows machine after A11's checks (.github/workflows/windows-acceptance.yml), because
 * the owner has no Windows PC. On the installer the workflow built:
 *
 *   node scripts/release/windows-import-check.mjs [release/AETERNA CRM Setup x.y.z.exe]
 *
 *   1. a fresh install, silently: an earlier install is uninstalled first, and an earlier data folder moved aside;
 *   2. the first-run wizard, with the made-up workbook tests/fixtures/workbook.ts writes (never a real one) chosen
 *      at its Import step in Windows' own Open dialog, its report checked and the workbook imported;
 *   3. the same installer run again over the installed app, silently, and the app started: the data is kept;
 *   4. the workbook imported again from the Import screen: nothing added or changed, the same clients;
 *   5. a silent uninstall.
 *
 * The installed copy ignores AETERNA_IMPORT_WORKBOOK (src/main/import/platform.ts), so the Open dialog is answered
 * through Windows UI Automation, as windows-acceptance.mjs answers the app's message boxes, with typed keys as the
 * fallback; the app is driven over Chromium's remote debugging port, as there (the fuses turn Node's inspector off).
 * The installed copy uses %APPDATA%\AETERNA CRM, so like windows-acceptance.mjs this refuses to run outside GitHub
 * Actions unless given --this-is-a-test-machine.
 *
 * The report (test-results/windows-acceptance/import/report.md, with report.json, screenshots and the app's logs)
 * gives each item PASS or FAIL with what was seen. The exit code is 1 when an item fails.
 *
 * The pure helpers are exported for tests/main/release/windows-import-check.test.ts.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { release, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EXE_NAME, FAIL, PASS, PRODUCT, appUninstallEntry, findInstalledExe, installCandidates, parseUninstallEntries, uninstallerFrom } from './windows-acceptance.mjs'

/** The items, in the order they run. Each is reported, PASS or FAIL; one not reached is a FAIL that says why. */
export const ITEMS = Object.freeze({
  install: 'A fresh silent install starts the app',
  first: 'The made-up workbook is imported at the first-run wizard’s Import step',
  over: 'The installer run over the installed app keeps the data',
  again: 'The workbook imported again from the Import screen adds and changes nothing',
  uninstall: 'Uninstall silently'
})

// ── Pure helpers ────────────────────────────────────────────────────────────

/**
 * What import.status answers, as far as these checks read it (src/shared/contracts/import.ts).
 * @typedef {{ insert: number, update: number, unchanged: number, link: number, conflicts: number }} Totals
 * @typedef {{ status: string, fileName: string, totals: Totals }} Batch
 * @typedef {{ imported: boolean, latest: Batch | null, batches: Batch[], clients: { total: number, imported: number } }} Status
 * @typedef {{ title: string, status: string, reason: string }} Result
 */

/** The imports still in place (not undone). @param {Status} s */
const inPlace = (s) => s.batches.filter((b) => b.status === 'committed')

/** @param {Totals} t */
const totalsWords = (t) => `${t.insert} added, ${t.update} changed, ${t.link} linked, ${t.unchanged} already the same`

/** The text SendKeys types as itself: each character it reads as a key or a group (+ ^ % ~ ( ) { } [ ]) put in braces. @param {string} text */
export function sendKeysLiteral(text) {
  return String(text).replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`)
}

/** The Open dialog script's answer (its last line, JSON), or not found for anything unreadable. @typedef {{ found: false } | { found: true, title: string, how: string, closed: boolean }} OpenDialog @param {string} text @returns {OpenDialog} */
export function parseOpenDialog(text) {
  try {
    const v = JSON.parse(String(text).trim().split(/\r?\n/).filter(Boolean).pop() ?? '')
    if (!v || typeof v !== 'object' || v.found !== true) return { found: false }
    return { found: true, title: String(v.title ?? ''), how: String(v.how ?? ''), closed: v.closed === true }
  } catch {
    return { found: false }
  }
}

/** The first import, from import.status after it: one import in place, which added records, its clients on file. @param {Status | null} s */
export function judgeFirstImport(s) {
  if (!s) return { status: FAIL, reason: 'import.status could not be read after the import.' }
  const batches = inPlace(s)
  const t = s.latest?.totals
  const ok = s.imported && batches.length === 1 && !!t && t.insert > 0 && s.clients.imported > 0
  return { status: ok ? PASS : FAIL, reason: `${batches.length} import(s) in place${t ? ` (${totalsWords(t)})` : ''}; ${s.clients.total} client(s) on file, ${s.clients.imported} of them from an import.` }
}

/**
 * The installer run over the installed app: it ended with 0 and left the program in place, the sign-in page named
 * the firm after a restart, and the clients and the imports are as they were.
 * @param {{ exitCode: number | null, program: boolean, named: boolean, before: Status | null, after: Status | null }} o
 */
export function judgeOverInstall({ exitCode, program, named, before, after }) {
  const same = !!before && !!after && after.clients.total === before.clients.total && after.clients.imported === before.clients.imported && inPlace(after).length === inPlace(before).length
  const ok = exitCode === 0 && program && named && same
  const now = after ? `${after.clients.total} client(s) and ${inPlace(after).length} import(s) in place` : 'import.status could not be read'
  const then = before ? `, against ${before.clients.total} and ${inPlace(before).length} before` : ''
  return { status: ok ? PASS : FAIL, reason: `The installer's exit code: ${exitCode ?? 'none'}; the program ${program ? 'is in place' : 'is missing'}; after the restart the sign-in page ${named ? 'named' : 'did not name'} the firm; ${now}${then}.` }
}

/** The workbook imported again: one more import recorded, which added and changed nothing, and the same clients. @param {{ before: Status | null, after: Status | null }} o */
export function judgeReimport({ before, after }) {
  if (!before || !after) return { status: FAIL, reason: 'import.status could not be read before and after the second import.' }
  const more = inPlace(after).length - inPlace(before).length
  const t = after.latest?.totals
  const ok = more === 1 && !!t && t.insert === 0 && t.update === 0 && after.clients.total === before.clients.total
  return { status: ok ? PASS : FAIL, reason: `${more === 1 ? 'One more import is recorded' : `${more} more import(s) recorded`}${t ? ` (${totalsWords(t)})` : ''}; ${after.clients.total} client(s) on file, against ${before.clients.total} before.` }
}

/** The results with every item not reached added as a FAIL that says why, in the items' order. @param {Result[]} results @param {string} why */
export function withUnreached(results, why) {
  const byTitle = new Map(results.map((r) => [r.title, r]))
  return Object.values(ITEMS).map((title) => byTitle.get(title) ?? { title, status: FAIL, reason: `Not reached: ${why}` })
}

const cell = (/** @type {unknown} */ s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

/** The markdown report. @param {Record<string, string>} meta @param {Result[]} results */
export function formatImportReport(meta, results) {
  const failed = results.filter((r) => r.status === FAIL).length
  const lines = ['# The import items of the hand check on Windows (P5.40)', '', `**Result: ${failed ? `${failed} item(s) failed` : 'every item passed'}** (${results.length - failed} passed, ${failed} failed).`, '']
  for (const [k, v] of Object.entries(meta)) lines.push(`- ${k}: ${v}`)
  lines.push('', '| Item | Result | What was seen |', '|---|---|---|')
  for (const r of results) lines.push(`| ${cell(r.title)} | ${r.status} | ${cell(r.reason)} |`)
  lines.push(
    '',
    'The workbook is the made-up one tests/fixtures/workbook.ts writes: every name, number and date in it is invented.',
    'The machine is GitHub’s Windows Server runner, not Windows 10 or 11, so this does not replace the checklist in docs/RELEASING.md section 3a.',
    ''
  )
  return lines.join('\n')
}

// ── The machine ─────────────────────────────────────────────────────────────

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = join(ROOT, 'test-results', 'windows-acceptance', 'import')
const PORT = 9334
const FIRM = 'Import Check Practice LLP'
const USER = 'pat.importcheck'
const PASSWORD = 'an import check password'
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))
const say = (/** @type {string} */ text) => console.log(`import check: ${text}`)
const firstLine = (/** @type {unknown} */ err) => (err instanceof Error ? err.message : String(err)).split('\n')[0]

/** Waits until `test()` is truthy, up to `ms`; returns its last value. @template T @param {() => T | Promise<T>} test @param {number} ms @param {number} [every] @returns {Promise<T>} */
async function until(test, ms, every = 500) {
  const end = Date.now() + ms
  for (;;) {
    const v = await test()
    if (v || Date.now() > end) return v
    await sleep(every)
  }
}

/** Finds the app's Open dialog (a #32770 window of an AETERNA CRM process: top-level, owned by its window, or deeper), screenshots the
 * screen, fills the File name box and presses Open through UI Automation; if the dialog is still open, it types the
 * keys into the File name box instead (Alt+N) and presses Enter. Answers with one line of JSON. */
const OPEN_DIALOG_PS1 = String.raw`
param([string]$Path = '', [string]$Keys = '', [int]$TimeoutSec = 60, [string]$Shot = '')
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
$AE = [System.Windows.Automation.AutomationElement]
$Scope = [System.Windows.Automation.TreeScope]
$dialogCond = New-Object System.Windows.Automation.PropertyCondition($AE::ClassNameProperty, '#32770')
function Find-Dialog {
  $ids = @(Get-Process -Name 'AETERNA CRM' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  if ($ids.Count -eq 0) { return $null }
  foreach ($w in $AE::RootElement.FindAll($Scope::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
    try {
      if ($ids -notcontains $w.Current.ProcessId) { continue }
      if ($w.Current.ClassName -eq '#32770') { return $w }
      $inner = $w.FindFirst($Scope::Children, $dialogCond)
      if ($inner) { return $inner }
    } catch {}
  }
  foreach ($d in $AE::RootElement.FindAll($Scope::Descendants, $dialogCond)) {
    try { if ($ids -contains $d.Current.ProcessId) { return $d } } catch {}
  }
  return $null
}
function Wait-Closed([int]$Handle, [int]$Seconds) {
  $end = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $end) {
    try {
      $d = Find-Dialog
      if (-not $d -or $d.Current.NativeWindowHandle -ne $Handle) { return $true }
    } catch { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$found = $null
while (-not $found -and (Get-Date) -lt $deadline) {
  $found = Find-Dialog
  if (-not $found) { Start-Sleep -Milliseconds 500 }
}
if (-not $found) { '{"found":false}'; exit 0 }
Start-Sleep -Milliseconds 1500
$title = $found.Current.Name
$handle = $found.Current.NativeWindowHandle
if ($Shot) {
  try {
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
  } catch {}
}
$how = ''
$closed = $false
try {
  $box = $null
  $nameCond = New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, '1148')
  foreach ($e in $found.FindAll($Scope::Descendants, $nameCond)) {
    $p = $null
    if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
      $box = $p
      if ($e.Current.ControlType.ProgrammaticName -eq 'ControlType.Edit') { break }
    }
  }
  $open = $null
  $openCond = New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, '1')
  foreach ($e in $found.FindAll($Scope::Children, $openCond)) {
    $p = $null
    if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $open = $p; break }
  }
  if ($box -and $open) {
    $box.SetValue($Path)
    Start-Sleep -Milliseconds 300
    $open.Invoke()
    $how = 'UI Automation: the File name box filled and Open pressed'
    $closed = Wait-Closed $handle 20
  } else {
    $how = 'UI Automation found no File name box or no Open button'
  }
} catch { $how = 'UI Automation failed: ' + $_.Exception.Message }
if (-not $closed -and $Keys) {
  try { $found.SetFocus() } catch {}
  Start-Sleep -Milliseconds 300
  [System.Windows.Forms.SendKeys]::SendWait('%n')
  Start-Sleep -Milliseconds 300
  [System.Windows.Forms.SendKeys]::SendWait($Keys)
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  $how = $how + '; then keys typed into the File name box and Enter pressed'
  $closed = Wait-Closed $handle 20
}
@{ found = $true; title = $title; how = $how; closed = $closed } | ConvertTo-Json -Compress
`

function powershell(/** @type {string} */ script, /** @type {string[]} */ args = []) {
  const file = join(tmpdir(), `aeterna-import-check-${process.pid}-${Math.random().toString(36).slice(2)}.ps1`)
  writeFileSync(file, `\uFEFF${script}`, 'utf8')
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { encoding: 'utf8', timeout: 180_000, windowsHide: true })
    return { status: r.status, out: r.stdout ?? '', err: `${r.stderr ?? ''}${r.error ? r.error.message : ''}` }
  } finally {
    rmSync(file, { force: true })
  }
}

/** Answers the app's Open dialog with `path`. @param {string} path @param {string} shot */
function answerOpenDialog(path, shot) {
  const r = powershell(OPEN_DIALOG_PS1, ['-Path', path, '-Keys', sendKeysLiteral(path), '-TimeoutSec', '60', '-Shot', join(OUT, shot)])
  const d = parseOpenDialog(r.out)
  if ((!d.found || !d.closed) && r.err.trim()) say(`UI Automation: ${r.err.trim().slice(0, 500)}`)
  return d
}

function reg(/** @type {string[]} */ args) {
  return spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true })
}

const entry = () => appUninstallEntry(parseUninstallEntries(reg(['query', UNINSTALL_KEY, '/s']).stdout ?? ''))

function appProcesses() {
  const r = spawnSync('tasklist.exe', ['/FI', `IMAGENAME eq ${EXE_NAME}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true })
  return (r.stdout ?? '').split(/\r?\n/).filter((l) => l.startsWith(`"${EXE_NAME}"`)).length
}

/** Quits every copy of the app: politely (WM_CLOSE), then by force. Returns how it ended. */
async function quitAll() {
  if (!appProcesses()) return 'not running'
  spawnSync('taskkill.exe', ['/IM', EXE_NAME], { windowsHide: true })
  if (await until(() => appProcesses() === 0, 30_000)) return 'closed'
  spawnSync('taskkill.exe', ['/F', '/T', '/IM', EXE_NAME], { windowsHide: true })
  await until(() => appProcesses() === 0, 15_000)
  return 'forced'
}

/** Runs the uninstaller named by the app's uninstall entry silently; its exit code and whether the program went. @param {string} exe */
async function uninstall(exe) {
  const e = entry()
  const uninstaller = uninstallerFrom(e?.QuietUninstallString ?? e?.UninstallString) ?? join(dirname(exe), `Uninstall ${PRODUCT}.exe`)
  if (!existsSync(uninstaller)) return { uninstaller, code: null, removed: !existsSync(exe) }
  const u = spawnSync(uninstaller, ['/S'], { windowsHide: true, timeout: 300_000 })
  const removed = await until(() => !existsSync(exe), 180_000, 1000)
  return { uninstaller, code: u.status, removed }
}

/** The newest installer in release/, unless one is named. */
function findInstaller(/** @type {string | undefined} */ named) {
  if (named) return resolve(named)
  const dir = join(ROOT, 'release')
  const found = existsSync(dir) ? readdirSync(dir).filter((f) => /setup.*\.exe$/i.test(f) && !/blockmap/i.test(f)) : []
  if (!found.length) throw new Error('No installer in release/ (build it with npx electron-builder --win --publish never)')
  return join(dir, /** @type {string} */ (found.sort().pop())) // found is not empty
}

/** Waits for the silent installer's program to be in place, then closes the app should the install have started it. */
async function installedExe() {
  const exe = await until(() => findInstalledExe(installCandidates(process.env), existsSync, entry()), 120_000)
  await quitAll()
  return exe
}

// ── The app, over CDP ───────────────────────────────────────────────────────

class App {
  constructor(/** @type {string} */ exe, /** @type {string} */ label) {
    this.exe = exe
    this.label = label
    this.page = /** @type {import('playwright').Page | null} */ (null)
  }

  /** Starts the program and connects to its window. */
  async open() {
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    const child = spawn(this.exe, [`--remote-debugging-port=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('exit', () => writeFileSync(join(OUT, `launch-${this.label}.log`), out))
    const ok = await until(async () => {
      try {
        // The app's own DevTools address, which this script opened on this machine: loopback, plain http, no TLS to use (P1.16j).
        // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
        return (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok
      } catch {
        return false
      }
    }, 90_000)
    if (!ok) throw new Error(`the app's remote debugging port ${PORT} never answered`)
    const { chromium } = await import('playwright')
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 60_000 })
    this.page = await until(() => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('aeterna://')) ?? null, 60_000)
    if (!this.page) throw new Error(`no window of the app's own page (pages: ${browser.contexts().flatMap((c) => c.pages()).map((p) => p.url()).join(', ') || 'none'})`)
    this.page.setDefaultTimeout(30_000)
    await this.page.getByTestId('splash').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => undefined)
    return this.page
  }

  async shot(/** @type {string} */ name) {
    try {
      await this.page?.mouse.move(1, 1)
      await this.page?.screenshot({ path: join(OUT, `${name}.png`) })
    } catch {
      // The window may be gone.
    }
  }

  /** import.status, through the preload's bridge, as the screens read it; null when it can't be read. @returns {Promise<Status | null>} */
  async importStatus() {
    /** Runs inside the page, where the preload put window.aeterna. @typedef {{ aeterna: { invoke: (channel: string, input: unknown) => Promise<{ ok: boolean, data?: unknown }> } }} Bridged */
    const r = await /** @type {import('playwright').Page} */ (this.page).evaluate(() => /** @type {typeof globalThis & Bridged} */ (globalThis).aeterna.invoke('import.status', undefined)).catch(() => null)
    return r?.ok ? /** @type {Status} */ (r.data) : null
  }

  async quit() {
    const how = await quitAll()
    this.page = null
    return how
  }
}

/** Chooses `workbook` with the Choose the workbook… button and the Open dialog, checks the report and presses Import. */
async function importWorkbook(/** @type {App} */ app, /** @type {string} */ workbook, /** @type {string} */ prefix) {
  const page = /** @type {import('playwright').Page} */ (app.page)
  await page.getByTestId('import-choose').click()
  const d = answerOpenDialog(workbook, `${prefix}-open-dialog.png`)
  if (!d.found) throw new Error('Windows’ Open dialog never appeared after Choose the workbook… was pressed.')
  if (!d.closed) throw new Error(`Windows’ Open dialog ("${d.title}") was still open after the workbook was given (${d.how}).`)
  const report = page.getByTestId('import-report')
  // The import flow's two banners (ImportFlowView.tsx), labelled for assistive technology.
  const problem = page.locator('section[aria-label="Import problem"], section[aria-label="Workbook not recognised"]')
  await report.or(problem).first().waitFor({ timeout: 180_000 })
  await app.shot(`${prefix}-report`)
  if (!(await report.isVisible())) throw new Error(`The app showed no report: ${(await problem.first().innerText()).replace(/\s+/g, ' ').slice(0, 300)}`)
  await page.getByTestId('import-commit').click()
  const done = page.getByTestId('import-done')
  await done.waitFor({ timeout: 300_000 })
  await app.shot(`${prefix}-done`)
  return { dialog: d, said: (await done.innerText()).replace(/\s+/g, ' ').trim() }
}

/** The first-run wizard with the workbook imported at its Import step (the vault, the trial and the recovery sheet skipped). */
async function firstRunWithImport(/** @type {App} */ app, /** @type {string} */ workbook) {
  const page = /** @type {import('playwright').Page} */ (app.page)
  const newPractice = page.getByTestId('first-run-new')
  await newPractice.or(page.getByTestId('setup-firm-name')).first().waitFor({ timeout: 60_000 })
  if (await newPractice.isVisible()) await newPractice.click()
  await page.getByTestId('setup-firm-name').fill(FIRM)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByTestId('setup-partner-name').fill('Pat Importcheck')
  await page.getByTestId('setup-partner-username').fill(USER)
  await page.getByTestId('setup-partner-password').fill(PASSWORD)
  await page.getByTestId('setup-partner-confirm').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create partner account' }).click()
  for (const title of ['Recovery sheet', 'Vault passphrase', 'Trial or licence']) {
    await page.locator('#setup-step-title', { hasText: title }).waitFor()
    await page.getByRole('button', { name: 'Skip for now' }).click()
  }
  await page.locator('#setup-step-title', { hasText: 'Import' }).waitFor()
  const imported = await importWorkbook(app, workbook, '02-setup-import')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.locator('#setup-step-title', { hasText: 'Ready' }).waitFor()
  await page.getByTestId('setup-finish').click()
  await page.getByTestId('title-bar').waitFor()
  return imported
}

async function signIn(/** @type {import('playwright').Page} */ page) {
  await page.getByTestId('sign-in-username').fill(USER)
  await page.getByTestId('sign-in-password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByTestId('title-bar').waitFor()
}

// ── The run ─────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2)
  if (process.platform !== 'win32') throw new Error('This runs on Windows only (GitHub windows-latest).')
  if (process.env.GITHUB_ACTIONS !== 'true' && !args.includes('--this-is-a-test-machine')) {
    throw new Error('This installs and uninstalls AETERNA CRM and moves %APPDATA%\\AETERNA CRM aside: run it on a test machine only, with --this-is-a-test-machine.')
  }
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  const results = /** @type {Result[]} */ ([])
  const record = (/** @type {string} */ title, /** @type {{ status: string, reason: string }} */ r) => {
    results.push({ title, ...r })
    say(`${r.status}: ${title} — ${r.reason}`)
  }
  const dataDir = join(/** @type {string} */ (process.env.APPDATA), PRODUCT) // APPDATA is set for every Windows account
  const installer = findInstaller(args.find((a) => !a.startsWith('--')))
  const bytes = readFileSync(installer)
  /** @type {Record<string, string>} */ const meta = {
    Run: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : 'by hand',
    Branch: process.env.GITHUB_REF_NAME ?? '(unknown)',
    Commit: process.env.GITHUB_SHA ?? '(unknown)',
    Installer: `${basename(installer)} (${bytes.length.toLocaleString('en-GB')} bytes, SHA-256 ${createHash('sha256').update(bytes).digest('hex')})`,
    Machine: `Windows ${release()}, ${process.env.RUNNER_NAME ?? 'not a GitHub runner'}`,
    'Data folder': dataDir
  }
  const finish = (/** @type {string} */ why) => {
    for (const name of ['startup.log', 'app.log']) {
      const from = join(dataDir, 'logs', name)
      if (existsSync(from)) copyFileSync(from, join(OUT, name))
    }
    const all = withUnreached(results, why)
    writeFileSync(join(OUT, 'report.json'), JSON.stringify({ meta, results: all }, null, 2))
    const text = formatImportReport(meta, all)
    writeFileSync(join(OUT, 'report.md'), text)
    if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${text}`, { flag: 'a' })
    console.log(text)
    process.exitCode = all.some((r) => r.status === FAIL) ? 1 : 0
  }

  // ── The workbook, made up, and a clean machine ──
  const { tsImport } = await import('tsx/esm/api')
  const { writeFixtureWorkbook } = await tsImport('../../tests/fixtures/workbook.ts', import.meta.url)
  const workbook = await writeFixtureWorkbook(join(mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'aeterna-import-check-')), 'Made-up Master Client Database.xlsx'))
  meta.Workbook = `${basename(workbook)} (${statSync(workbook).size.toLocaleString('en-GB')} bytes), written by tests/fixtures/workbook.ts`
  await quitAll()
  const earlier = findInstalledExe(installCandidates(process.env), existsSync, entry())
  if (earlier) {
    const u = await uninstall(earlier)
    meta['Earlier install'] = `${earlier}, uninstalled first (exit ${u.code ?? 'none'}; ${u.removed ? 'removed' : 'still there'})`
  }
  if (existsSync(dataDir)) {
    const aside = `${dataDir}.before-import-check-${Date.now()}`
    renameSync(dataDir, aside)
    meta['Earlier data folder'] = `moved aside to ${aside}`
  }

  // ── 1. Install ──
  say(`installing ${installer}`)
  const inst = spawnSync(installer, ['/S'], { windowsHide: true, timeout: 600_000 })
  const exe = await installedExe()
  if (!exe) {
    record(ITEMS.install, { status: FAIL, reason: `The silent install (exit ${inst.status ?? inst.error?.message}) left no ${EXE_NAME} in ${installCandidates(process.env).join(', ')}.` })
    return finish('the install failed.')
  }
  let app = new App(exe, 'first')
  try {
    const page = await app.open()
    await page.getByTestId('first-run-new').or(page.getByTestId('setup-firm-name')).first().waitFor({ timeout: 60_000 })
    await app.shot('01-first-start')
    record(ITEMS.install, { status: PASS, reason: `The silent install ended with exit ${inst.status}; ${exe} opened its window and showed the first-run wizard.` })
  } catch (err) {
    await app.shot('01-first-start-failure')
    record(ITEMS.install, { status: FAIL, reason: firstLine(err) })
    await app.quit()
    return finish('the installed app did not start.')
  }

  // ── 2. The first-run wizard, with the import ──
  let before = null
  try {
    const { dialog, said } = await firstRunWithImport(app, workbook)
    before = await app.importStatus()
    const judged = judgeFirstImport(before)
    record(ITEMS.first, { status: judged.status, reason: `The Open dialog ("${dialog.title}") answered by ${dialog.how}; the app said: "${said}". ${judged.reason}` })
  } catch (err) {
    await app.shot('02-setup-import-failure')
    record(ITEMS.first, { status: FAIL, reason: firstLine(err) })
    await app.quit()
    return finish('the first import did not complete.')
  }

  // ── 3. The installer again, over the installed app ──
  const how = await app.quit()
  say('running the installer again over the installed app')
  const over = spawnSync(installer, ['/S'], { windowsHide: true, timeout: 600_000 })
  const program = !!(await installedExe())
  app = new App(exe, 'after-over-install')
  let after = null
  try {
    const page = await app.open()
    await page.getByTestId('sign-in-username').waitFor({ timeout: 60_000 })
    const named = await page.getByText(FIRM, { exact: true }).first().isVisible()
    await app.shot('03-after-over-install')
    await signIn(page)
    after = await app.importStatus()
    const judged = judgeOverInstall({ exitCode: over.status, program, named, before, after })
    record(ITEMS.over, { status: judged.status, reason: `The app quit (${how}) first. ${judged.reason}` })
  } catch (err) {
    await app.shot('03-over-install-failure')
    record(ITEMS.over, { status: FAIL, reason: `The installer's exit code: ${over.status ?? 'none'}; after it: ${firstLine(err)}` })
    await app.quit()
    return finish('the app did not open after the installer was run over it.')
  }

  // ── 4. The workbook imported again ──
  try {
    const page = /** @type {import('playwright').Page} */ (app.page)
    await page.evaluate(() => {
      globalThis.location.hash = '#/import'
    })
    await page.getByTestId('import-choose').waitFor()
    const { dialog, said } = await importWorkbook(app, workbook, '04-import-again')
    const judged = judgeReimport({ before: after, after: await app.importStatus() })
    record(ITEMS.again, { status: judged.status, reason: `The Open dialog answered by ${dialog.how}; the app said: "${said}". ${judged.reason}` })
  } catch (err) {
    await app.shot('04-import-again-failure')
    record(ITEMS.again, { status: FAIL, reason: firstLine(err) })
  }

  // ── 5. Uninstall ──
  await app.quit()
  const u = await uninstall(exe)
  const kept = existsSync(join(dataDir, 'aeterna.db')) && existsSync(join(dataDir, 'database-key.json'))
  const ok = u.code === 0 && u.removed && kept
  record(ITEMS.uninstall, { status: ok ? PASS : FAIL, reason: `${u.uninstaller}: exit ${u.code ?? 'none'}; the program ${u.removed ? 'was removed' : `is still at ${exe}`}; the data folder ${kept ? 'is kept' : 'is not kept'}.` })
  return finish('an earlier item failed.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`✖ ${err instanceof Error ? err.stack : err}`)
    process.exit(1)
  })
}
