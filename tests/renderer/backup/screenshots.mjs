#!/usr/bin/env node
/* global window, document, DataTransfer, ClipboardEvent */
/**
 * Screenshots of the backup domain's screens in Day and Night, driven end to
 * end through the built app and its real handlers. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/backup/screenshots.mjs
 *
 * Each run uses fresh temporary data folders (AETERNA_DATA_DIR) and made-up
 * data only: a practice set up through the wizard, a few made-up documents,
 * backups made, tested and restored through the app, the recovery sheet saved
 * as a PDF (and drawn to PNG with pdftoppm, when it is installed), the unlock
 * page after the key file is removed (it has no saved appearance to read, so it
 * is shown in Day only), a restore swapped in at a restart, and
 * a restore on a "new PC" from the first practice's backup. The system's file
 * dialogs are answered from the main process, since Playwright can't reach
 * them. Screenshots go to test-results/backup/; the folders are deleted.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { tsImport } from 'tsx/esm/api'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'backup')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const { recoveryGroups } = await tsImport('../../../src/shared/contracts/backup.ts', import.meta.url)

const PASSWORD = 'a made-up partner password'
const problems = []
const folders = []
const scratch = (prefix) => {
  const d = mkdtempSync(join(tmpdir(), prefix))
  folders.push(d)
  return d
}

async function launch(dataDir, { expectUnlock = false } = {}) {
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
  if (!expectUnlock) await page.getByTestId('splash').waitFor({ state: 'detached' }).catch(() => undefined)
  return kitFor(app, page)
}

function kitFor(app, page) {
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
      await page.waitForTimeout(200)
      await kit.settled()
    },
    invoke: async (channel, req) => {
      const r = await page.evaluate(([c, q]) => window.aeterna.invoke(c, q), [channel, req])
      if (!r.ok) throw new Error(`${channel}: ${r.error.code}: ${r.error.message}`)
      return r.data
    },
    /** Scrolls the main panel so `selector` is at the top. */
    scrollTo: async (selector) => {
      await page.evaluate((sel) => {
        const el = document.querySelector(sel)
        const scroller = document.querySelector('main#main > div')
        if (el && scroller) scroller.scrollTop = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 24
      }, selector)
      await page.waitForTimeout(250)
    },
    both: async (name, before) => {
      for (const m of ['day', 'night']) {
        await kit.mode(m)
        if (before) await before()
        await page.mouse.move(1390, 890)
        await page.waitForTimeout(700)
        await kit.shot(`${m}-${name}`)
      }
      await kit.mode('day')
    },
    /** Day and Night of a dialog: the mode is switched with it closed (the page behind a dialog is out of reach). */
    dialogBoth: async (name, open, close) => {
      for (const m of ['day', 'night']) {
        await kit.mode(m)
        await open()
        await page.mouse.move(1390, 890)
        await page.waitForTimeout(700)
        await kit.shot(`${m}-${name}`)
        await close()
      }
      await kit.mode('day')
    },
    /** Answers the next open-folder or open-file dialog in the main process. */
    answerOpenDialog: (path) =>
      app.evaluate(({ dialog }, p) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
      }, path),
    answerSaveDialog: (path) =>
      app.evaluate(({ dialog }, p) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
      }, path),
    /** A restart would leave a process Playwright doesn't own: quit only. */
    quitInsteadOfRelaunch: () =>
      app.evaluate(({ app: a }) => {
        a.relaunch = () => undefined
      })
  }
  return kit
}

/**
 * With the firstRunChoice switch on (src/shared/several-pcs.ts) the wizard first asks whether the practice
 * already uses the app (07 §41): answer "Start a new practice", which leads to Firm details and its restore
 * offer. With it off, Firm details comes first.
 */
async function answerFirstRun(k) {
  const newPractice = k.page.getByTestId('first-run-new')
  await newPractice.or(k.page.getByTestId('setup-firm-name')).first().waitFor()
  if (await newPractice.isVisible()) await newPractice.click()
  await k.page.getByTestId('setup-firm-name').waitFor()
}

async function wizardToRecovery(k, firm, name, username) {
  await k.page.getByTestId('setup-firm-name').fill(firm)
  await k.page.getByRole('button', { name: 'Continue' }).click()
  await k.page.getByTestId('setup-partner-name').fill(name)
  await k.page.getByTestId('setup-partner-username').fill(username)
  await k.page.getByTestId('setup-partner-password').fill(PASSWORD)
  await k.page.getByTestId('setup-partner-confirm').fill(PASSWORD)
  await k.page.getByRole('button', { name: 'Create partner account' }).click()
  await k.page.locator('#setup-step-title', { hasText: 'Recovery sheet' }).waitFor()
}

