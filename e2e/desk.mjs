#!/usr/bin/env node
/**
 * npm run desk:smoke: drives the Licence Desk (tools/licence-desk; docs/04_TRD.md
 * §12.9) from its window, end to end, the way the vendor uses it, on a new,
 * empty licensing folder: create a signing key, issue a licence, check it,
 * renew it, send a key again, withdraw one, issue one locked to a computer.
 * Everything is made up; no real key or folder is read. The window is left at
 * the size it opens at, so the pictures are what the vendor sees.
 *
 *   node e2e/desk.mjs                     the built Desk (dist/desk/; npm run desk:build)
 *   node e2e/desk.mjs --packed            the Desk packed for this system (npm run desk:unpack)
 *   node e2e/desk.mjs --packed <program>  a packed Desk's program, by its path
 *
 * The built Desk is started by Playwright's own Electron launch. A packed Desk
 * has the Node inspector switched off (its fuses), so its program is started
 * as a person starts it and driven over Chromium's remote debugging port, as
 * e2e/launch.mjs does for the packaged app. Either way the Desk is told its
 * folders by LICENCE_HOME and LICENCE_DESK_DATA, both new and temporary.
 *
 * What a window can't show is checked from outside: the key the window gives
 * must be one the command line accepts (npm run licence -- verify), the
 * command line must read the same register (list), and when the Desk has
 * closed, no file in either folder may hold the passphrase that was typed.
 *
 * It fails on a step that doesn't show what it should, on any console error
 * or uncaught page error, and on the passphrase found on disk. Screenshots
 * and report.json go to test-results/desk/<built|packed>/. With no display
 * (a server, CI) it runs itself again under xvfb-run.
 *
 * Not driven here, because each opens the system's own dialog: Change
 * folder…, Open folder and Save trust file….
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, _electron as electron } from 'playwright'
import { tsImport } from 'tsx/esm/api'

/**
 * @typedef {import('playwright').Page} Page
 * @typedef {import('playwright').Locator} Locator
 * @typedef {{ page: Page, close: () => Promise<void>, program: string }} RunningDesk
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)

// ── What to run ─────────────────────────────────────────────────────────────

const given = process.argv.slice(2)
const packedAt = given.indexOf('--packed')
const packed = packedAt >= 0
const mode = packed ? 'packed' : 'built'

/** Where `npm run desk:unpack` leaves this system's program. */
function packedProgram() {
  if (process.platform === 'win32') return join(root, 'release/desk/win-unpacked/AETERNA Licence Desk.exe')
  if (process.platform === 'darwin') return join(root, 'release/desk/mac-arm64/AETERNA Licence Desk.app/Contents/MacOS/AETERNA Licence Desk')
  return join(root, 'release/desk/linux-unpacked/aeterna-licence-desk')
}

const named = packed ? given[packedAt + 1] : undefined
const program = packed ? resolve(named && !named.startsWith('--') ? named : packedProgram()) : join(root, 'dist/desk/main/index.js')
if (!existsSync(program)) {
  console.error(packed ? `${program} isn’t there. Pack the Desk first: npm run desk:unpack.` : 'The Desk isn’t built (dist/desk/main/index.js is missing). Run “npm run desk:build” first.')
  process.exit(2)
}

// With no display, the same run again under xvfb-run.
if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  const again = spawnSync('xvfb-run', ['--auto-servernum', '--server-args=-screen 0 1600x1000x24', process.execPath, fileURLToPath(import.meta.url), ...given], { stdio: 'inherit', cwd: root })
  if (again.error) console.error(`Couldn’t start xvfb-run (${again.error.message}). Install xvfb, or run with a display.`)
  process.exit(again.status ?? 1)
}

// ── The run's folders, and what is typed ────────────────────────────────────

const PASSPHRASE = 'a made-up passphrase for the run'
const FIRM = 'Made Up & Co Ltd'
const home = mkdtempSync(join(tmpdir(), 'desk-smoke-home-'))
const data = mkdtempSync(join(tmpdir(), 'desk-smoke-data-'))
const results = join(root, 'test-results', 'desk', mode)
rmSync(results, { recursive: true, force: true })
mkdirSync(results, { recursive: true })

