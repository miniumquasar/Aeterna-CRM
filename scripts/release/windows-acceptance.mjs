#!/usr/bin/env node
/**
 * A11's single-PC Installer checks (docs/06_Plan.md P9.9a), run on GitHub's
 * Windows machine (.github/workflows/windows-acceptance.yml) because the
 * owner has no Windows PC. It installs the built NSIS installer silently,
 * drives the installed copy, and writes a report:
 *
 *   node scripts/release/windows-acceptance.mjs [release/AETERNA CRM Setup x.y.z.exe]
 *
 * The report (test-results/windows-acceptance/report.md, with report.json,
 * screenshots and the app's logs) gives each check PASS, FAIL or NOT
 * APPLICABLE with its reason. The exit code is 1 when an applicable check
 * fails.
 *
 * How the installed copy is driven: it is started with Chromium's
 * --remote-debugging-port and Playwright connects over CDP. Playwright's own
 * Electron launch can't be used: the fuses turn Node's inspector off
 * (electron-builder.yml). The installed copy ignores AETERNA_DATA_DIR
 * (src/main/app/paths.ts, pc-folder.ts), so it uses %APPDATA%\AETERNA CRM,
 * the real data folder of whoever runs this: the script refuses to run
 * outside GitHub Actions unless given --this-is-a-test-machine. The native
 * message boxes of the sync-folder guard are read and pressed through
 * Windows UI Automation (PowerShell).
 *
 * The checks:
 *   base      Defender's real-time protection; the installed app starts; the
 *             first-run wizard; ten sign-outs and sign-ins; a quit and a
 *             restart keep the data; a silent uninstall (its exit code, and
 *             whether the data folder is kept).
 *   P9.32     only when the build has the closing controller (start-up builds
 *             it: src/main/index.ts imports startup/auto-close, so its log line
 *             is in the packaged app.asar): the -wal file goes after Sign out;
 *             no "opened with nobody signed in" line; keep-open keeps it; a
 *             backup is made while signed out.
 *   P9.10     only when both switches in src/shared/several-pcs.ts are true,
 *             against a SIMULATED OneDrive (its variable, folders under the
 *             profile and the registry key OneDrive writes for a SharePoint
 *             library; no OneDrive client runs): a pointer into an empty
 *             OneDrive folder, into one holding a practice, a junction into
 *             OneDrive, and a SharePoint library.
 *
 * The pure helpers are exported for tests/main/release/windows-acceptance.test.ts.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, release, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const PRODUCT = 'AETERNA CRM'
export const EXE_NAME = `${PRODUCT}.exe`
export const PASS = 'PASS'
export const FAIL = 'FAIL'
export const NA = 'NOT APPLICABLE'

/** A line only the closing controller's builder logs (src/main/startup/auto-close.ts); in app.asar only when start-up imports it. */
export const CONTROLLER_MARKER = 'stays open after the last sign-out, as before'
/** The warning the controller logs when the data is opened with nobody signed in (src/main/app/auto-close.ts). */
export const OPENED_UNSIGNED = /opened with nobody signed in/i

// ── Pure helpers ────────────────────────────────────────────────────────────

/** Where a per-user (or per-machine) NSIS install of the app puts its program, most likely first. @param {NodeJS.ProcessEnv} env */
export function installCandidates(env) {
  const out = []
  if (env.LOCALAPPDATA) {
    out.push(join(env.LOCALAPPDATA, 'Programs', PRODUCT, EXE_NAME))
    out.push(join(env.LOCALAPPDATA, 'Programs', 'aeterna-crm', EXE_NAME))
  }
  for (const pf of [env.ProgramFiles, env['ProgramFiles(x86)']]) if (pf) out.push(join(pf, PRODUCT, EXE_NAME))
  return out
}

/** The entries of `reg query <Uninstall key> /s` output: one object per key, with its values. @param {string} text */
export function parseUninstallEntries(text) {
  const entries = /** @type {Record<string, string>[]} */ ([])
  let current = /** @type {Record<string, string> | null} */ (null)
  for (const raw of String(text).split(/\r?\n/)) {
    if (/^HKEY_/i.test(raw.trim())) {
      current = { key: raw.trim() }
      entries.push(current)
      continue
    }
    const m = /^\s+(\S+)\s+REG_(?:SZ|EXPAND_SZ|DWORD)\s+(.*?)\s*$/.exec(raw)
    if (m && current) current[m[1]] = m[2]
  }
  return entries
}

/** The app's own entry: the one whose DisplayName starts with the product's name. @param {Record<string, string>[]} entries */
export function appUninstallEntry(entries) {
  return entries.find((e) => typeof e.DisplayName === 'string' && e.DisplayName.startsWith(PRODUCT)) ?? null
}

/** The program file: from the uninstall entry's InstallLocation first, else the first candidate that exists. @param {string[]} candidates @param {(path: string) => boolean} exists @param {Record<string, string> | null} [entry] */
export function findInstalledExe(candidates, exists, entry = null) {
  const located = entry?.InstallLocation ? join(entry.InstallLocation.replace(/^"|"$/g, ''), EXE_NAME) : null
  for (const p of [located, ...candidates]) if (p && exists(p)) return p
  return null
}

