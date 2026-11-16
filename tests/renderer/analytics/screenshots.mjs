#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the analytics domain's screens — Risk, Forecast, Reports
 * and Security — in Day and Night, driven end to end through the built app
 * and its real handlers. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/analytics/screenshots.mjs
 *
 * Each run uses a fresh temporary data folder (AETERNA_DATA_DIR) and made-up
 * data only: a practice set up through the wizard, then clients, services
 * with fees, deadlines (worked out by the compliance domain from year ends
 * and VAT staggers), invoices, receipts, tasks, work in progress and AML
 * checks, all written through the channels the screens themselves use.
 * Screenshots go to test-results/analytics/; the folder is deleted after.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'analytics')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const PASSWORD = 'a made-up partner password'
const problems = []

/** `days` from today, as a civil date. */
const day = (days) => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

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
    shot: (name) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: false }),
    mode: async (m) => {
      await page.getByRole('radio', { name: m === 'day' ? 'Day' : 'Night', exact: true }).first().click()
      await page.waitForFunction((x) => document.documentElement.dataset.mode === x, m)
    },
    settled: () => page.waitForFunction(() => !document.querySelector('main [role="status"]'), undefined, { timeout: 8_000 }).catch(() => undefined),
    go: async (hash) => {
      await page.evaluate((h) => {
        window.location.hash = h
      }, hash)
      await page.waitForTimeout(300)
      await kit.settled()
      await page.evaluate(() => {
        const scroller = document.querySelector('main#main > div') ?? document.querySelector('main')
        if (scroller) scroller.scrollTop = 0
      })
      await page.waitForTimeout(700)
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
        const scroller = document.querySelector('main#main > div') ?? document.querySelector('main')
        if (el && scroller) scroller.scrollTop = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 24
      }, selector)
      await page.waitForTimeout(300)
    },
    both: async (name, before) => {
      for (const m of ['day', 'night']) {
        await kit.mode(m)
        if (before) await before()
        await page.mouse.move(1390, 890)
        await page.waitForTimeout(600)
        await kit.shot(`${m}-${name}`)
      }
      await kit.mode('day')
    }
  }
  return kit
}

async function wizard(k) {
  // With the firstRunChoice switch on (src/shared/several-pcs.ts) the wizard first asks whether the
  // practice already uses the app (07 §41): answer "Start a new practice". With it off, Firm details comes first.
  const newPractice = k.page.getByTestId('first-run-new')
  await newPractice.or(k.page.getByTestId('setup-firm-name')).first().waitFor()
  if (await newPractice.isVisible()) await newPractice.click()
  await k.page.getByTestId('setup-firm-name').fill('Alder & Birch LLP')
  await k.page.getByRole('button', { name: 'Continue' }).click()
  await k.page.getByTestId('setup-partner-name').fill('Pat Partner')
  await k.page.getByTestId('setup-partner-username').fill('pat.partner')
  await k.page.getByTestId('setup-partner-password').fill(PASSWORD)
  await k.page.getByTestId('setup-partner-confirm').fill(PASSWORD)
  await k.page.getByRole('button', { name: 'Create partner account' }).click()
  for (const title of ['Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Import']) {
    const heading = k.page.locator('#setup-step-title', { hasText: title })
    await heading.waitFor()
    const button = k.page.getByRole('button', { name: /^(Skip for now|Continue)$/ }).first()
    await button.waitFor()
    await button.click()
    await heading.waitFor({ state: 'detached' })
  }
  await k.page.getByTestId('setup-finish').click()
  await k.page.getByTestId('title-bar').waitFor()
}

