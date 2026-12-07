#!/usr/bin/env node
/* global window, document */
/**
 * Screenshots of the references domain's screens with made-up data, for
 * checking how they look in Day and Night. Not part of npm test.
 *
 *   npx electron-vite build && xvfb-run -a node tests/renderer/references/screenshots.mjs
 *
 * It launches the built app on a fresh, temporary data folder, goes through
 * the wizard (setting the vault up on its step), then seeds people, clients,
 * the practice's identifiers, client references, authorisations, permission
 * and stored logins through the app's own handlers, and captures Practice
 * details, a client's References tab (locked and unlocked, with a dialog),
 * Settings → Vault and the setup step. Screenshots go to
 * test-results/references/. No real client data is used, and the data folder
 * is deleted afterwards.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const require = createRequire(import.meta.url)
const shots = join(root, 'test-results', 'references')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-references-shots-'))
const env = { ...process.env, AETERNA_DATA_DIR: dataDir }
delete env.ELECTRON_RENDERER_URL
delete env.ELECTRON_RUN_AS_NODE
const args = []
if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox')
args.push('--disable-dev-shm-usage', '.')

const PASSWORD = 'a made-up partner password'
const PASSPHRASE = 'a made-up vault passphrase'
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

  // ── The wizard, with the vault set up on its step ────────────────────────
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
  await page.locator('#setup-step-title', { hasText: 'Recovery sheet' }).waitFor()
  await page.getByRole('button', { name: 'Skip for now' }).click()
  await page.locator('#setup-step-title', { hasText: 'Vault passphrase' }).waitFor()
  await page.getByTestId('vault-new-passphrase').waitFor()
  await page.waitForTimeout(300)
  await shot('day-setup-vault')
  await page.getByTestId('vault-new-passphrase').fill(PASSPHRASE)
  await page.getByTestId('vault-new-passphrase-again').fill(PASSPHRASE)
  await page.getByTestId('vault-set-up').click()
  await page.getByTestId('vault-step-print').waitFor()
  await page.waitForTimeout(300)
  await shot('day-setup-vault-done')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Carry on' }).click()
  // The step's switch for HMRC and GOV.UK sign-ins shows on (OD-28 (b)), and saving it asks first (useVaultStep.ts).
  await page.getByRole('button', { name: 'Allow them' }).click()
  for (const title of ['Trial or licence', 'Import']) {
    await page.locator('#setup-step-title', { hasText: title }).waitFor()
    await page.getByRole('button', { name: 'Skip for now' }).click()
  }
  await page.locator('#setup-step-title', { hasText: 'Ready' }).waitFor()
  await page.getByTestId('setup-finish').click()
  await page.getByTestId('title-bar').waitFor()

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
  const add = async (name, type, assignee, values = {}) => {
    const { id } = await invoke('clients.quickAdd', { name, type, assignedToId: assignee ? pid(assignee) : null })
    if (Object.keys(values).length) await invoke('clients.update', { id, values })
    return id
  }
  const alder = await add('Alder Bakeries Ltd', 'company', 'Sam Staff', { companyNumber: '01234567', ctUtr: '1234567802', vatNumber: 'GB999999973', payeRef: '123/AB45678', accountsOfficeRef: '123PA00123456', chAuthCode: 'A1B2C3' })
  const ann = await add('Ann Alder', 'individual', 'Morgan Manager', { utr: '9987654321', nino: 'AB123456C' })
  const cedar = await add('Cedar Holdings LLP', 'llp', 'Morgan Manager', { companyNumber: 'OC123456' })
  await invoke('firm.update', { name: 'Alder & Birch LLP', addressLine1: '14 Market Row', town: 'Leeds', postcode: 'LS1 4AB', email: 'office@alderbirch.example', phone: '0113 496 0000', vatNumber: 'GB111111112', payeRef: '475/ZZ12345', companyNumber: 'OC987654' }).catch(() => undefined)

  // ── The practice's own identifiers ───────────────────────────────────────
  const ident = (values) => invoke('practice.saveIdentifier', { values })
  await ident({ kind: 'agent_reference_number', value: 'XARN1234567' })
  await ident({ kind: 'agent_sign_in_id', value: '112233445566', context: 'Agent services account' })
  await ident({ kind: 'sa_agent_code', value: 'A1234B' })
  await ident({ kind: 'ct_agent_code', value: 'C5678D' })
  await ident({ kind: 'paye_agent_code', value: 'P9012Q' })
  await ident({ kind: 'acsp_number', value: 'ACSP-00012345', issuedOn: '2026-02-10' })
  await ident({ kind: 'aml_supervision_number', value: 'XAML00000123456', issuer: 'HMRC', renewalDue: '2027-04-30' })
  await ident({ kind: 'professional_membership', value: '1234567', issuer: 'ACCA', context: 'Alder & Birch LLP' })
  await ident({ kind: 'practising_certificate', value: 'PC/4421', issuer: 'ACCA', context: 'Pat Partner', renewalDue: '2026-12-31' })
  await ident({ kind: 'ico_registration', value: 'ZA123456', renewalDue: '2026-11-20' })
  await ident({ kind: 'pii_policy', value: 'PI-2026-0042', issuer: 'Hiscox', renewalDue: '2026-10-01' })
  await ident({ kind: 'firm_accounts_office_reference', value: '475PA00123456' })

  // ── Client references, authorisations, permission and logins ─────────────
  await invoke('references.saveIdentifier', { values: { clientId: alder, kind: 'eori_gb', value: 'GB123456782000' } })
  await invoke('references.saveIdentifier', { values: { clientId: alder, kind: 'cis_contractor_reference', value: '123/AB45678' } })
  await invoke('references.saveIdentifier', { values: { clientId: alder, kind: 'pension_employer_reference', value: 'EMP-884412', issuer: 'NEST' } })
  await invoke('references.saveIdentifier', { values: { clientId: alder, kind: 'penalty_payment_reference', value: 'X1234567890123', context: 'Late VAT return, Q2 2026', issuedOn: '2026-08-14' } })
  await invoke('references.saveIdentifier', { values: { clientId: alder, kind: 'duty_deferment_account', value: '12345' } })
  await invoke('references.saveAuthorisation', { values: { clientId: alder, service: 'corporation_tax', method: 'online_code', status: 'active', requestedOn: '2024-03-01', authorisedOn: '2024-03-20' } })
  await invoke('references.saveAuthorisation', { values: { clientId: alder, service: 'vat', method: 'asa_request', status: 'active', authorisedOn: '2024-04-02' } })
  await invoke('references.saveAuthorisation', { values: { clientId: alder, service: 'paye', method: 'online_code', status: 'code_posted', requestedOn: '2026-09-01', codePostedOn: '2026-09-05' } })
  await invoke('references.saveAuthorisation', { values: { clientId: alder, service: 'cis', method: 'form_64_8', status: 'requested', requestedOn: '2026-10-20' } })
  await invoke('references.saveAuthorisation', { values: { clientId: ann, service: 'self_assessment', method: 'asa_request', status: 'requested', requestedOn: '2026-10-22' } })
  await invoke('references.saveAuthorisation', { values: { clientId: cedar, service: 'vat', method: 'asa_request', status: 'code_posted', codePostedOn: '2026-08-30' } })
  await invoke('vault.setGovernmentSignIn', { allowed: true })
  await invoke('vault.recordConsent', { clientId: alder, givenOn: '2026-10-20', method: 'signed_agreement', evidence: 'Permissions folder, 2026', scope: 'HMRC Government Gateway' })
  await invoke('vault.unlock', { passphrase: PASSPHRASE })
  await invoke('vault.saveLogin', { values: { owner: 'client', clientId: alder, platform: 'HMRC Government Gateway', loginId: '998877665544', url: 'https://www.tax.service.gov.uk/', secrets: [{ field: 'password', value: 'made-up-gateway-password' }, { field: 'recovery_word', value: 'harbour' }] } })
  await invoke('vault.saveLogin', { values: { owner: 'client', clientId: alder, platform: 'NEST employer portal', loginId: 'alder-admin', url: 'https://www.nestpensions.org.uk/', secrets: [{ field: 'password', value: 'made-up-nest-password' }] } })
  await invoke('vault.saveLogin', { values: { owner: 'client', clientId: alder, platform: 'Xero', secrets: [{ field: 'password', value: 'made-up-xero-password' }], notes: 'Shared with the bookkeeper.' } })
  await invoke('vault.saveLogin', { values: { owner: 'practice', platform: 'Agent services account', loginId: 'agents@alderbirch.example', secrets: [{ field: 'password', value: 'made-up-asa-password' }] } })
  await invoke('vault.saveLogin', { values: { owner: 'practice', platform: 'Companies House WebFiling', loginId: 'filing@alderbirch.example' } })

  // ── Practice details ─────────────────────────────────────────────────────
  await page.reload()
  await page.getByTestId('title-bar').waitFor()
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/practice')
    await shot(`${m}-practice`)
    await page.locator('main').evaluate((el) => {
      const s = el.querySelector('.overflow-y-auto')
      if (s) s.scrollTo(0, s.scrollHeight)
    })
    await page.waitForTimeout(300)
    await shot(`${m}-practice-end`)
  }
  await page.getByRole('row', { name: /Open the ICO registration number/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-practice-identifier')
  await page.keyboard.press('Escape')

  // ── The client file's References tab ─────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go(`#/clientFile?clientId=${alder}&tab=references`)
    await shot(`${m}-client-references`)
    await page.locator('main').evaluate((el) => {
      const s = el.querySelector('.overflow-y-auto')
      if (s) s.scrollTo(0, s.scrollHeight)
    })
    await page.waitForTimeout(300)
    await shot(`${m}-client-references-end`)
  }
  await page.getByRole('row', { name: /Open the PAYE for employers authorisation/ }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-client-authorisation')
  await page.keyboard.press('Escape')
  await page.getByTestId('login-add').click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-client-login')
  await page.keyboard.press('Escape')
  // Locked: the unlock box and the hidden secrets (another screen first, so the tab reads afresh).
  await invoke('vault.lock', undefined)
  await mode('day')
  await go('#/practice')
  await go(`#/clientFile?clientId=${alder}&tab=references`)
  await page.locator('main').evaluate((el) => {
    const s = el.querySelector('.overflow-y-auto')
    if (s) s.scrollTo(0, s.scrollHeight)
  })
  await page.waitForTimeout(300)
  await shot('day-client-references-locked')
  await go(`#/clientFile?clientId=${cedar}&tab=references`)
  await shot('day-client-references-sparse')

  // ── Settings → Vault ─────────────────────────────────────────────────────
  for (const m of ['day', 'night']) {
    await mode(m)
    await go('#/settings?section=vault')
    await page.locator('[data-section="vault"]').click()
    await page.locator('main h2', { hasText: 'Vault' }).first().waitFor()
    await settled()
    await page.waitForTimeout(300)
    await shot(`${m}-settings-vault`)
  }
  await page.getByTestId('vault-change').click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
  await shot('night-settings-vault-change')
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
  console.error(`references screenshots: ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`references screenshots: done, in ${shots}`)
