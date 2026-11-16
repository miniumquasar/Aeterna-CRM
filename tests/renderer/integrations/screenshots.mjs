#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the integrations domain's screens in Day and Night, driven
 * end to end through the built app and its real handlers. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/integrations/screenshots.mjs
 *
 * Each run uses a fresh temporary data folder (AETERNA_DATA_DIR) and made-up
 * data only. A stand-in Companies House and a stand-in Ollama run on this PC
 * (the unpackaged app reads their addresses from AETERNA_COMPANIES_HOUSE_BASE
 * and AETERNA_OLLAMA_PORT), so nothing reaches the network and no model is
 * needed. Screenshots go to test-results/integrations/; the folder is deleted.
 */
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'integrations')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const PASSWORD = 'a made-up partner password'
const problems = []

// ── A stand-in Companies House ──────────────────────────────────────────────
const profile = (over = {}) => ({
  company_name: 'ALDER BAKERIES LTD',
  company_number: '01234567',
  company_status: 'active',
  type: 'ltd',
  jurisdiction: 'england-wales',
  date_of_creation: '2015-03-12',
  registered_office_address: { premises: '14', address_line_1: 'Mill Lane', locality: 'Harrogate', region: 'North Yorkshire', postal_code: 'HG1 1AA', country: 'England' },
  sic_codes: ['10710', '47240'],
  accounts: { accounting_reference_date: { day: '31', month: '03' }, next_due: '2027-12-31', overdue: false, next_made_up_to: '2027-03-31', last_accounts: { made_up_to: '2026-03-31', type: 'micro-entity' } },
  confirmation_statement: { next_due: '2027-03-26', overdue: false, next_made_up_to: '2027-03-12', last_made_up_to: '2026-03-12' },
  has_charges: true,
  has_insolvency_history: false,
  ...over
})
const officers = {
  total_results: 3,
  items: [
    { name: 'HARRIS, Priya', officer_role: 'director', appointed_on: '2015-03-12', nationality: 'British', occupation: 'Baker', country_of_residence: 'England', date_of_birth: { month: 4, year: 1981 } },
    { name: 'HARRIS, Tom James', officer_role: 'director', appointed_on: '2018-09-01', nationality: 'British', occupation: 'Company Director', country_of_residence: 'England', date_of_birth: { month: 11, year: 1979 } },
    { name: 'WOOD, Alan', officer_role: 'secretary', appointed_on: '2015-03-12', resigned_on: '2021-04-30' }
  ]
}
const pscs = {
  total_results: 2,
  items: [
    { name: 'Mrs Priya Harris', kind: 'individual-person-with-significant-control', natures_of_control: ['ownership-of-shares-50-to-75-percent', 'voting-rights-50-to-75-percent', 'right-to-appoint-and-remove-directors'], notified_on: '2016-04-06', nationality: 'British', country_of_residence: 'England' },
    { name: 'Mr Tom James Harris', kind: 'individual-person-with-significant-control', natures_of_control: ['ownership-of-shares-25-to-50-percent'], notified_on: '2018-09-01', nationality: 'British', country_of_residence: 'England' }
  ]
}
const filings = {
  total_count: 23,
  items: [
    { transaction_id: 'A1', date: '2026-06-02', type: 'AA', category: 'accounts', description: 'accounts-with-accounts-type-micro-entity', description_values: { made_up_date: '2026-03-31' }, pages: 4 },
    { transaction_id: 'A2', date: '2026-03-20', type: 'CS01', category: 'confirmation-statement', description: 'confirmation-statement-with-no-updates', description_values: { made_up_date: '2026-03-12' }, pages: 3 },
    { transaction_id: 'A3', date: '2025-11-14', type: 'MR01', category: 'mortgage', description: 'mortgage-create-with-deed-with-charge-number-charge-creation-date', pages: 12 },
    { transaction_id: 'A4', date: '2025-06-05', type: 'AA', category: 'accounts', description: 'accounts-with-accounts-type-micro-entity', description_values: { made_up_date: '2025-03-31' }, pages: 4 },
    { transaction_id: 'A5', date: '2021-05-02', type: 'TM02', category: 'officers', description: 'termination-secretary-company-with-name-termination-date', description_values: { officer_name: 'WOOD, Alan', termination_date: '2021-04-30' }, pages: 1 },
    { transaction_id: 'A6', date: '2018-09-03', type: 'AP01', category: 'officers', description: 'appoint-person-director-company-with-name-date', description_values: { officer_name: 'HARRIS, Tom James', appointment_date: '2018-09-01' }, pages: 2 },
    { transaction_id: 'A7', date: '2015-03-12', type: 'NEWINC', category: 'incorporation', description: 'incorporation-company', pages: 20 }
  ]
}
const birch = profile({ company_name: 'BIRCH CONSULTING LTD', company_number: '07654321', company_status_detail: 'active-proposal-to-strike-off', accounts: { accounting_reference_date: { day: '30', month: '09' }, next_due: '2026-06-30', overdue: true, last_accounts: { made_up_to: '2024-09-30', type: 'dormant' } }, confirmation_statement: { next_due: '2026-10-14', overdue: true, last_made_up_to: '2025-09-30' }, registered_office_address: { address_line_1: '3 Station Road', locality: 'York', postal_code: 'YO1 7HP', country: 'England' }, has_charges: false, sic_codes: ['70229'] })
const routes = {
  '/search/companies': { items: [{ company_number: '01234567', title: 'ALDER BAKERIES LTD', company_status: 'active', company_type: 'ltd', date_of_creation: '2015-03-12', address_snippet: '14 Mill Lane, Harrogate, HG1 1AA' }] },
  '/company/01234567': profile(),
  '/company/01234567/officers': officers,
  '/company/01234567/persons-with-significant-control': pscs,
  '/company/01234567/filing-history': filings,
  '/company/07654321': birch,
  '/company/07654321/officers': { total_results: 1, items: [{ name: 'BIRCH, Oliver', officer_role: 'director', appointed_on: '2012-01-10', nationality: 'British' }] },
  '/company/07654321/persons-with-significant-control': { total_results: 1, items: [{ name: 'Mr Oliver Birch', kind: 'individual-person-with-significant-control', natures_of_control: ['ownership-of-shares-75-to-100-percent'], notified_on: '2016-04-06' }] },
  '/company/07654321/filing-history': { total_count: 2, items: [{ transaction_id: 'B1', date: '2026-09-02', type: 'GAZ1', category: 'gazette', description: 'gazette-notice-compulsory', pages: 1 }, { transaction_id: 'B2', date: '2025-01-12', type: 'AA', category: 'accounts', description: 'accounts-with-accounts-type-dormant', description_values: { made_up_date: '2024-09-30' }, pages: 2 }] }
}
const companiesHouse = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  const body = routes[path]
  res.setHeader('Content-Type', 'application/json')
  if (!body) {
    res.statusCode = 404
    res.end('{"errors":[{"error":"company-profile-not-found"}]}')
    return
  }
  res.end(JSON.stringify(body))
})