/** Made-up clients, deadlines, money and work through the real handlers. */
async function seed(k) {
  const me = (await k.invoke('auth.status', undefined)).actor
  const invite = await k.invoke('people.invite', { name: 'Morgan Manager', role: 'manager', expiresInDays: 7 })
  void invite
  const client = async (name, type, values, services) => {
    const { id } = await k.invoke('clients.quickAdd', { name, type, assignedToId: values.assignedToId ?? null })
    const rest = { ...values }
    delete rest.assignedToId
    if (Object.keys(rest).length) await k.invoke('clients.update', { id, values: rest })
    for (const s of services) await k.invoke('clients.saveService', { clientId: id, values: s })
    return id
  }
  const yearEnd = (month, dayOf = 31) => ({ month, day: dayOf })
  const alder = await client('Alder Bakeries Ltd', 'company', { assignedToId: me.id, yearEnd: yearEnd(12), vatStagger: '1', engagementLetterOn: day(-300), email: 'hello@alder.example', phone: '0113 000 0000', companyNumber: '01234567' }, [
    { service: 'accounts', frequency: 'annual', feePence: 180_000, startsOn: day(-200) },
    { service: 'vat', frequency: 'quarterly', feePence: 30_000, startsOn: day(-60) },
    { service: 'payroll', frequency: 'monthly', feePence: 9_500 }
  ])
  const birch = await client('Birch & Co Consulting LLP', 'llp', { assignedToId: me.id, yearEnd: yearEnd(1), engagementLetterOn: day(-100), email: 'office@birch.example' }, [
    { service: 'accounts', frequency: 'annual', feePence: 240_000 },
    { service: 'partnership_return', frequency: 'annual', feePence: 45_000, startsOn: day(40) }
  ])
  const cedar = await client('Cedar Dental Practice Ltd', 'company', { yearEnd: yearEnd(3), vatStagger: '2', email: 'info@cedar.example' }, [
    { service: 'accounts', frequency: 'annual', feePence: 150_000 },
    { service: 'bookkeeping', frequency: 'monthly', feePence: 25_000, startsOn: day(-10) }
  ])
  const dawn = await client('Dawn Patel', 'individual', { assignedToId: me.id, utr: '1234567890' }, [{ service: 'self_assessment', frequency: 'annual', feePence: 35_000 }])
  const elm = await client('Elm Street Trust', 'trust', {}, [{ service: 'trust_return', frequency: 'annual', feePence: 60_000, startsOn: day(120) }])
  const fern = await client('Fern Landscaping', 'sole_trader', { assignedToId: me.id, email: 'fern@example.com' }, [
    { service: 'self_assessment', frequency: 'annual', feePence: 40_000 },
    { service: 'cis', frequency: 'monthly', feePence: 6_000 }
  ])
  const grove = await client('Grove Community Charity', 'charity', { yearEnd: yearEnd(6, 30) }, [{ service: 'accounts', frequency: 'annual', feePence: 90_000 }])
  const hazel = await client('Hazel Holdings Ltd', 'company', { yearEnd: yearEnd(12), companyNumber: 'SC345678' }, [{ service: 'accounts', frequency: 'annual', feePence: 120_000 }, { service: 'tax_advice', frequency: 'one_off', feePence: 75_000, startsOn: day(70) }])

  // Money: invoices (some overdue), receipts and unbilled work.
  const invoice = async (clientId, netPence, invoiceDate, dueDate) => {
    const draft = await k.invoke('invoices.save', { values: { clientId, lines: [{ description: 'Professional fees', netPence, vatRate: 'standard' }] } })
    const issued = await k.invoke('invoices.issue', { id: draft.invoice.id, invoiceDate })
    await k.invoke('invoices.save', { id: issued.invoice.id, values: { dueDate } })
    return issued.invoice.id
  }
  const late = await invoice(alder, 150_000, day(-130), day(-100))
  await invoice(cedar, 60_000, day(-50), day(-20))
  const soon = await invoice(birch, 240_000, day(-10), day(20))
  await invoice(hazel, 48_000, day(-3), day(27))
  await invoice(fern, 20_000, day(-2), day(58))
  await k.invoke('receipts.save', { values: { clientId: alder, invoiceId: late, receivedOn: day(-40), amountPence: 50_000, method: 'bank_transfer' } })
  await k.invoke('receipts.save', { values: { clientId: birch, invoiceId: soon, receivedOn: day(-1), amountPence: 100_000, method: 'bank_transfer' } })
  await k.invoke('receipts.save', { values: { clientId: dawn, receivedOn: day(-75), amountPence: 42_000, method: 'card' } })
  await k.invoke('wip.save', { values: { clientId: alder, entryDate: day(-12), kind: 'time', description: 'Year-end accounts preparation', minutes: 390, ratePence: 9_500, personId: me.id } })
  await k.invoke('wip.save', { values: { clientId: cedar, entryDate: day(-4), kind: 'fee', description: 'Bookkeeping catch-up', valuePence: 42_000, personId: me.id } })
  await k.invoke('wip.save', { values: { clientId: grove, entryDate: day(-30), kind: 'time', description: 'Independent examination', minutes: 240, ratePence: 8_000 } })

  // Tasks.
  await k.invoke('tasks.save', { values: { title: 'Chase the signed accounts', clientId: alder, dueDate: day(-5), assigneeId: me.id, priority: 'high' } })
  await k.invoke('tasks.save', { values: { title: 'Request bank statements', clientId: cedar, dueDate: day(3), assigneeId: me.id } })
  await k.invoke('tasks.save', { values: { title: 'Prepare the CIS return', clientId: fern, dueDate: day(16) } })
  await k.invoke('tasks.save', { values: { title: 'Review the trust deed', clientId: elm, dueDate: day(45), assigneeId: me.id } })
  await k.invoke('tasks.save', { values: { title: 'Tidy the filing cabinet' } })

  // AML: checks for some, a high-risk one, a review overdue, none for the rest.
  await k.invoke('aml.save', { values: { clientId: alder, kind: 'cdd', checkedOn: day(-400), riskLevel: 'low', outcome: 'verified', idType: 'passport', reviewDueOn: day(-20) } })
  await k.invoke('aml.save', { values: { clientId: birch, kind: 'cdd', checkedOn: day(-30), riskLevel: 'high', eddDone: true, eddNotes: 'Source of funds and wealth documented.', outcome: 'verified', idType: 'driving_licence' } })
  await k.invoke('aml.save', { values: { clientId: cedar, kind: 'cdd', checkedOn: day(-15), riskLevel: 'low', outcome: 'verified', idType: 'passport' } })
  await k.invoke('aml.save', { values: { clientId: dawn, kind: 'cdd', checkedOn: day(-2), riskLevel: 'medium', outcome: 'pending' } })
  await k.invoke('onboarding.mark', { clientId: alder, requirement: 'signed_64_8', status: 'provided' })
  await k.invoke('onboarding.mark', { clientId: birch, requirement: 'signed_64_8', status: 'provided' })
  await k.invoke('onboarding.mark', { clientId: cedar, requirement: 'engagement_letter', status: 'waived', reason: 'Letter held by the previous firm; renewal in hand.' })
  return { alder, birch, cedar, dawn, elm, fern, grove, hazel }
}

