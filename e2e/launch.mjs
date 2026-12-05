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
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

/**
 * Playwright's types for the running app, its window and what a step looks for on it.
 * @typedef {import('playwright').ElectronApplication} ElectronApplication
 * @typedef {import('playwright').Page} Page
 * @typedef {import('playwright').Locator} Locator
 */

export const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
// The electron package's main export is its binary's path when required from Node; its types
// describe the API inside Electron, so the path is typed as what it is.
const electronPath = /** @type {string} */ (/** @type {unknown} */ (require('electron')))
const OPENED_WITH_NOBODY = 'opened with nobody signed in'

/** The made-up practice every flow starts with, and its first partner. */
export const PRACTICE = { firm: 'Flow Test Practice LLP', name: 'Fay Flow', username: 'fay.flow', password: 'a flow test password' }

const firstLine = (/** @type {unknown} */ err) => (err instanceof Error ? err.message.split('\n')[0] : String(err))

/**
 * Starts the built app on a data folder, as `electron .` from the repository root (a run from source, not an installed copy).
 * @param {string} dataDir
 */
export async function launchApp(dataDir) {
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

/**
 * The app's window, with every console error and uncaught page error added to `problems`.
 * @param {ElectronApplication} app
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
 * @property {ElectronApplication} app
 * @property {Page} page
 * @property {(text: string) => void} step
 * @property {(what: string, locator: Locator) => Promise<void>} sees
 * @property {(what: string, locator: Locator) => Promise<void>} seesNot
 * @property {(shot: string) => Promise<void>} shot
 * @property {() => Promise<Page>} launch
 */

/**
 * Runs one flow (see the top of this file). When it failed, the process ends here with exit code 1.
 * @param {string} name
 * @param {(flow: Flow) => Promise<void>} body
 */
export async function runFlow(name, body) {
  const results = join(root, 'test-results', 'flows', name)
  rmSync(results, { recursive: true, force: true })
  mkdirSync(results, { recursive: true })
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
     * The running app (Playwright's ElectronApplication) and its window; both change when launch() is called.
     * @type {ElectronApplication | null}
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