async function finishWizard(k) {
  for (const title of ['Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Import']) {
    const heading = k.page.locator('#setup-step-title', { hasText: title })
    await heading.waitFor()
    // Each step is loaded lazily: wait for its buttons, then move on and wait for the next step.
    const button = k.page.getByRole('button', { name: /^(Skip for now|Continue)$/ }).first()
    await button.waitFor()
    await button.click()
    await heading.waitFor({ state: 'detached' })
  }
  await k.page.getByTestId('setup-finish').click()
  await k.page.getByTestId('title-bar').waitFor()
}

function madeUpDocuments(dataDir) {
  const docs = join(dataDir, 'documents')
  const files = {
    'CL0001/Engagement letter 2026.pdf': 'A made-up engagement letter for Alder Trading Ltd.',
    'CL0001/Accounts 2025.pdf': 'Made-up accounts.'.repeat(4000),
    'CL0002/ID check - made-up person.pdf': 'A made-up identity document.',
    'CL0003/Payroll notes.txt': 'Made-up payroll notes.'
  }
  for (const [rel, text] of Object.entries(files)) {
    const p = join(docs, ...rel.split('/'))
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, text)
  }
}

const firstDir = scratch('aeterna-backup-shots-')
const usb = scratch('aeterna-usb-')
let k
try {
  // ── 1. The wizard's recovery sheet step ─────────────────────────────────
  k = await launch(firstDir)
  await answerFirstRun(k)
  await k.both('setup-firm', async () => {})
  await wizardToRecovery(k, 'Alder & Birch LLP', 'Pat Partner', 'pat.partner')
  await k.both('setup-recovery')
  // Save the sheet as a PDF from the step itself.
  const sheetPdf = join(scratch('aeterna-sheet-'), 'Recovery sheet.pdf')
  await k.answerSaveDialog(sheetPdf)
  await k.page.getByTestId('recovery-save-pdf').click()
  await k.page.getByText(/^Saved as a PDF by Pat Partner/).waitFor()
  await k.both('setup-recovery-done')
  if (existsSync(sheetPdf)) {
    try {
      execFileSync('pdftoppm', ['-png', '-r', '80', '-singlefile', sheetPdf, join(shots, 'recovery-sheet')])
    } catch {
      problems.push('the recovery sheet PDF couldn’t be drawn to PNG (pdftoppm)')
    }
  } else problems.push('the recovery sheet PDF wasn’t written')
  await finishWizard(k)

  // ── 2. Settings → Backups with made-up backups ─────────────────────────
  madeUpDocuments(firstDir)
  await k.go('#/settings?section=backups')
  await k.page.getByText('No backups yet').waitFor()
  await k.both('backups-empty')
  await k.answerOpenDialog(usb)
  await k.page.getByRole('button', { name: 'Choose a folder…' }).click()
  await k.page.getByText('Another drive').waitFor()
  await k.invoke('backup.create', { note: 'Before the year-end changes' })
  await k.invoke('backup.create', null)
  const list = await k.invoke('backup.list', undefined)
  await k.invoke('backup.test', { id: list[list.length - 1].id })
  await k.go('#/settings?section=backups')
  await k.page.getByText('Restores').first().waitFor()
  await k.scrollTo('h1')
  await k.both('backups')
  await k.both('backups-list', () => k.scrollTo('#backups-list'))
  await k.both('backups-recovery', () => k.scrollTo('#backups-recovery'))
  await k.scrollTo('h1')

  // Restore one from the list: asks first, then the password.
  const openConfirm = async () => {
    await k.page.getByRole('button', { name: /^Restore the backup made/ }).first().click()
    await k.page.getByRole('alertdialog').waitFor()
  }
  await k.dialogBoth('backups-restore-confirm', openConfirm, async () => {
    await k.page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await k.page.getByRole('alertdialog').waitFor({ state: 'detached' })
  })
  await openConfirm()
  await k.page.getByRole('button', { name: 'Prepare the restore' }).click()
  const waiting = k.page.getByText(/^A restore is waiting/)
  const reauth = k.page.getByTestId('reauth-password')
  if ((await Promise.race([waiting.waitFor().then(() => 'done'), reauth.waitFor().then(() => 'reauth')])) === 'reauth') {
    await reauth.fill(PASSWORD)
    await k.page.keyboard.press('Enter')
    await waiting.waitFor()
  }
  await k.scrollTo('h1')
  await k.both('backups-restore-waiting')

  // Restore from a file: the dialog, with the key typed from the sheet.
  const backupFile = join(list[0].folder, list[0].fileName)
  await k.answerOpenDialog(backupFile)
  await k.dialogBoth(
    'backups-restore-file',
    async () => {
      await k.page.getByRole('button', { name: 'Restore from a file…' }).click()
      await k.page.getByTestId('restore-choose-file').click()
      await k.page.getByText(/This PC’s own key opens this backup/).waitFor()
    },
    async () => {
      await k.page.getByRole('button', { name: 'Cancel', exact: true }).click()
      await k.page.getByRole('dialog').waitFor({ state: 'detached' })
    }
  )

  // The recovery prompt and the database status banner on Home.
  await k.go('#/home')
  await k.both('home-banners')
  await k.app.close()

  // ── 3. The restore swapped in at the next start ────────────────────────
  k = await launch(firstDir)
  await k.page.getByTestId('sign-in-username').fill('pat.partner')
  await k.page.getByTestId('sign-in-password').fill(PASSWORD)
  await k.page.getByRole('button', { name: 'Sign in' }).click()
  await k.page.getByTestId('title-bar').waitFor()
  await k.go('#/home')
  await k.page.getByText(/^Restored the backup made/).waitFor()
  await k.both('home-after-restore')
  await k.app.close()

  // ── 4. The key file lost: the unlock page ──────────────────────────────
  const key = JSON.parse(readFileSync(join(firstDir, 'database-key.json'), 'utf8')).key
  rmSync(join(firstDir, 'database-key.json'))
  k = await launch(firstDir, { expectUnlock: true })
  await k.page.getByText('Unlock the practice database').waitFor()
  await k.page.waitForTimeout(600)
  await k.shot('unlock')
  const groups = recoveryGroups(key)
  const slip = [...groups]
  slip[3] = `${slip[3].slice(0, 2)}${slip[3][2] === 'Z' ? 'Y' : 'Z'}${slip[3].slice(3)}`
  for (let i = 0; i < 6; i++) await k.page.getByTestId(`recovery-group-${i + 1}`).fill(slip[i])
  await k.page.waitForTimeout(300)
  await k.shot('unlock-slip')
  for (let i = 0; i < 13; i++) await k.page.getByTestId(`recovery-group-${i + 1}`).fill(groups[i])
  await k.page.waitForTimeout(300)
  await k.shot('unlock-typed')
  const mainWindow = k.app.waitForEvent('window')
  await k.page.getByTestId('unlock-submit').click()
  await k.page.getByText('Unlocked').waitFor()
  await k.shot('unlocked')
  const main = await mainWindow
  await main.getByTestId('sign-in-username').waitFor({ timeout: 30_000 })
  await k.app.close()

  // ── 5. A new PC: restore from the first practice's backup during setup ──
  const pcDir = scratch('aeterna-new-pc-')
  k = await launch(pcDir)
  await answerFirstRun(k)
  const closeDialog = async () => {
    await k.page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await k.page.getByRole('dialog').waitFor({ state: 'detached' })
  }
  const openOffer = async () => {
    await k.page.getByTestId('restore-offer').click()
    await k.page.getByRole('dialog').waitFor()
  }
  await k.dialogBoth('newpc-restore-choose', openOffer, closeDialog)
  await k.answerOpenDialog(backupFile)
  const openWithFile = async () => {
    await openOffer()
    await k.page.getByTestId('restore-choose-file').click()
    await k.page.getByTestId('recovery-group-1').waitFor()
  }
  await k.dialogBoth('newpc-restore-key', openWithFile, closeDialog)
  await k.mode('night')
  await openWithFile()
  await k.page.getByTestId('recovery-group-1').focus()
  await k.page.evaluate((text) => {
    const el = document.querySelector('[data-testid="recovery-group-1"]')
    const data = new DataTransfer()
    data.setData('text', text)
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, groups.join(' '))
  await k.page.getByText('All 13 groups check out.').waitFor()
  await k.page.mouse.move(1390, 890)
  await k.page.waitForTimeout(500)
  await k.shot('night-newpc-restore-typed')
  await k.quitInsteadOfRelaunch()
  const closed = k.app.waitForEvent('close')
  await k.page.getByTestId('restore-file-submit').click()
  await k.page.getByText('Restoring the practice').waitFor()
  await k.shot('day-newpc-restoring')
  await closed
  k = await launch(pcDir)
  await k.page.getByTestId('sign-in-username').fill('pat.partner')
  await k.page.getByTestId('sign-in-password').fill(PASSWORD)
  await k.page.getByRole('button', { name: 'Sign in' }).click()
  await k.page.getByTestId('title-bar').waitFor()
  await k.page.getByTestId('firm-name').filter({ hasText: 'Alder & Birch LLP' }).waitFor()
  await k.go('#/home')
  await k.both('newpc-home-after-restore')
  await k.app.close()
  k = null
} catch (err) {
  problems.push(`the run stopped: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
  try {
    const pages = k?.app.windows() ?? []
    if (pages[0]) await pages[0].screenshot({ path: join(shots, 'failure.png') })
  } catch {
    // The window may already be gone.
  }
} finally {
  await k?.app.close().catch(() => undefined)
  for (const d of folders) rmSync(d, { recursive: true, force: true })
}

const allowed = (p) => /isn’t answered|unavailable/.test(p) && /unlock/.test(p)
const real = problems.filter((p) => !allowed(p))
if (real.length) {
  console.error(`backup screenshots: ${real.length} problem(s):`)
  for (const p of real) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(`backup screenshots: done; see ${shots}`)
