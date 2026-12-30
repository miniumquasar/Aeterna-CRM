/**
 * What the smoke test (e2e/smoke.mjs) and the flows (e2e/flows/*.mjs) share:
 * starting the built app (out/) on a data folder with Playwright, the
 * first-run wizard, signing in and out, the check of logs/app.log, and the
 * flow runner.
 *
 * A flow is one piece of a practice's work driven through the real screens, the
 * way a user would do it, on its own new data folder. Each is a script that
 * calls runFlow() once:
 *
 *   import { runFlow } from '../launch.mjs'
 *
 *   await runFlow('a-name', async (flow) => {
 *     const page = flow.page                       // the first partner is signed in
 *     flow.step('add a client')
 *     await page.getByTestId('clients-add').click()
 *     await flow.sees('the client file opens', page.getByRole('heading', { name: 'Alder Ltd' }))
 *     await flow.shot('client-file')
 *   })
 *
 * runFlow() starts the app on a new, empty data folder and goes through the
 * first-run wizard, so the flow begins on the app's first screen with the
 * first partner (PRACTICE) signed in. The flow says what it is doing with
 * flow.step(), and holds what the user would see with flow.sees() and
 * flow.seesNot(): each waits for the screen to show it (never a fixed pause)
 * and, once it has, adds a line to the report. flow.launch() starts the app
 * again on the same data folder (after it has closed itself, say) and gives
 * the new window; flow.page is always the window in use.
 *
 * A flow that needs more than the screens says so in runFlow's third argument:
 * `env`, variables for the app it starts and for no other (a switch still off,
 * say). It answers the system's own dialogs, which no test can click, with
 * flow.answerDialog(paths): what the next ones are answered with. An installed
 * copy takes neither, so with AETERNA_SMOKE_EXE such a flow is left out, and
 * its report says why.
 *
 * A flow fails on any of these: something flow.sees() or flow.seesNot() waited
 * for didn't come, or any other step timed out or threw (the flow stops there,
 * with failure.png and the app's log kept); a console error or uncaught page
 * error; a figure still counting up 3 seconds after a screenshot is asked for;
 * and a line in logs/app.log saying the data was "opened with nobody signed
 * in". Its screenshots and report.json go to test-results/flows/<name>/, and
 * it exits 1 when it failed.
 *
 * Run them all after the smoke test with npm run smoke -- --flows, which also
 * gathers their reports into test-results/flows/report.json (scripts/smoke.mjs).
 *
 * With AETERNA_SMOKE_EXE naming a packaged app's program (P4.25; the Windows
 * installer job sets it to release/win-unpacked/AETERNA CRM.exe), that program
 * is started instead, as a practice starts it: with the sandbox on (never
 * --no-sandbox), and driven over Chromium's remote debugging port, since its
 * fuses turn off the Node inspector Playwright's own Electron launch needs. A
 * packaged copy ignores AETERNA_DATA_DIR, so it is pointed at the data folder
 * the way a practice that moved its data is: data-location.json in its own
 * folder under the OS's application-data folder, taken away when it closes. A
 * program that doesn't answer, or can't be connected to, is ended at once and
 * the pointer taken away. It prints the program it started and its arguments.
 * A PC whose own folder already holds a pointer or a practice is never
 * touched: the run stops instead.
 */
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, _electron as electron } from 'playwright'
import { tsImport } from 'tsx/esm/api'

/**
 * Playwright's types for the app's window and what a step looks for on it.
 * @typedef {import('playwright').Page} Page
 * @typedef {import('playwright').Locator} Locator
 */

/**
 * What the smoke test and the flows use of a running app, whether Playwright launched Electron on out/ or a packaged
 * program was started: its first window, and closing it.
 * @typedef {{ firstWindow: () => Promise<Page>, close: () => Promise<void> }} RunningApp
 */

export const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
// The electron package's main export is its binary's path when required from Node; its types
// describe the API inside Electron, so the path is typed as what it is.
const electronPath = /** @type {string} */ (/** @type {unknown} */ (require('electron')))
const OPENED_WITH_NOBODY = 'opened with nobody signed in'
/** The packaged app's program to start instead (see the top of this file); a relative path is from the repository root. */
export const smokeExe = process.env.AETERNA_SMOKE_EXE?.trim() ? resolve(root, process.env.AETERNA_SMOKE_EXE.trim()) : null

