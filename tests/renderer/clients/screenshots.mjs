#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the clients domain's screens with made-up clients in them,
 * for checking how they look in Day and Night. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/clients/screenshots.mjs
 *
 * It launches the built app on a fresh, temporary data folder, goes through
 * the wizard, then seeds people and clients — references (some that fail
 * their checks), contacts, services, PAYE schemes, pensions, Self
 * Assessment, links, other names and partners — through the app's own
 * handlers (window.aeterna.invoke, as the screens call them). Screenshots go
 * to test-results/clients/. No real client data is used, and the data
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
const shots = join(root, 'test-results', 'clients')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-clients-shots-'))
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
    // Away from the switch's tooltip, and past the change of colours.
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
    ['Sam Staff', 'staff'],
    ['Jo Junior', 'staff']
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
  const alder = await add('Alder Bakeries Ltd', 'company', 'Sam Staff', {
    tradingName: 'The Bread Shed',
    companyNumber: '01234567',
    incorporationDate: '2014-06-02',
    yearEnd: { month: 3, day: 31 },
    utr: '2234567890',
    ctUtr: '1234567802',
    vatNumber: 'GB999999973',
    vatStagger: '1',
    vatScheme: 'standard',
    mtdVat: true,
    payeRef: '123/AB45678',
    chAuthCode: 'AB12CD',
    email: 'office@alderbakeries.example',
    phone: '0113 496 0000',
    website: 'alderbakeries.example',
    address: { line1: '12 Park Row', town: 'Leeds', postcode: 'LS1 4AP' },
    partnerId: pid('Pat Partner'),
    engagementLetterOn: '2024-05-01',
    notes: 'Moved to quarterly management accounts from April. Ann prefers email; Bob runs the payroll.'
  })
  await invoke('clients.saveContact', { clientId: alder, values: { name: 'Ann Alder', role: 'director', position: 'Managing director', email: 'ann@alderbakeries.example', phone: '0113 496 0001', chPersonalCode: 'ABCD1234567', idvStatus: 'verified' } })
  await invoke('clients.saveContact', { clientId: alder, values: { name: 'Bob Brown', role: 'payroll', email: 'bob@alderbakeries.example', mobile: '07700 900123' } })
  await invoke('clients.saveContact', { clientId: alder, values: { name: 'Carys Alder', role: 'psc', idvStatus: 'unknown' } })
  for (const [service, frequency, feePence] of [
    ['accounts', 'annual', 180_000],
    ['ct600', 'annual', 60_000],
    ['vat', 'quarterly', 22_500],
    ['payroll', 'monthly', 9_500],
    ['management_accounts', 'quarterly', 45_000]
  ]) {
    await invoke('clients.saveService', { clientId: alder, values: { service, frequency, feePence } })
  }
  const contacts = await invoke('clients.contacts', { clientId: alder })
  const scheme = await invoke('clients.savePayrollScheme', {
    clientId: alder,
    values: { payeReference: '123/AB45678', accountsOfficeRef: '123PA00123456', frequency: 'monthly', payrollContactId: contacts.find((c) => c.name === 'Bob Brown').id }
  })
  for (const [taxYear, employees] of [
    ['2024-25', 11],
    ['2025-26', 12],
    ['2026-27', 14]
  ]) {
    await invoke('clients.savePayrollYear', { schemeId: scheme.id, values: { taxYear, employees, rtiStatus: 'submitting', payrollFile: 'BrightPay' } })
  }
  await invoke('clients.savePension', { clientId: alder, values: { provider: 'NEST', letterCode: '1234567890', dutiesStartDate: '2016-04-01', declarationStatus: 'made', declarationDate: '2025-05-12', lastPaymentDate: '2026-09-30' } })
  await invoke('clients.saveOtherName', { clientId: alder, values: { name: 'Alder Loaves', kind: 'former_name' } })

  const ann = await add('Ann Alder', 'individual', 'Sam Staff', { utr: '8234573051', nino: 'AB123456C', dateOfBirth: '1979-02-14', email: 'ann@alder.example' })
  await invoke('clients.saveSaRegistration', { clientId: ann, values: { utr: '8234573051', registeredOn: '2015-01-10', filingRoutes: ['own_agent'], firstYearOnFile: '2015-16' } })
  await invoke('clients.saveIncomeSource', { clientId: ann, values: { kind: 'company_director', detail: 'Alder Bakeries Ltd' } })
  await invoke('clients.saveIncomeSource', { clientId: ann, values: { kind: 'property', detail: '4 Mill Lane, Otley' } })
  await invoke('clients.saveLink', { clientId: ann, values: { otherClientId: alder, kind: 'director_of', basis: 'Companies House appointment' } })

  const birch = await add('Birch & Sons', 'partnership', 'Morgan Manager', { utr: '7234578212', yearEnd: { month: 4, day: 5 }, email: 'hello@birchandsons.example' })
  await invoke('clients.saveMember', { clientId: birch, values: { kind: 'partner', name: 'Tom Birch', utr: '9234583373', nino: 'AB654321D', sharePercent: 60, capitalPence: 2_500_000, appointedOn: '2010-04-06' } })
  await invoke('clients.saveMember', { clientId: birch, values: { kind: 'partner', name: 'Will Birch', utr: '2234567802', nino: 'QQ123456A', sharePercent: 40, capitalPence: 120_000, appointedOn: '2018-04-06' } })
  await invoke('clients.saveSaRegistration', { clientId: birch, values: { utr: '7234578212', status: 'registered', filingRoutes: ['own_agent'] } })

  const more = [
    ['Cedar Holdings LLP', 'llp', 'Morgan Manager', { companyNumber: 'OC123456', yearEnd: { month: 12, day: 31 } }],
    ['Damson Design Ltd', 'company', 'Jo Junior', { companyNumber: '07654321', yearEnd: { month: 6, day: 30 }, status: 'onboarding' }],
    ['Elm Family Trust', 'trust', null, { status: 'review_required' }],
    ['Fir Tree Dental Ltd', 'company', 'Sam Staff', { yearEnd: { month: 9, day: 30 }, vatNumber: 'GB100000034' }],
    ['Gorse Plumbing', 'sole_trader', 'Jo Junior', { utr: '1234593695' }],
    ['Hazel Café CIO', 'charity', null, { charityNumber: '1234567' }],
    ['Ivy Lettings Ltd', 'company', 'Sam Staff', { status: 'dormant', yearEnd: { month: 1, day: 31 } }],
    ['Juniper Joinery Ltd', 'company', 'Morgan Manager', { status: 'former_client' }],
    ['Kale Kitchens Ltd', 'company', null, { status: 'prospect' }],
    ['Larch Logistics Ltd', 'company', 'Jo Junior', { yearEnd: { month: 3, day: 31 }, companyNumber: 'SC123456' }],
    ['Maple Motors Ltd', 'company', 'Sam Staff', { status: 'ceased' }],
    ['Nettle Studios Ltd', 'company', 'Morgan Manager', { yearEnd: { month: 5, day: 31 } }],
    ['Oak & Ash Architects LLP', 'llp', 'Morgan Manager', { yearEnd: { month: 3, day: 31 } }],
    ['Priya Patel', 'individual', 'Jo Junior', { utr: '1234567802' }],
    ['Quince Consulting Ltd', 'company', 'Sam Staff', { yearEnd: { month: 8, day: 31 } }],
    ['Rowan Removals Ltd', 'company', null, { yearEnd: { month: 10, day: 31 } }],
    ['Sorrel Salon', 'sole_trader', 'Jo Junior', {}],
    ['Tansy Tea Rooms Ltd', 'company', 'Sam Staff', { yearEnd: { month: 2, day: 28 } }]
  ]
  for (const [name, type, who, values] of more) await add(name, type, who, values)

  // ── The client list ──────────────────────────────────────────────────────
  await page.reload()
  await page.getByTestId('title-bar').waitFor()
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/clients')
    await shot(`${m}-clients`)
  }
  await mode('day')
  await page.getByRole('searchbox', { name: 'Search clients' }).fill('alder')
  await page.waitForTimeout(600)
  await settled()
  await shot('day-clients-search')
  await page.getByRole('searchbox', { name: 'Search clients' }).fill('')
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'My clients' }).click()
  await page.getByRole('button', { name: 'My clients' }).click()
  for (const name of ['Alder Bakeries Ltd', 'Birch & Sons', 'Cedar Holdings LLP']) {
    await page.getByRole('row', { name: `Open ${name}` }).getByRole('checkbox').check()
  }
  await page.waitForTimeout(250)
  await shot('day-clients-ticked')
  await mode('night')
  await shot('night-clients-ticked')
  await page.getByRole('button', { name: 'Untick all' }).click()
  await page.getByRole('radio', { name: /No longer clients/ }).click()
  await page.waitForTimeout(500)
  await shot('night-clients-no-longer')
  await page.getByRole('radio', { name: /Current/ }).click()

  // Quick add, with a client of that name already on file; and a pasted list.
  for (const m of ['night', 'day']) {
    await mode(m)
    await page.getByTestId('clients-add').click()
    await page.getByTestId('quick-add-name').fill('Alder Bakeries Limited')
    await page.waitForTimeout(700)
    await shot(`${m}-quick-add`)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Paste a list' }).click()
    await page
      .getByTestId('paste-text')
      .fill('Client name\tType\tEmail\tUTR\nSmith, Jones & Co\tPartnership\toffice@smithjones.example\t\nWillow Weddings Ltd\t\tbook@willow.example\t2234567802\nAlder Bakeries Ltd\t\t\t\nYew Yoga\tSole trader\tnot an email\t')
    if (m === 'day') await shot('day-paste-1')
    await page.getByRole('button', { name: 'Next: the columns' }).click()
    if (m === 'day') await shot('day-paste-2')
    await page.getByRole('button', { name: 'Check the list' }).click()
    await page.getByTestId('paste-add').waitFor()
    await shot(`${m}-paste-3`)
    await page.keyboard.press('Escape')
  }

  // ── The client file ──────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    for (const tab of ['overview', 'contacts', 'registers']) {
      await go(`#/clientFile?clientId=${alder}&tab=${tab}`)
      await shot(`${m}-alder-${tab}`)
    }
    await page.locator('main').evaluate((el) => el.querySelector('.overflow-y-auto')?.scrollTo(0, 99999))
    await page.waitForTimeout(250)
    await shot(`${m}-alder-registers-bottom`)
    await go(`#/clientFile?clientId=${birch}&tab=registers`)
    await shot(`${m}-birch-registers`)
    await go(`#/clientFile?clientId=${ann}&tab=overview`)
    await shot(`${m}-ann-overview`)
    await go(`#/clientFile?clientId=${ann}&tab=registers`)
    await shot(`${m}-ann-registers`)
  }
  await mode('day')
  await go(`#/clientFile?clientId=${alder}&tab=overview`)
  await page.getByTestId('client-edit').click()
  await page.getByRole('dialog').getByRole('tab', { name: 'References' }).click()
  await page.waitForTimeout(250)
  await shot('day-edit-references')
  await page.getByRole('dialog').getByRole('tab', { name: 'Practice' }).click()
  await shot('day-edit-practice')
  await page.keyboard.press('Escape')
  await mode('night')
  await page.getByTestId('client-edit').click()
  await page.waitForTimeout(300)
  await shot('night-edit-details')
  await page.getByRole('dialog').getByRole('tab', { name: 'References' }).click()
  await page.waitForTimeout(250)
  await shot('night-edit-references')
  await page.keyboard.press('Escape')
  await go(`#/clientFile?clientId=${birch}&tab=registers`)
  await page.getByRole('row', { name: 'Open Will Birch' }).click()
  await page.waitForTimeout(300)
  await shot('night-member-dialog')
  await page.keyboard.press('Escape')

  // Go to…
  await page.keyboard.press('Control+K')
  await page.getByTestId('palette-input').fill('bread')
  await page.waitForTimeout(600)
  await shot('night-goto-client')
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
  console.error(`clients screenshots: ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`clients screenshots: done, in ${shots}`)
