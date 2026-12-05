/**
 * Logs and crash reports hold no secret (P4.9; GAP-TRD-18, 04_TRD.md §9.14).
 *
 * A practice's data folder on disk, as start-up leaves it: its app log written
 * by the real file logger (logs/app.log), start-up's by the real step runner
 * (logs/startup.log), and crash reports by the real watcher of the main
 * process (crash-reports/). Through the real registry, people sign in (a wrong
 * password, a temporary one, an invitation, the second factor), sealed values
 * are revealed, the vault is set up, its sheet printed, unlocked and a login
 * shown, a backup is made and the recovery sheet printed, the database is
 * opened at start-up with the recovery sheet, a licence key is entered, HMRC's
 * secrets and tokens are used and the Companies House API key is tested. Each
 * also fails: a damaged password hash, a damaged sealed secret, a printer that
 * stops, a backup folder that can't be written, a start-up that can't open
 * the database, HMRC and Companies House refusing or unreachable. Every error
 * the app logs is then written as a crash report too, as it would be had
 * nothing caught it. No made-up secret, in any shape it is typed, stored or
 * printed in, reaches either folder, and nothing shaped like an NI number does.
 */
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recoveryGroups } from '@shared/domain/recovery'
import type { Role } from '@shared/domain/roles'
import { createConsoleLogger, createFileLogger, setAppLogger, type Logger } from '@main/app/logger'
import { clearAllReauth } from '@main/auth/reauth'
import { base32Decode, totpCode } from '@main/auth/totp'
import { applyPendingRestore } from '@main/backup/startup'
import { unlockWithSheet } from '@main/backup/unlock'
import { useKeyProtector, writeDatabaseKey } from '@main/db/key-file'
import { HmrcRateLimiter, setHmrcLimiter } from '@main/integrations/hmrc/http/limiter'
import type { HmrcRequest } from '@main/integrations/hmrc/oauth/authorize'
import { companiesHouseWatch } from '@main/integrations/companies-house'
import { saveSettings as saveHmrcSettings } from '@main/integrations/hmrc/settings'
import { configureHmrcHandlers, forgetHmrcAccessTokens } from '@main/ipc/hmrc'
import { configureCompaniesHouseWatch } from '@main/ipc/integrations'
import { isReadOnly } from '@main/licence/gate'
import { setLicenceService } from '@main/licence/runtime'
import { setVaultKdf } from '@main/references/vault'
import { openPracticeDatabase } from '@main/startup/database'
import { StartupRunner } from '@main/startup/steps'
import { crashFolderFor, watchMainProcess } from '@main/system/crash-reports'
import { issueHmrcSecret } from '../../tools/licence-generator/issue'
import { TEST_PASSWORD, TEST_PASSWORD_HASH, actorFor } from '../helpers/db'
import { createTestIpc, type TestIpc } from '../helpers/ipc'
import { cleanUp, fakePlatform, practice, track, type FakePlatform, type Practice } from './backup/helpers'
import { alphaRoutes, fakeCompaniesHouse, json } from './integrations/helpers'
import { clock, makeService, vendor, type Clock } from './licence/helpers'

/** The practice's database key and another practice's, made up. */
const DATABASE_KEY = '627f19e54cd00ef41961b343e3614774fd79673aaa7556ddb389087a12c799e7'
const ANOTHER_KEY = 'e0f8c0625c36a0f62b127e16cde17ef2e72fdb6b86977d4942548eeda61e95c9'
/** The key as its recovery sheet prints it and as it is typed back in. */
const sheetOf = (key: string): string => recoveryGroups(key).join(' ')

const WRONG_PASSWORD = 'violet otter quartz 19'
const NEW_PASSWORD = 'amber kestrel lantern 62'
const TEMPORARY_PASSWORD = 'temporary saffron 4417'
const STAFF_PASSWORD = 'staff chose cobalt 3308'
const INVITE_PASSWORD = 'newcomer heron 7720'
const NINO_TYPED = 'ab 12 34 56 c'
const NINO = 'AB123456C'
const AUTH_CODE = 'K7Q2X9'
const PASSPHRASE = 'juniper falcon over the weir'
const WRONG_PASSPHRASE = 'juniper falcon under the weir'
const NEW_PASSPHRASE = 'a second passphrase, longer still'
const VAULT_SECRET = 'gateway-made-up-pw-5521'
const CH_API_KEY = 'made-up-ch-rest-key-71c3e9a0'
const HMRC_CREDENTIALS = {
  sandboxClientId: 'madeUpSandboxClient07',
  sandboxClientSecret: 'made-up-sandbox-secret-4be1d07c99',
  productionClientId: 'madeUpProductionClient07',
  productionClientSecret: 'made-up-production-secret-08f3a6e2'
}
const HMRC_TOKENS = { access: 'made-up-hmrc-access-token-5d2c', refresh: 'made-up-hmrc-refresh-token-91fe', application: 'made-up-hmrc-app-token-37aa' }
const BLOCK_SECRET = 'made-up-hmrc-block-secret-c40b72e8d1'