/** The Desk's environment: its two folders, and nothing that would make Electron run as Node or load a dev server. */
function deskEnv() {
  const left = new Set(['ELECTRON_RENDERER_URL', 'ELECTRON_RUN_AS_NODE', 'LICENCE_PASSPHRASE', 'HMRC_PRODUCTION_SECRET'])
  /** @type {Record<string, string>} */
  const env = {}
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && !left.has(name)) env[name] = value
  return { ...env, LICENCE_HOME: home, LICENCE_DESK_DATA: data }
}

// As root on Linux (a container), Chromium refuses to start with its sandbox; everywhere else the sandbox stays on.
const linuxAsRoot = process.platform === 'linux' && process.getuid?.() === 0
const sandboxArgs = linuxAsRoot ? ['--no-sandbox', '--disable-dev-shm-usage'] : []

/**
 * Asks until `test` gives something, or the time is up.
 * @template T
 * @param {() => T | Promise<T>} test
 * @param {number} ms
 * @returns {Promise<T>}
 */
async function until(test, ms) {
  const end = Date.now() + ms
  for (;;) {
    const got = await test()
    if ((got !== null && got !== false && got !== undefined) || Date.now() > end) return got
    await new Promise((done) => setTimeout(done, 200))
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

/** The built Desk, started by Playwright. @returns {Promise<RunningDesk>} */
async function launchBuilt() {
  // The electron package's main export is its binary's path when required from Node.
  const electronPath = /** @type {string} */ (/** @type {unknown} */ (require('electron')))
  const app = await electron.launch({ executablePath: electronPath, args: [...sandboxArgs, program], cwd: root, env: deskEnv(), timeout: 60_000 })
  return { page: await app.firstWindow(), close: () => app.close(), program: `electron ${program}` }
}

/** A packed Desk's program, started as a person starts it and driven over its remote debugging port. @returns {Promise<RunningDesk>} */
async function launchPacked() {
  const port = await freePort()
  const args = [...sandboxArgs, `--remote-debugging-port=${port}`]
  const child = spawn(program, args, { env: deskEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (d) => (output += d))
  child.stderr.on('data', (d) => (output += d))
  let gone = false
  child.once('exit', () => (gone = true))
  child.once('error', (err) => {
    output += `\n${err.message}`
    gone = true
  })
  const end = async () => {
    if (!gone) {
      if (process.platform === 'win32') spawnSync('taskkill.exe', ['/T', '/PID', String(child.pid)], { windowsHide: true })
      else child.kill('SIGTERM')
      if (!(await until(() => gone, 15_000))) {
        if (process.platform === 'win32') spawnSync('taskkill.exe', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true })
        else child.kill('SIGKILL')
        await until(() => gone, 10_000)
      }
    }
  }
  const answering = await until(async () => gone || (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)), 60_000)
  if (gone || !answering) {
    await end()
    throw new Error(`${program} ${gone ? `ended (exit code ${child.exitCode})` : 'didn’t answer on its remote debugging port within 60 seconds'}; it printed: ${output.trim().slice(-2000) || 'nothing'}`)
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 60_000 }).catch(async (/** @type {unknown} */ err) => {
    await end()
    throw err
  })
  const pages = () => browser.contexts().flatMap((c) => c.pages())
  const page = await until(() => pages().find((p) => p.url().startsWith('aeterna-desk://')) ?? null, 60_000)
  if (!page) {
    const shown = pages().map((p) => p.url()).join(', ') || 'none'
    await browser.close().catch(() => {})
    await end()
    throw new Error(`no window showing the Desk’s own page in 60 seconds (pages: ${shown})`)
  }
  return {
    page,
    program: `${program} ${args.join(' ')}`,
    close: async () => {
      await browser.close().catch(() => {})
      await end()
    }
  }
}

// ── The command line, on the same folder ───────────────────────────────────

/** Runs the vendor's licence tool as `npm run licence -- …` does. @param {string[]} args */
function tool(args) {
  const run = spawnSync(process.execPath, [join(root, 'node_modules/tsx/dist/cli.mjs'), join(root, 'tools/licence-generator/cli.ts'), ...args, '--home', home], { cwd: root, encoding: 'utf8', env: deskEnv() })
  return { code: run.status, out: `${run.stdout ?? ''}${run.stderr ?? ''}` }
}

/** Every file under a folder. @param {string} dir @returns {string[]} */
function filesUnder(dir) {
  /** @type {string[]} */
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...filesUnder(path))
    else if (entry.isFile()) found.push(path)
  }
  return found
}

