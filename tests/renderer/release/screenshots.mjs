#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of About and help in Day and Night, driven through the built
 * app and its real handlers, for checking how it looks. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/release/screenshots.mjs
 *
 * A fresh temporary data folder (AETERNA_DATA_DIR), the wizard with made-up
 * details, a made-up development licence key entered through licence.activate
 * (so the screen shows whose licence it is), then About and help: the top, and
 * the lower part with a guide, the support form and a notice opened.
 * Screenshots go to test-results/release/; the folder is deleted afterwards.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createPrivateKey } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { tsImport } from 'tsx/esm/api'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'release')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const { issueKey } = await tsImport('../../../tools/licence-generator/issue.ts', import.meta.url)
const { todayInLondon } = await tsImport('../../../src/shared/domain/dates.ts', import.meta.url)
const devKey = JSON.parse(readFileSync(join(root, 'tools/licence-generator/dev/development-signing-key.json'), 'utf8'))
const privateKey = createPrivateKey({ key: Buffer.from(devKey.privateKeyPkcs8, 'base64'), format: 'der', type: 'pkcs8' })
const today = todayInLondon()
const PASSWORD = 'a made-up partner password'
const key = issueKey({ privateKey, keyId: devKey.keyId, serial: 7, type: 'term', term: { unit: 'months', amount: 12 }, issuedOn: today, startsOn: today, machine: null, firm: 'Alder & Finch Accountants Ltd' })

const problems = []
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-about-'))
const env = { ...process.env, AETERNA_DATA_DIR: dataDir }
delete env.ELECTRON_RENDERER_URL
delete env.ELECTRON_RUN_AS_NODE
const args = []
if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
args.push('--disable-dev-shm-usage', '.')

let app
try {
  app = await electron.launch({ executablePath: require('electron'), args, cwd: root, env, timeout: 60_000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(e.message))
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.getByTestId('splash').waitFor({ state: 'detached' }).catch(() => undefined)

  const mode = async (m) => {
    await page.getByRole('radio', { name: m === 'day' ? 'Day' : 'Night', exact: true }).first().click()
    await page.waitForFunction((x) => document.documentElement.dataset.mode === x, m)
  }
  const both = async (name) => {
    for (const m of ['day', 'night']) {
      await mode(m)
      await page.mouse.move(1390, 890)
      await page.waitForTimeout(700)
      await page.screenshot({ path: join(shots, `${m}-${name}.png`) })
    }
    await mode('day')
  }

  // The wizard, then a licence for a made-up firm.
  // With the firstRunChoice switch on (src/shared/several-pcs.ts) the wizard first asks whether the
  // practice already uses the app (07 §41): answer "Start a new practice". With it off, Firm details comes first.
  const newPractice = page.getByTestId('first-run-new')
  await newPractice.or(page.getByTestId('setup-firm-name')).first().waitFor()
  if (await newPractice.isVisible()) await newPractice.click()
  await page.getByTestId('setup-firm-name').fill('Alder & Finch Accountants Ltd')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByTestId('setup-partner-name').fill('Pat Partner')
  await page.getByTestId('setup-partner-username').fill('pat.partner')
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
  const r = await page.evaluate(([c, q]) => window.aeterna.invoke(c, q), ['licence.activate', { key }])
  if (!r.ok) throw new Error(`licence.activate: ${r.error.message}`)

  // About and help.
  await page.evaluate(() => {
    window.location.hash = '#/about'
  })
  await page.locator('main[data-route="about"] h1').waitFor()
  await page.waitForFunction(() => document.querySelector('[data-testid="about-version"]')?.textContent?.length > 0)
  await page.waitForTimeout(300)
  await both('about-top')

  // A guide open, a support message typed, and the lower cards.
  await page.getByTestId('guide-client-file').locator('summary').click()
  await page.getByTestId('support-message').fill('When I save a pension on the Registers tab, the page says it couldn’t be saved.')
  await page.getByTestId('guide-client-file').scrollIntoViewIfNeeded()
  await page.waitForTimeout(200)
  await both('about-guides')

  await page.getByTestId('whats-new').scrollIntoViewIfNeeded()
  await page.waitForTimeout(200)
  await both('about-whats-new')

  const notice = page.getByTestId('about-notices').locator('details').nth(1)
  await notice.locator('summary').click()
  await notice.scrollIntoViewIfNeeded()
  await page.waitForTimeout(200)
  await both('about-notices')
} finally {
  if (app) await app.close().catch(() => undefined)
  rmSync(dataDir, { recursive: true, force: true })
}
if (problems.length) {
  console.error(`Problems:\n${problems.join('\n')}`)
  process.exit(1)
}
console.log(`screenshots in ${shots}`)
