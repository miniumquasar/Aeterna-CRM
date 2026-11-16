#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the licence domain's screens in each state, in Day and
 * Night, for checking how they look. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/licence/screenshots.mjs
 *
 * Each run launches the built app (a copy run from source, so it trusts the
 * development key) on a fresh temporary data folder (AETERNA_DATA_DIR, so
 * every licence copy stays inside it) and goes through the wizard. Keys are
 * made-up development keys signed here, entered through the screens and the
 * app's own handlers. For grace and read-only, whose days are in the past,
 * the licence state on "this PC" is written first, sealed exactly as the app
 * seals it, as an earlier installation would have left it. Screenshots go to
 * test-results/licence/; the data folders are deleted afterwards.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createPrivateKey } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { tsImport } from 'tsx/esm/api'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'licence')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const { issueKey } = await tsImport('../../../tools/licence-generator/issue.ts', import.meta.url)
const { readMachineIdentity } = await tsImport('../../../src/main/licence/machine.ts', import.meta.url)
const { seal, stateKey } = await tsImport('../../../src/main/licence/store.ts', import.meta.url)
const { DATA_FOLDER_COPY, ISOLATED_FOLDER } = await tsImport('../../../src/main/licence/boot.ts', import.meta.url)
const { addDays, addMonths, todayInLondon } = await tsImport('../../../src/shared/domain/dates.ts', import.meta.url)

const devKey = JSON.parse(readFileSync(join(root, 'tools/licence-generator/dev/development-signing-key.json'), 'utf8'))
const privateKey = createPrivateKey({ key: Buffer.from(devKey.privateKeyPkcs8, 'base64'), format: 'der', type: 'pkcs8' })
const FIRM = 'Alder & Birch LLP'
const PASSWORD = 'a made-up partner password'
const today = todayInLondon(new Date())
let serial = 100

/** A made-up development key whose last day is `lastDay`, 12 months long. */
function keyEnding(lastDay, firm = FIRM) {
  const startsOn = addMonths(addDays(lastDay, 1), -12)
  return issueKey({ privateKey, keyId: devKey.keyId, serial: ++serial, type: 'term', term: { unit: 'months', amount: 12 }, issuedOn: startsOn, startsOn, machine: null, firm })
}
function keyStarting(startsOn, firm = FIRM) {
  return issueKey({ privateKey, keyId: devKey.keyId, serial: ++serial, type: 'term', term: { unit: 'months', amount: 12 }, issuedOn: today, startsOn, machine: null, firm })
}

/** Writes the licence state an earlier installation on this PC would have left, sealed as the app seals it. */
function sealState(dataDir, markers) {
  const machine = readMachineIdentity(process.platform)
  const text = seal({ highWater: null, lastReminderOn: null, ...markers, keys: markers.keys.map((k) => k.replace(/-/g, '')) }, stateKey(machine.id))
  mkdirSync(join(dataDir, ISOLATED_FOLDER), { recursive: true })
  for (const p of [join(dataDir, DATA_FOLDER_COPY), join(dataDir, ISOLATED_FOLDER, 'beside'), join(dataDir, ISOLATED_FOLDER, 'outside')]) writeFileSync(p, text)
}

const problems = []
const folders = []