// ── The run ─────────────────────────────────────────────────────────────────

/** @type {Array<{ step: string, ok: boolean, ms: number, why?: string }>} */
const steps = []
/** @type {string[]} */
const consoleErrors = []
/** What the run measured, for the report. @type {string[]} */
const measured = []
let shots = 0

const desk = await (packed ? launchPacked() : launchBuilt())
const page = desk.page
console.log(`desk: ${desk.program}`)
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text())
})
page.on('pageerror', (e) => consoleErrors.push(String(e)))
page.setDefaultTimeout(15_000)
await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
/** A made-up computer's code, in the shape the app shows on its Licence screen. */
const MACHINE = /** @type {{ formatMachineCode: (id: Uint8Array) => string }} */ (await tsImport('../src/main/licence/format.ts', import.meta.url)).formatMachineCode(
  new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
)

/** A picture of the window as it stands. @param {string} name */
async function shot(name) {
  shots += 1
  await page.screenshot({ path: join(results, `${String(shots).padStart(2, '0')}-${name}.png`) })
}

/** @param {boolean} held @param {string} what */
function hold(held, what) {
  if (!held) throw new Error(what)
}

/** One step: its name, and what must hold. @param {string} name @param {() => Promise<void>} run */
async function step(name, run) {
  const from = Date.now()
  try {
    await run()
    steps.push({ step: name, ok: true, ms: Date.now() - from })
    console.log(`  ✓ ${name}`)
  } catch (err) {
    const why = err instanceof Error ? err.message.split('\n')[0] : String(err)
    steps.push({ step: name, ok: false, ms: Date.now() - from, why })
    console.log(`  ✗ ${name}: ${why}`)
    await page.screenshot({ path: join(results, 'failure.png') }).catch(() => {})
    throw err
  }
}

const pages = page.getByRole('navigation', { name: 'Pages' })
/** Opens a page from the list of pages. @param {string} name */
const open = (name) => pages.getByRole('button', { name, exact: true }).click()
const result = page.getByRole('status')
const refusal = page.getByRole('alert')
const bar = page.getByRole('banner')

/** The key in the result on screen: the last line of the message for the firm. */
async function keyShown() {
  const lines = (await result.locator('.message .mono').innerText()).split('\n').map((l) => l.trim()).filter(Boolean)
  return lines.at(-1) ?? ''
}

/**
 * True once the result's panel has been brought into the page's own frame: all of it, down to its last line (the key
 * and its buttons), or, when it is taller than the frame, from its top.
 */
const resultInView = () =>
  until(
    () =>
      page.evaluate(() => {
        const panel = document.getElementById('action-result')
        const frame = document.querySelector('main')?.getBoundingClientRect()
        if (!panel || !frame) return false
        const box = panel.getBoundingClientRect()
        return box.top >= frame.top - 1 && (box.bottom <= frame.bottom + 1 || box.top <= frame.top + 48)
      }),
    5_000
  )

