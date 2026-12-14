#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the import domain's screens with made-up data, for checking
 * how they look in Day and Night. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/import/screenshots.mjs
 *
 * It launches the built app on a fresh, temporary data folder, goes through
 * the wizard to the Import step, writes the fabricated master workbook
 * (tests/fixtures/workbook.ts) to the temporary folder and points the app's
 * file dialog at it, then captures the setup step, the Import screen
 * (report, done, passwords), Settings → Import, every tab of Import
 * corrections (#/importCorrections?tab=…) and the Data explorer.
 * Screenshots go to test-results/import/. No real client data is used, and
 * the data folder is deleted afterwards.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { tsImport } from 'tsx/esm/api'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'import')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-import-shots-'))
const { writeFixtureWorkbook } = await tsImport('../../fixtures/workbook.ts', import.meta.url)
const workbook = await writeFixtureWorkbook(join(dataDir, 'Made-up workbook.xlsx'))
const env = { ...process.env, AETERNA_DATA_DIR: dataDir, AETERNA_IMPORT_WORKBOOK: workbook }
delete env.ELECTRON_RENDERER_URL
delete env.ELECTRON_RUN_AS_NODE
const args = []
if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
args.push('--disable-dev-shm-usage', '.')

const PASSWORD = 'a made-up partner password'
const PASSPHRASE = 'a made-up vault passphrase'
const problems = []
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args, cwd: root, env, timeout: 60_000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(e.message))
  await page.setViewportSize({ width: 1440, height: 920 })

  const invoke = async (channel, req) => {
    const r = await page.evaluate(([c, q]) => window.aeterna.invoke(c, q), [channel, req])
    if (!r.ok) throw new Error(`${channel}: ${r.error.code}: ${r.error.message}`)
    return r.data
  }
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
  const mode = async (m) => {
    await page.getByRole('radio', { name: m === 'day' ? 'Day' : 'Night', exact: true }).first().click()
    await page.waitForFunction((x) => document.documentElement.dataset.mode === x, m)
    await page.mouse.move(900, 600)
    await page.waitForTimeout(600)
  }
  const settled = () => page.waitForFunction(() => !document.querySelector('main [role="status"][aria-live]'), undefined, { timeout: 8_000 }).catch(() => undefined)
  const go = async (hash) => {
    await page.evaluate((h) => {
      window.location.hash = h
    }, hash)
    await page.locator('main h1').first().waitFor()
    await page.locator('main').evaluate((el) => el.querySelector('.overflow-y-auto')?.scrollTo(0, 0))
    await settled()
    await page.waitForTimeout(350)
  }
  const scrollEnd = async () => {
    await page.locator('main').evaluate((el) => {
      const s = el.querySelector('.overflow-y-auto')
      if (s) s.scrollTo(0, s.scrollHeight)
    })
    await page.waitForTimeout(300)
  }

  // ── The wizard, to the Import step ───────────────────────────────────────
  await page.getByTestId('splash').waitFor({ state: 'detached' }).catch(() => undefined)
  // With the firstRunChoice switch on (src/shared/several-pcs.ts) the wizard first asks whether the
  // practice already uses the app (07 §41): answer "Start a new practice". With it off, Firm details comes first.
  const newPractice = page.getByTestId('first-run-new')
  await newPractice.or(page.getByTestId('setup-firm-name')).first().waitFor()
  if (await newPractice.isVisible()) await newPractice.click()
  await page.getByTestId('setup-firm-name').fill('Alder & Birch LLP')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByTestId('setup-partner-name').fill('Pat Partner')
  await page.getByTestId('setup-partner-password').fill(PASSWORD)
  await page.getByTestId('setup-partner-confirm').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create partner account' }).click()
  await page.locator('#setup-step-title', { hasText: 'Recovery sheet' }).waitFor()
  await page.getByRole('button', { name: 'Skip for now' }).click()
  await page.locator('#setup-step-title', { hasText: 'Vault passphrase' }).waitFor()
  await page.getByTestId('vault-new-passphrase').fill(PASSPHRASE)
  await page.getByTestId('vault-new-passphrase-again').fill(PASSPHRASE)
  await page.getByTestId('vault-set-up').click()
  await page.getByTestId('vault-step-print').waitFor()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Carry on' }).click()
  // The step's switch for HMRC and GOV.UK sign-ins shows on (OD-28 (b)), and saving it asks first (useVaultStep.ts).
  await page.getByRole('button', { name: 'Allow them' }).click()
  await page.locator('#setup-step-title', { hasText: 'Trial or licence' }).waitFor()
  await page.getByRole('button', { name: 'Skip for now' }).click()
  await page.locator('#setup-step-title', { hasText: 'Import' }).waitFor()
  await page.getByTestId('import-choose').waitFor()
  await page.waitForTimeout(300)
  await shot('day-setup-import')
  // The step with the report (the main-process dialog answers with the fixture workbook).
  await page.getByTestId('import-choose').click()
  await page.getByTestId('import-report').waitFor()
  await page.waitForTimeout(400)
  await shot('day-setup-import-report')
  await page.getByRole('button', { name: 'Skip for now' }).click()
  await page.locator('#setup-step-title', { hasText: 'Ready' }).waitFor()
  await page.getByTestId('setup-finish').click()
  await page.getByTestId('title-bar').waitFor()

  // Two more people, so the workbook's assignees match.
  const codes = {}
  for (const [name, role] of [
    ['Morgan Manager', 'manager'],
    ['Sam Staff', 'staff']
  ]) {
    codes[name] = (await invoke('people.invite', { name, email: `${name.split(' ')[0].toLowerCase()}@alderbirch.example`, role, expiresInDays: 7 })).code
  }
  const partner = (await invoke('auth.status', undefined)).actor
  await invoke('auth.signOut', undefined)
  for (const name of Object.keys(codes)) {
    const username = name.toLowerCase().replace(' ', '.')
    await invoke('auth.acceptInvite', { code: codes[name], name, username, password: `${username} made-up password` })
    await invoke('auth.signOut', undefined)
  }
  await invoke('auth.signIn', { username: partner.username, password: PASSWORD })
  await invoke('vault.setGovernmentSignIn', { allowed: true })
  await page.reload()
  await page.getByTestId('title-bar').waitFor()

  // ── The Import screen: empty, the report, done, passwords ────────────────
  await mode('day')
  await go('#/import')
  await shot('day-import-empty')
  await page.getByTestId('import-choose').click()
  await page.getByTestId('import-report').waitFor()
  await page.waitForTimeout(400)
  await shot('day-import-report')
  await page.getByRole('button', { name: /Data issues/ }).click()
  await page.getByRole('button', { name: /Values kept as they are here|Not imported, and why/ }).first().click()
  await scrollEnd()
  await shot('day-import-report-end')
  await mode('night')
  await page.locator('main').evaluate((el) => el.querySelector('.overflow-y-auto')?.scrollTo(0, 0))
  await page.waitForTimeout(300)
  await shot('night-import-report')
  await page.getByTestId('import-commit').click()
  await page.getByTestId('import-done').waitFor()
  await page.waitForTimeout(500)
  await shot('night-import-done')
  await page.getByTestId('passwords-preview').click()
  await page.getByTestId('passwords-panel').waitFor()
  await page.waitForTimeout(400)
  await scrollEnd()
  await shot('night-import-passwords')
  await page.getByTestId('passwords-record-permission').click()
  await page.getByTestId('passwords-load').waitFor()
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="passwords-load"]')
    return b && !b.hasAttribute('disabled')
  }, undefined, { timeout: 15_000 }).catch(() => undefined)
  await page.waitForTimeout(400)
  await scrollEnd()
  await shot('night-import-passwords-ready')
  await mode('day')
  await go('#/import')
  await shot('day-import-after')
  await scrollEnd()
  await shot('day-import-after-end')

  // ── Settings → Import ────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/settings?section=import')
    await page.locator('[data-section="import"]').click()
    await page.locator('main h2', { hasText: 'Import' }).first().waitFor()
    await settled()
    await page.waitForTimeout(300)
    await shot(`${m}-settings-import`)
  }
  await page.getByTestId('import-undo').first().click()
  await page.getByRole('alertdialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-settings-import-undo')
  await page.keyboard.press('Escape')

  // ── Import corrections: every tab, after the import ──────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    for (const tab of ['emails', 'history', 'logins', 'issues', 'leftOut']) {
      await go(`#/importCorrections?tab=${tab}`)
      await page.getByRole('tabpanel').first().waitFor()
      await settled()
      await page.waitForTimeout(300)
      await shot(`${m}-corrections-${tab}`)
    }
  }

  // ── The Data explorer ────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/data')
    await page.getByRole('table').first().waitFor()
    await page.waitForTimeout(300)
    await shot(`${m}-data`)
  }
  await page.getByRole('navigation', { name: 'Registers' }).getByRole('button', { name: /^Deadlines/ }).click()
  await page.waitForTimeout(500)
  await shot('night-data-deadlines')
  await page.getByRole('searchbox').first().fill('alder')
  await page.waitForTimeout(700)
  await shot('night-data-search')
  await mode('day')
  await go('#/data?table=invoices')
  await page.waitForTimeout(400)
  await shot('day-data-empty')
} catch (err) {
  problems.push(`stopped: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
  try {
    const page = app && (await app.firstWindow())
    if (page) await page.screenshot({ path: join(shots, 'failure.png') })
  } catch {
    // The window may be gone.
  }
} finally {
  await app?.close().catch(() => undefined)
  rmSync(dataDir, { recursive: true, force: true })
}
if (problems.length) {
  console.error(`import screenshots: ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`import screenshots: done, in ${shots}`)