/** The made-up practice every flow starts with, and its first partner. */
export const PRACTICE = { firm: 'Flow Test Practice LLP', name: 'Fay Flow', username: 'fay.flow', password: 'a flow test password' }

const firstLine = (/** @type {unknown} */ err) => (err instanceof Error ? err.message.split('\n')[0] : String(err))

/**
 * Starts the built app on a data folder, as `electron .` from the repository root (a run from source, not an installed
 * copy), or the packaged program AETERNA_SMOKE_EXE names (launchPackaged).
 * @param {string} dataDir
 * @returns {Promise<RunningApp>}
 */
export async function launchApp(dataDir) {
  if (smokeExe) return launchPackaged(smokeExe, dataDir)
  // Playwright takes string values; each variable process.env holds is one (an unset one is absent).
  const env = /** @type {Record<string, string>} */ ({ ...process.env, AETERNA_DATA_DIR: dataDir })
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  const args = []
  if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
  args.push('--disable-dev-shm-usage', '.')
  const app = await electron.launch({ executablePath: electronPath, args, cwd: root, env, timeout: 60_000 })
  app.process().stdout?.on('data', (d) => process.env.SMOKE_VERBOSE && process.stdout.write(`[main] ${d}`))
  app.process().stderr?.on('data', (d) => process.env.SMOKE_VERBOSE && process.stderr.write(`[main] ${d}`))
  return app
}

/** The OS's application-data folder, as Electron's app.getPath('appData') gives it. */
function appDataFolder() {
  if (process.platform === 'win32') return process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support')
  return process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
}

/** Waits until `test` gives something other than null or false, or `ms` pass; gives what it gave last. @template T @param {() => Promise<T> | T} test @param {number} ms */
async function until(test, ms) {
  const end = Date.now() + ms
  for (;;) {
    const got = await test()
    if ((got !== null && got !== false) || Date.now() > end) return got
    await new Promise((done) => setTimeout(done, 250))
  }
}

/** A port nothing on this machine is listening on now. @returns {Promise<number>} */
function freePort() {
  return new Promise((done, fail) => {
    const server = createServer()
    server.on('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => (address && typeof address === 'object' ? done(address.port) : fail(new Error('no port was given'))))
    })
  })
}

/**
 * Starts a packaged app's program on a data folder (see the top of this file) and connects to it over its remote
 * debugging port. Closing it closes its window as a person would (on Windows, taskkill without /F), waits for the
 * program to end (forcing it after 30 seconds), then takes the pointer away.
 * @param {string} exe
 * @param {string} dataDir
 * @returns {Promise<RunningApp>}
 */