const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-analytics-shots-'))
let k
try {
  k = await launch(dataDir)
  await wizard(k)

  // Empty states first: a new practice with nothing recorded.
  await k.go('#/risk')
  await k.both('risk-empty')
  await k.go('#/forecast')
  await k.both('forecast-empty')
  await k.go('#/reports')
  await k.both('reports-empty')

  await seed(k)
  // The screens were opened before the data existed: start the page afresh so nothing is read from a cache.
  await k.page.reload()
  await k.page.getByTestId('title-bar').waitFor()

  // Risk: the list, then a client's reasons opened.
  await k.go('#/risk')
  await k.both('risk')
  await k.page.getByRole('button', { name: /^Show every reason for/ }).first().click()
  await k.page.waitForTimeout(300)
  await k.both('risk-reasons')
  await k.page.getByRole('button', { name: 'Show' }).first().click()
  await k.scrollTo('#risk-how')
  await k.both('risk-how')

  // Forecast: the top, then the money.
  await k.go('#/forecast')
  await k.both('forecast')
  await k.scrollTo('[data-testid="forecast-kinds"]')
  await k.both('forecast-kinds')
  await k.scrollTo('[data-testid="forecast-tasks"]')
  await k.both('forecast-work')
  await k.scrollTo('[data-testid="forecast-fees"]')
  await k.both('forecast-fees')
  await k.scrollTo('[data-testid="forecast-cash"]')
  await k.both('forecast-cash')
  await k.page.getByRole('combobox', { name: 'Whose work' }).selectOption('unassigned')
  await k.page.waitForTimeout(600)
  await k.go('#/forecast')
  await k.both('forecast-unassigned')

  // Reports.
  await k.go('#/reports')
  await k.both('reports')
  await k.scrollTo('[data-testid="reports-aged-chart"]')
  await k.both('reports-money')

  // Security: the overview and the sign-in history, with a wrong password on record.
  await k.go('#/security')
  await k.both('security')
  await k.scrollTo('[data-testid="security-you"]')
  await k.both('security-people')
  await k.scrollTo('[data-testid="security-sign-ins"]')
  await k.both('security-sign-ins')

  await k.app.close()
  k = null
} catch (err) {
  problems.push(err instanceof Error ? err.stack ?? err.message : String(err))
  try {
    if (k) await k.page.screenshot({ path: join(shots, 'failure.png') })
  } catch {
    // The window may already be gone.
  }
} finally {
  if (k) await k.app.close().catch(() => undefined)
  rmSync(dataDir, { recursive: true, force: true })
}

if (problems.length) {
  console.error(`analytics screenshots: ${problems.length} problem(s):`)
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(`analytics screenshots: done; see ${shots}`)