// ── A stand-in Ollama ───────────────────────────────────────────────────────
const ollama = createServer((req, res) => {
  let data = ''
  req.on('data', (c) => (data += c))
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/api/version') return res.end(JSON.stringify({ version: '0.6.2' }))
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'llama3.1:8b' }, { name: 'mistral:7b' }] }))
    if (req.url === '/api/generate') {
      const { prompt } = JSON.parse(data)
      let response
      if (prompt.includes('write a short briefing for the partner: what needs doing')) {
        response = 'Alder Bakeries Ltd has its annual accounts for the year ending 31 March 2026 due on 31 December 2026 and a confirmation statement due 26 March 2027; neither is overdue. One task is open: chase the bank statements, due within the week, with Pat Partner. Nothing is owed and no AML check is recorded yet, so customer due diligence is the next step before the accounts work starts. Companies House shows a charge registered in November 2025: worth a question at the next meeting.'
      } else if (prompt.includes('plan its months ahead')) {
        response = 'The pressure falls in December 2026 and March 2027, when the accounts and confirmation statements for the two company clients fall due; nothing is overdue today. One task is open this week. Recurring fees are £1,200 a year from one priced service; the other services have no fee recorded, so expected billing is understated. Nothing is owed and nothing has been invoiced yet. Suggestions: record fees on every service, file the AML checks before year-end work begins, and look at Birch Consulting Ltd, which Companies House shows overdue and facing strike-off.'
      } else if (prompt.includes('Tool result for')) {
        response = 'Two clients have deadlines in the next 60 days: Alder Bakeries Ltd (annual accounts, due 31 December 2026) and Birch Consulting Ltd (confirmation statement, due 14 October 2026, overdue at Companies House). Nothing else is due before the new year.'
      } else {
        response = 'Let me look that up.\n{"tool": "get_deadlines", "args": {"days": 60}}'
      }
      return res.end(JSON.stringify({ response, done: true }))
    }
    res.statusCode = 404
    res.end('{}')
  })
})

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
const chPort = await listen(companiesHouse)
const ollamaPort = await listen(ollama)