let failed = false
let firstKey = ''
let renewalKey = ''
try {
  await step('opens on Signing key, in its own folder, from its own scheme', async () => {
    await page.getByRole('heading', { name: 'Create a signing key' }).waitFor()
    await bar.getByText('No signing key in this folder yet.').waitFor()
    await bar.getByText(home, { exact: true }).waitFor()
    hold(page.url() === 'aeterna-desk://desk/index.html', `the page is ${page.url()}`)
    hold((await page.title()) === 'AETERNA Licence Desk', `the title is ${await page.title()}`)
    await page.getByText(packed ? /Version \d+\.\d+\.\d+\./ : 'Version from source.').waitFor()
    // The page's size as the window opens (main.ts), wherever the screen has room for it.
    const size = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight, room: [window.screen.availWidth, window.screen.availHeight] }))
    hold(size.room[0] < 1320 || size.room[1] < 800 || (size.width === 1320 && size.height === 800), `the page opened at ${size.width} by ${size.height} on a screen with room for ${size.room.join(' by ')}`)
    await shot('signing-key')
  })

  await step('gives the page seven calls and nothing else: no Node, no network', async () => {
    // A listener on this machine stands in for any host: the page asks it for a file and for a picture, and nothing may arrive.
    let arrived = 0
    const listener = createHttpServer((_request, response) => {
      arrived += 1
      response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('reached')
    })
    const port = await new Promise((done) => listener.listen(0, '127.0.0.1', () => done(/** @type {import('node:net').AddressInfo} */ (listener.address()).port)))
    try {
      const seen = await page.evaluate(async (host) => {
        const bridge = /** @type {Record<string, unknown>} */ (Reflect.get(window, 'desk') ?? {})
        const fetched = await fetch(`${host}/file`, { mode: 'no-cors' }).then(
          () => 'fetched',
          () => 'refused'
        )
        const pictured = await new Promise((done) => {
          const picture = new Image()
          picture.onload = () => done('loaded')
          picture.onerror = () => done('refused')
          picture.src = `${host}/picture.png`
          setTimeout(() => done('no answer'), 2_000)
        })
        return {
          calls: Object.keys(bridge).sort(),
          node: [typeof Reflect.get(window, 'require'), typeof Reflect.get(window, 'process'), typeof Reflect.get(window, 'module')],
          fetched,
          pictured
        }
      }, `http://127.0.0.1:${port}`)
      hold(seen.calls.join(' ') === 'chooseFolder copy licences openFolder run saveTrustFile status', `the page’s calls are: ${seen.calls.join(' ')}`)
      hold(seen.node.every((kind) => kind === 'undefined'), `Node shows through: ${seen.node.join(' ')}`)
      hold(seen.fetched === 'refused' && seen.pictured === 'refused', `the page’s fetch was ${seen.fetched} and its picture ${seen.pictured}`)
      hold(arrived === 0, `${arrived} of the page’s requests reached a host`)
    } finally {
      listener.close()
    }
    // The policy's refusal of those two requests is the only console error the run expects.
    consoleErrors.length = 0
  })

  await step('refuses two passphrases that differ, and makes no key', async () => {
    await page.getByLabel('New passphrase').fill(PASSPHRASE)
    await page.getByLabel('The same passphrase again').fill(`${PASSPHRASE}, but not the same`)
    await page.getByRole('button', { name: 'Create signing key' }).click()
    await refusal.waitFor()
    hold(!existsSync(join(home, 'signing-key-0.json')), 'a signing key was made')
    await bar.getByText('No signing key in this folder yet.').waitFor()
  })

  await step('creates a signing key', async () => {
    await page.getByLabel('New passphrase').fill(PASSPHRASE)
    await page.getByLabel('The same passphrase again').fill(PASSPHRASE)
    await page.getByRole('button', { name: 'Create signing key' }).click()
    await result.waitFor()
    await bar.getByText('Signing key 0.').waitFor()
    hold(existsSync(join(home, 'signing-key-0.json')), 'no signing-key-0.json in the folder')
    hold((await page.getByLabel('New passphrase').inputValue()) === '', 'the passphrase box kept what was typed')
    await shot('signing-key-made')
  })

  await step('issues a licence, and brings the key into view', async () => {
    await open('New licence')
    await page.getByLabel('Firm’s name').fill(FIRM)
    await page.getByLabel('Reference (optional)').fill('INV-1042')
    await page.getByLabel('Passphrase').fill(PASSPHRASE)
    await page.getByRole('button', { name: 'Issue licence' }).click()
    await result.getByText(`Licence 000001 for ${FIRM}`).waitFor()
    await result.getByText(`Your AETERNA CRM licence key for ${FIRM}`).waitFor()
    hold(await resultInView(), 'the result is below the fold')
    firstKey = await keyShown()
    hold(/^[0-9A-Z]{4,8}(-[0-9A-Z]{1,8}){8,}$/.test(firstKey), `no key in the message: ${firstKey.slice(0, 40)}`)
    await page.getByRole('button', { name: 'Copy key' }).click()
    await page.getByText('Key copied.').waitFor()
    await shot('issued')
  })

  await step('shows a key the command line accepts', async () => {
    const checked = tool(['verify', firstKey])
    hold(checked.code === 0 && checked.out.includes(`Valid licence 000001 for ${FIRM}`), `verify said: ${checked.out.trim().slice(0, 300)}`)
  })

  await step('refuses a second licence for the same firm, and a wrong passphrase', async () => {
    await open('New licence')
    await page.getByLabel('Firm’s name').fill(FIRM)
    await page.getByLabel('Passphrase').fill(PASSPHRASE)
    await page.getByRole('button', { name: 'Issue licence' }).click()
    await refusal.waitFor()
    hold(await resultInView(), 'the refusal is below the fold')
    await shot('refused')
    await page.getByLabel('Firm’s name').fill('Another Made Up Ltd')
    await page.getByLabel('Passphrase').fill('not the passphrase at all')
    await page.getByRole('button', { name: 'Issue licence' }).click()
    await refusal.waitFor()
    const listed = tool(['list'])
    hold(listed.code === 0 && !listed.out.includes('000002') && !listed.out.includes('Another Made Up Ltd'), `the register changed: ${listed.out.trim().slice(0, 300)}`)
  })

  await step('checks the key, and lists the licence', async () => {
    await open('Check a key')
    await page.getByLabel('Key or HMRC block').fill(firstKey)
    await page.getByRole('button', { name: 'Check', exact: true }).click()
    await result.getByText(`Valid licence 000001 for ${FIRM}`).waitFor()
    await open('Licences')
    const row = page.getByRole('row', { name: /^000001 / })
    await row.getByRole('rowheader', { name: FIRM }).waitFor()
    await row.getByText('Current').waitFor()
    await row.getByText('INV-1042').waitFor()
    await shot('licences')
  })

  await step('renews from the list', async () => {
    await page.getByRole('button', { name: `Renew 000001, ${FIRM}` }).click()
    await page.getByRole('heading', { name: 'Renew a firm’s licence' }).waitFor()
    const filled = await page.getByLabel('Licence number').inputValue()
    hold(filled === '1', `the licence’s number was not filled in: the box holds “${filled}”`)
    await page.getByLabel('Passphrase').fill(PASSPHRASE)
    await page.getByRole('button', { name: 'Issue renewal' }).click()
    await result.getByText(`Licence 000002 for ${FIRM}`).waitFor()
    renewalKey = await keyShown()
    hold(renewalKey !== firstKey && renewalKey.length > 40, 'the renewal showed no new key')
    await open('Licences')
    await page.getByRole('row', { name: /^000002 / }).getByText('Starts later').waitFor()
  })

  await step('sends the first key again, unchanged', async () => {
    await page.getByRole('button', { name: `Send 000001, ${FIRM} again` }).click()
    await page.getByRole('button', { name: 'Show key' }).click()
    await result.getByText(`Your AETERNA CRM licence key for ${FIRM}`).waitFor()
    hold((await keyShown()) === firstKey, 'the key sent again is not the key issued')
  })

  await step('withdraws the renewal from the list, and says so when its key is checked', async () => {
    await open('Licences')
    await page.getByRole('button', { name: `Withdraw 000002, ${FIRM}` }).click()
    await page.getByLabel('Reason').fill('issued in error')
    await page.getByRole('button', { name: 'Withdraw licence' }).click()
    await result.getByText('Withdrew Licence 000002').waitFor()
    await open('Licences')
    const row = page.getByRole('row', { name: /^000002 / })
    await row.getByText('Withdrawn: issued in error').waitFor()
    hold((await row.getByRole('button', { name: /^Renew / }).count()) === 0, 'a withdrawn licence can still be renewed from the list')
    await shot('withdrawn')
    await open('Check a key')
    await page.getByLabel('Key or HMRC block').fill(renewalKey)
    await page.getByRole('button', { name: 'Check', exact: true }).click()
    await result.getByText('WITHDRAWN in the register: issued in error').waitFor()
  })

  await step('issues a licence locked to one computer, and checks it against that computer', async () => {
    await open('New licence')
    await page.getByLabel('Firm’s name').fill('Made Up Two Ltd')
    await page.getByLabel('Machine code (optional)').fill(MACHINE)
    await page.getByLabel('Passphrase').fill(PASSPHRASE)
    await page.getByRole('button', { name: 'Issue licence' }).click()
    await result.getByText(`this computer only (${MACHINE})`).waitFor()
    const lockedKey = await keyShown()
    await open('Check a key')
    await page.getByLabel('Key or HMRC block').fill(lockedKey)
    await page.getByLabel('Machine code (optional)').fill(MACHINE)
    await page.getByRole('button', { name: 'Check', exact: true }).click()
    await result.getByText('Matches the machine code given.').waitFor()
  })

  await step('fits the list in the window as it opens: nothing cut off, a term on two lines', async () => {
    await open('Licences')
    await page.getByRole('row', { name: /^000003 / }).getByText(MACHINE).waitFor()
    const fit = await page.evaluate(() => {
      const main = document.querySelector('main')
      const edges = [...document.querySelectorAll('.row-actions .button')].map((b) => Math.ceil(b.getBoundingClientRect().right))
      /** The lines a cell's own words take, whatever the height of its row. @param {Element} cell */
      const linesOf = (cell) => {
        const words = document.createRange()
        words.selectNodeContents(cell)
        return new Set([...words.getClientRects()].map((box) => Math.round(box.top))).size
      }
      const terms = [...document.querySelectorAll('td.covers')].map(linesOf)
      const codes = [...document.querySelectorAll('tbody td.mono')].map(linesOf)
      // The room left over: the table's least width (asked for a moment) against the width it has.
      const table = document.querySelector('table')
      const has = table ? table.offsetWidth : 0
      table?.style.setProperty('width', 'min-content')
      const needs = table ? table.offsetWidth : 0
      table?.style.removeProperty('width')
      return {
        spare: has - needs,
        sideways: [document.documentElement.scrollWidth - window.innerWidth, main ? main.scrollWidth - main.clientWidth : 0],
        buttons: edges.length,
        furthest: Math.max(0, ...edges),
        width: window.innerWidth,
        lines: terms,
        codes
      }
    })
    measured.push(`the list of three licences has ${fit.spare} pixels to spare in a page ${fit.width} wide`)
    hold(fit.sideways.every((over) => over <= 0), `the page scrolls sideways by ${fit.sideways.join(' and ')} pixels`)
    hold(fit.buttons === 7 && fit.furthest <= fit.width, `${fit.buttons} row buttons, the furthest ending at ${fit.furthest} of ${fit.width}`)
    hold(fit.lines.length === 3 && fit.lines.every((n) => n <= 2), `the terms take ${fit.lines.join(', ')} lines`)
    hold(fit.codes.length === 6 && fit.codes.every((n) => n === 1), `a number or a computer’s code is broken over lines: ${fit.codes.join(', ')}`)
    await shot('licences-three')
  })

  await step('leaves a register the command line reads and trusts', async () => {
    const listed = tool(['list'])
    hold(listed.code === 0 && ['000001', '000002', '000003', MACHINE, 'integrity verified'].every((text) => listed.out.includes(text)), `list said: ${listed.out.trim().slice(0, 400)}`)
  })

  await step('follows the system into Night', async () => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    hold((await until(() => page.evaluate(() => document.documentElement.dataset.scheme === 'dark'), 5_000)) === true, 'the page stayed in Day')
    await open('Licences')
    await page.getByRole('table').waitFor()
    await shot('licences-night')
  })

  await step('writes nothing to the console', async () => {
    hold(consoleErrors.length === 0, `console errors: ${consoleErrors.slice(0, 3).join(' | ')}`)
  })
} catch {
  failed = true
}