/** The uninstaller's path from an UninstallString such as `"C:\…\Uninstall AETERNA CRM.exe" /currentuser`. @param {string | undefined} uninstallString */
export function uninstallerFrom(uninstallString) {
  if (!uninstallString) return null
  const quoted = /^"([^"]+)"/.exec(uninstallString.trim())
  if (quoted) return quoted[1]
  const bare = /^(.+?\.exe)\b/i.exec(uninstallString.trim())
  return bare ? bare[1] : null
}

/** Defender's state from `Get-MpComputerStatus | ConvertTo-Json`: PASS only with real-time protection on. @param {string} jsonText */
export function judgeDefender(jsonText) {
  let s
  try {
    s = JSON.parse(jsonText)
  } catch {
    return { status: FAIL, reason: `Get-MpComputerStatus gave no readable answer: ${String(jsonText).trim().slice(0, 200) || '(nothing)'}` }
  }
  const facts = `RealTimeProtectionEnabled=${s.RealTimeProtectionEnabled}, AntivirusEnabled=${s.AntivirusEnabled}, AMServiceEnabled=${s.AMServiceEnabled}, AMRunningMode=${s.AMRunningMode ?? 'unknown'}`
  return s.RealTimeProtectionEnabled === true ? { status: PASS, reason: `Defender is on (${facts}).` } : { status: FAIL, reason: `Real-time protection is off (${facts}).` }
}

/** The two switches as written in src/shared/several-pcs.ts, or null when they can't be read. @param {string} text */
export function parseSeveralPcsSwitches(text) {
  const block = /SEVERAL_PCS\s*:\s*SeveralPcsSwitches\s*=\s*Object\.freeze\(\{([\s\S]*?)\}\)/.exec(String(text))?.[1]
  if (!block) return null
  const read = (/** @type {string} */ name) => {
    const v = new RegExp(`\\b${name}\\s*:\\s*(true|false)\\b`).exec(block)?.[1]
    return v === undefined ? null : v === 'true'
  }
  const syncFolderGuard = read('syncFolderGuard')
  const firstRunChoice = read('firstRunChoice')
  return syncFolderGuard === null || firstRunChoice === null ? null : { syncFolderGuard, firstRunChoice }
}