// ── The app ─────────────────────────────────────────────────────────────────
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-integrations-'))
const env = { ...process.env, AETERNA_DATA_DIR: dataDir, AETERNA_COMPANIES_HOUSE_BASE: `http://127.0.0.1:${chPort}`, AETERNA_OLLAMA_PORT: String(ollamaPort) }
delete env.ELECTRON_RENDERER_URL
delete env.ELECTRON_RUN_AS_NODE
const args = []
if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
args.push('--disable-dev-shm-usage', '.')

const step = (text) => console.log(`screenshots: ${text}`)
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args, cwd: root, env, timeout: 60_000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(e.message))
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.getByTestId('splash').waitFor({ state: 'detached' }).catch(() => undefined)

  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
  const mode = async (m) => {
    await page.getByRole('radio', { name: m === 'day' ? 'Day' : 'Night', exact: true }).first().click()
    await page.waitForFunction((x) => document.documentElement.dataset.mode === x, m)
  }
  const settled = () => page.waitForFunction(() => !document.querySelector('main [role="status"]'), undefined, { timeout: 8_000 }).catch(() => undefined)
  const go = async (hash) => {
    await page.evaluate((h) => {
      window.location.hash = h
    }, hash)
    await page.waitForTimeout(250)
    await settled()
  }
  const invoke = async (channel, req) => {
    const r = await page.evaluate(([c, q]) => window.aeterna.invoke(c, q), [channel, req])
    if (!r.ok) throw new Error(`${channel}: ${r.error.code}: ${r.error.message}`)
    return r.data
  }
  const both = async (name, before) => {
    for (const m of ['day', 'night']) {
      await mode(m)
      if (before) await before()
      await page.mouse.move(1390, 890)
      await page.waitForTimeout(600)
      await shot(`${m}-${name}`)
    }
    await mode('day')
  }

  step('first-run wizard')
  // With the firstRunChoice switch on (src/shared/several-pcs.ts) the wizard first asks whether the
  // practice already uses the app (07 §41): answer "Start a new practice". With it off, Firm details comes first.
  const newPractice = page.getByTestId('first-run-new')
  await newPractice.or(page.getByTestId('setup-firm-name')).first().waitFor()
  if (await newPractice.isVisible()) await newPractice.click()
  await page.getByTestId('setup-firm-name').fill('Made-Up Accountants LLP')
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

  step('made-up data through the real handlers')
  const alder = (await invoke('clients.quickAdd', { name: 'Alder Bakeries Ltd', type: 'company' })).id
  await invoke('clients.update', { id: alder, values: { companyNumber: '01234567', yearEnd: { month: 3, day: 31 }, incorporationDate: '2015-03-12', email: 'office@alder.example' } })
  const birchId = (await invoke('clients.quickAdd', { name: 'Birch Consulting Ltd', type: 'company' })).id
  await invoke('clients.update', { id: birchId, values: { companyNumber: '07654321', yearEnd: { month: 9, day: 30 } } })
  const cedar = (await invoke('clients.quickAdd', { name: 'Cedar Gardens Ltd', type: 'company' })).id
  await invoke('clients.update', { id: cedar, values: { companyNumber: '00000003' } })
  await invoke('clients.saveService', { values: { clientId: alder, service: 'accounts', frequency: 'annual', feePence: 120000 } }).catch(() => undefined)
  await invoke('tasks.save', { values: { title: 'Chase the bank statements', clientId: alder, dueDate: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10), priority: 'high' } }).catch(() => undefined)
  await invoke('companiesHouse.saveSettings', { apiKey: 'a-made-up-rest-key-0123456789' })
  const started = await invoke('companiesHouse.checkNow', undefined)
  step(`the daily check: ${JSON.stringify(started)}`)
  for (let i = 0; i < 60; i++) {
    const s = await invoke('companiesHouse.status', undefined)
    if (!s.running && s.lastRun) break
    await page.waitForTimeout(500)
  }

  step('Settings → Companies House and Assistant')
  await go('#/settings?section=companiesHouse')
  await page.getByText('The company check', { exact: true }).waitFor()
  await both('settings-companies-house')
  await go('#/settings?section=assistant')
  await page.getByText('The model', { exact: true }).waitFor()
  await both('settings-assistant')

  step('the client file’s Companies House tab')
  await go(`#/clientFile?clientId=${alder}&tab=companiesHouse`)
  await page.getByRole('heading', { name: 'Filing history' }).waitFor()
  await both('client-companies-house')
  await page.evaluate(() => {
    const scroller = document.querySelector('main#main > div')
    if (scroller) scroller.scrollTop = 900
  })
  await page.waitForTimeout(300)
  await shot('day-client-companies-house-below')
  for (const m of ['day', 'night']) {
    await mode(m)
    await page.getByTestId('ch-update-client').click()
    await page.getByRole('dialog').getByText('Companies House says').waitFor()
    await page.waitForTimeout(500)
    await shot(`${m}-update-from-companies-house`)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  }
  await mode('day')
  await go(`#/clientFile?clientId=${birchId}&tab=companiesHouse`)
  await page.getByRole('heading', { name: 'Filing history' }).waitFor()
  await both('client-companies-house-red-flags')
  await go(`#/clientFile?clientId=${cedar}&tab=companiesHouse`)
  await page.getByText('Not found at Companies House').first().waitFor()
  await shot('day-client-companies-house-not-found')

  step('the assistant')
  await go('#/assistant')
  await page.getByText('What would you like to know?').waitFor()
  await both('assistant-ready')
  await page.getByLabel('Your question for the assistant').fill('Which clients have deadlines in the next two months?')
  await page.getByTestId('ai-send').click()
  await page.getByTestId('ai-message-assistant').waitFor()
  await page.getByRole('button', { name: /Looked up open deadlines/ }).click()
  await both('assistant-conversation')

  step('briefings')
  await go('#/forecast')
  await page.getByTestId('briefing-write').click()
  await page.getByTestId('briefing-text').waitFor()
  await both('forecast-briefing')
  await go(`#/clientFile?clientId=${alder}&tab=overview`)
  await page.getByTestId('briefing-write').click()
  await page.getByTestId('briefing-text').waitFor()
  await page.getByRole('button', { name: 'What the assistant was given' }).click()
  await both('client-briefing')
} catch (err) {
  problems.push(err instanceof Error ? err.stack ?? err.message : String(err))
} finally {
  await app?.close().catch(() => undefined)
  companiesHouse.close()
  ollama.close()
  rmSync(dataDir, { recursive: true, force: true })
}
if (problems.length) {
  console.error(`screenshots: ${problems.length} problem(s)\n${problems.join('\n')}`)
  process.exit(1)
}
console.log(`screenshots: done, in ${shots}`)
