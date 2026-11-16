#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the insights domain's screens — Home, Activity (Today and
 * Notifications), the bell's panel, the Calendar (month and week) and
 * Settings → Notifications — with made-up clients, deadlines, tasks and
 * notifications in them, in Day and Night. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/insights/screenshots.mjs
 *
 * It launches the built app on a fresh, temporary data folder, goes through
 * the wizard, then seeds people, clients, work and notifications through the
 * app's own handlers. Screenshots go to test-results/insights/. No real
 * client data is used, and the data folder is deleted afterwards.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'insights')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-insights-shots-'))
const env = { ...process.env, AETERNA_DATA_DIR: dataDir }
delete env.ELECTRON_RENDERER_URL
delete env.ELECTRON_RUN_AS_NODE
const args = []
if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
args.push('--disable-dev-shm-usage', '.')

const PASSWORD = 'a made-up partner password'
const problems = []
const day = (offset) => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args, cwd: root, env, timeout: 60_000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(e.message))
  await page.setViewportSize({ width: 1440, height: 960 })

  const invoke = async (channel, req) => {
    const r = await page.evaluate(([c, q]) => window.aeterna.invoke(c, q), [channel, req])
    if (!r.ok) throw new Error(`${channel}: ${r.error.code}: ${r.error.message}`)
    return r.data
  }
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
  const mode = async (m) => {
    await page.getByRole('radio', { name: m === 'day' ? 'Day' : 'Night', exact: true }).first().click()
    await page.waitForFunction((x) => document.documentElement.dataset.mode === x, m)
    await page.mouse.move(900, 700)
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
    await page.waitForTimeout(700)
  }
  const both = async (name, hash) => {
    for (const m of ['day', 'night']) {
      await mode(m)
      await go(hash)
      await shot(`${m}-${name}`)
    }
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

  // The first day, before any client exists.
  await both('home-first-day', '#/home')

  // ── Made-up people and clients ───────────────────────────────────────────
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
  const alder = await add('Alder Bakeries Ltd', 'company', 'Sam Staff', { companyNumber: '01234567', yearEnd: { month: 3, day: 31 }, vatStagger: '1', engagementLetterOn: '2025-04-10' }, [
    ['accounts', 'annual', 180000],
    ['ct600', 'annual', 45000],
    ['vat', 'quarterly', 25000]
  ])
  const cedar = await add('Cedar Holdings LLP', 'llp', 'Morgan Manager', { companyNumber: 'OC123456', yearEnd: { month: 12, day: 31 } }, [['accounts', 'annual', 240000]])
  // Year ends chosen so the real rules put deadlines near today: Damson's accounts fall due on 31 October, Cedar's fell due on 30 September.
  const damson = await add('Damson Design Ltd', 'company', 'Pat Partner', { yearEnd: { month: 1, day: 31 }, engagementLetterOn: '2026-01-12' }, [['accounts', 'annual', 95000]])
  const gorse = await add('Gorse Plumbing', 'sole_trader', 'Morgan Manager', { utr: '1234593695' }, [['self_assessment', 'annual', 35000]])
  const hazel = await add('Hazel Café CIO', 'charity', null, { yearEnd: { month: 3, day: 31 } }, [['accounts', 'annual', 60000]])
  const old = await add('Old Oak Ltd', 'company', 'Pat Partner', {}, [])
  await invoke('clients.setStatus', { ids: [old], status: 'former_client' })

  // ── Tasks, work and billing ──────────────────────────────────────────────
  const alderDeadlines = await invoke('deadlines.forClient', { clientId: alder })
  const accounts = alderDeadlines.open.find((d) => d.kind === 'accounts')
  const t = (values) => invoke('tasks.save', { values })
  await t({ title: 'Chase the bank statements for the year end', clientId: alder, deadlineId: accounts?.id ?? null, assigneeId: pid('Pat Partner'), dueDate: day(-7), priority: 'high' })
  await t({ title: 'Send the engagement letter', clientId: cedar, assigneeId: pid('Morgan Manager'), dueDate: day(0) })
  await t({ title: 'Review the VAT return before filing', clientId: alder, assigneeId: pid('Pat Partner'), dueDate: day(0), priority: 'urgent' })
  await t({ title: 'Book the Self Assessment appointment', clientId: gorse, assigneeId: pid('Pat Partner'), dueDate: day(3) })
  await t({ title: 'Check the charity’s SORP disclosures', clientId: hazel, assigneeId: null, dueDate: day(12) })
  await t({ title: 'Renew the professional indemnity insurance', assigneeId: pid('Pat Partner'), dueDate: day(35) })
  await invoke('wip.save', { values: { clientId: alder, entryDate: day(-10), kind: 'time', description: 'Bookkeeping for the month', service: 'bookkeeping', minutes: 150, ratePence: 9500, personId: pid('Sam Staff') } })
  await invoke('wip.save', { values: { clientId: cedar, entryDate: day(-4), kind: 'time', description: 'Partnership accounts draft', service: 'accounts', minutes: 420, ratePence: 11000, personId: pid('Morgan Manager') } })
  const inv = async (clientId, lines, invoiceDate, dueDate) => {
    const d = await invoke('invoices.save', { values: { clientId, lines } })
    return (await invoke('invoices.issue', { id: d.invoice.id, invoiceDate, dueDate })).invoice
  }
  const i1 = await inv(alder, [{ description: 'Annual accounts for the year', service: 'accounts', netPence: 180000, vatRate: 'standard' }], day(-60), day(-30))
  await inv(cedar, [{ description: 'Partnership accounts', service: 'accounts', netPence: 240000, vatRate: 'standard' }], day(-10), day(20))
  await invoke('receipts.save', { values: { clientId: alder, invoiceId: i1.id, receivedOn: day(-20), amountPence: 100000, method: 'bank_transfer', reference: 'BACS ALDER' } })
  void damson

  await page.reload()
  await page.getByTestId('title-bar').waitFor()
  // Notifications: the scheduler's own, brought up to date now.
  await invoke('notifications.refresh', undefined)

  await both('home', '#/home')
  await mode('day')
  await go('#/home')
  await page.getByRole('button', { name: 'Show as a table' }).click()
  await page.waitForTimeout(300)
  await shot('day-home-table')
  await page.getByTestId('home-log-call').click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('day-home-log-call')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => undefined)

  // The bell.
  await page.getByTestId('notification-bell').click()
  await page.getByTestId('notification-panel').waitFor()
  await page.waitForTimeout(600)
  await shot('day-bell-panel')
  await page.keyboard.press('Escape')
  await mode('night')
  await page.getByTestId('notification-bell').click()
  await page.getByTestId('notification-panel').waitFor()
  await page.waitForTimeout(600)
  await shot('night-bell-panel')
  await page.keyboard.press('Escape')

  await both('activity-today', '#/activity')
  await both('activity-notifications', '#/activity?tab=notifications')
  await both('calendar-month', '#/calendar')
  await both('calendar-week', '#/calendar?view=week')
  await both('settings-notifications', '#/settings?section=notifications')

  // Home as a member of staff sees it.
  await invoke('auth.signOut', undefined)
  await invoke('auth.signIn', { username: 'sam.staff', password: 'sam.staff made-up password' })
  await page.reload()
  await page.getByTestId('title-bar').waitFor()
  await invoke('notifications.refresh', undefined)
  await both('home-staff', '#/home')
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
  console.error(`insights screenshots: ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`insights screenshots: done, in ${shots}`)
