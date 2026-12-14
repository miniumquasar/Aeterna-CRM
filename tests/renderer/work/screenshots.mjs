#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the work domain's screens with made-up clients, tasks,
 * work in progress, invoices and receipts in them, for checking how they
 * look in Day and Night. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/work/screenshots.mjs
 *
 * It launches the built app on a fresh, temporary data folder, goes through
 * the wizard, then seeds people, clients and work through the app's own
 * handlers. Screenshots go to test-results/work/. No real client data is
 * used, and the data folder is deleted afterwards.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'work')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-work-shots-'))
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
  await invoke('firm.update', { name: 'Alder & Birch LLP', addressLine1: '12 Market Row', town: 'Leeds', postcode: 'LS1 4AP', email: 'office@alderbirch.example', phone: '0113 496 0000', vatNumber: 'GB123456788' })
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
  const alder = await add('Alder Bakeries Ltd', 'company', 'Sam Staff', { companyNumber: '01234567', yearEnd: { month: 3, day: 31 }, vatStagger: '1', address: { line1: '1 Mill Lane', town: 'Leeds', postcode: 'LS2 7EY' } }, [
    ['accounts', 'annual', 180000],
    ['ct600', 'annual', 45000],
    ['vat', 'quarterly', 25000]
  ])
  const cedar = await add('Cedar Holdings LLP', 'llp', 'Morgan Manager', { companyNumber: 'OC123456', yearEnd: { month: 12, day: 31 } }, [['accounts', 'annual', 240000]])
  const damson = await add('Damson Design Ltd', 'company', 'Sam Staff', { yearEnd: { month: 7, day: 31 } }, [['accounts', 'annual', 95000]])
  const gorse = await add('Gorse Plumbing', 'sole_trader', 'Morgan Manager', { utr: '1234593695' }, [['self_assessment', 'annual', 35000]])
  const hazel = await add('Hazel Café CIO', 'charity', null, { yearEnd: { month: 3, day: 31 } }, [['accounts', 'annual', 60000]])

  // ── Tasks ────────────────────────────────────────────────────────────────
  const alderDeadlines = await invoke('deadlines.forClient', { clientId: alder })
  const accounts = alderDeadlines.open.find((d) => d.kind === 'accounts')
  const t = (values) => invoke('tasks.save', { values })
  await t({ title: 'Chase the bank statements for the year end', clientId: alder, deadlineId: accounts?.id ?? null, assigneeId: pid('Sam Staff'), dueDate: '2026-10-20', priority: 'high' })
  await t({ title: 'Send the engagement letter', clientId: cedar, assigneeId: pid('Morgan Manager'), dueDate: '2026-10-27' })
  await t({ title: 'Review the VAT return before filing', clientId: alder, assigneeId: pid('Pat Partner'), dueDate: '2026-10-29', priority: 'urgent' })
  await t({ title: 'Book the Self Assessment appointment', clientId: gorse, assigneeId: pid('Morgan Manager'), dueDate: '2026-11-02' })
  await t({ title: 'Check the charity’s SORP disclosures', clientId: hazel, assigneeId: null, dueDate: '2026-11-20' })
  await t({ title: 'Renew the professional indemnity insurance', assigneeId: pid('Pat Partner'), dueDate: '2026-12-01' })
  await t({ title: 'Tidy the shared drive', assigneeId: pid('Sam Staff') })
  const done = await t({ title: 'Set up the new client on the system', clientId: damson, assigneeId: pid('Sam Staff'), dueDate: '2026-10-10' })
  await invoke('tasks.setStatus', { id: done.id, status: 'done' })

  // ── Work in progress ─────────────────────────────────────────────────────
  const w = (values) => invoke('wip.save', { values })
  const w1 = await w({ clientId: alder, entryDate: '2026-10-06', kind: 'time', description: 'Bookkeeping for September', service: 'bookkeeping', minutes: 150, ratePence: 9500, personId: pid('Sam Staff') })
  const w2 = await w({ clientId: alder, entryDate: '2026-10-14', kind: 'time', description: 'VAT return for the quarter to September', service: 'vat', minutes: 75, ratePence: 12000, personId: pid('Sam Staff') })
  await w({ clientId: alder, entryDate: '2026-10-22', kind: 'fee', description: 'Confirmation statement filing', service: 'confirmation_statement', valuePence: 7500, personId: pid('Morgan Manager') })
  await w({ clientId: cedar, entryDate: '2026-09-30', kind: 'time', description: 'Year-end planning meeting', service: 'tax_advice', minutes: 120, ratePence: 18000, personId: pid('Pat Partner') })
  await w({ clientId: cedar, entryDate: '2026-10-19', kind: 'time', description: 'Partnership accounts draft', service: 'accounts', minutes: 420, ratePence: 11000, personId: pid('Morgan Manager') })
  await w({ clientId: gorse, entryDate: '2026-10-21', kind: 'fee', description: 'Self Assessment return 2025-26', service: 'self_assessment', valuePence: 35000, personId: pid('Morgan Manager') })
  await w({ clientId: damson, entryDate: '2026-10-23', kind: 'time', description: 'Call about the new premises', service: 'tax_advice', minutes: 30, ratePence: 15000, billable: false, personId: pid('Sam Staff') })

  // ── Invoices and receipts ────────────────────────────────────────────────
  const inv = async (clientId, lines, invoiceDate, dueDate) => {
    const d = await invoke('invoices.save', { values: { clientId, lines } })
    return (await invoke('invoices.issue', { id: d.invoice.id, invoiceDate, dueDate })).invoice
  }
  const i1 = await inv(alder, [{ description: 'Annual accounts for the year ended 31 March 2026', service: 'accounts', netPence: 180000, vatRate: 'standard' }, { description: 'Corporation Tax return CT600', service: 'ct600', netPence: 45000, vatRate: 'standard' }], '2026-07-15', '2026-08-14')
  const i2 = await inv(cedar, [{ description: 'Partnership accounts for 2025', service: 'accounts', netPence: 240000, vatRate: 'standard' }], '2026-09-01', '2026-10-01')
  const i3 = await inv(damson, [{ description: 'Company formation and registrations', netPence: 25000, vatRate: 'standard' }], '2026-10-10', '2026-11-09')
  const i4 = await inv(hazel, [{ description: 'Independent examination 2025-26', service: 'accounts', netPence: 60000, vatRate: 'exempt' }], '2026-06-01', '2026-07-01')
  await invoke('receipts.save', { values: { clientId: alder, invoiceId: i1.id, receivedOn: '2026-08-20', amountPence: 150000, method: 'bank_transfer', reference: 'BACS ALDER 0820' } })
  await invoke('receipts.save', { values: { clientId: damson, invoiceId: i3.id, receivedOn: '2026-10-15', amountPence: 30000, method: 'card', reference: 'CARD 4421' } })
  await invoke('receipts.save', { values: { clientId: cedar, receivedOn: '2026-10-20', amountPence: 100000, method: 'bank_transfer', reference: 'ON ACCOUNT' } })
  await invoke('invoices.markPaid', { id: i4.id, paidOn: '2026-06-28' })
  const cn = await invoke('invoices.save', { values: { clientId: alder, kind: 'credit_note', creditsInvoiceId: i1.id, lines: [{ description: 'CT600 fee agreed at a lower rate', service: 'ct600', netPence: 15000, vatRate: 'standard' }] } })
  await invoke('invoices.issue', { id: cn.invoice.id })
  const billed = await invoke('wip.bill', { clientId: alder, entryIds: [w1.id, w2.id] })
  void i2

  // ── Tasks screen ─────────────────────────────────────────────────────────
  await page.reload()
  await page.getByTestId('title-bar').waitFor()
  await both('tasks', '#/tasks')
  await mode('day')
  await page.getByRole('row', { name: /Open the task “Chase the bank statements/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(400)
  await shot('day-task-dialog')
  await closeDialog()
  await page.getByRole('checkbox', { name: /Tick: Open the task “Chase/ }).click()
  await page.getByRole('checkbox', { name: /Tick: Open the task “Review the VAT/ }).click()
  await page.waitForTimeout(300)
  await shot('day-tasks-ticked')
  await page.getByRole('button', { name: 'Clear' }).click()
  await mode('night')
  await page.getByRole('radio', { name: 'Done and cancelled' }).click()
  await page.waitForTimeout(400)
  await shot('night-tasks-done')
  await page.getByRole('radio', { name: 'To do' }).click()

  // ── Work in progress ─────────────────────────────────────────────────────
  await both('wip', '#/wip')
  await page.getByTestId('wip-new').click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(400)
  await shot('night-wip-new')
  await closeDialog()
  await mode('day')
  await page.getByRole('radio', { name: 'Billed', exact: true }).click()
  await page.waitForTimeout(400)
  await shot('day-wip-billed')
  await page.getByRole('radio', { name: 'Unbilled', exact: true }).click()

  // ── Billing ──────────────────────────────────────────────────────────────
  await both('billing', '#/billing')
  await mode('day')
  await page.getByRole('row', { name: new RegExp(`Open ${i1.number}`) }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(400)
  await shot('day-invoice-details')
  await page.getByTestId('invoice-receipt').click()
  await page.getByRole('dialog', { name: 'Record a receipt' }).waitFor()
  await page.waitForTimeout(400)
  await shot('day-receipt-dialog')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: 'Record a receipt' }).waitFor({ state: 'detached' })
  await closeDialog()
  await page.getByRole('radio', { name: /^Drafts/ }).click()
  await page.getByRole('row', { name: /Open the draft invoice for Alder Bakeries/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(400)
  await shot('day-invoice-draft')
  await closeDialog()
  await mode('night')
  await go('#/billing?tab=owed')
  await shot('night-billing-owed')
  await go('#/billing?tab=receipts')
  await shot('night-billing-receipts')
  await go('#/billing')
  await page.getByRole('button', { name: 'Numbering' }).click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(400)
  await shot('night-billing-numbering')
  await closeDialog()
  await page.getByTestId('billing-new-invoice').click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(400)
  await shot('night-invoice-new')
  await closeDialog()
  void billed

  // ── Client file ──────────────────────────────────────────────────────────
  await both('client-work', `#/clientFile?clientId=${alder}&tab=work`)

  // Go to…
  await page.keyboard.press('Control+K')
  await page.getByTestId('palette-input').fill('inv-0001')
  await page.waitForTimeout(700)
  await shot('night-goto-work')
  await page.keyboard.press('Escape')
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
  console.error(`work screenshots: ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`work screenshots: done, in ${shots}`)