async function launchPackaged(exe, dataDir) {
  if (!existsSync(exe)) throw new Error(`AETERNA_SMOKE_EXE names ${exe}, which isn’t there. Package the app first (npx electron-builder --win --dir).`)
  /** @type {{ dataLocationFile: (appData: string) => string, DATABASE_FILE: string }} */
  const paths = await tsImport('../src/main/app/paths.ts', import.meta.url)
  const pointer = paths.dataLocationFile(appDataFolder())
  const ownPractice = join(dirname(pointer), paths.DATABASE_FILE)
  for (const held of [pointer, ownPractice]) {
    if (existsSync(held)) throw new Error(`This PC’s own AETERNA CRM folder holds ${held}, so the packaged app would open a practice that isn’t the run’s: the run stops and changes nothing.`)
  }
  mkdirSync(dirname(pointer), { recursive: true })
  writeFileSync(pointer, `${JSON.stringify({ version: 1, root: dataDir })}\n`)

  const port = await freePort()
  const env = { ...process.env }
  delete env.AETERNA_DATA_DIR
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  // The port alone, so Chromium's sandbox stays on, as when a practice starts the program.
  const args = [`--remote-debugging-port=${port}`]
  const child = spawn(exe, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  console.log(`launch: the packaged program ${exe}, started with ${args.join(' ')} alone (the sandbox on)`)
  let output = ''
  child.stdout.on('data', (d) => {
    output += d
    if (process.env.SMOKE_VERBOSE) process.stdout.write(`[main] ${d}`)
  })
  child.stderr.on('data', (d) => {
    output += d
    if (process.env.SMOKE_VERBOSE) process.stderr.write(`[main] ${d}`)
  })
  let gone = false
  child.once('exit', () => (gone = true))
  child.once('error', (err) => {
    output += `\n${err.message}`
    gone = true
  })

  /** When the run can't go on: ends the program at once (on Windows with the processes it started) and takes the pointer away. */
  const abandon = async () => {
    if (!gone) {
      if (process.platform === 'win32') spawnSync('taskkill.exe', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true })
      else child.kill('SIGKILL')
      await until(() => gone, 15_000)
    }
    rmSync(pointer, { force: true })
  }

  const answering = await until(async () => {
    if (gone) return true
    return fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)
  }, 60_000)
  if (gone || !answering) {
    const why = gone ? `ended (exit code ${child.exitCode})` : 'didn’t answer on its remote debugging port within 60 seconds'
    await abandon()
    throw new Error(`${exe} ${why}; it printed: ${output.trim().slice(-2000) || 'nothing'}`)
  }
  // Not connected, the run has no app to close (e2e/smoke.mjs closes what launchApp() gave), so it is ended here.
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 60_000 }).catch(async (/** @type {unknown} */ err) => {
    await abandon()
    throw err
  })
  /** The app's own page (aeterna://app/), not a tool's. */
  const ownPage = () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('aeterna://')) ?? null

  return {
    async firstWindow() {
      const page = await until(ownPage, 60_000)
      if (!page) throw new Error(`no window of the app’s own page in 60 seconds (pages: ${browser.contexts().flatMap((c) => c.pages()).map((p) => p.url()).join(', ') || 'none'})`)
      return page
    },
    async close() {
      await browser.close().catch(() => undefined)
      if (!gone) {
        if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid)], { windowsHide: true })
        else child.kill('SIGTERM')
        if (!(await until(() => gone, 30_000))) {
          if (process.platform === 'win32') spawnSync('taskkill.exe', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true })
          else child.kill('SIGKILL')
          await until(() => gone, 15_000)
        }
      }
      rmSync(pointer, { force: true })
    }
  }
}

/**
 * The app's window, with every console error and uncaught page error added to `problems`.
 * @param {RunningApp} app
 * @param {string[]} problems
 */
export async function watchedWindow(app, problems) {
  const page = await app.firstWindow()
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console error: ${msg.text()}`)
  })
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`))
  page.setDefaultTimeout(20_000)
  return page
}

/**
 * The first-run wizard on a new data folder: "Start a new practice" when it asks whether the practice already uses
 * the app (the firstRunChoice switch, src/shared/several-pcs.ts; 07 §41), "On this PC" when it asks where the
 * practice's data will live (the networkFolders switch, off until P9.59; 07 §56.1, question 2), the firm's name and
 * the first partner, then the remaining steps skipped and setup finished. It leaves that partner signed in.
 * `shot(name)` is called at each screen the smoke test keeps a picture of.
 * @param {Page} page
 * @param {{ firm: string, name: string, username: string, password: string }} partner
 * @param {(name: string) => Promise<unknown>} [shot]
 */