/** The NI number's shape, spaced or not: none may reach a log or a report, whoever's it is. */
const NI_SHAPE = /\b[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/i

/** A secret in the shapes it could take on the way to a file: as typed, bare, either case, escaped, encoded. */
function shapes(secret: string): string[] {
  const bare = secret.replace(/[\s-]/g, '')
  const derived = [bare, bare.toLowerCase(), bare.toUpperCase(), encodeURIComponent(secret), Buffer.from(secret).toString('base64').replace(/=+$/, ''), Buffer.from(`${secret}:`).toString('base64').slice(0, -4)]
  return [...new Set([secret, JSON.stringify(secret).slice(1, -1), ...derived.filter((s) => s.length >= 8)])]
}

/** The secret as a sheet draws it: the page from where it starts to where it ends. */
function drawn(page: string | undefined, from: string, to: string): string {
  const text = page ?? ''
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + from.length)
  if (start < 0 || end < 0) throw new Error(`The sheet drew nothing between ${from} and ${to}.`)
  return text.slice(start, end)
}

/** Every file under a folder, with its text. */
function filesUnder(folder: string): Array<{ file: string; text: string }> {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map((rel) => join(folder, rel))
    .filter((file) => statSync(file).isFile())
    .map((file) => ({ file, text: readFileSync(file, 'utf8') }))
}

/** A logger that writes through to `inner` and keeps every detail it is given with a warning or an error. */
function keeping(inner: Logger, raised: unknown[]): Logger {
  return {
    info: (m, d) => inner.info(m, d),
    warn: (m, d) => {
      if (d !== undefined) raised.push(d)
      inner.warn(m, d)
    },
    error: (m, d) => {
      if (d !== undefined) raised.push(d)
      inner.error(m, d)
    },
    child: (s) => keeping(inner.child(s), raised)
  }
}

interface Kit {
  p: Practice
  platform: FakePlatform
  clock: Clock
  log: Logger
  /** Every secret made or typed so far in the test. */
  secrets: string[]
  /** A window on the practice; open them all before anyone signs in (each clears the windows' sessions). */
  window(): TestIpc
  signIn(ipc: TestIpc, role: Role, password?: string): Promise<void>
  /** An error the app raised that a stand-in caught (the unlock window's), to be written as a crash report too. */
  raised(err: unknown): void
  /** Every error the app has logged, written as a crash report, as had nothing caught it. */
  crash(): void
  logs(): string
  reports(): Array<{ file: string; text: string }>
}

let k: Kit

function loggedPractice(): Kit {
  const p = practice(DATABASE_KEY)
  const platform = fakePlatform()
  const c = clock('2026-10-20')
  const file = createFileLogger(p.paths.appLog, { echo: false })
  const raised: unknown[] = []
  const log = keeping(file, raised)
  setAppLogger(log)
  const crashes = crashFolderFor(p.paths)
  const mainProcess = new EventEmitter()
  watchMainProcess(mainProcess as unknown as NodeJS.Process, file.child('crash'), () => crashes)
  let first = true
  const kit: Kit = {
    p,
    platform,
    clock: c,
    log,
    secrets: [DATABASE_KEY, sheetOf(DATABASE_KEY), TEST_PASSWORD],
    window() {
      const ipc = createTestIpc(p.db, { now: c, register: first })
      first = false
      ipc.deps.log = log
      return ipc
    },
    async signIn(ipc, role, password = TEST_PASSWORD) {
      await ipc.ok('auth.signIn', { username: actorFor(role).username, password })
    },
    raised: (err) => void raised.push(err),
    crash() {
      for (const detail of raised.splice(0)) {
        mainProcess.emit('uncaughtExceptionMonitor', detail instanceof Error ? detail : new Error(String(detail)))
        mainProcess.emit('unhandledRejection', detail)
      }
    },
    logs: () => filesUnder(p.paths.logs).map((f) => f.text).join('\n'),
    reports: () => filesUnder(crashes)
  }
  return kit
}