async function launch(dataDir) {
  const env = { ...process.env, AETERNA_DATA_DIR: dataDir }
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  const args = []
  if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
  args.push('--disable-dev-shm-usage', '.')
  const app = await electron.launch({ executablePath: require('electron'), args, cwd: root, env, timeout: 60_000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(e.message))
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.getByTestId('splash').waitFor({ state: 'detached' }).catch(() => undefined)
  const kit = {
    app,
    page,
    shot: (name) => page.screenshot({ path: join(shots, `${name}.png`) }),
    mode: async (m) => {
      await page.getByRole('radio', { name: m === 'day' ? 'Day' : 'Night', exact: true }).first().click()
      await page.waitForFunction((x) => document.documentElement.dataset.mode === x, m)
    },
    settled: () => page.waitForFunction(() => !document.querySelector('main [role="status"]'), undefined, { timeout: 8_000 }).catch(() => undefined),
    go: async (hash) => {
      await page.evaluate((h) => {
        window.location.hash = h
      }, hash)
      await page.waitForTimeout(150)
      await kit.settled()
    },
    invoke: async (channel, req) => {
      const r = await page.evaluate(([c, q]) => window.aeterna.invoke(c, q), [channel, req])
      if (!r.ok) throw new Error(`${channel}: ${r.error.code}: ${r.error.message}`)
      return r.data
    },
    /** Both modes of the same view. */
    both: async (name) => {
      await kit.mode('day')
      await page.mouse.move(1390, 890)
      await page.waitForTimeout(900)
      await kit.shot(`day-${name}`)
      await kit.mode('night')
      await page.mouse.move(1390, 890)
      await page.waitForTimeout(900)
      await kit.shot(`night-${name}`)
      await kit.mode('day')
    }
  }
  return kit
}

/**
 * With the firstRunChoice switch on (src/shared/several-pcs.ts) the wizard first asks whether the practice
 * already uses the app (07 §41): answer "Start a new practice". With it off, Firm details comes first.
 */
async function answerFirstRun(k) {
  const newPractice = k.page.getByTestId('first-run-new')
  await newPractice.or(k.page.getByTestId('setup-firm-name')).first().waitFor()
  if (await newPractice.isVisible()) await newPractice.click()
}

/** The wizard as far as its Trial or licence step. */
async function toLicenceStep(k) {
  await answerFirstRun(k)
  await k.page.getByTestId('setup-firm-name').fill('Test Practice LLP')
  await k.page.getByRole('button', { name: 'Continue' }).click()
  await k.page.getByTestId('setup-partner-name').fill('Pat Partner')
  await k.page.getByTestId('setup-partner-username').fill('pat.partner')
  await k.page.getByTestId('setup-partner-password').fill(PASSWORD)
  await k.page.getByTestId('setup-partner-confirm').fill(PASSWORD)
  await k.page.getByRole('button', { name: 'Create partner account' }).click()
  for (const title of ['Recovery sheet', 'Vault passphrase']) {
    await k.page.locator('#setup-step-title', { hasText: title }).waitFor()
    await k.page.getByRole('button', { name: 'Skip for now' }).click()
  }
  await k.page.locator('#setup-step-title', { hasText: 'Trial or licence' }).waitFor()
  await k.settled()
}

async function finishWizard(k, { skipLicence = true } = {}) {
  if (skipLicence) await k.page.getByRole('button', { name: 'Skip for now' }).click()
  await k.page.locator('#setup-step-title', { hasText: 'Import' }).waitFor()
  await k.page.getByRole('button', { name: 'Skip for now' }).click()
  await k.page.locator('#setup-step-title', { hasText: 'Ready' }).waitFor()
  await k.page.getByTestId('setup-finish').click()
  await k.page.getByTestId('title-bar').waitFor()
}

async function signIn(k) {
  await k.page.getByTestId('sign-in-username').fill('pat.partner')
  await k.page.getByTestId('sign-in-password').fill(PASSWORD)
  await k.page.getByRole('button', { name: 'Sign in' }).click()
  await k.page.getByTestId('title-bar').waitFor()
}

async function scrollTo(k, selector) {
  await k.page.locator(selector).first().scrollIntoViewIfNeeded()
  await k.page.waitForTimeout(150)
}

async function run(name, fn) {
  const dataDir = mkdtempSync(join(tmpdir(), `aeterna-licence-${name}-`))
  folders.push(dataDir)
  let k
  try {
    await fn(dataDir, async () => (k = await launch(dataDir)), async () => {
      await k?.app.close()
      k = undefined
    })
  } catch (err) {
    problems.push(`${name}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
    await k?.page.screenshot({ path: join(shots, `failure-${name}.png`) }).catch(() => undefined)
  } finally {
    await k?.app.close().catch(() => undefined)
  }
}

// ── 1. A new practice: the wizard, a key checked and entered, a renewal ─────
await run('licensed', async (_dir, open) => {
  const k = await open()
  await toLicenceStep(k)
  await k.both('setup-licence-trial')
  await k.page.getByRole('radio', { name: /Enter a licence key/ }).click()
  await k.page.getByTestId('licence-key-input').waitFor()
  await k.both('setup-licence-key')
  await k.page.getByRole('radio', { name: /Start the 60-day free trial/ }).click()
  await k.page.getByTestId('licence-start-trial').click()
  await finishWizard(k, { skipLicence: false })
  // A key whose year ends in 14 days: the reminder.
  await k.go('#/licence')
  const ending = keyEnding(addDays(today, 13))
  await k.page.getByTestId('licence-key-input').fill('ABCD1234')
  await k.page.getByRole('button', { name: 'Check key' }).click()
  await k.both('licence-key-too-short')
  await k.page.getByTestId('licence-key-input').fill(ending.toLowerCase())
  await k.page.getByRole('button', { name: 'Check key' }).click()
  await k.page.getByTestId('licence-preview').waitFor()
  await k.both('licence-key-checked')
  await k.page.getByTestId('licence-enter').click()
  await k.page.locator('[data-testid="licence-summary"][data-state="licensed"]').waitFor()
  await k.page.waitForTimeout(400)
  await k.both('licence-reminder')
  await k.go('#/home')
  await k.page.locator('[data-licence-banner="reminder"]').waitFor()
  await k.both('home-reminder-banner')
  // The renewal, entered early: no reminder, and the history.
  await k.invoke('licence.activate', { key: keyStarting(addDays(today, 14)) })
  await k.go('#/licence')
  await k.page.locator('[data-testid="licence-summary"][data-state="licensed"]').waitFor()
  await k.both('licence-licensed')
  await scrollTo(k, 'table')
  await k.both('licence-history')
  await k.go('#/settings?section=licence')
  await k.both('settings-licence')
  // A key that can't be used, refused under the box.
  await k.page.getByTestId('licence-key-input').fill(keyEnding(addDays(today, -400)))
  await k.page.getByRole('button', { name: 'Check key' }).click()
  await k.page.getByText(/its days ended before it was entered here/).waitFor()
  await k.both('settings-licence-refused')
})

// ── 2. Grace: the licence ended yesterday, the trial long since ─────────────
await run('grace', async (dir, open) => {
  sealState(dir, { trialStartedOn: addDays(today, -120), keys: [keyEnding(addDays(today, -2))] })
  const k = await open()
  await toLicenceStep(k)
  await k.both('setup-licence-grace')
  await finishWizard(k)
  await k.settled()
  await k.both('home-grace-banner')
  await k.go('#/licence')
  await k.both('licence-grace')
})

// ── 3. Read-only: the licence and its grace are over ────────────────────────
await run('read-only', async (dir, open, close) => {
  let k = await open()
  await toLicenceStep(k)
  await finishWizard(k)
  await close()
  sealState(dir, { trialStartedOn: addDays(today, -400), keys: [keyEnding(addDays(today, -10))] })
  k = await open()
  await signIn(k)
  await k.settled()
  await k.both('home-read-only-banner')
  await k.go('#/licence')
  await k.both('licence-read-only')
  await k.go('#/settings?section=licence')
  await k.both('settings-licence-read-only')
  const refused = await k.page.evaluate(() => window.aeterna.invoke('setup.saveFirm', { name: 'x' }))
  if (refused.ok || refused.error.code !== 'read_only') problems.push(`read-only: a write wasn’t refused as read-only (${JSON.stringify(refused)})`)
})

// ── 4. A PC whose trial was used up, set up afresh ──────────────────────────
await run('trial-used', async (dir, open) => {
  sealState(dir, { trialStartedOn: addDays(today, -200), keys: [] })
  const k = await open()
  await answerFirstRun(k)
  await k.page.getByTestId('setup-firm-name').fill('Test Practice LLP')
  await k.page.getByRole('button', { name: 'Continue' }).click()
  await k.page.waitForTimeout(600)
  await k.both('setup-firm-on-used-trial')
})

for (const dir of folders) rmSync(dir, { recursive: true, force: true })
if (problems.length) {
  console.error(`licence screenshots: ${problems.length} problem(s):`)
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(`licence screenshots: done, in ${shots}`)