/** True when start-up builds the closing controller: src/main/index.ts imports startup/auto-close (P9.32). @param {string} indexTs */
export function controllerInSource(indexTs) {
  return /from\s+['"]\.\/startup\/auto-close['"]/.test(String(indexTs))
}

/** True when the packaged archive holds the controller's builder (its log line), i.e. start-up imports it. @param {Buffer | null} asar */
export function controllerInBuild(asar) {
  return Buffer.isBuffer(asar) && asar.includes(Buffer.from(CONTROLLER_MARKER, 'utf8'))
}

/** Which optional sets apply, and why. `inBuild` is null when the archive couldn't be read. */
export function applicability(/** @type {{ switches: ReturnType<typeof parseSeveralPcsSwitches>, inSource: boolean, inBuild: boolean | null }} */ { switches, inSource, inBuild }) {
  const p932 = (() => {
    const has = inBuild ?? inSource
    const where = inBuild === null ? `src/main/index.ts ${inSource ? 'imports' : 'does not import'} startup/auto-close (the archive couldn't be read)` : `the packaged app.asar ${inBuild ? 'holds' : 'does not hold'} the closing controller; src/main/index.ts ${inSource ? 'imports' : 'does not import'} startup/auto-close`
    return has ? { applies: true, reason: `The build closes the database after the last sign-out: ${where}.` } : { applies: false, reason: `This build has no closing controller (P9.32 not in): ${where}.` }
  })()
  const p910 = !switches
    ? { applies: false, reason: 'The switches in src/shared/several-pcs.ts could not be read.' }
    : switches.syncFolderGuard && switches.firstRunChoice
      ? { applies: true, reason: 'Both switches in src/shared/several-pcs.ts are true (P9.10 in).' }
      : { applies: false, reason: `P9.10 not in: syncFolderGuard is ${switches.syncFolderGuard} and firstRunChoice is ${switches.firstRunChoice} in src/shared/several-pcs.ts.` }
  return { p932, p910 }
}

/** 'HH:MM' this PC's local time, `minutes` from `now`; null when that would cross midnight (the slot would be tomorrow's). @param {Date} now @param {number} minutes */
export function backupTimeAhead(now, minutes) {
  const t = new Date(now.getTime() + minutes * 60_000)
  if (t.getDate() !== now.getDate()) return null
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
}

/** What differs between two folder snapshots ({ relPath: { size, sha256 } }): added, removed and changed files. @typedef {Record<string, { size: number, sha256: string }>} Snapshot @param {Snapshot} before @param {Snapshot} after */
export function compareSnapshots(before, after) {
  const diffs = []
  for (const k of Object.keys(before)) {
    if (!(k in after)) diffs.push(`removed ${k}`)
    else if (before[k].sha256 !== after[k].sha256 || before[k].size !== after[k].size) diffs.push(`changed ${k}`)
  }
  for (const k of Object.keys(after)) if (!(k in before)) diffs.push(`added ${k}`)
  return diffs.sort()
}

/** The UI Automation script's JSON, or not found for anything unreadable. @typedef {{ found: false } | { found: true, title: string, buttons: string[], texts: string[], clicked: string | null }} Dialog @param {string} text @returns {Dialog} */
export function parseDialog(text) {
  try {
    const v = JSON.parse(String(text).trim().split(/\r?\n/).filter(Boolean).pop() ?? '')
    if (!v || typeof v !== 'object' || v.found !== true) return { found: false }
    const list = (/** @type {unknown} */ x) => (Array.isArray(x) ? x : x == null ? [] : [x]).map(String)
    return { found: true, title: String(v.title ?? ''), buttons: list(v.buttons), texts: list(v.texts), clicked: v.clicked == null ? null : String(v.clicked) }
  } catch {
    return { found: false }
  }
}

/** True when a guard stop offers exactly its two choices (07 §40.3): Use this PC's own folder, and Quit. @param {string[]} buttons */
export function hasGuardChoices(buttons) {
  const names = buttons.map((b) => b.replace(/[’']/g, "'"))
  return names.some((b) => b.startsWith("Use this PC's own folder")) && names.includes('Quit')
}

const cell = (/** @type {unknown} */ s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

/** The markdown report. @typedef {{ group: string, title: string, status: string, reason: string }} Result @param {Record<string, string>} meta @param {Result[]} results */
export function formatReport(meta, results) {
  const count = (/** @type {string} */ s) => results.filter((r) => r.status === s).length
  const lines = [
    `# A11's single-PC checks on Windows (P9.9a)`,
    '',
    `**Result: ${exitCodeFor(results) === 0 ? 'every applicable check passed' : `${count(FAIL)} applicable check(s) failed`}** (${count(PASS)} passed, ${count(FAIL)} failed, ${count(NA)} not applicable).`,
    ''
  ]
  for (const [k, v] of Object.entries(meta)) lines.push(`- ${k}: ${v}`)
  lines.push('', '| Check | Group | Result | Reason |', '|---|---|---|---|')
  for (const r of results) lines.push(`| ${cell(r.title)} | ${cell(r.group)} | ${r.status} | ${cell(r.reason)} |`)
  lines.push(
    '',
    'OneDrive on this machine is **simulated**: the OneDrive variable, folders under the profile and the registry key OneDrive writes for a SharePoint library. No OneDrive client runs, and nothing is synced. A real OneDrive client, and the two-PC part of A11 (two PCs sharing one OneDrive folder), stay with the owner.',
    ''
  )
  return lines.join('\n')
}

/** 1 when any applicable check failed, else 0. @param {Result[]} results */
export function exitCodeFor(results) {
  return results.some((r) => r.status === FAIL) ? 1 : 0
}

// ── The machine ─────────────────────────────────────────────────────────────

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = join(ROOT, 'test-results', 'windows-acceptance')
const PORT = 9333
const FIRM = 'Acceptance Test Practice LLP'
const CLIENT = 'Acceptance Test Client Ltd'
const USER = 'sam.acceptance'
const PASSWORD = 'an acceptance test password'
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
const SHAREPOINT_KEY = 'HKCU\\Software\\SyncEngines\\Providers\\OneDrive\\AeternaAcceptanceTest'

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))
const say = (/** @type {string} */ text) => console.log(`acceptance: ${text}`)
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

function powershell(/** @type {string} */ script, /** @type {string[]} */ args = []) {
  const file = join(tmpdir(), `aeterna-acceptance-${process.pid}-${Math.random().toString(36).slice(2)}.ps1`)
  writeFileSync(file, `\uFEFF${script}`, 'utf8')
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { encoding: 'utf8', timeout: 180_000, windowsHide: true })
    return { status: r.status, out: r.stdout ?? '', err: `${r.stderr ?? ''}${r.error ? r.error.message : ''}` }
  } finally {
    rmSync(file, { force: true })
  }
}

/** Finds the app's native message box (a #32770 window of an AETERNA CRM process), screenshots the screen, and presses a button whose name starts with `click`. */
const DIALOG_PS1 = String.raw`
param([string]$Click = '', [int]$TimeoutSec = 60, [string]$Shot = '')
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
$AE = [System.Windows.Automation.AutomationElement]
$Scope = [System.Windows.Automation.TreeScope]
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$found = $null
while (-not $found -and (Get-Date) -lt $deadline) {
  $ids = @(Get-Process -Name 'AETERNA CRM' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  if ($ids.Count -gt 0) {
    $cond = New-Object System.Windows.Automation.PropertyCondition($AE::ClassNameProperty, '#32770')
    foreach ($w in $AE::RootElement.FindAll($Scope::Children, $cond)) {
      if ($ids -contains $w.Current.ProcessId) { $found = $w; break }
    }
  }
  if (-not $found) { Start-Sleep -Milliseconds 500 }
}
if (-not $found) { '{"found":false}'; exit 0 }
Start-Sleep -Milliseconds 1000
if ($Shot) {
  try {
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
  } catch {}
}
$btnCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$txtCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text)
$buttons = @($found.FindAll($Scope::Descendants, $btnCond))
$names = @($buttons | ForEach-Object { $_.Current.Name } | Where-Object { $_ -and $_ -ne 'Close' })
$texts = @($found.FindAll($Scope::Descendants, $txtCond) | ForEach-Object { $_.Current.Name } | Where-Object { $_ })
$clicked = $null
if ($Click) {
  foreach ($b in $buttons) {
    if ($b.Current.Name -and $b.Current.Name.StartsWith($Click)) {
      $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      $clicked = $b.Current.Name
      break
    }
  }
}
@{ found = $true; title = $found.Current.Name; buttons = $names; texts = $texts; clicked = $clicked } | ConvertTo-Json -Compress
`

function dialog(/** @type {string} */ click, /** @type {string} */ shot, timeoutSec = 60) {
  const r = powershell(DIALOG_PS1, ['-Click', click, '-TimeoutSec', String(timeoutSec), '-Shot', shot ? join(OUT, shot) : ''])
  const d = parseDialog(r.out)
  if (!d.found && r.err.trim()) say(`UI Automation: ${r.err.trim().slice(0, 500)}`)
  return d
}

function reg(/** @type {string[]} */ args) {
  return spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true })
}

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

