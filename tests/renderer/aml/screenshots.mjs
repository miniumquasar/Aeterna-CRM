#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the aml domain's screens with made-up clients, checks,
 * issues and audit entries in them, for checking how they look in Day and
 * Night. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/aml/screenshots.mjs
 *
 * It launches the built app on a fresh, temporary data folder, goes through
 * the wizard, then seeds people, clients and AML checks through the app's
 * own handlers (so the standing, review dates and audit entries are made
 * the way they are in use), raises a few data issues, and captures the AML
 * screen, a client's AML tab and check dialog, Data issues and its dialog,
 * the client file's Issues tab and Security → Audit log. Screenshots go to
 * test-results/aml/. No real client data is used, and the data folder is
 * deleted afterwards.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'aml')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-aml-shots-'))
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

  // ── Made-up clients ──────────────────────────────────────────────────────
  const add = async (name, type, assignee, values = {}) => {
    const { id } = await invoke('clients.quickAdd', { name, type, assignedToId: assignee ? pid(assignee) : null })
    if (Object.keys(values).length) await invoke('clients.update', { id, values })
    return id
  }
  const alder = await add('Alder Bakeries Ltd', 'company', 'Sam Staff', { companyNumber: '01234567', incorporationDate: '2014-06-02', yearEnd: { month: 3, day: 31 }, vatNumber: 'GB999999973', email: 'office@alderbakeries.example', phone: '0113 496 0000' })
  const cedar = await add('Cedar Holdings LLP', 'llp', 'Morgan Manager', { companyNumber: 'OC123456', incorporationDate: '2019-12-10' })
  const damson = await add('Damson Design Ltd', 'company', 'Sam Staff', { companyNumber: '07654321', yearEnd: { month: 7, day: 31 } })
  const ann = await add('Ann Alder', 'individual', 'Sam Staff', { utr: '1234567890', email: 'ann@alder.example' })
  const gorse = await add('Gorse Plumbing', 'sole_trader', 'Morgan Manager', { utr: '1234593695', phone: '07700 900456' })
  const fir = await add('Fir Tree Dental Ltd', 'company', null, { yearEnd: { month: 9, day: 30 } })
  await add('Elm Family Trust', 'trust', 'Morgan Manager', {})
  const hazel = await add('Hazel Café CIO', 'charity', null, { charityNumber: '1234567' })
  const juniper = await add('Juniper Joinery Ltd', 'company', 'Morgan Manager', { status: 'former_client', relationshipEndedOn: '2024-03-31' })

  // ── AML checks, through the handlers, as the people who made them ────────
  const check = (clientId, over) => ({
    clientId,
    kind: 'cdd',
    checkedOn: '2026-10-20',
    riskLevel: 'low',
    riskReasons: 'UK trading company, directors known to the practice, usual activity for the trade.',
    idType: 'passport',
    idNumber: '533845612',
    idExpiresOn: '2031-05-04',
    verificationMethod: 'in_person',
    pepOutcome: 'clear',
    sanctionsOutcome: 'clear',
    outcome: 'verified',
    ...over
  })
  await invoke('aml.save', { values: check(alder, { checkedOn: '2024-03-12', idNumber: '533845612' }) })
  await invoke('aml.save', { values: check(alder, { kind: 'review', checkedOn: '2026-03-18', idNumber: undefined, notes: 'No change in ownership or activity.' }) })
  await invoke('aml.save', { values: check(cedar, { checkedOn: '2023-06-01', riskLevel: 'medium', riskReasons: 'Property holding LLP with overseas members.', idType: 'company_documents', idNumber: undefined, idExpiresOn: null, verificationMethod: 'electronic', electronicCheckRef: 'CRD-2023-118842', sanctionsOutcome: 'not_checked' }) })
  await invoke('aml.save', {
    values: check(damson, {
      checkedOn: '2025-11-05',
      riskLevel: 'high',
      riskReasons: 'Director is a politically exposed person (a local councillor).',
      pepOutcome: 'pep',
      eddDone: true,
      eddNotes: 'Senior manager approval; independent source-of-wealth evidence seen; adverse-media search clear.',
      sourceOfFunds: 'Trading income',
      sourceOfWealth: 'Sale of a previous business in 2019',
      idType: 'driving_licence',
      idNumber: 'ALDER901012AB9CD',
      idExpiresOn: '2026-01-14'
    })
  })
  await invoke('aml.save', { values: check(ann, { checkedOn: '2026-10-01', outcome: 'pending', idType: 'passport', idNumber: undefined, idExpiresOn: null, verificationMethod: null, pepOutcome: 'not_checked', sanctionsOutcome: 'not_checked', riskReasons: 'Waiting for a certified copy of the passport.' }) })
  await invoke('aml.save', { values: check(gorse, { checkedOn: '2026-09-14', riskLevel: 'medium', riskReasons: 'Cash-heavy trade.', idType: 'driving_licence', idNumber: 'GORSE812250AB9CD', idExpiresOn: '2029-02-02', verificationMethod: 'certified_copy' }) })
  await invoke('aml.save', { values: check(juniper, { checkedOn: '2021-02-10', idNumber: undefined }) })

  // ── Data issues: one from the clients domain itself (the failing UTR), the rest raised here ──
  // Ann Alder's UTR fails its check digit, so the clients domain has already raised one.
  await invoke('clients.update', { id: hazel, values: { vatNumber: 'GB123456788' } })
  await invoke('firm.update', { name: 'Alder & Birch LLP', vatNumber: 'GB111111112' }).catch(() => undefined)

  // ── The AML screen ───────────────────────────────────────────────────────
  await page.reload()
  await page.getByTestId('title-bar').waitFor()
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/aml')
    await shot(`${m}-aml`)
  }
  await page.getByRole('button', { name: /^Review due/ }).first().click()
  await page.waitForTimeout(400)
  await shot('night-aml-due')
  await page.getByRole('button', { name: /^Review due/ }).first().click()
  await page.getByTestId('aml-record').click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-aml-record')
  await page.keyboard.press('Escape')

  // ── The client file ──────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go(`#/clientFile?clientId=${damson}&tab=aml`)
    await shot(`${m}-client-aml`)
  }
  await page.getByRole('row', { name: /Open the customer due diligence/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-client-aml-check')
  await page.locator('[role="dialog"] .overflow-y-auto, [role="dialog"]').first().evaluate((el) => {
    const scroller = el.querySelector('.overflow-y-auto') ?? el
    scroller.scrollTo(0, scroller.scrollHeight)
  })
  await page.waitForTimeout(300)
  await shot('night-client-aml-check-end')
  await page.keyboard.press('Escape')
  await mode('day')
  await go(`#/clientFile?clientId=${fir}&tab=aml`)
  await shot('day-client-aml-none')
  await go(`#/clientFile?clientId=${juniper}&tab=aml`)
  await shot('day-client-aml-former')

  // ── Data issues ──────────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/issues')
    await shot(`${m}-issues`)
  }
  await page.getByRole('row', { name: /Open the issue/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-issue')
  await page.keyboard.press('Escape')
  const boxes = page.getByRole('table').getByRole('checkbox')
  if ((await boxes.count()) > 1) {
    await boxes.nth(1).click()
    await page.waitForTimeout(300)
    await shot('night-issues-ticked')
    await boxes.nth(1).click()
  }
  await mode('day')
  await go(`#/clientFile?clientId=${ann}&tab=issues`)
  await shot('day-client-issues')

  // ── Security → Audit log ─────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/security?tab=audit')
    await page.getByTestId('audit-chain').waitFor()
    await page.waitForTimeout(400)
    await shot(`${m}-audit`)
  }
  await page.getByRole('button', { name: /Show the detail of entry/ }).first().click()
  await page.waitForTimeout(300)
  await shot('night-audit-detail')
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
  console.error(`aml screenshots: ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`aml screenshots: done, in ${shots}`)