export async function firstRun(page, { firm, name, username, password }, shot = async () => undefined) {
  // The splash covers the window for under a second at each start.
  await page.getByTestId('splash').waitFor({ state: 'detached' }).catch(() => undefined)
  const newPractice = page.getByTestId('first-run-new')
  const thisPc = page.getByTestId('data-place-this-pc')
  const firmName = page.getByTestId('setup-firm-name')
  await newPractice.or(thisPc).or(firmName).first().waitFor()
  if (await newPractice.isVisible()) {
    await page.mouse.move(1, 1)
    await shot('setup-first-run')
    await newPractice.click()
  }
  await thisPc.or(firmName).first().waitFor()
  if (await thisPc.isVisible()) {
    await page.mouse.move(1, 1)
    await shot('setup-data-place')
    await thisPc.click()
  }
  await firmName.fill(firm)
  // The pointer off the form, so no field shows its hover border.
  await page.mouse.move(1, 1)
  await shot('setup-firm')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByTestId('setup-partner-name').fill(name)
  await page.getByTestId('setup-partner-username').fill(username)
  await page.getByTestId('setup-partner-password').fill(password)
  await page.getByTestId('setup-partner-confirm').fill(password)
  await page.getByRole('button', { name: 'Create partner account' }).click()
  for (const title of ['Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Import']) {
    await page.locator('#setup-step-title', { hasText: title }).waitFor()
    await page.getByRole('button', { name: 'Skip for now' }).click()
  }
  await page.locator('#setup-step-title', { hasText: 'Ready' }).waitFor()
  await shot('setup-done')
  await page.getByTestId('setup-finish').click()
  await page.getByTestId('title-bar').waitFor()
  await page.getByTestId('firm-name').filter({ hasText: firm }).waitFor()
}

/** Signs out from the title bar; the sign-in page is showing when it returns. @param {Page} page */
export async function signOut(page) {
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByTestId('sign-in-username').waitFor()
}

/**
 * Signs in on the sign-in page; the app's title bar is showing when it returns.
 * @param {Page} page
 * @param {{ username: string, password: string }} person
 */