/** No secret of the test's, in any of its shapes, and no NI number in logs/ or crash-reports/. */
function expectNoSecret(): void {
  k.crash()
  const files = [...filesUnder(k.p.paths.logs), ...k.reports()]
  expect(files.length).toBeGreaterThan(0)
  for (const { file, text } of files) {
    for (const secret of k.secrets) for (const shape of shapes(secret)) expect(text.includes(shape), `${file} holds “${shape}”`).toBe(false)
    expect(text, file).not.toMatch(NI_SHAPE)
  }
}

beforeEach(() => {
  setVaultKdf({ N: 2 ** 12, r: 8, p: 1 })
  k = loggedPractice()
})

afterEach(() => {
  setAppLogger(createConsoleLogger())
  configureHmrcHandlers({})
  configureCompaniesHouseWatch({})
  setHmrcLimiter(null)
  setLicenceService(null)
  useKeyProtector(null)
  clearAllReauth()
  cleanUp()
})

describe('logs and crash reports hold no secret', () => {
  it('through sign-in, password changes, an invitation and the second factor, and a sign-in that fails inside', async () => {
    const partner = k.window()
    const staff = k.window()
    const newcomer = k.window()
    const manager = k.window()
    k.secrets.push(WRONG_PASSWORD, NEW_PASSWORD, TEMPORARY_PASSWORD, STAFF_PASSWORD, INVITE_PASSWORD)

    expect(await partner.call('auth.signIn', { username: 'pat.partner', password: WRONG_PASSWORD })).toMatchObject({ ok: false })
    await k.signIn(partner, 'partner')
    await partner.ok('account.changePassword', { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD })
    await partner.ok('auth.reauth', { password: NEW_PASSWORD })
    await partner.ok('people.resetPassword', { id: actorFor('staff').id, temporaryPassword: TEMPORARY_PASSWORD })
    expect(await staff.ok('auth.signIn', { username: 'sam.staff', password: TEMPORARY_PASSWORD })).toMatchObject({ passwordChange: expect.anything() })
    await staff.ok('auth.completePasswordChange', { username: 'sam.staff', currentPassword: TEMPORARY_PASSWORD, newPassword: STAFF_PASSWORD })

    const { code } = await partner.ok('people.invite', { name: 'Jo Newcomer', role: 'staff', expiresInDays: 7 })
    k.secrets.push(code)
    expect(await newcomer.call('auth.checkInvite', { code: 'ZZZZ-ZZZZ-ZZZZ' })).toMatchObject({ ok: false })
    await newcomer.ok('auth.acceptInvite', { code, name: 'Jo Newcomer', username: 'jo.newcomer', password: INVITE_PASSWORD })

    const setup = await staff.ok('account.beginSecondFactor', undefined)
    k.secrets.push(setup.secret, setup.otpauthUri)
    const secret = base32Decode(setup.secret)
    const right = totpCode(secret, k.clock.now)
    expect(await staff.call('account.confirmSecondFactor', { code: String((Number(right) + 1) % 1_000_000).padStart(6, '0') })).toMatchObject({ ok: false })
    await staff.ok('account.confirmSecondFactor', { code: right })

    // A damaged stored hash (a cost scrypt refuses) fails the sign-in inside the handler, with the password in hand.
    const damaged = TEST_PASSWORD_HASH.split('$')
    damaged[1] = '3'
    k.p.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(damaged.join('$'), actorFor('manager').id)
    expect(await manager.call('auth.signIn', { username: 'morgan.manager', password: TEST_PASSWORD })).toMatchObject({ ok: false, error: { code: 'internal' } })
    expect(k.logs()).toMatch(/ERROR auth\.signIn failed RangeError: Invalid scrypt params/)

    expectNoSecret()
    expect(k.reports().length).toBeGreaterThan(0)
  })

  it('through revealing sealed values, the vault and its passphrase sheet, a damaged secret and a printer that stops', async () => {
    const partner = k.window()
    const manager = k.window()
    k.secrets.push(NINO, NINO_TYPED, AUTH_CODE, PASSPHRASE, WRONG_PASSPHRASE, NEW_PASSPHRASE, VAULT_SECRET)
    await k.signIn(partner, 'partner')
    await k.signIn(manager, 'manager')

    // A client's NI number and Companies House code, sealed, then looked at.
    const { id } = await partner.ok('clients.quickAdd', { name: 'Jo Pine', type: 'individual', assignedToId: actorFor('manager').id })
    await partner.ok('clients.update', { id, values: { nino: NINO_TYPED, chAuthCode: AUTH_CODE } })
    await manager.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await manager.ok('clients.reveal', { kind: 'client', id, field: 'nino' })).toMatchObject({ value: NINO })
    expect(await manager.ok('clients.reveal', { kind: 'client', id, field: 'chAuthCode' })).toMatchObject({ value: AUTH_CODE })

    // The vault: set up, its sheet printed, locked, a wrong passphrase, unlocked, a login stored and shown, the passphrase changed.
    await partner.ok('vault.setUp', { passphrase: PASSPHRASE, confirm: PASSPHRASE })
    await partner.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await partner.ok('vault.printSheet', undefined)).toMatchObject({ done: true })
    k.secrets.push(drawn(k.platform.printedPages.at(-1), '<div class="box">', '</div>'))
    await partner.ok('vault.lock', undefined)
    expect(await manager.call('vault.unlock', { passphrase: WRONG_PASSPHRASE })).toMatchObject({ ok: false })
    await manager.ok('vault.unlock', { passphrase: PASSPHRASE })
    const login = await manager.ok('vault.saveLogin', { values: { owner: 'practice', platform: 'Dext', loginId: 'firm', secrets: [{ field: 'password', value: VAULT_SECRET }] } })
    const secretId = login.secrets[0].id
    expect(await manager.ok('vault.reveal', { secretId })).toMatchObject({ value: VAULT_SECRET })
    await partner.ok('vault.changePassphrase', { current: PASSPHRASE, passphrase: NEW_PASSPHRASE, confirm: NEW_PASSPHRASE })

    // Failing: a sealed secret changed outside the app, and a printer that stops while the passphrase is on its way to paper.
    k.p.db.prepare("UPDATE credential_secrets SET secret_enc = 'vault1:' || substr(secret_enc, 8, 20) || 'AAAA' || substr(secret_enc, 32) WHERE id = ?").run(secretId)
    expect(await manager.call('vault.reveal', { secretId })).toMatchObject({ ok: false, error: { message: expect.stringContaining('changed or damaged') } })
    k.platform.printHtml = async () => {
      throw new Error('Object has been destroyed')
    }
    expect(await partner.call('vault.printSheet', { passphrase: NEW_PASSPHRASE })).toMatchObject({ ok: false, error: { code: 'internal' } })
    expect(k.logs()).toMatch(/ERROR vault\.printSheet failed Error: Object has been destroyed/)

    expectNoSecret()
  })

  it('through a backup, the recovery sheet, and start-up opening the database with the sheet, and each failing', async () => {
    const partner = k.window()
    const { paths } = k.p
    k.secrets.push(ANOTHER_KEY, sheetOf(ANOTHER_KEY))
    await k.signIn(partner, 'partner')
    await partner.ok('auth.reauth', { password: TEST_PASSWORD })

    await partner.ok('backup.create', undefined)
    expect(await partner.ok('recovery.print', undefined)).toMatchObject({ done: true })
    k.secrets.push(drawn(k.platform.printedPages.at(-1), '<div class="key">', '<div class="fp">'))
    expect(k.secrets.at(-1)).toContain(recoveryGroups(DATABASE_KEY)[0].slice(0, 4))

    // Failing: the printer stops, and the backup folder is a file.
    k.platform.printHtml = async () => {
      throw new Error('Object has been destroyed')
    }
    expect(await partner.call('recovery.print', undefined)).toMatchObject({ ok: false })
    rmSync(paths.backups, { recursive: true, force: true })
    writeFileSync(paths.backups, 'not a folder')
    expect(await partner.call('backup.create', undefined)).toMatchObject({ ok: false })
    expect(k.logs()).toMatch(/ERROR recovery\.print failed Error: Object has been destroyed/)
    expect(k.logs()).toMatch(/WARN \[backup\.create\] The backup folder isn’t available .* ENOTDIR/)

    // Start-up with the wrong key in the key file: the recovery sheet is offered; another practice's sheet is refused, this one's opens it.
    k.p.close()
    const runner = new StartupRunner(10, () => undefined)
    runner.attachLog(paths.startupLog)
    const files = { database: paths.database, keyFile: paths.keyFile }
    const start = (recover: (problem: 'missing_key' | 'unreadable_key' | 'wrong_key') => string | null) =>
      runner.run(3, 'database', () =>
        openPracticeDatabase(paths, {
          applyPendingRestore,
          recoverDatabaseKey: async (ctx) => recover(ctx.problem),
          window: { preloadPath: '/p.js', rendererFile: '/index.html', devServerUrl: null },
          log: k.log,
          now: () => k.clock.now,
          line: (message) => runner.line(message)
        })
      )
    const wrongKeyFile = (): void => {
      rmSync(paths.keyFile, { force: true })
      writeDatabaseKey(paths.keyFile, ANOTHER_KEY)
    }
    wrongKeyFile()
    const opened = await start((problem) => {
      try {
        unlockWithSheet(files, sheetOf(ANOTHER_KEY), problem, k.clock.now)
      } catch (err) {
        k.raised(err)
      }
      return unlockWithSheet(files, sheetOf(DATABASE_KEY), problem, k.clock.now).key
    })
    expect(opened.keySource).toBe('recovery_sheet')
    track(opened.db).close()

    // Failing: the wrong key again, and nobody has the sheet, so start-up stops.
    wrongKeyFile()
    await start(() => null).catch((err: unknown) => k.raised(err))
    const startup = readFileSync(paths.startupLog, 'utf8')
    expect(startup).toContain('database key problem (wrong_key): offering the recovery sheet')
    expect(startup).toContain('database key supplied from the recovery sheet')
    expect(startup).toMatch(/step 3\/10 database: FAILED/)

    expectNoSecret()
    expect(k.reports().map((r) => JSON.parse(r.text).summary)).toEqual(expect.arrayContaining([expect.stringMatching(/^UnlockRefused: This key \(fingerprint/), expect.stringMatching(/^StartupFailure: /)]))
  })

  it('through a licence key, HMRC’s secrets and tokens and the Companies House API key, and each refused or unreachable', async () => {
    const v = vendor()
    const licenceKey = v.key({ serial: 7301, issuedOn: '2026-10-20' })
    const mistyped = `${licenceKey.slice(0, -6)}ZZZZZZ`
    const block = issueHmrcSecret({ privateKey: v.privateKey, licenceKey, generation: 1, issuedOn: '2026-10-20', secret: BLOCK_SECRET })
    k.secrets.push(licenceKey, mistyped, HMRC_CREDENTIALS.sandboxClientSecret, HMRC_CREDENTIALS.productionClientSecret, ...Object.values(HMRC_TOKENS), BLOCK_SECRET, block, CH_API_KEY)

    // As start-up leaves them: the licence service, HMRC's sign-in and transport, and Companies House, each a stand-in.
    setLicenceService(makeService({ db: k.p.db, trusted: { 0: v.publicKey }, clock: k.clock, log: k.log.child('licence') }).service)
    saveHmrcSettings(k.p.db, actorFor('partner'), HMRC_CREDENTIALS, k.clock.now, { development: true })
    const reply = (status: number, body: string, type = 'application/json') => ({ status, headers: new Headers({ 'Content-Type': type }), text: async () => body })
    const answering: HmrcRequest = async (url, init) => {
      const path = new URL(url).pathname
      if (path === '/oauth/token') {
        const grant = new URLSearchParams(init.body ?? '').get('grant_type')
        if (grant === 'client_credentials') return reply(200, JSON.stringify({ access_token: HMRC_TOKENS.application, token_type: 'bearer', expires_in: 14_400 }))
        return reply(200, JSON.stringify({ access_token: HMRC_TOKENS.access, refresh_token: HMRC_TOKENS.refresh, token_type: 'bearer', expires_in: 14_400, scope: 'read:vat write:vat hello' }))
      }
      return path.startsWith('/hello/') ? reply(200, JSON.stringify({ message: 'Hello' })) : reply(404, JSON.stringify({ code: 'MATCHING_RESOURCE_NOT_FOUND' }))
    }
    let hmrc = answering
    configureHmrcHandlers({
      request: (url, init) => hmrc(url, init),
      sleep: async () => undefined,
      development: false,
      licenceKey: () => licenceKey,
      trustedKeys: { 0: v.publicKey },
      openBrowser: async () => undefined,
      documentsRoot: null,
      signIn: async () => ({ accessToken: HMRC_TOKENS.access, refreshToken: HMRC_TOKENS.refresh, expiresAt: new Date(k.clock.now.getTime() + 4 * 3_600_000), scopes: ['read:vat', 'write:vat', 'hello'] }),
      headerSet: async (i) => ({ method: i.method, environment: i.environment, headers: { 'Gov-Client-Connection-Method': i.method }, omissions: [], blocked: false, blockedBy: [] })
    })
    let limiterMs = 0
    setHmrcLimiter(new HmrcRateLimiter({ now: () => limiterMs, setTimer: (fn, ms) => ((limiterMs += ms), queueMicrotask(fn), null), clearTimer: () => undefined }))
    const ch = fakeCompaniesHouse(alphaRoutes())
    configureCompaniesHouseWatch({ http: { http: ch.http }, paceMs: 0, backOffMs: 0 })
    const partner = k.window()
    partner.deps.isReadOnly = isReadOnly
    await k.signIn(partner, 'partner')
    await partner.ok('auth.reauth', { password: TEST_PASSWORD })

    // The licence key: a mistyped one refused, the right one entered.
    expect(await partner.call('licence.check', { key: mistyped })).toMatchObject({ ok: false, error: { field: 'key' } })
    await partner.ok('licence.activate', { key: licenceKey })

    // HMRC: connected with the practice's secret, tested, and the licence's block entered.
    await partner.ok('hmrcConnection.connect', { arn: 'XARN1234567' })
    expect((await partner.ok('hmrcConnection.testConnection', undefined)).checks.map((c) => c.result)).toEqual(['passed', 'passed', 'passed'])
    await partner.ok('hmrcConnection.enterLicenceSecret', { block })
    // Failing: the tokens forgotten and HMRC's sign-in answering with a server error, then HMRC unreachable.
    forgetHmrcAccessTokens(k.p.db)
    hmrc = async () => reply(500, '<html><body>Internal Server Error</body></html>', 'text/html')
    const failures = async (): Promise<string[]> => (await partner.ok('hmrcConnection.testConnection', undefined)).checks.map((c) => `${c.result} ${c.errorCode}`)
    expect(await failures()).toEqual(['failed HTTP_500', 'failed null', 'failed null'])
    hmrc = async () => {
      throw new TypeError('fetch failed')
    }
    expect(await failures()).toEqual(['failed NETWORK_ERROR', 'failed null', 'failed null'])

    // Companies House: the key saved and tested, then refused, then Companies House unreachable.
    await partner.ok('companiesHouse.saveSettings', { apiKey: CH_API_KEY })
    expect(await partner.ok('companiesHouse.testKey', {})).toMatchObject({ ok: true })
    expect(ch.keys.at(-1)).toBe(CH_API_KEY)
    ch.routes['/search/companies'] = json({}, 401)
    expect(await partner.ok('companiesHouse.testKey', { apiKey: CH_API_KEY })).toMatchObject({ ok: false })
    const unreachable = (): never => {
      throw new TypeError('fetch failed')
    }
    ch.routes['/search/companies'] = unreachable
    ch.routes['/company/01234567'] = unreachable
    expect(await partner.ok('companiesHouse.testKey', { apiKey: CH_API_KEY })).toMatchObject({ ok: false, message: expect.stringMatching(/couldn’t be reached/) })
    expect(await partner.call('companiesHouse.company', { companyNumber: '01234567' })).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    // The daily check, in the background with the saved key, while Companies House can't be reached.
    const { id } = await partner.ok('clients.quickAdd', { name: 'Alpha Trading Ltd', type: 'company', assignedToId: null })
    await partner.ok('clients.update', { id, values: { companyNumber: '01234567' } })
    expect(await partner.ok('companiesHouse.checkNow', undefined)).toMatchObject({ started: true })
    await companiesHouseWatch().settled()
    expect(k.logs()).toMatch(/INFO \[companies-house\] Companies House: checked/)

    expectNoSecret()
  })
})