await desk.close().catch((/** @type {unknown} */ err) => {
  console.log(`  ✗ closing the Desk: ${err instanceof Error ? err.message : String(err)}`)
  failed = true
})

// Once the Desk has closed: the passphrase that was typed is in no file it left.
if (!failed) {
  const from = Date.now()
  const holding = [home, data].flatMap(filesUnder).filter((file) => statSync(file).size < 64 * 1024 * 1024 && readFileSync(file).includes(PASSPHRASE))
  const ok = holding.length === 0
  steps.push({ step: 'keeps the passphrase in no file', ok, ms: Date.now() - from, ...(ok ? {} : { why: holding.map((f) => f.replace(home, '<folder>').replace(data, '<data>')).join(', ') }) })
  console.log(ok ? '  ✓ keeps the passphrase in no file' : `  ✗ the passphrase is in: ${holding.join(', ')}`)
  failed = !ok
}

writeFileSync(join(results, 'report.json'), `${JSON.stringify({ mode, program: desk.program.replace(root, '.'), failed, steps, measured, consoleErrors }, null, 2)}\n`)
rmSync(home, { recursive: true, force: true })
rmSync(data, { recursive: true, force: true })
for (const line of measured) console.log(`  · ${line}`)
console.log(failed ? `desk: FAILED (${results})` : `desk: ${steps.length} steps, all as they should be (${results})`)
process.exit(failed ? 1 : 0)