function snapshot(/** @type {string} */ dir) {
  const out = /** @type {Snapshot} */ ({})
  const walk = (/** @type {string} */ d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = statSync(p)
      if (st.isDirectory()) walk(p)
      else out[relative(dir, p).replace(/\\/g, '/')] = { size: st.size, sha256: createHash('sha256').update(readFileSync(p)).digest('hex') }
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

/** The newest installer in release/, unless one is named. */
function findInstaller(/** @type {string | undefined} */ named) {
  if (named) return resolve(named)
  const dir = join(ROOT, 'release')
  const found = existsSync(dir) ? readdirSync(dir).filter((f) => /setup.*\.exe$/i.test(f) && !/blockmap/i.test(f)) : []
  if (!found.length) throw new Error('No installer in release/ (build it with npx electron-builder --win --publish never)')
  return join(dir, /** @type {string} */ (found.sort().pop())) // found is not empty
}

// ── The app, over CDP ───────────────────────────────────────────────────────

class App {
  constructor(/** @type {string} */ exe, /** @type {Record<string, string>} */ env, /** @type {string} */ label) {
    this.exe = exe
    this.env = env
    this.label = label
    this.browser = /** @type {import('playwright').Browser | null} */ (null)
    this.page = /** @type {import('playwright').Page | null} */ (null)
    this.problems = /** @type {string[]} */ ([])
  }

  /** Starts the program (unless `attachOnly`, for a copy the app relaunched itself) and connects to its window. */
  async open({ attachOnly = false } = {}) {
    if (!attachOnly) {
      const env = { ...process.env, ...this.env }
      delete env.ELECTRON_RUN_AS_NODE
      delete env.ELECTRON_RENDERER_URL
      const child = spawn(this.exe, [`--remote-debugging-port=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: false })
      let out = ''
      child.stdout.on('data', (d) => (out += d))
      child.stderr.on('data', (d) => (out += d))
      child.on('exit', () => writeFileSync(join(OUT, `launch-${this.label}.log`), out))
      this.child = child
    }
    const ok = await until(async () => {
      try {
        return (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok
      } catch {
        return false
      }
    }, 90_000)
    if (!ok) throw new Error(`the app's remote debugging port ${PORT} never answered`)
    const { chromium } = await import('playwright')
    this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 60_000 })
    this.page = await until(() => /** @type {import('playwright').Browser} */ (this.browser).contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('aeterna://')) ?? null, 60_000)
    if (!this.page) throw new Error(`no window of the app's own page (pages: ${this.browser.contexts().flatMap((c) => c.pages()).map((p) => p.url()).join(', ') || 'none'})`)
    this.page.setDefaultTimeout(30_000)
    this.page.on('pageerror', (err) => this.problems.push(`page error: ${err.message}`))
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

  async invoke(/** @type {string} */ channel, /** @type {unknown} */ input) {
    /** Runs inside the page, where the preload put window.aeterna. @typedef {{ aeterna: { invoke: (channel: string, input: unknown) => Promise<{ ok: true, data: Record<string, unknown> } | { ok: false, error: { message: string } }> } }} Bridged */
    return /** @type {import('playwright').Page} */ (this.page).evaluate(([c, i]) => /** @type {typeof globalThis & Bridged} */ (globalThis).aeterna.invoke(c, i), /** @type {[string, unknown]} */ ([channel, input]))
  }

  async quit() {
    const how = await quitAll()
    this.browser = null
    this.page = null
    return how
  }
}

async function firstRun(/** @type {import('playwright').Page} */ page) {
  const newPractice = page.getByTestId('first-run-new')
  await newPractice.or(page.getByTestId('setup-firm-name')).first().waitFor({ timeout: 60_000 })
  if (await newPractice.isVisible()) await newPractice.click()
  await page.getByTestId('setup-firm-name').fill(FIRM)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByTestId('setup-partner-name').fill('Sam Acceptance')
  await page.getByTestId('setup-partner-username').fill(USER)
  await page.getByTestId('setup-partner-password').fill(PASSWORD)
  await page.getByTestId('setup-partner-confirm').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create partner account' }).click()
  for (const title of ['Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Import']) {
    await page.locator('#setup-step-title', { hasText: title }).waitFor()
    await page.getByRole('button', { name: 'Skip for now' }).click()
  }
  await page.locator('#setup-step-title', { hasText: 'Ready' }).waitFor()
  await page.getByTestId('setup-finish').click()
  await page.getByTestId('title-bar').waitFor()
  await page.getByTestId('firm-name').filter({ hasText: FIRM }).waitFor()
}

async function signOut(/** @type {import('playwright').Page} */ page) {
  await page.getByRole('button', { name: 'Sign out', exact: true }).first().click()
  await page.getByTestId('sign-in-username').waitFor()
}

async function signIn(/** @type {import('playwright').Page} */ page) {
  await page.getByTestId('sign-in-username').waitFor()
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
  /** @type {Recorder} */ const record = (group, title, status, reason) => {
    results.push({ group, title, status, reason })
    say(`${status}: ${title} — ${reason}`)
  }
  const appData = /** @type {string} */ (process.env.APPDATA) // set for every Windows account
  const dataDir = join(appData, PRODUCT)
  const wal = join(dataDir, 'aeterna.db-wal')
  const installer = findInstaller(args.find((a) => !a.startsWith('--')))
  /** @type {Record<string, string>} */ const meta = {
    Run: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : 'by hand',
    Branch: process.env.GITHUB_REF_NAME ?? '(unknown)',
    Commit: process.env.GITHUB_SHA ?? '(unknown)',
    Installer: `${basename(installer)} (${statSync(installer).size.toLocaleString('en-GB')} bytes, SHA-256 ${createHash('sha256').update(readFileSync(installer)).digest('hex')})`,
    Machine: `Windows ${release()}, ${process.env.RUNNER_NAME ?? 'not a GitHub runner'}`,
    'Data folder': dataDir
  }

  if (existsSync(dataDir)) {
    const aside = `${dataDir}.before-acceptance-${Date.now()}`
    renameSync(dataDir, aside)
    meta['Earlier data folder'] = `moved aside to ${aside}`
  }

  const switches = parseSeveralPcsSwitches(readFileSync(join(ROOT, 'src/shared/several-pcs.ts'), 'utf8'))
  const inSource = controllerInSource(readFileSync(join(ROOT, 'src/main/index.ts'), 'utf8'))

  // ── Defender ──
  const mp = powershell('Get-MpComputerStatus | Select-Object RealTimeProtectionEnabled,AntivirusEnabled,AMServiceEnabled,AMRunningMode | ConvertTo-Json -Compress')
  const defender = judgeDefender(mp.out || mp.err)
  record('base', "Defender's real-time protection is on", defender.status, defender.reason)

  // ── Install ──
  say(`installing ${installer}`)
  const inst = spawnSync(installer, ['/S'], { windowsHide: true, timeout: 600_000 })
  const entry = () => appUninstallEntry(parseUninstallEntries(reg(['query', UNINSTALL_KEY, '/s']).stdout ?? ''))
  const exe = await until(() => findInstalledExe(installCandidates(process.env), existsSync, entry()), 120_000)
  await quitAll() // runAfterFinish, should a silent install start it
  if (!exe) {
    record('base', 'The installed app starts', FAIL, `The silent install (exit ${inst.status ?? inst.error?.message}) left no ${EXE_NAME} in ${installCandidates(process.env).join(', ')}.`)
    return finish(meta, results)
  }
  meta['Installed program'] = `${exe} (silent install exit ${inst.status})`
  let asar = null
  try {
    asar = readFileSync(join(dirname(exe), 'resources', 'app.asar'))
  } catch {
    asar = null
  }
  const { p932, p910 } = applicability({ switches, inSource, inBuild: asar ? controllerInBuild(asar) : null })
  meta["P9.32's checks"] = `${p932.applies ? 'apply' : 'not applicable'}: ${p932.reason}`
  meta["P9.10's checks"] = `${p910.applies ? 'apply' : 'not applicable'}: ${p910.reason}`

  // ── First start, first run ──
  let app = new App(exe, {}, 'first')
  let page
  try {
    page = await app.open()
    await page.getByTestId('first-run-new').or(page.getByTestId('setup-firm-name')).first().waitFor({ timeout: 60_000 })
    await app.shot('01-first-start')
    record('base', 'A standard installation starts', PASS, `The installed app opened its window at ${page.url()} and showed the first-run wizard.`)
  } catch (err) {
    await app.shot('01-first-start-failure')
    record('base', 'A standard installation starts', FAIL, firstLine(err))
    await app.quit()
    return finish(meta, results, dataDir)
  }

  let ready = false
  try {
    await firstRun(page)
    await app.shot('02-first-run-done')
    const added = await app.invoke('clients.quickAdd', { name: CLIENT, type: 'company' })
    if (!added.ok) throw new Error(`clients.quickAdd failed: ${added.error?.message}`)
    record('base', 'The first-run wizard completes', PASS, `Firm "${FIRM}", partner ${USER}; the other steps skipped; signed in with the firm's name in the title bar; a client added.`)
    ready = true
  } catch (err) {
    await app.shot('02-first-run-failure')
    record('base', 'The first-run wizard completes', FAIL, firstLine(err))
  }

  // ── Ten sign-outs and sign-ins (P9.32's -wal check on the first) ──
  if (ready) {
    let done = 0
    try {
      for (let i = 1; i <= 10; i++) {
        const walBefore = existsSync(wal)
        await signOut(page)
        if (i === 1) {
          await app.shot('03-signed-out')
          if (p932.applies) {
            const gone = await until(() => !existsSync(wal), 15_000)
            const named = await page.getByText(FIRM, { exact: true }).first().isVisible().catch(() => false)
            record(
              'P9.32',
              'After Sign out, aeterna.db-wal is gone within 15 seconds and the sign-in page names the firm',
              gone && named && walBefore ? PASS : FAIL,
              `${walBefore ? 'aeterna.db-wal was there while signed in' : 'aeterna.db-wal was not there even while signed in'}; ${gone ? 'gone within 15 seconds of Sign out' : 'still there 15 seconds after Sign out'}; the sign-in page ${named ? 'shows' : 'does not show'} "${FIRM}".`
            )
          }
        }
        await signIn(page)
        done = i
      }
      record('base', 'Sign out and sign in ten times', PASS, '10 of 10 sign-outs and sign-ins succeeded.')
    } catch (err) {
      await app.shot('03-sign-in-failure')
      record('base', 'Sign out and sign in ten times', FAIL, `${done} of 10 succeeded; then: ${firstLine(err)}`)
    }
  }
  if (p932.applies && !results.some((r) => r.group === 'P9.32')) record('P9.32', 'After Sign out, aeterna.db-wal is gone within 15 seconds and the sign-in page names the firm', FAIL, 'Not reached: the first-run wizard did not complete.')

  // ── Quit, restart, sign in: the data is kept ──
  if (ready) {
    const how = await app.quit()
    app = new App(exe, {}, 'restart')
    try {
      page = await app.open()
      await page.getByTestId('sign-in-username').waitFor({ timeout: 60_000 })
      const named = await page.getByText(FIRM, { exact: true }).first().isVisible()
      await app.shot('04-after-restart')
      await signIn(page)
      const client = await app.invoke('clients.get', { id: 1 })
      const kept = named && client.ok && client.data?.name === CLIENT
      record('base', 'Quit, restart and sign in again: the data is kept', kept ? PASS : FAIL, `The app quit (${how}); after the restart the sign-in page ${named ? 'named' : 'did not name'} the firm, the sign-in worked, and client 1 is ${client.ok ? `"${client.data?.name}"` : `unreadable (${client.error?.message})`}.`)
    } catch (err) {
      await app.shot('04-restart-failure')
      record('base', 'Quit, restart and sign in again: the data is kept', FAIL, `The app quit (${how}); after the restart: ${firstLine(err)}`)
      ready = false
    }
  } else {
    record('base', 'Quit, restart and sign in again: the data is kept', FAIL, 'Not reached: the first-run wizard did not complete.')
  }

  // ── P9.32: backups while signed out, the log, keep-open ──
  const p932Checks = ['A backup is made while signed out', 'logs/app.log has no "opened with nobody signed in" line', 'With keep-open and a restart, the -wal file stays while signed out']
  if (!p932.applies) {
    for (const t of ['After Sign out, aeterna.db-wal is gone within 15 seconds and the sign-in page names the firm', ...p932Checks]) record('P9.32', t, NA, p932.reason)
  } else if (!ready) {
    for (const t of p932Checks) record('P9.32', t, FAIL, 'Not reached: the base checks before it failed.')
  } else {
    await backupWhileSignedOut(app, dataDir, record)
    const appLog = join(dataDir, 'logs', 'app.log')
    const text = existsSync(appLog) ? readFileSync(appLog, 'utf8') : null
    const hits = text ? text.split(/\r?\n/).filter((l) => OPENED_UNSIGNED.test(l)) : []
    record('P9.32', p932Checks[1], text === null ? FAIL : hits.length ? FAIL : PASS, text === null ? 'logs/app.log is not there.' : hits.length ? `${hits.length} line(s), the first: ${hits[0].slice(0, 300)}` : `None in ${text.split(/\r?\n/).length} lines.`)
    // keep-open
    try {
      await app.quit()
      writeFileSync(join(dataDir, 'keep-open'), '')
      app = new App(exe, {}, 'keep-open')
      page = await app.open()
      await signIn(page)
      await signOut(page)
      await sleep(15_000)
      const stays = existsSync(wal)
      await app.shot('06-keep-open-signed-out')
      record('P9.32', p932Checks[2], stays ? PASS : FAIL, stays ? 'aeterna.db-wal is still there 15 seconds after Sign out.' : 'aeterna.db-wal went after Sign out although keep-open is in the data folder.')
    } catch (err) {
      await app.shot('06-keep-open-failure')
      record('P9.32', p932Checks[2], FAIL, firstLine(err))
    } finally {
      await app.quit()
      rmSync(join(dataDir, 'keep-open'), { force: true })
    }
  }
  await app.quit()

  // ── P9.10, against a simulated OneDrive ──
  const p910Titles = [
    "A pointer into OneDrive with no database gives the question, and Use this PC's own folder works",
    'A pointer into a OneDrive folder holding a test practice is stopped with the same two choices; its listing and hashes are unchanged',
    'A junction from the data folder into OneDrive is stopped',
    'A SharePoint library synced by OneDrive is recognised'
  ]
  if (!p910.applies) {
    for (const t of p910Titles) record('P9.10', t, NA, p910.reason)
  } else if (!existsSync(join(dataDir, 'aeterna.db'))) {
    for (const t of p910Titles) record('P9.10', t, FAIL, 'Not reached: there is no test practice from the base checks.')
  } else {
    await syncFolderChecks(exe, dataDir, p910Titles, record)
  }

  // ── Uninstall ──
  await quitAll()
  const e = entry()
  const uninstaller = uninstallerFrom(e?.QuietUninstallString ?? e?.UninstallString) ?? join(dirname(exe), `Uninstall ${PRODUCT}.exe`)
  if (!existsSync(uninstaller)) {
    record('base', 'Uninstall silently', FAIL, `No uninstaller at ${uninstaller}.`)
  } else {
    const u = spawnSync(uninstaller, ['/S'], { windowsHide: true, timeout: 300_000 })
    const removed = await until(() => !existsSync(exe), 180_000, 1000)
    const kept = existsSync(join(dataDir, 'aeterna.db')) && existsSync(join(dataDir, 'database-key.json'))
    const code = u.status ?? `none (${u.error?.message ?? u.signal})`
    const ok = u.status === 0 && removed && kept
    record('base', 'Uninstall silently', ok ? PASS : FAIL, `The uninstaller's exit code: ${code}; the program ${removed ? 'was removed' : `is still at ${exe}`}; the data folder ${kept ? 'is kept (aeterna.db and database-key.json still there, as build/installer.nsh promises for /S)' : 'is not kept'}.`)
  }
  return finish(meta, results, dataDir)
}

/** Sets the daily backup a few minutes ahead, signs out, and waits for a backup to appear while signed out (07 §53.7). @typedef {(group: string, title: string, status: string, reason: string) => void} Recorder */
async function backupWhileSignedOut(/** @type {App} */ app, /** @type {string} */ dataDir, /** @type {Recorder} */ record) {
  const title = 'A backup is made while signed out'
  const page = /** @type {import('playwright').Page} */ (app.page) // open and signed in: main() has just restarted it
  const folder = join(dataDir, 'backups')
  const files = () => (existsSync(folder) ? readdirSync(folder).filter((f) => statSync(join(folder, f)).isFile()) : [])
  try {
    // The first automatic backup is due at once and made about a minute after the jobs start; let it come while signed in.
    await until(() => files().length > 0, 240_000, 5_000)
    const time = backupTimeAhead(new Date(), 3)
    if (!time) return record('P9.32', title, NA, 'The machine is within minutes of midnight, so a backup time "a few minutes ahead" would be tomorrow; not judged.')
    const saved = await app.invoke('backup.saveSettings', { automatic: true, time })
    if (!saved.ok) throw new Error(`backup.saveSettings failed: ${saved.error?.message}`)
    const before = new Set(files())
    await signOut(page)
    const started = Date.now()
    const made = await until(() => files().find((f) => !before.has(f)) ?? null, 12 * 60_000, 10_000)
    const signedOut = await page.getByTestId('sign-in-username').isVisible().catch(() => false)
    await app.shot('05-backup-while-signed-out')
    record(
      'P9.32',
      title,
      made && signedOut ? PASS : FAIL,
      made
        ? `With the daily time set to ${time}, ${made} appeared in backups/ ${Math.round((Date.now() - started) / 1000)} seconds after Sign out, ${signedOut ? 'with the sign-in page still showing' : 'but the sign-in page was no longer showing'}.`
        : `With the daily time set to ${time}, no new file appeared in backups/ within 12 minutes of Sign out (${before.size} there before).`
    )
    await signIn(page)
  } catch (err) {
    await app.shot('05-backup-failure')
    record('P9.32', title, FAIL, firstLine(err))
  }
}

/** P9.10's checks, against a simulated OneDrive. The base practice is moved aside first and put back after. */
async function syncFolderChecks(/** @type {string} */ exe, /** @type {string} */ dataDir, /** @type {string[]} */ titles, /** @type {Recorder} */ record) {
  const home = homedir()
  const oneDrive = join(home, 'OneDrive')
  const env = { OneDrive: oneDrive }
  const pointer = join(dataDir, 'data-location.json')
  const aside = `${dataDir}.acceptance-base`
  const setAsidePointer = () => (existsSync(dataDir) ? readdirSync(dataDir).find((f) => f.startsWith('data-location.json.set-aside')) : undefined)
  const writePointer = (/** @type {string} */ root) => {
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(pointer, JSON.stringify({ version: 1, root }, null, 2))
  }
  const clearStandard = () => {
    if (existsSync(dataDir)) spawnSync('cmd.exe', ['/c', 'rmdir', '/s', '/q', dataDir], { windowsHide: true })
  }
  const launch = (/** @type {string} */ label) => {
    const child = spawn(exe, [`--remote-debugging-port=${PORT}`], { env: { ...process.env, ...env }, stdio: 'ignore' })
    child.unref()
    return label
  }
  renameSync(dataDir, aside)
  mkdirSync(oneDrive, { recursive: true })
  try {
    // 1. A pointer into an empty OneDrive folder.
    try {
      const empty = join(oneDrive, 'AETERNA Empty')
      mkdirSync(empty, { recursive: true })
      writePointer(empty)
      launch('p910-empty')
      const d = dialog('Use this PC', '07-pointer-empty-onedrive.png')
      if (!d.found) throw new Error('No message box appeared: the app was not stopped.')
      if (!hasGuardChoices(d.buttons)) throw new Error(`The message box's buttons were ${d.buttons.join(', ')}.`)
      const renamed = await until(() => setAsidePointer(), 30_000)
      // The app restarts itself (app.relaunch keeps the debugging port); attach, or start it if the port was still taken.
      const app = new App(exe, env, 'p910-own-folder')
      let page
      try {
        page = await app.open({ attachOnly: true })
      } catch {
        await quitAll()
        page = await app.open()
      }
      await page.getByTestId('first-run-new').or(page.getByTestId('setup-firm-name')).first().waitFor({ timeout: 60_000 })
      await app.shot('07-own-folder-first-run')
      await app.quit()
      record('P9.10', titles[0], renamed ? PASS : FAIL, `Stopped with "${d.texts[0] ?? d.title}"; buttons: ${d.buttons.join(', ')}; pressed ${d.clicked}; the pointer ${renamed ? `was set aside as ${renamed}` : 'was not set aside'}; the app then opened the first-run wizard on this PC's own folder. (OneDrive simulated.)`)
    } catch (err) {
      record('P9.10', titles[0], FAIL, `${firstLine(err)} (OneDrive simulated.)`)
    } finally {
      await quitAll()
      clearStandard()
    }

    // 2. A pointer into a OneDrive folder holding a practice (a copy of the base one).
    try {
      const practice = join(oneDrive, 'AETERNA Practice')
      cpSync(aside, practice, { recursive: true })
      rmSync(join(practice, 'data-location.json'), { force: true })
      const before = snapshot(practice)
      writePointer(practice)
      launch('p910-practice')
      const d = dialog('Quit', '08-pointer-onedrive-practice.png')
      if (!d.found) throw new Error('No message box appeared: the app was not stopped.')
      await until(() => appProcesses() === 0, 30_000)
      await quitAll()
      const diffs = compareSnapshots(before, snapshot(practice))
      const ok = hasGuardChoices(d.buttons) && diffs.length === 0
      record('P9.10', titles[1], ok ? PASS : FAIL, `Stopped with "${d.texts[0] ?? d.title}"; buttons: ${d.buttons.join(', ')}; pressed ${d.clicked}; ${Object.keys(before).length} files, ${diffs.length ? `changed: ${diffs.slice(0, 10).join('; ')}` : 'listing and SHA-256 hashes unchanged'}. (OneDrive simulated.)`)
    } catch (err) {
      record('P9.10', titles[1], FAIL, `${firstLine(err)} (OneDrive simulated.)`)
    } finally {
      await quitAll()
      clearStandard()
    }

    // 3. The data folder itself a junction into OneDrive.
    try {
      const target = join(oneDrive, 'AETERNA Linked')
      cpSync(aside, target, { recursive: true })
      rmSync(join(target, 'data-location.json'), { force: true })
      const made = spawnSync('cmd.exe', ['/c', 'mklink', '/J', dataDir, target], { encoding: 'utf8', windowsHide: true })
      if (made.status !== 0) throw new Error(`mklink /J failed: ${made.stdout}${made.stderr}`)
      const before = snapshot(target)
      launch('p910-junction')
      const d = dialog('Quit', '09-junction-into-onedrive.png')
      if (!d.found) throw new Error('No message box appeared: the app was not stopped.')
      await until(() => appProcesses() === 0, 30_000)
      await quitAll()
      const diffs = compareSnapshots(before, snapshot(target))
      record('P9.10', titles[2], diffs.length === 0 ? PASS : FAIL, `Stopped with "${d.texts[0] ?? d.title}"; buttons: ${d.buttons.join(', ')}; pressed ${d.clicked}; the OneDrive folder ${diffs.length ? `changed: ${diffs.slice(0, 10).join('; ')}` : 'is unchanged'}. (OneDrive simulated.)`)
    } catch (err) {
      record('P9.10', titles[2], FAIL, `${firstLine(err)} (OneDrive simulated.)`)
    } finally {
      await quitAll()
      if (existsSync(dataDir)) spawnSync('cmd.exe', ['/c', 'rmdir', dataDir], { windowsHide: true }) // removes the junction, never its target
    }

    // 4. A SharePoint library OneDrive registers outside its own folder.
    try {
      const library = join(home, 'Acceptance Firm Ltd', 'Practice - Documents')
      mkdirSync(library, { recursive: true })
      const added = reg(['add', SHAREPOINT_KEY, '/v', 'MountPoint', '/t', 'REG_SZ', '/d', library, '/f'])
      if (added.status !== 0) throw new Error(`reg add failed: ${added.stderr}`)
      writePointer(join(library, 'AETERNA'))
      launch('p910-sharepoint')
      const d = dialog('Quit', '10-sharepoint-library.png')
      if (!d.found) throw new Error(`No message box appeared: the library at ${library}, registered under ${SHAREPOINT_KEY}, was not recognised.`)
      record('P9.10', titles[3], PASS, `A library registered as a OneDrive sync root (${SHAREPOINT_KEY}, MountPoint ${library}) was recognised: stopped with "${d.texts[0] ?? d.title}"; buttons: ${d.buttons.join(', ')}. (OneDrive and SharePoint simulated.)`)
    } catch (err) {
      record('P9.10', titles[3], FAIL, `${firstLine(err)} (OneDrive and SharePoint simulated.)`)
    } finally {
      await quitAll()
      reg(['delete', SHAREPOINT_KEY, '/f'])
      clearStandard()
    }
  } finally {
    await quitAll()
    clearStandard()
    renameSync(aside, dataDir)
  }
}

/** @param {Record<string, string>} meta @param {Result[]} results @param {string} [dataDir] */ function finish(meta, results, dataDir) {
  if (dataDir) {
    for (const name of ['startup.log', 'app.log']) {
      const from = join(dataDir, 'logs', name)
      if (existsSync(from)) copyFileSync(from, join(OUT, name))
    }
  }
  writeFileSync(join(OUT, 'report.json'), JSON.stringify({ meta, results }, null, 2))
  const text = formatReport(meta, results)
  writeFileSync(join(OUT, 'report.md'), text)
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, text, { flag: 'a' })
  console.log(text)
  process.exitCode = exitCodeFor(results)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`✖ ${err instanceof Error ? err.stack : err}`)
    process.exit(1)
  })
}