export async function signIn(page, { username, password }) {
  await page.getByTestId('sign-in-username').fill(username)
  await page.getByTestId('sign-in-password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByTestId('title-bar').waitFor()
}

/**
 * What logs/app.log says went wrong with the closed data, as problems: a line for each time the data was
 * "opened with nobody signed in" (something this design didn't foresee touched the closed database, 07 §53.11),
 * or one saying the log couldn't be read.
 * @param {string} dataDir
 */
export function closedDataTouches(dataDir) {
  try {
    return readFileSync(join(dataDir, 'logs', 'app.log'), 'utf8')
      .split('\n')
      .filter((line) => line.includes(OPENED_WITH_NOBODY))
      .map((line) => `logs/app.log: ${line.trim()}`)
  } catch (err) {
    return [`logs/app.log couldn’t be read: ${err instanceof Error ? err.message : String(err)}`]
  }
}

/**
 * What a flow is given (see the top of this file). The app has been started and its window opened before the
 * flow begins, so its `app` and `page` are there from the first line.
 * @typedef {object} Flow
 * @property {string} name
 * @property {string} dataDir
 * @property {typeof PRACTICE} practice
 * @property {RunningApp} app
 * @property {Page} page
 * @property {(text: string) => void} step
 * @property {(what: string, locator: Locator) => Promise<void>} sees
 * @property {(what: string, locator: Locator) => Promise<void>} seesNot
 * @property {(shot: string) => Promise<void>} shot
 * @property {(paths: string[]) => Promise<void>} answerDialog
 * @property {() => Promise<Page>} launch
 */

/**
 * Runs one flow (see the top of this file). When it failed, the process ends here with exit code 1.
 * @param {string} name
 * @param {(flow: Flow) => Promise<void>} body
 * @param {{ env?: Record<string, string> }} [needs] what the flow needs of the app it starts beyond the screens
 */
export async function runFlow(name, body, needs) {
  const results = join(root, 'test-results', 'flows', name)
  rmSync(results, { recursive: true, force: true })
  mkdirSync(results, { recursive: true })
  if (needs && smokeExe) {
    const skipped = 'left out: an installed copy takes no switch from outside, and no test can answer its dialogs'
    writeFileSync(join(results, 'report.json'), JSON.stringify({ flow: name, passed: true, skipped, seconds: 0, steps: [], saw: [], screenshots: [], problems: [] }, null, 2))
    console.log(`flow ${name}: ${skipped}`)
    return
  }
  // Each flow is a process of its own, so what is set here is this flow's app's alone.
  Object.assign(process.env, needs?.env)
  const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-flow-'))
  const started = Date.now()
  /** @type {string[]} */ const problems = []
  /** @type {string[]} */ const steps = []
  /** @type {string[]} */ const saw = []
  /** @type {string[]} */ const screenshots = []
  const say = (/** @type {string} */ text) => console.log(`flow ${name}: ${text}`)

  const flow = {
    name,
    dataDir,
    practice: PRACTICE,
    /**
     * The running app (launchApp's) and its window; both change when launch() is called.
     * @type {RunningApp | null}
     */
    app: null,
    /** @type {Page | null} */
    page: null,
    /** Says what the flow is doing now; a flow that stops is reported at its last step. @param {string} text */
    step(text) {
      steps.push(text)
      say(text)
    },
    /** Waits until the screen shows `locator`, then records `what` (what the user sees) in the report. @param {string} what @param {Locator} locator */
    async sees(what, locator) {
      await locator.first().waitFor().catch((err) => {
        throw new Error(`the screen didn’t show this: ${what} (${firstLine(err)})`)
      })
      saw.push(what)
    },
    /** Waits until the screen no longer shows `locator`, then records `what` in the report. @param {string} what @param {Locator} locator */
    async seesNot(what, locator) {
      await locator.first().waitFor({ state: 'hidden' }).catch((err) => {
        throw new Error(`the screen still showed what should have gone: ${what} (${firstLine(err)})`)
      })
      saw.push(what)
    },
    /**
     * A screenshot of a settled screen, kept as <shot>.png: the pointer off the sidebar (or its hover style shows),
     * and no stat tile still counting up (a counting figure is an aria-hidden .tabular span beside its .sr-only text).
     * The flow calls it, so the window is open (launch() opened it before the flow began).
     * @param {string} shot
     */
    async shot(shot) {
      await /** @type {Page} */ (flow.page).mouse.move(1, 1)
      await /** @type {Page} */ (flow.page).waitForFunction(() => !document.querySelector('main span.tabular[aria-hidden] + span.sr-only'), undefined, { timeout: 3_000 }).catch(() => {
        problems.push(`${shot}: a figure was still counting up after 3 seconds`)
      })
      await /** @type {Page} */ (flow.page).screenshot({ path: join(results, `${shot}.png`) })
      screenshots.push(`${shot}.png`)
    },
    /**
     * What the system's dialogs for opening a file or a folder are answered with from now on, as a person choosing `paths`.
     * @param {string[]} paths
     */
    async answerDialog(paths) {
      const app = /** @type {import('playwright').ElectronApplication} */ (/** @type {unknown} */ (flow.app))
      await app.evaluate(({ dialog }, filePaths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
      }, paths)
    },
    /**
     * Starts the app on the flow's data folder, closing the copy that is running first if there is one, and gives its window.
     * @returns {Promise<Page>}
     */
    async launch() {
      await flow.app?.close().catch(() => undefined)
      flow.app = await launchApp(dataDir)
      flow.page = await watchedWindow(flow.app, problems)
      return flow.page
    }
  }

  try {
    flow.step('start a new practice')
    await flow.launch()
    // launch() has just opened the app and its window, so the flow is given them as set (Flow).
    await firstRun(/** @type {Page} */ (flow.page), PRACTICE)
    await body(/** @type {Flow} */ (flow))
  } catch (err) {
    problems.push(`the flow stopped at “${steps.at(-1)}”: ${firstLine(err)}`)
    // What the screen held when it stopped; the window may already be gone.
    await flow.page?.screenshot({ path: join(results, 'failure.png') }).catch(() => undefined)
  } finally {
    await flow.app?.close().catch(() => undefined)
    problems.push(...closedDataTouches(dataDir))
    if (problems.length) {
      try {
        copyFileSync(join(dataDir, 'logs', 'app.log'), join(results, 'app.log'))
      } catch {
        // No log was written.
      }
    }
    rmSync(dataDir, { recursive: true, force: true })
  }

  const seconds = Math.round((Date.now() - started) / 1000)
  writeFileSync(join(results, 'report.json'), JSON.stringify({ flow: name, passed: problems.length === 0, seconds, steps, saw, screenshots, problems }, null, 2))
  if (problems.length) {
    console.error(`flow ${name}: FAILED with ${problems.length} problem(s):`)
    for (const p of problems) console.error(`  - ${p}`)
    process.exit(1)
  }
  say(`passed in ${seconds} seconds, ${saw.length} things seen on screen; screenshots in test-results/flows/${name}/`)
}
