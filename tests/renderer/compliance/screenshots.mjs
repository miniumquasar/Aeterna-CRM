#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the compliance domain's screens with made-up clients and
 * deadlines in them, for checking how they look in Day and Night. Not part
 * of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/compliance/screenshots.mjs
 *
 * It launches the built app on a fresh, temporary data folder, goes through
 * the wizard, then seeds people and clients with services, year ends, VAT
 * periods, PAYE schemes and pensions through the app's own handlers, so
 * deadlines are worked out the way they are in use; it files a few, logs
 * HMRC submissions and marks a gap. Screenshots go to
 * test-results/compliance/. No real client data is used, and the data
 * folder is deleted afterwards.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'compliance')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-compliance-shots-'))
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
    await page.waitForTimeout(350)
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

  // ── Made-up people ───────────────────────────────────────────────────────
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

  // ── Made-up clients with the facts deadlines come from ───────────────────
  const add = async (name, type, assignee, values = {}, services = []) => {
    const { id } = await invoke('clients.quickAdd', { name, type, assignedToId: assignee ? pid(assignee) : null })
    if (Object.keys(values).length) await invoke('clients.update', { id, values })
    for (const [service, frequency] of services) await invoke('clients.saveService', { clientId: id, values: { service, frequency } })
    return id
  }
  const alder = await add(
    'Alder Bakeries Ltd',
    'company',
    'Sam Staff',
    { companyNumber: '01234567', incorporationDate: '2014-06-02', yearEnd: { month: 3, day: 31 }, vatStagger: '1', payeRef: '123/AB45678', email: 'office@alderbakeries.example', phone: '0113 496 0000', engagementLetterOn: '2024-05-01' },
    [
      ['accounts', 'annual'],
      ['ct600', 'annual'],
      ['confirmation_statement', 'annual'],
      ['vat', 'quarterly'],
      ['payroll', 'monthly'],
      ['p11d', 'annual'],
      ['pension', 'monthly']
    ]
  )
  await invoke('clients.saveContact', { clientId: alder, values: { name: 'Ann Alder', role: 'director', email: 'ann@alderbakeries.example' } })
  await invoke('clients.savePayrollScheme', { clientId: alder, values: { payeReference: '123/AB45678', accountsOfficeRef: '123PA00123456', frequency: 'monthly' } })
  await invoke('clients.savePension', { clientId: alder, values: { provider: 'NEST', letterCode: '1234567890', dutiesStartDate: '2017-11-01' } })

  const cedar = await add('Cedar Holdings LLP', 'llp', 'Morgan Manager', { companyNumber: 'OC123456', incorporationDate: '2019-12-10', yearEnd: { month: 12, day: 31 } }, [
    ['accounts', 'annual'],
    ['confirmation_statement', 'annual'],
    ['partnership_return', 'annual']
  ])
  const damson = await add('Damson Design Ltd', 'company', 'Sam Staff', { companyNumber: '07654321', incorporationDate: '2025-07-15', yearEnd: { month: 7, day: 31 }, vatStagger: '2' }, [
    ['accounts', 'annual'],
    ['ct600', 'annual'],
    ['vat', 'quarterly']
  ])
  const ann = await add('Ann Alder', 'individual', 'Sam Staff', { utr: '8234573051', email: 'ann@alder.example' }, [['self_assessment', 'annual']])
  await add('Gorse Plumbing', 'sole_trader', 'Morgan Manager', { utr: '1234593695', phone: '07700 900456' }, [
    ['self_assessment', 'annual'],
    ['cis', 'monthly']
  ])
  const fir = await add('Fir Tree Dental Ltd', 'company', null, { yearEnd: { month: 9, day: 30 }, vatNumber: 'GB100000034' }, [
    ['accounts', 'annual'],
    ['vat', 'quarterly']
  ])
  await add('Elm Family Trust', 'trust', 'Morgan Manager', {}, [['trust_return', 'annual']])
  await add('Hazel Café CIO', 'charity', null, { charityNumber: '1234567', yearEnd: { month: 3, day: 31 } }, [['accounts', 'annual']])
  await add('Juniper Joinery Ltd', 'company', 'Morgan Manager', { status: 'former_client', yearEnd: { month: 6, day: 30 } }, [['accounts', 'annual']])

  // Some history: an overdue VAT return, a filed set of accounts (logged), a not-needed one.
  // The filing guard (DC-19) refuses a VAT return whose quarter is still running, or one filed on
  // or before its quarter's last day, so each VAT return filed here is the first whose quarter has
  // ended, filed the day after it ended: the same on whatever day the script runs.
  const today = new Date().toISOString().slice(0, 10)
  const dayAfter = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  const endedVat = (deadlines) => deadlines.open.find((d) => d.kind === 'vat_return' && d.periodEnd < today)
  const alderDeadlines = await invoke('deadlines.forClient', { clientId: alder })
  const vat = endedVat(alderDeadlines)
  const ct = alderDeadlines.open.find((d) => d.kind === 'ct600')
  const p11d = alderDeadlines.open.find((d) => d.kind === 'p11d')
  const damsonDeadlines = await invoke('deadlines.forClient', { clientId: damson })
  const damsonVat = endedVat(damsonDeadlines)
  await invoke('hmrc.save', { values: { clientId: alder, kind: 'vat_return', periodEnd: '2026-06-30', submittedOn: '2026-08-04', reference: '012-345678-901', amountPence: 1_245_600, deadlineId: null } })
  await invoke('hmrc.save', { values: { clientId: ann, kind: 'self_assessment', taxYear: '2024-25', submittedOn: '2026-01-20', reference: 'SA-77812340', amountPence: -42_050 } })
  await invoke('hmrc.save', { values: { clientId: cedar, kind: 'partnership_return', taxYear: '2024-25', submittedOn: '2026-01-28', outcome: 'pending' } })
  if (vat) await invoke('deadlines.markFiled', { id: vat.id, doneOn: dayAfter(vat.periodEnd), reference: '012-345678-902', submission: { outcome: 'accepted', amountPence: 1_310_000 } })
  if (p11d) await invoke('deadlines.markNotNeeded', { id: p11d.id, reason: 'No benefits in kind this year: payrolled.' })
  if (ct) await invoke('deadlines.assign', { ids: [ct.id], userId: pid('Morgan Manager') })
  if (damsonVat) await invoke('deadlines.markFiled', { id: damsonVat.id, doneOn: dayAfter(damsonVat.periodEnd), reference: '012-999111-222' })
  await invoke('onboarding.mark', { clientId: fir, requirement: 'engagement_letter', status: 'provided' })
  await invoke('onboarding.mark', { clientId: ann, requirement: 'phone', status: 'waived', reason: 'Prefers email only' })
  await invoke('onboarding.recheck', undefined)

  // ── Deadlines ────────────────────────────────────────────────────────────
  await page.reload()
  await page.getByTestId('title-bar').waitFor()
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/deadlines?due=all')
    await shot(`${m}-deadlines`)
  }
  await mode('day')
  await page.getByRole('row', { name: /Open Annual accounts for Alder Bakeries/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('day-deadline-details')
  await page.getByTestId('deadline-mark-filed').click()
  await page.waitForTimeout(300)
  await shot('day-deadline-mark-filed')
  await page.keyboard.press('Escape')
  await page.getByRole('radio', { name: /Filed and not needed/ }).click()
  await page.waitForTimeout(500)
  await shot('day-deadlines-done')
  await mode('night')
  await page.getByRole('row', { name: /Open P11D/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-deadline-not-needed-details')
  await page.keyboard.press('Escape')
  await page.getByRole('radio', { name: /^Open/ }).click()
  await page.getByRole('button', { name: 'Mine' }).click()
  await page.waitForTimeout(400)
  await shot('night-deadlines-mine')
  await page.getByRole('button', { name: 'Mine' }).click()

  // ── HMRC ─────────────────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/hmrc')
    await shot(`${m}-hmrc`)
  }
  await page.getByTestId('hmrc-log').click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-hmrc-log')
  await page.keyboard.press('Escape')

  // ── Onboarding gaps ──────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/onboardingGaps')
    await shot(`${m}-gaps`)
  }
  await page.getByRole('button', { name: /^Email address/ }).first().click()
  await page.waitForTimeout(300)
  await shot('night-gaps-filtered')
  await page.getByRole('button', { name: /mark provided or waived for Cedar Holdings/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-gaps-mark')
  await page.keyboard.press('Escape')

  // ── Client file ──────────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go(`#/clientFile?clientId=${alder}&tab=deadlines`)
    await shot(`${m}-client-deadlines`)
  }
  await go(`#/clientFile?clientId=${fir}&tab=deadlines`)
  await shot('night-client-deadlines-cannot')

  // Go to…
  await page.keyboard.press('Control+K')
  await page.getByTestId('palette-input').fill('alder vat')
  await page.waitForTimeout(700)
  await shot('night-goto-deadlines')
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
  console.error(`compliance screenshots: ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`compliance screenshots: done, in ${shots}`)
