#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the comms domain's screens with made-up clients,
 * conversations, follow-ups, templates and documents in them, for checking
 * how they look in Day and Night. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/comms/screenshots.mjs
 *
 * It launches the built app on a fresh, temporary data folder, goes through
 * the wizard, then seeds people, clients and communications through the
 * app's own handlers; documents are added the way the app adds them, with
 * the main process's file dialog made to answer with made-up files.
 * Screenshots go to test-results/comms/. No real client
 * data is used, and the data folder is deleted afterwards.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'comms')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-comms-shots-'))
const inbox = mkdtempSync(join(tmpdir(), 'aeterna-comms-inbox-'))
const env = { ...process.env, AETERNA_DATA_DIR: dataDir }
delete env.ELECTRON_RENDERER_URL
delete env.ELECTRON_RUN_AS_NODE
const args = []
if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
args.push('--disable-dev-shm-usage', '.')

const PASSWORD = 'a made-up partner password'
const problems = []
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args, cwd: root, env, timeout: 60_000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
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
  const settled = () => page.waitForFunction(() => !document.querySelector('main [role="status"]'), undefined, { timeout: 8_000 }).catch(() => undefined)
  const go = async (hash) => {
    await page.evaluate((h) => {
      window.location.hash = h
    }, hash)
    await page.locator('main h1').first().waitFor()
    await page.locator('main').evaluate((el) => el.querySelector('.overflow-y-auto')?.scrollTo(0, 0))
    await settled()
    await page.waitForTimeout(400)
  }
  const both = async (name, hash) => {
    for (const m of ['day', 'night']) {
      await mode(m)
      await go(hash)
      await shot(`${m}-${name}`)
    }
  }
  const closeDialog = async () => {
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => undefined)
  }

  // ── The wizard ───────────────────────────────────────────────────────────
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
  for (const title of ['Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Import']) {
    await page.locator('#setup-step-title', { hasText: title }).waitFor()
    await page.getByRole('button', { name: 'Skip for now' }).click()
  }
  await page.locator('#setup-step-title', { hasText: 'Ready' }).waitFor()
  await page.getByTestId('setup-finish').click()
  await page.getByTestId('title-bar').waitFor()

  // ── Made-up people, firm details and clients ─────────────────────────────
  await invoke('firm.update', { name: 'Alder & Birch LLP', addressLine1: '12 Market Row', town: 'Leeds', postcode: 'LS1 4AP', email: 'office@alderbirch.example', phone: '0113 496 0000' })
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
  const people = await invoke('people.directory', undefined)
  const pid = (n) => people.find((p) => p.name === n).id

  const add = async (name, type, assignee, values = {}, services = []) => {
    const { id } = await invoke('clients.quickAdd', { name, type, assignedToId: assignee ? pid(assignee) : null })
    if (Object.keys(values).length) await invoke('clients.update', { id, values })
    for (const [service, frequency, feePence] of services) await invoke('clients.saveService', { clientId: id, values: { service, frequency, feePence } })
    return id
  }
  const alder = await add('Alder Bakeries Ltd', 'company', 'Sam Staff', { companyNumber: '01234567', yearEnd: { month: 12, day: 31 }, email: 'office@alder.example', phone: '0113 496 1111', address: { line1: '1 Mill Lane', town: 'Leeds', postcode: 'LS2 7EY' } }, [['accounts', 'annual', 180000]])
  const cedar = await add('Cedar Holdings LLP', 'llp', 'Morgan Manager', { companyNumber: 'OC123456', yearEnd: { month: 3, day: 31 }, email: 'finance@cedar.example' }, [['accounts', 'annual', 240000]])
  const damson = await add('Damson Design Ltd', 'company', 'Sam Staff', { yearEnd: { month: 7, day: 31 }, email: 'hello@damson.example' })
  const gorse = await add('Gorse Plumbing', 'sole_trader', 'Morgan Manager', { utr: '1234593695', phone: '07700 900123' }, [['self_assessment', 'annual', 35000]])
  await invoke('clients.saveContact', { clientId: alder, values: { name: 'Jo Alder', role: 'director', email: 'jo@alder.example', mobile: '07700 900456', isPrimary: true } })
  await invoke('clients.saveContact', { clientId: cedar, values: { name: 'Priya Cedar', role: 'member', email: 'priya@cedar.example', isPrimary: true } })
  const draft = await invoke('invoices.save', { values: { clientId: alder, lines: [{ description: 'Annual accounts for the year ended 31 December 2025', service: 'accounts', netPence: 180000, vatRate: 'standard' }] } })
  await invoke('invoices.issue', { id: draft.invoice.id, invoiceDate: '2026-08-01', dueDate: '2026-08-31' })

  // ── Conversations ────────────────────────────────────────────────────────
  const log = (values) => invoke('comms.log', values)
  await log({ clientId: alder, channel: 'call', body: 'Asked for the September bank statements and the sales ledger. Jo will send them by Friday.', withWhom: 'Jo Alder', durationMinutes: 12, happenedAt: '2026-10-20T09:30:00Z', followUpOn: '2026-10-24' })
  await log({ clientId: alder, channel: 'whatsapp', direction: 'incoming', body: 'Statements on their way tomorrow, sorry for the delay!', happenedAt: '2026-10-22T16:05:00Z' })
  await invoke('email.send', { clientId: alder, to: 'jo@alder.example', subject: 'Our invoice INV-0001: payment reminder', body: 'Dear Jo\n\nA gentle reminder that our invoice INV-0001, dated 1 August 2026, fell due on 31 August 2026. £2,160.00 is still outstanding.\n\nKind regards\n\nPat Partner\nAlder & Birch LLP', templateKey: 'fee_payment_reminder', followUpOn: '2026-11-03' })
  await log({ clientId: cedar, channel: 'meeting', body: 'Year-end planning: agreed to bring forward the dividend and review the members’ drawings in January.', withWhom: 'Priya Cedar', durationMinutes: 45, happenedAt: '2026-10-14T14:00:00Z', followUpOn: '2026-10-27' })
  await log({ clientId: cedar, channel: 'note', body: 'Prefers calls after 2pm; finance email is checked daily.', happenedAt: '2026-10-15T10:00:00Z' })
  await log({ clientId: damson, channel: 'email', direction: 'incoming', subject: 'New premises', body: 'We are moving to the Mill Street unit in January. Does anything change for VAT?', happenedAt: '2026-10-25T11:20:00Z', followUpOn: '2026-10-29' })
  await log({ clientId: gorse, channel: 'call', direction: 'incoming', body: 'Rang to ask about the January payment on account. Explained the two instalments.', durationMinutes: 8, happenedAt: '2026-10-26T15:10:00Z' })

  // ── Documents ────────────────────────────────────────────────────────────
  const file = (name, text) => {
    const p = join(inbox, name)
    writeFileSync(p, text)
    return p
  }
  /** Makes the main process's file dialog answer with these made-up files, as if they had been chosen in it. */
  const choose = (files) =>
    app.evaluate(({ dialog }, f) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f })
    }, files)
  await choose([file('Accounts 2025 - signed.pdf', 'pdf'), file('Trial balance Dec 2025.xlsx', 'xlsx')])
  await invoke('documents.add', { clientId: alder, category: 'accounts' })
  await choose([file('Passport - Jo Alder.jpg', 'jpg')])
  await invoke('documents.add', { clientId: alder, category: 'identity' })
  await choose([file('Engagement letter 2026.docx', 'docx')])
  await invoke('documents.add', { clientId: alder, category: 'engagement' })

  // ── The Communications screen ────────────────────────────────────────────
  await page.reload()
  await page.getByTestId('title-bar').waitFor()
  await both('communications', '#/communications')
  await both('conversation', `#/communications?clientId=${alder}`)
  await mode('day')
  await page.getByTestId('conversation-email').click()
  await page.getByRole('dialog', { name: 'New email' }).waitFor()
  await page.getByTestId('compose-suggest').click()
  await page.getByTestId('compose-suggestions').waitFor()
  await page.waitForTimeout(500)
  await shot('day-compose-suggestions')
  await page.getByRole('button', { name: 'Use this' }).first().click()
  await page.waitForTimeout(400)
  await shot('day-compose-email')
  await closeDialog()
  await mode('night')
  await page.getByTestId('conversation-call').click()
  await page.getByRole('dialog', { name: 'Log a call' }).waitFor()
  await page.waitForTimeout(400)
  await shot('night-log-call')
  await closeDialog()
  await page.getByTestId('conversation-whatsapp').click()
  await page.getByRole('dialog', { name: 'WhatsApp message' }).waitFor()
  await page.waitForTimeout(400)
  await shot('night-compose-whatsapp')
  await closeDialog()

  // ── Templates ────────────────────────────────────────────────────────────
  await both('templates', '#/communications?tab=templates')
  await mode('day')
  await page.getByRole('row', { name: 'Open the template “Fee Payment Reminder”' }).click()
  await page.getByRole('dialog').waitFor()
  await page.getByRole('button', { name: 'Preview as a client would read it' }).click()
  await page.waitForTimeout(600)
  await shot('day-template-dialog')
  await closeDialog()

  // ── Client file ──────────────────────────────────────────────────────────
  await both('client-communications', `#/clientFile?clientId=${alder}&tab=communications`)
  await both('client-documents', `#/clientFile?clientId=${alder}&tab=documents`)

  // ── Settings → Email ─────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/settings')
    await page.locator('[data-section="email"]').click()
    await settled()
    await page.waitForTimeout(400)
    await shot(`${m}-settings-email`)
  }
  await mode('day')
  await page.getByRole('radio', { name: /SMTP server/ }).click()
  await page.waitForTimeout(400)
  await shot('day-settings-email-smtp')
  await page.getByRole('radio', { name: /Microsoft 365/ }).click()
  await page.waitForTimeout(400)
  await shot('day-settings-email-m365')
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
  rmSync(inbox, { recursive: true, force: true })
}
if (problems.length) {
  console.error(`comms screenshots: ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`comms screenshots: done, in ${shots}`)
