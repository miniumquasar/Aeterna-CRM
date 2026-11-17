/**
 * The `hmrcConnection.*`, `hmrcApiLog.*`, `hmrcSandbox.*` and `hmrcAgent.*`
 * channels through the real registry (P8.14a, P8.16c, P8.18b, P8.27a; 07
 * §26.5, §30.7, OD-36, OD-37): who may use each one, the sandbox tools refused in a packaged
 * build and against production,
 * the password asked for again before a partner connects, disconnects or
 * changes the settings, a production connect refused on the trial, and what
 * stays open while the practice is read-only (Disconnect and the API log's
 * export; every other HMRC write is refused). For the agent authorisation
 * channels: staff on their own clients only, de-authorise a partner's with
 * the password entered again, every write refused while read-only, and no
 * result carrying a token, the secret, a VRN, a NINO or a fingerprint.
 * For the HMRC block channel (hmrcConnection.enterLicenceSecret, P8.1g):
 * a partner's, with the password entered again before the block is read;
 * a new block replaces the secret and the same one leaves it; a stale
 * block, another licence's and a forged one are refused on `block`, as is
 * any block on the trial before a licence key is entered; and no reply,
 * audit entry or log line holds the secret or the block.
 * For the VAT and payment channels (`hmrcVat.*`, `hmrcPay.*`, P8.42a; 07
 * §30.7): staff see, prepare, check the VAT number and pay for their own
 * clients only; filing is a manager's or a partner's with the password
 * entered again; sending while an earlier attempt's outcome isn't known is a
 * partner's, with the password, never a manager's; inputs that aren't the
 * channel's shape are refused on their field before anything is sent; every
 * write is refused while read-only; and no result carries a token, the
 * secret, a period key or HMRC's payment page address.
 * HMRC’s deadline fact source (P8.59a) is registered with the handlers: a
 * confirmed client is fed in a development build, never from the sandbox in
 * a packaged one, and a second client given the same VAT number raises
 * `vat_number_shared`.
 * For the client file's `hmrcSync.*` channels (P8.62b; 07 §27.1, §27.3,
 * §30.7, OD-36, OD-49): staff look and apply on their own clients only, and
 * are refused the identity confirmation and the shared-VRN choice; inputs
 * are refused on their field; every write is refused while read-only; and
 * applying a preview writes and audits only the previewed change.
 * For the sync's own `hmrcSync.*` channels (P8.63c; 07 §30.7, §33, OD-36,
 * OD-37, OD-42): Settings → HMRC's views are a manager's or a partner's;
 * syncing every client is refused to staff and refreshing one client to staff
 * on another person's; marking a difference explained, the sign-off, the
 * feed setting, the pilot list and the held changes are a partner's with the
 * password entered again, refused to a manager; inputs are refused on their
 * field; every write is refused while read-only; and a refresh returns the
 * client's diff and refuses a second one within 5 minutes.
 * For the client file's `hmrcItsa.client` (P8.82a; 07 §30.7, §33): staff on
 * their own clients only, managers and partners on all, from the record with
 * nothing sent to HMRC, still answering while read-only; inputs refused on
 * the client; the main agent's parts (the in-year estimate, the account, the
 * payments and the penalties) absent for a supporting agent or one HMRC
 * hasn't confirmed, even when the record holds them; and no NINO, token,
 * secret or fingerprint in a result.
 * Forgetting the access tokens as the database closes (P9.26a; 07 §53.6,
 * step 6): the next *Test connection* asks HMRC for one user token and one
 * application token again, spending the refresh token stored last; a refresh
 * in flight is shared by the next call, never run twice; and another
 * database's tokens are kept.
 * HMRC's sign-in and transport, the sync's look, the system browser and the
 * save dialog are fakes: nothing reaches HMRC.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { REAUTH_MINUTES, REAUTH_REQUIRED_FIELD } from '@shared/contracts/auth'
import { hmrcChannels, type HmrcDeauthoriseInput } from '@shared/contracts/hmrc'
import type { Role } from '@shared/domain/roles'
import { CHANNELS, type Channel } from '@shared/ipc/contract'
import { clearAllReauth } from '@main/auth/reauth'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { saveConnection, getConnection, readRefreshState } from '@main/integrations/hmrc/connections'
import { VAT_AGENT_DECLARATION, VAT_AGENT_DECLARATION_VERSION } from '@main/integrations/hmrc/vat-return'
import { writeApiLog } from '@main/integrations/hmrc/api-log'
import { HMRC_ACTOR, confirmHmrcIdentity, sharedIssueKey, vatFingerprint } from '@main/integrations/hmrc'
import { setSetting } from '@main/db/settings'
import { heldIssueKey, regenerateDeadlines } from '@main/records/compliance'
import { HmrcRateLimiter, setHmrcLimiter } from '@main/integrations/hmrc/http/limiter'
import type { HmrcRequest } from '@main/integrations/hmrc/oauth/authorize'
import { closeRun, noTotals, openRun, writeClientResult, type DiffEntry } from '@main/integrations/hmrc/sync/ledger'
import { REFRESH_EVERY_MS, type ScheduleDeps } from '@main/integrations/hmrc/sync/schedule'
import type { LookInput } from '@main/integrations/hmrc/sync/service'
import { NOTE_MAX } from '@main/integrations/hmrc/sync/shadow'
import { raiseIssue } from '@main/access/issues'
import { clientSecret, currentEnvironment, saveSettings } from '@main/integrations/hmrc/settings'
import { bindSession } from '@main/ipc/context'
import { startJobs, stopJobs } from '@main/jobs'
import { configureHmrcHandlers, forgetHmrcAccessTokens, hmrcSyncSchedule, ITSA_IN_YEAR_DISCLAIMER, PRODUCTION_NEEDS_LICENCE, SANDBOX_TOOLS_SANDBOX_ONLY, sandboxVatScenario } from '@main/ipc/hmrc'
import { SEALED } from '@main/records/clients'
import { encryptField } from '@main/security/field-crypto'
import { isReadOnly } from '@main/licence/gate'
import { setLicenceService } from '@main/licence/runtime'
import { cleanUp, fakePlatform, scratch } from '../../backup/helpers'
import { actorFor, addClient, createTestDb, TEST_PASSWORD } from '../../../helpers/db'
import { createTestIpc, type TestIpc } from '../../../helpers/ipc'
import { clock, makeService, vendor, type Clock, type Vendor } from '../../licence/helpers'
import { issueHmrcSecret } from '../../../../tools/licence-generator/issue'
import { feedBasis as savedFeedBasis, ninoFingerprint } from '@main/integrations/hmrc/sync/facts'
import { currentEnvironment as savedFeedEnvironment } from '@main/integrations/hmrc/settings'

const ARN = 'XARN1234567'
const SCOPES = ['read:vat', 'write:vat', 'hello']

/** Made-up credentials for both environments, in HMRC's shapes. */
const CREDENTIALS = {
  sandboxClientId: 'madeUpSandboxClient01',
  sandboxClientSecret: 'made-up-sandbox-secret-0123456789',
  productionClientId: 'madeUpProductionClient01',
  productionClientSecret: 'made-up-production-secret-9876543210'
}

/** A stand-in for HMRC that refuses every call (HMRC's 403 shape), so the checks fail at once, without retries, and nothing is sent anywhere. */
const FORBIDDEN_BODY = JSON.stringify({ code: 'FORBIDDEN', message: 'Request not authorised' })
const refuseAll: HmrcRequest = async () => ({ status: 403, headers: new Headers({ 'Content-Type': 'application/json' }), text: async () => FORBIDDEN_BODY })

/** What the stand-in answers (a test may swap it for HMRC's sandbox answers), and every URL it was sent. */
let hmrc: HmrcRequest = refuseAll
let sentTo: string[] = []
/** The pages Pay now asked the system browser to open. */
let opened: string[] = []
const request: HmrcRequest = async (url, init) => {
  sentTo.push(url)
  return hmrc(url, init)
}

interface Kit {
  ipc: TestIpc
  db: Db
  clock: Clock
  v: Vendor
  signIns: number
  signIn(role: Role): void
  reauth(): Promise<void>
  /** A connection held in the environment, as a sign-in would leave it. */
  connected(environment?: 'sandbox' | 'production'): number
  /** The practice's licence key, made up: the one the handlers are given unless the practice says otherwise. */
  licenceKey: string
  /** An HMRC block for a licence key (the practice's by default), signed with the vendor's key unless another is given. */
  block(generation: number, o?: { secret?: string; licenceKey?: string; signer?: Vendor }): string
}

/** The production secret inside the HMRC blocks these tests make, made up. */
const BLOCK_SECRET = 'made-up-licence-block-secret-3e91c06d4a'

/**
 * A practice on the trial with the licence service running, the gate asked
 * for real, and HMRC's sign-in and transport replaced; a packaged build
 * unless `development` is set. The handlers are given the practice's licence
 * key and the vendor's signing key (P8.1i's options) for the HMRC block;
 * `licenceKey: null` gives them none, as on the trial, and `'gate'` leaves
 * the option out, so the licence service answers.
 */
function practice(o: { development?: boolean; licenceKey?: null | 'gate'; syncLook?: ScheduleDeps['look'] } = {}): Kit {
  const v = vendor()
  const licenceKey = v.key({ serial: 7201, issuedOn: '2026-11-02' })
  const { db } = createTestDb()
  const c = clock('2026-11-02')
  setLicenceService(makeService({ db, trusted: { 0: v.publicKey }, clock: c }).service)
  saveSettings(db, actorFor('partner'), CREDENTIALS, c.now, { development: true })
  const ipc = createTestIpc(db, { now: c })
  ipc.deps.isReadOnly = isReadOnly
  const kit: Kit = {
    ipc,
    db,
    clock: c,
    v,
    signIns: 0,
    signIn: (role) => bindSession(ipc.senderId, createSession(db, actorFor(role).id, c.now)),
    reauth: async () => void (await ipc.ok('auth.reauth', { password: TEST_PASSWORD })),
    connected: (environment = 'sandbox') =>
      saveConnection(db, { environment, arn: ARN, scopes: SCOPES, refreshToken: 'made-up-refresh-token', grantedAt: c.now, connectedBy: actorFor('partner').id }).id,
    licenceKey,
    block: (generation, b = {}) =>
      issueHmrcSecret({ privateKey: (b.signer ?? v).privateKey, licenceKey: b.licenceKey ?? licenceKey, generation, issuedOn: '2026-11-02', secret: b.secret ?? BLOCK_SECRET })
  }
  // HMRC's rate limit on a clock of its own that jumps ahead to each wait, so a check takes no real time.
  let limiterMs = 0
  setHmrcLimiter(
    new HmrcRateLimiter({
      now: () => limiterMs,
      setTimer: (fn, ms) => {
        limiterMs += ms
        queueMicrotask(fn)
        return null
      },
      clearTimer: () => undefined
    })
  )
  configureHmrcHandlers({
    request,
    sleep: async () => undefined,
    development: o.development ?? false,
    ...(o.licenceKey === 'gate' ? {} : { licenceKey: () => (o.licenceKey === null ? null : licenceKey) }),
    trustedKeys: { 0: v.publicKey },
    ...(o.syncLook ? { syncLook: o.syncLook } : {}),
    // Pay now's page is recorded, never opened, and a filed return's receipt is kept with the return only.
    openBrowser: async (url) => void opened.push(url),
    documentsRoot: null,
    signIn: async () => {
      kit.signIns++
      return { accessToken: 'made-up-access-token', refreshToken: 'made-up-refresh-token', expiresAt: new Date(c.now.getTime() + 4 * 3_600_000), scopes: SCOPES }
    },
    headerSet: async (i) => ({ method: i.method, environment: i.environment, headers: { 'Gov-Client-Connection-Method': i.method }, omissions: [], blocked: false, blockedBy: [] })
  })
  return kit
}

afterEach(() => {
  hmrc = refuseAll
  sentTo = []
  opened = []
  configureHmrcHandlers({})
  setHmrcLimiter(null)
  setLicenceService(null)
  clearAllReauth()
  cleanUp()
})

const HMRC_CONNECTION = Object.keys(hmrcChannels).filter((c) => c.startsWith('hmrcConnection.')) as Channel[]
const HMRC_API_LOG = Object.keys(hmrcChannels).filter((c) => c.startsWith('hmrcApiLog.')) as Channel[]
const HMRC_SANDBOX = Object.keys(hmrcChannels).filter((c) => c.startsWith('hmrcSandbox.')) as Channel[]

/** A made-up authorisation request id, in HMRC's shape. */
const INVITATION = 'CS5AK7O8FPC43'
/** The HMRC writes that stay open while read-only (OD-37; 01_PRD.md §6.3). */
const OPEN_WHEN_READ_ONLY: Channel[] = ['hmrcConnection.disconnect', 'hmrcApiLog.export']

/** One attempt in the sandbox's log, as HmrcClient writes it for a background sync's call. */
function logCall(k: Kit, at = new Date(k.clock.now.getTime() - 60_000)): number {
  return writeApiLog(k.db, {
    environment: 'sandbox',
    requestedAt: at,
    api: 'vat',
    apiVersion: '1.0',
    method: 'GET',
    pathTemplate: '/organisations/vat/{vrn}/obligations',
    status: 200,
    durationMs: 120,
    attempt: 1,
    connectionMethod: 'BATCH_PROCESS_DIRECT'
  })
}

/** The save dialog, answered with a file in a scratch folder. */
function saveTo(name: string): string {
  const path = join(scratch('aeterna-hmrc-log-'), name)
  fakePlatform().savePath = path
  return path
}

/**
 * What each channel is sent in these tests: the smallest input it takes,
 * keyed by channel name. A channel with no entry is called with none.
 */
const INPUTS: Partial<Record<Channel, (k: Kit) => unknown>> = {
  'hmrcConnection.saveSettings': () => ({ environment: 'sandbox' }),
  'hmrcConnection.connect': () => ({ arn: ARN }),
  'hmrcConnection.disconnect': (k) => ({ id: k.connected() }),
  'hmrcConnection.enterLicenceSecret': (k) => ({ block: k.block(1) }),
  'hmrcApiLog.export': () => {
    saveTo('export.csv')
    return {}
  },
  'hmrcSandbox.createTestUser': () => ({ type: 'organisation' }),
  'hmrcSandbox.answerInvitation': () => ({ action: 'accept', invitationId: INVITATION }),
  'hmrcSandbox.setScenario': () => ({ vat: 'QUARTERLY_ONE_MET' })
}

function inputFor(channel: Channel, k: Kit): never {
  return INPUTS[channel]?.(k) as never
}

/** How a channel answers: 'served', or the refusal's code (and `reauth` when the password is asked for again). */
async function answer(k: Kit, channel: Channel): Promise<string> {
  const r = await k.ipc.call(channel, inputFor(channel, k))
  if (r.ok) return 'served'
  return r.error.field === REAUTH_REQUIRED_FIELD ? `${r.error.code}:reauth` : r.error.code
}

describe('who may use the hmrcConnection channels (07 §30.7)', () => {
  // From the contract (P8.1h): a `read` is a view managers may use, a `write` a partner's change with the password entered again.
  const kindOf = (c: Channel): string => (hmrcChannels as Record<string, { kind: string }>)[c].kind
  const VIEWS = HMRC_CONNECTION.filter((c) => kindOf(c) === 'read')
  const CHANGES = HMRC_CONNECTION.filter((c) => kindOf(c) === 'write')

  it('covers every hmrcConnection channel, as a view or a partner’s change', () => {
    expect(VIEWS.length).toBeGreaterThan(0)
    expect(CHANGES.length).toBeGreaterThan(0)
    expect([...VIEWS, ...CHANGES].sort()).toEqual([...HMRC_CONNECTION].sort())
    // Today's channels stay where they are, so a kind changed by mistake still fails.
    expect(VIEWS).toEqual(expect.arrayContaining(['hmrcConnection.settings', 'hmrcConnection.status', 'hmrcConnection.testConnection', 'hmrcConnection.testHeaders', 'hmrcConnection.diagnostics']))
    expect(CHANGES).toEqual(expect.arrayContaining(['hmrcConnection.saveSettings', 'hmrcConnection.connect', 'hmrcConnection.disconnect']))
  })

  it('refuses staff everything, even with the password just entered', async () => {
    const k = practice()
    k.signIn('staff')
    await k.reauth()
    for (const channel of HMRC_CONNECTION) expect(await answer(k, channel), channel).toBe('forbidden')
  })

  it('lets managers see Settings → HMRC, but not change it, even with the password just entered', async () => {
    const k = practice()
    k.signIn('manager')
    await k.reauth()
    for (const channel of VIEWS) expect(await answer(k, channel), channel).toBe('served')
    for (const channel of CHANGES) expect(await answer(k, channel), channel).toBe('forbidden')
    expect(k.signIns).toBe(0)
  })

  it('asks a partner for the password again before any change, and not to look', async () => {
    const k = practice()
    k.signIn('partner')
    for (const channel of VIEWS) expect(await answer(k, channel), channel).toBe('served')
    for (const channel of CHANGES) expect(await answer(k, channel), channel).toBe('forbidden:reauth')
    expect(k.signIns).toBe(0)
    await k.reauth()
    for (const channel of CHANGES) {
      const a = await answer(k, channel)
      // Past both checks; a change this file has an input for is served (a new one is given its input by its own tests).
      expect(a, channel).not.toBe('forbidden')
      expect(a, channel).not.toBe('forbidden:reauth')
      if (INPUTS[channel]) expect(a, channel).toBe('served')
    }
    expect(k.signIns).toBe(1)
  })

  it('asks again once the proof has run out', async () => {
    const k = practice()
    k.signIn('partner')
    await k.reauth()
    k.clock.set(new Date(k.clock.now.getTime() + (REAUTH_MINUTES + 1) * 60_000).toISOString())
    expect(await answer(k, 'hmrcConnection.connect')).toBe('forbidden:reauth')
    expect(k.signIns).toBe(0)
  })

  it('says who may connect and change the settings, for the screen', async () => {
    const k = practice()
    k.signIn('manager')
    expect(await k.ipc.ok('hmrcConnection.status', undefined)).toMatchObject({ canConnect: false, configured: true, environment: 'sandbox' })
    expect(await k.ipc.ok('hmrcConnection.settings', undefined)).toMatchObject({ canChange: false })
    k.signIn('partner')
    expect(await k.ipc.ok('hmrcConnection.status', undefined)).toMatchObject({ canConnect: true })
    expect(await k.ipc.ok('hmrcConnection.settings', undefined)).toMatchObject({ canChange: true })
  })
})

describe('the HMRC block channel (P8.1g; C7.1a, OD-32 (a), 07 §30.7)', () => {
  const CHANNEL: Channel = 'hmrcConnection.enterLicenceSecret'
  /** The production secret saved now, opened. */
  const saved = (k: Kit): string | null => clientSecret(k.db, 'production')

  it('refuses a member of staff and a manager, even with the password just entered, and keeps the saved secret', async () => {
    const k = practice()
    for (const role of ['staff', 'manager'] as const) {
      k.signIn(role)
      await k.reauth()
      const before = k.ipc.auditCount()
      expect(await k.ipc.call(CHANNEL, { block: k.block(1) }), role).toMatchObject({ ok: false, error: { code: 'forbidden' } })
      expect(k.ipc.auditCount(), role).toBe(before)
    }
    expect(saved(k)).toBe(CREDENTIALS.productionClientSecret)
  })

  it('asks a partner for the password again before the block is read', async () => {
    const k = practice()
    k.signIn('partner')
    // Not a block at all: the password is asked for first, so the block's own refusal never comes.
    for (const block of ['not a block at all', k.block(1)]) {
      expect(await k.ipc.call(CHANNEL, { block })).toMatchObject({ ok: false, error: { code: 'forbidden', field: REAUTH_REQUIRED_FIELD } })
    }
    expect(saved(k)).toBe(CREDENTIALS.productionClientSecret)
  })

  it('takes a partner’s block in, replacing the secret, then leaves it for the same block again', async () => {
    const k = practice()
    k.signIn('partner')
    await k.reauth()
    const block = k.block(1)
    const before = k.ipc.auditCount()
    expect(await k.ipc.ok(CHANNEL, { block })).toMatchObject({ outcome: 'replaced', generation: 1, settings: { production: { clientSecret: { set: true } } } })
    expect(saved(k)).toBe(BLOCK_SECRET)
    expect(k.ipc.auditCount()).toBe(before + 1)
    expect(await k.ipc.ok(CHANNEL, { block })).toMatchObject({ outcome: 'same', generation: 1 })
    expect(saved(k)).toBe(BLOCK_SECRET)
    expect(k.ipc.auditCount()).toBe(before + 1)
  })

  it('refuses a stale block, another licence’s and a forged one, each with its sentence on the block, and keeps the secret', async () => {
    const k = practice()
    k.signIn('partner')
    await k.reauth()
    await k.ipc.ok(CHANNEL, { block: k.block(2) })
    const refusals: Array<[string, string, RegExp]> = [
      ['stale', k.block(1, { secret: 'made-up-older-licence-block-secret-01' }), /^That HMRC block is an older one \(generation 1\); this practice already has generation 2\./],
      ['another licence', k.block(3, { licenceKey: k.v.key({ serial: 7299, issuedOn: '2026-11-02' }) }), /^That HMRC block goes with another licence key\./],
      ['forged', k.block(3, { signer: vendor() }), /^That HMRC block wasn’t issued by Bitopi, or it has been changed since\./]
    ]
    const before = k.ipc.auditCount()
    for (const [name, block, sentence] of refusals) {
      const r = await k.ipc.call(CHANNEL, { block })
      expect(r, name).toMatchObject({ ok: false, error: { code: 'invalid', field: 'block' } })
      if (!r.ok) expect(r.error.message, name).toMatch(sentence)
    }
    expect(k.ipc.auditCount()).toBe(before)
    expect(saved(k)).toBe(BLOCK_SECRET)
  })

  it('refuses any block on the trial, before a licence key is entered', async () => {
    const k = practice({ licenceKey: null })
    k.signIn('partner')
    await k.reauth()
    expect(await k.ipc.call(CHANNEL, { block: k.block(1) })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'block', message: 'Enter your licence key in Settings → Licence first, then the HMRC block that came with it.' } })
    expect(saved(k)).toBe(CREDENTIALS.productionClientSecret)
  })

  it('opens the block against the licence key the licence service holds, when the handlers are given none', async () => {
    const k = practice({ licenceKey: 'gate' })
    k.signIn('partner')
    await k.reauth()
    // The trial: no key yet.
    expect(await k.ipc.call(CHANNEL, { block: k.block(1) })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'block', message: /^Enter your licence key/ } })
    await k.ipc.ok('licence.activate', { key: k.licenceKey })
    expect(await k.ipc.ok(CHANNEL, { block: k.block(1) })).toMatchObject({ outcome: 'replaced', generation: 1 })
    expect(saved(k)).toBe(BLOCK_SECRET)
  })

  it('holds neither the secret nor the block in a reply, an audit entry, an event or a log line', async () => {
    const k = practice()
    const replies: unknown[] = []
    const send = async (block: string): Promise<void> => void replies.push(await k.ipc.call(CHANNEL, { block }))
    const first = k.block(1)
    const second = k.block(2, { secret: 'made-up-second-licence-block-secret-7f' })
    k.signIn('manager')
    await send(first)
    k.signIn('partner')
    await send(first)
    await k.reauth()
    await send(first)
    await send(first)
    await send(second)
    await send(first)
    await send(k.block(3, { signer: vendor() }))
    // Taken in, so a scan that finds nothing means something.
    expect(saved(k)).toBe('made-up-second-licence-block-secret-7f')
    expect(replies.filter((r) => (r as { ok: boolean }).ok).length).toBe(3)
    const withheld = [BLOCK_SECRET, 'made-up-second-licence-block-secret-7f', first, second]
    const places: Record<string, string> = {
      replies: JSON.stringify(replies),
      audit: JSON.stringify(k.db.prepare('SELECT * FROM audit_log').all()),
      events: JSON.stringify(k.ipc.events),
      log: k.ipc.log.lines.join('\n')
    }
    const leaks = Object.entries(places).filter(([, text]) => withheld.some((value) => text.includes(value))).map(([place]) => place)
    expect(leaks).toEqual([])
  })
})

describe('the environment (07 §26.5, §30.1)', () => {
  it('is a partner’s to change, with the password entered again; a manager’s change is refused', async () => {
    const k = practice()
    k.signIn('manager')
    await k.reauth()
    expect(await k.ipc.call('hmrcConnection.saveSettings', { environment: 'production' })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(currentEnvironment(k.db)).toBe('sandbox')
    k.signIn('partner')
    expect(await k.ipc.call('hmrcConnection.saveSettings', { environment: 'production' })).toMatchObject({ ok: false, error: { code: 'forbidden', field: REAUTH_REQUIRED_FIELD } })
    expect(currentEnvironment(k.db)).toBe('sandbox')
    await k.reauth()
    expect(await k.ipc.ok('hmrcConnection.saveSettings', { environment: 'production' })).toMatchObject({ environment: 'production' })
    expect(currentEnvironment(k.db)).toBe('production')
  })
})

describe('a production connect (OD-37)', () => {
  it('is refused on the trial, before HMRC’s sign-in opens; the sandbox stays open', async () => {
    const k = practice()
    k.signIn('partner')
    await k.reauth()
    expect(await k.ipc.ok('hmrcConnection.connect', { arn: ARN })).toMatchObject({ environment: 'sandbox', arn: ARN, status: 'connected' })
    expect(k.signIns).toBe(1)
    await k.ipc.ok('hmrcConnection.saveSettings', { environment: 'production' })
    expect(await k.ipc.ok('hmrcConnection.status', undefined)).toMatchObject({ environment: 'production', productionNeedsLicence: true })
    expect(await k.ipc.call('hmrcConnection.connect', { arn: ARN })).toMatchObject({ ok: false, error: { code: 'forbidden', message: PRODUCTION_NEEDS_LICENCE } })
    expect(k.signIns).toBe(1)
  })

  it('goes ahead once a licence key is entered', async () => {
    const k = practice()
    k.signIn('partner')
    await k.reauth()
    await k.ipc.ok('licence.activate', { key: k.v.key({ serial: 1 }) })
    await k.ipc.ok('hmrcConnection.saveSettings', { environment: 'production' })
    expect(await k.ipc.ok('hmrcConnection.status', undefined)).toMatchObject({ productionNeedsLicence: false })
    expect(await k.ipc.ok('hmrcConnection.connect', { arn: ARN })).toMatchObject({ environment: 'production', arn: ARN, status: 'connected' })
    expect(k.signIns).toBe(1)
  })
})

// ── Forgetting the access tokens as the database closes ─────────────────────

/** HMRC's token endpoint and Hello World, made up, with what was asked of them. */
interface TokenFake {
  request: HmrcRequest
  /** Every grant, in order: `application`, or `refresh <the refresh token spent>`. */
  grants: string[]
  /** The Authorization header of each /hello/user call. */
  userBearers: string[]
  /** How many times each path was answered. */
  served: Map<string, number>
  /**
   * Keeps the next refresh waiting at HMRC until `release()`; `asked` settles
   * once it has arrived. The token it then hands out is already inside the
   * five-minute margin, so a caller who came after it would refresh again.
   */
  holdRefresh(): { asked: Promise<void>; release(): void }
}

function tokenFake(): TokenFake {
  const grants: string[] = []
  const userBearers: string[] = []
  const served = new Map<string, number>()
  let applications = 0
  let refreshes = 0
  let hold: { reached(): void; released: Promise<void> } | null = null
  const reply = (status: number, body: unknown) => ({ status, headers: new Headers({ 'Content-Type': 'application/json' }), text: async () => JSON.stringify(body) })
  const request: HmrcRequest = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/oauth/token') {
      const form = new URLSearchParams(init.body ?? '')
      if (form.get('grant_type') === 'client_credentials') {
        grants.push('application')
        return reply(200, { access_token: `made-up-application-token-${++applications}`, token_type: 'bearer', expires_in: 14_400 })
      }
      grants.push(`refresh ${form.get('refresh_token')}`)
      const n = ++refreshes
      const held = hold
      hold = null
      if (held) {
        held.reached()
        await held.released
      }
      return reply(200, { access_token: `made-up-user-token-${n}`, refresh_token: `made-up-refresh-token-${n}`, token_type: 'bearer', expires_in: held ? 60 : 14_400, scope: SCOPES.join(' ') })
    }
    if (path === '/hello/user') userBearers.push(init.headers.Authorization ?? '')
    served.set(path, (served.get(path) ?? 0) + 1)
    if (path.startsWith('/hello/')) return reply(200, { message: 'Hello' })
    return reply(404, { code: 'MATCHING_RESOURCE_NOT_FOUND', message: 'A resource with the name in the request can not be found in the API' })
  }
  return {
    request,
    grants,
    userBearers,
    served,
    holdRefresh: () => {
      let reached = (): void => undefined
      let release = (): void => undefined
      const asked = new Promise<void>((resolve) => (reached = resolve))
      const released = new Promise<void>((resolve) => (release = resolve))
      hold = { reached, released }
      return { asked, release }
    }
  }
}

/** Lets the calls under way run, a turn at a time, until `done()` holds. */
async function until(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 200 && !done(); turn++) await new Promise((resolve) => setImmediate(resolve))
  expect(done()).toBe(true)
}

const ALL_PASSED = ['passed', 'passed', 'passed']

describe('forgetting the access tokens as the database closes (P9.26a; 07 §53.6, step 6)', () => {
  it('drops the user and application tokens: the next Test connection asks for one of each again, spending the refresh token stored last', async () => {
    const k = practice({ development: true })
    const id = k.connected()
    const f = tokenFake()
    hmrc = f.request
    k.signIn('partner')
    await k.ipc.ok('hmrcSandbox.setScenario', { vat: 'QUARTERLY_ONE_MET' })
    const results = async (): Promise<string[]> => (await k.ipc.ok('hmrcConnection.testConnection', undefined)).checks.map((c) => c.result)
    expect(await results()).toEqual(ALL_PASSED)
    expect(await results()).toEqual(ALL_PASSED)
    // Held: the second check asked HMRC for no token.
    expect(f.grants).toEqual(['application', 'refresh made-up-refresh-token'])

    forgetHmrcAccessTokens(k.db)
    // Forgetting sends nothing, and keeps what isn't a token.
    expect(f.grants).toHaveLength(2)
    expect(sandboxVatScenario(k.db)).toBe('QUARTERLY_ONE_MET')

    expect(await results()).toEqual(ALL_PASSED)
    expect(f.grants).toEqual(['application', 'refresh made-up-refresh-token', 'application', 'refresh made-up-refresh-token-1'])
    expect(f.userBearers).toEqual(['Bearer made-up-user-token-1', 'Bearer made-up-user-token-1', 'Bearer made-up-user-token-2'])
    expect(readRefreshState(k.db, id)).toMatchObject({ refreshToken: 'made-up-refresh-token-2', lease: null, connection: { status: 'connected' } })
    // Held again: one refresh after forgetting, not one a call.
    expect(await results()).toEqual(ALL_PASSED)
    expect(f.grants).toHaveLength(4)
  })

  it('keeps the holder: a refresh in flight when the tokens are forgotten is shared by the next call, never run twice', async () => {
    const k = practice()
    const id = k.connected()
    const f = tokenFake()
    hmrc = f.request
    k.signIn('manager')
    const test = () => k.ipc.ok('hmrcConnection.testConnection', { connectionId: id })
    const hold = f.holdRefresh()
    const first = test()
    await hold.asked

    forgetHmrcAccessTokens(k.db)
    const second = test()
    // The second call has had its application token and come to the user's, which the first call's refresh is still fetching.
    await until(() => f.served.get('/hello/application') === 2)
    await until(() => true)
    expect(f.grants).toEqual(['application', 'refresh made-up-refresh-token', 'application'])
    hold.release()

    const answers = await Promise.all([first, second])
    expect(answers.map((a) => a.checks.map((c) => c.result))).toEqual([ALL_PASSED, ALL_PASSED])
    // One refresh for both calls, although the token it gave is already due for refreshing.
    expect(f.grants).toEqual(['application', 'refresh made-up-refresh-token', 'application'])
    expect(f.userBearers).toEqual(['Bearer made-up-user-token-1', 'Bearer made-up-user-token-1'])
    expect(readRefreshState(k.db, id)).toMatchObject({ refreshToken: 'made-up-refresh-token-1', lease: null })
    // A call that comes after the refresh spends the token it stored.
    expect((await test()).checks.map((c) => c.result)).toEqual(ALL_PASSED)
    expect(f.grants.slice(3)).toEqual(['refresh made-up-refresh-token-1'])
  })

  it('forgets only that database’s: another database’s tokens stay held', async () => {
    const k = practice()
    k.connected()
    const other = createTestDb().db
    saveSettings(other, actorFor('partner'), CREDENTIALS, k.clock.now, { development: true })
    saveConnection(other, { environment: 'sandbox', arn: ARN, scopes: SCOPES, refreshToken: 'made-up-other-refresh-token', grantedAt: k.clock.now, connectedBy: actorFor('partner').id })
    const otherIpc = createTestIpc(other, { now: k.clock, register: false })
    k.signIn('manager')
    bindSession(otherIpc.senderId, createSession(other, actorFor('manager').id, k.clock.now))
    const f = tokenFake()
    hmrc = f.request
    await k.ipc.ok('hmrcConnection.testConnection', undefined)
    await otherIpc.ok('hmrcConnection.testConnection', undefined)
    expect(f.grants).toEqual(['application', 'refresh made-up-refresh-token', 'application', 'refresh made-up-other-refresh-token'])

    forgetHmrcAccessTokens(other)
    expect((await k.ipc.ok('hmrcConnection.testConnection', undefined)).checks.map((c) => c.result)).toEqual(ALL_PASSED)
    expect(f.grants).toHaveLength(4)
    expect((await otherIpc.ok('hmrcConnection.testConnection', undefined)).checks.map((c) => c.result)).toEqual(ALL_PASSED)
    expect(f.grants.slice(4)).toEqual(['application', 'refresh made-up-refresh-token-2'])
  })

  it('leaves a database that holds no token yet as it is: the first Test connection then asks for one of each', async () => {
    const k = practice()
    k.connected()
    const f = tokenFake()
    hmrc = f.request
    forgetHmrcAccessTokens(k.db)
    expect(sentTo).toEqual([])
    k.signIn('manager')
    expect((await k.ipc.ok('hmrcConnection.testConnection', undefined)).checks.map((c) => c.result)).toEqual(ALL_PASSED)
    expect(f.grants).toEqual(['application', 'refresh made-up-refresh-token'])
  })
})

describe('while read-only (07 §30.7, OD-37; 01_PRD.md §6.3)', () => {
  it('flags Disconnect alone of the hmrcConnection writes as allowed', () => {
    const writes = HMRC_CONNECTION.filter((c) => CHANNELS[c].kind === 'write')
    expect(writes.filter((c) => CHANNELS[c].allowWhenReadOnly)).toEqual(['hmrcConnection.disconnect'])
  })

  it('still lets a partner disconnect, which forgets the connection here', async () => {
    const k = practice()
    const id = k.connected()
    k.clock.days(61) // the trial has ended
    k.signIn('partner')
    expect(isReadOnly()).toBe(true)
    await k.reauth()
    const before = k.ipc.auditCount()
    expect(await k.ipc.ok('hmrcConnection.disconnect', { id })).toMatchObject({ connections: [] })
    expect(getConnection(k.db, id)).toMatchObject({ status: 'disconnected' })
    expect(k.ipc.auditCount()).toBe(before + 1)
  })

  it('keeps Disconnect a partner’s, with the password entered again', async () => {
    const k = practice()
    const id = k.connected()
    k.clock.days(61)
    k.signIn('manager')
    await k.reauth()
    expect(await k.ipc.call('hmrcConnection.disconnect', { id })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    k.signIn('partner')
    expect(await k.ipc.call('hmrcConnection.disconnect', { id })).toMatchObject({ ok: false, error: { code: 'forbidden', field: REAUTH_REQUIRED_FIELD } })
    expect(getConnection(k.db, id)).toMatchObject({ status: 'connected' })
  })

  it('flags the API log’s export as allowed, an export like the audit CSV', () => {
    const writes = HMRC_API_LOG.filter((c) => CHANNELS[c].kind === 'write')
    expect(writes).toEqual(['hmrcApiLog.export'])
    expect(CHANNELS['hmrcApiLog.export'].allowWhenReadOnly).toBe(true)
    expect(CHANNELS['audit.exportCsv'].allowWhenReadOnly).toBe(true)
  })

  it('flags no other HMRC write as allowed', () => {
    const flagged = (Object.keys(hmrcChannels) as Channel[]).filter((c) => CHANNELS[c].allowWhenReadOnly)
    expect(flagged.sort()).toEqual([...OPEN_WHEN_READ_ONLY].sort())
  })

  it('still lets a manager list and export the API log, and the export is recorded', async () => {
    const k = practice()
    logCall(k)
    logCall(k)
    k.clock.days(61)
    k.signIn('manager')
    expect(isReadOnly()).toBe(true)
    expect(await k.ipc.ok('hmrcApiLog.list', undefined)).toMatchObject({ environment: 'sandbox', total: 2 })
    const path = saveTo('read-only.csv')
    const before = k.ipc.auditCount()
    expect(await k.ipc.ok('hmrcApiLog.export', {})).toEqual({ saved: true, path, entries: 2 })
    expect(readFileSync(path, 'utf8')).toContain('/organisations/vat/{vrn}/obligations')
    expect(k.ipc.auditCount()).toBe(before + 1)
  })

  it('keeps the export a manager’s or a partner’s: staff are refused', async () => {
    const k = practice()
    logCall(k)
    k.clock.days(61)
    k.signIn('staff')
    expect(await answer(k, 'hmrcApiLog.export')).toBe('forbidden')
  })

  it('refuses every other HMRC write, and the looks still answer', async () => {
    const k = practice()
    k.clock.days(61)
    k.signIn('partner')
    await k.reauth()
    const hmrcWrites = (Object.keys(hmrcChannels) as Channel[]).filter((c) => CHANNELS[c].kind === 'write' && !OPEN_WHEN_READ_ONLY.includes(c))
    expect(hmrcWrites.length).toBeGreaterThan(0)
    for (const channel of hmrcWrites) expect(await answer(k, channel), channel).toBe('read_only')
    expect(k.signIns).toBe(0)
    const looks = [...HMRC_CONNECTION, ...HMRC_API_LOG].filter((c) => CHANNELS[c].kind === 'read')
    for (const channel of looks) expect(await answer(k, channel), channel).toBe('served')
  })
})

describe('who may use the hmrcApiLog channels (07 §30.7)', () => {
  it('covers both API log channels', () => {
    expect([...HMRC_API_LOG].sort()).toEqual(['hmrcApiLog.export', 'hmrcApiLog.list'])
  })

  it('refuses staff the list and the export, and nothing is saved', async () => {
    const k = practice()
    logCall(k)
    k.signIn('staff')
    await k.reauth()
    expect(await k.ipc.call('hmrcApiLog.list', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    const platform = fakePlatform()
    const before = k.ipc.auditCount()
    expect(await k.ipc.call('hmrcApiLog.export', {})).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(platform.calls).toEqual([])
    expect(k.ipc.auditCount()).toBe(before)
  })

  for (const role of ['manager', 'partner'] as const) {
    it(`serves a ${role} both, without the password asked for again`, async () => {
      const k = practice()
      logCall(k)
      k.signIn(role)
      for (const channel of HMRC_API_LOG) expect(await answer(k, channel), channel).toBe('served')
    })
  }

  it('lists a page newest first, and exports what the filters match', async () => {
    const k = practice()
    const older = logCall(k, new Date(k.clock.now.getTime() - 120_000))
    const newer = logCall(k)
    k.signIn('manager')
    const page = await k.ipc.ok('hmrcApiLog.list', { limit: 1 })
    expect(page.entries.map((e) => e.id)).toEqual([newer])
    expect(page).toMatchObject({ total: 2, nextBeforeId: newer })
    expect((await k.ipc.ok('hmrcApiLog.list', { beforeId: newer })).entries.map((e) => e.id)).toEqual([older])
    expect(await k.ipc.ok('hmrcApiLog.list', { api: 'agent-authorisation' })).toMatchObject({ total: 0, entries: [] })
    saveTo('filtered.csv')
    expect(await k.ipc.ok('hmrcApiLog.export', { api: 'agent-authorisation' })).toMatchObject({ saved: true, entries: 0 })
  })

  it('saves nothing and records nothing when the save dialog is cancelled', async () => {
    const k = practice()
    logCall(k)
    k.signIn('partner')
    fakePlatform().savePath = null
    const before = k.ipc.auditCount()
    expect(await k.ipc.ok('hmrcApiLog.export', {})).toEqual({ saved: false, path: null, entries: 0 })
    expect(k.ipc.auditCount()).toBe(before)
  })
})

// ── The sandbox tools ────────────────────────────────────────────────────────

/** HMRC's sandbox answers (Create Test User 1.0, Agent Authorisation Test Support 1.0 and the token endpoint), every value made up. */
const SANDBOX_ANSWERS: HmrcRequest = async (url) => {
  const json = (status: number, body: unknown) => ({ status, headers: new Headers({ 'Content-Type': 'application/json' }), text: async () => (body === undefined ? '' : JSON.stringify(body)) })
  const path = new URL(url).pathname
  if (path === '/oauth/token') return json(200, { access_token: 'made-up-application-token', token_type: 'bearer', expires_in: 14_400 })
  if (path === '/create-test-user/services') {
    return json(200, [
      { key: 'agent-services', name: 'Agent Services', allowedUserTypes: ['AGENT'] },
      { key: 'mtd-vat', name: 'MTD VAT', allowedUserTypes: ['INDIVIDUAL', 'ORGANISATION'] }
    ])
  }
  if (path === '/create-test-user/organisations') {
    return json(201, {
      userId: '085603622877',
      password: 'sandbox-pass-org',
      userFullName: 'Ronald Thompson',
      emailAddress: 'ronald.thompson@example.com',
      organisationDetails: { name: 'Company ABF Acme', address: { line1: '1 Abbey Road', postcode: 'TS1 1PA' } },
      vrn: '666119668',
      vatRegistrationDate: '2018-04-01'
    })
  }
  if (path === `/agent-authorisation-test-support/invitations/${INVITATION}`) return json(204, undefined)
  return json(404, { code: 'MATCHING_RESOURCE_NOT_FOUND', message: 'A resource with the name in the request can not be found in the API' })
}

/** Moves Settings → HMRC to the live service, as a partner's saved change would. */
function toProduction(k: Kit): void {
  saveSettings(k.db, actorFor('partner'), { environment: 'production' }, k.clock.now, { development: true })
  expect(currentEnvironment(k.db)).toBe('production')
}

describe('the hmrcSandbox channels (07 §26.5, §30.7)', () => {
  it('covers the five sandbox tools', () => {
    expect([...HMRC_SANDBOX].sort()).toEqual([
      'hmrcSandbox.answerInvitation',
      'hmrcSandbox.createTestUser',
      'hmrcSandbox.scenario',
      'hmrcSandbox.services',
      'hmrcSandbox.setScenario'
    ])
  })

  for (const role of ['staff', 'manager', 'partner'] as const) {
    it(`are not there in a packaged build, before the role is looked at: a ${role} with the password just entered is told not found`, async () => {
      const k = practice({ development: false })
      hmrc = SANDBOX_ANSWERS
      k.signIn(role)
      await k.reauth()
      for (const channel of HMRC_SANDBOX) {
        const r = await k.ipc.call(channel, inputFor(channel, k))
        expect(r, channel).toMatchObject({ ok: false, error: { code: 'not_found' } })
      }
      expect(sentTo).toEqual([])
      expect(sandboxVatScenario(k.db)).toBeNull()
    })
  }

  it('are a partner’s in a development build: staff and managers are refused, and nothing reaches HMRC', async () => {
    const k = practice({ development: true })
    hmrc = SANDBOX_ANSWERS
    for (const role of ['staff', 'manager'] as const) {
      k.signIn(role)
      await k.reauth()
      for (const channel of HMRC_SANDBOX) expect(await answer(k, channel), `${role} ${channel}`).toBe('forbidden')
    }
    expect(sentTo).toEqual([])
    expect(sandboxVatScenario(k.db)).toBeNull()
  })

  it('serve a partner against the sandbox, without the password asked for again', async () => {
    const k = practice({ development: true })
    hmrc = SANDBOX_ANSWERS
    k.signIn('partner')
    for (const channel of HMRC_SANDBOX) expect(await answer(k, channel), channel).toBe('served')
    expect(sentTo.every((url) => url.startsWith('https://test-api.service.hmrc.gov.uk/'))).toBe(true)
  })

  it('are refused against the live service, even to a partner with the password just entered, and nothing is sent', async () => {
    const k = practice({ development: true })
    hmrc = SANDBOX_ANSWERS
    toProduction(k)
    k.signIn('partner')
    await k.reauth()
    for (const channel of HMRC_SANDBOX) {
      const r = await k.ipc.call(channel, inputFor(channel, k))
      expect(r, channel).toMatchObject({ ok: false, error: { code: 'forbidden', message: SANDBOX_TOOLS_SANDBOX_ONLY } })
    }
    expect(sentTo).toEqual([])
  })

  it('return the test user’s sandbox sign-in to the partner and keep it nowhere', async () => {
    const k = practice({ development: true })
    hmrc = SANDBOX_ANSWERS
    k.signIn('partner')
    expect(await k.ipc.ok('hmrcSandbox.services', undefined)).toEqual([
      { key: 'agent-services', name: 'Agent Services', allowedUserTypes: ['AGENT'] },
      { key: 'mtd-vat', name: 'MTD VAT', allowedUserTypes: ['INDIVIDUAL', 'ORGANISATION'] }
    ])
    const user = await k.ipc.ok('hmrcSandbox.createTestUser', { type: 'organisation' })
    expect(user).toMatchObject({
      type: 'organisation',
      services: ['mtd-vat'],
      userId: '085603622877',
      password: 'sandbox-pass-org',
      name: 'Company ABF Acme',
      identifiers: { vrn: '666119668', vatRegistrationDate: '2018-04-01', arn: null },
      createdAt: k.clock.now.toISOString()
    })
    const log = JSON.stringify(k.db.prepare('SELECT * FROM hmrc_api_log').all())
    const audit = JSON.stringify(k.db.prepare('SELECT * FROM audit_log').all())
    for (const secret of ['085603622877', 'sandbox-pass-org']) {
      expect(log).not.toContain(secret)
      expect(audit).not.toContain(secret)
    }
  })

  it('answer an authorisation request, and refuse an id that is not HMRC’s shape before anything is sent', async () => {
    const k = practice({ development: true })
    hmrc = SANDBOX_ANSWERS
    k.signIn('partner')
    expect(await k.ipc.ok('hmrcSandbox.answerInvitation', { action: 'accept', invitationId: INVITATION })).toMatchObject({ action: 'accept', invitationId: INVITATION, result: 'done' })
    const sent = sentTo.length
    expect(await k.ipc.call('hmrcSandbox.answerInvitation', { action: 'accept', invitationId: 'CS5-AK7O8' })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'invitationId' } })
    expect(await k.ipc.call('hmrcSandbox.answerInvitation', { action: 'approve', invitationId: INVITATION } as never)).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(sentTo.length).toBe(sent)
  })

  it('refuse a service the kind of test user can’t be enrolled for, before anything is sent', async () => {
    const k = practice({ development: true })
    hmrc = SANDBOX_ANSWERS
    k.signIn('partner')
    expect(await k.ipc.call('hmrcSandbox.createTestUser', { type: 'agent', services: ['mtd-vat'] })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'services' } })
    expect(await k.ipc.call('hmrcSandbox.createTestUser', { type: 'organisation', services: [] })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'services' } })
    expect(await k.ipc.call('hmrcSandbox.createTestUser', { type: 'robot' } as never)).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(sentTo).toEqual([])
  })

  it('hold the VAT scenario for the obligations read, only while on the sandbox', async () => {
    const k = practice({ development: true })
    k.signIn('partner')
    expect(await k.ipc.ok('hmrcSandbox.scenario', undefined)).toMatchObject({ vat: null })
    expect(await k.ipc.ok('hmrcSandbox.setScenario', { vat: 'QUARTERLY_ONE_MET' })).toMatchObject({ vat: 'QUARTERLY_ONE_MET' })
    expect(sandboxVatScenario(k.db)).toBe('QUARTERLY_ONE_MET')
    expect(await k.ipc.call('hmrcSandbox.setScenario', { vat: 'MADE_UP_SCENARIO' })).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(sandboxVatScenario(k.db)).toBe('QUARTERLY_ONE_MET')
    toProduction(k)
    expect(sandboxVatScenario(k.db)).toBeNull()
    expect(sentTo).toEqual([])
  })

  it('send no scenario once the build is a packaged one', async () => {
    const k = practice({ development: true })
    k.signIn('partner')
    await k.ipc.ok('hmrcSandbox.setScenario', { vat: 'QUARTERLY_ONE_MET' })
    configureHmrcHandlers({ request, development: false })
    expect(sandboxVatScenario(k.db)).toBeNull()
  })
})

// ── The agent authorisation channels ─────────────────────────────────────────

const HMRC_AGENT = Object.keys(hmrcChannels).filter((c) => c.startsWith('hmrcAgent.')) as Channel[]

/** A made-up client's identifiers, in HMRC's shapes; the NINO as a person might type it. */
const VRN = '101747696'
const NINO = 'PE938082C'
const NINO_TYPED = 'pe 93 80 82 c'
const VAT_FACTS = { service: 'MTD-VAT', vrn: VRN, vatRegistrationDate: '2007-05-18' } as const
const IT_FACTS = { service: 'MTD-IT', nino: NINO_TYPED, postcode: 'TS1 1PA' } as const

/** The tokens HMRC's token endpoint hands back in these tests, made up. */
const HMRC_ACCESS_TOKEN = 'made-up-hmrc-access-token-4c7e19a0d2'
const HMRC_REFRESH_TOKEN = 'made-up-hmrc-refresh-token-b83f6e2c51'
/** The refresh token the agent connection holds. */
const AGENT_REFRESH_TOKEN = 'made-up-agent-refresh-token-7d02a95e3f'

/** A request HMRC holds, in Agent Authorisation 2.0's shape, with the client's identifier echoed back as HMRC's other APIs do. */
const invitationBody = (id: string): Record<string, unknown> => ({
  _links: { self: { href: `/agents/${ARN}/invitations/${id}` } },
  created: '2026-11-02T10:00:00.000',
  arn: ARN,
  service: ['MTD-VAT'],
  status: 'Pending',
  agentType: 'main',
  clientId: VRN,
  clientIdType: 'vrn',
  clientActionUrl: 'https://test-www.tax.service.gov.uk/agent-client-relationships/appoint-someone-to-deal-with-HMRC-for-you/12345678/agent-1/vat',
  expiresOn: '2026-11-23T00:00:00.00'
})

/** HMRC's sandbox for the Agent Authorisation API and the token endpoint: every call succeeds, and every answer is made up. */
const AGENT_ANSWERS: HmrcRequest = async (url, init) => {
  const reply = (status: number, body?: unknown, headers: Record<string, string> = {}) => ({
    status,
    headers: new Headers({ 'Content-Type': 'application/json', ...headers }),
    text: async () => (body === undefined ? '' : JSON.stringify(body))
  })
  const path = new URL(url).pathname
  const method = init.method
  if (path === '/oauth/token') return reply(200, { access_token: HMRC_ACCESS_TOKEN, refresh_token: HMRC_REFRESH_TOKEN, token_type: 'bearer', expires_in: 14_400, scope: AGENT_SCOPES.join(' ') })
  if (path === `/agents/${ARN}/invitations` && method === 'POST') return reply(204, undefined, { Location: `/agents/${ARN}/invitations/${INVITATION}` })
  const one = /^\/agents\/[A-Z0-9]+\/invitations\/([A-Z0-9]+)$/.exec(path)
  if (one && method === 'GET') return reply(200, invitationBody(one[1]))
  if (one && method === 'DELETE') return reply(204)
  if (path === `/agents/${ARN}/relationships` && method === 'POST') return reply(204)
  if (path === `/agents/${ARN}/deauthorise-client` && method === 'PUT') return reply(204)
  return reply(404, { code: 'MATCHING_RESOURCE_NOT_FOUND', message: 'A resource with the name in the request can not be found in the API' })
}

const AGENT_SCOPES = ['read:sent-invitations', 'write:sent-invitations', 'read:vat', 'write:vat']

interface AgentKit extends Kit {
  clientId: number
  connectionId: number
  /** A stored request the client has not answered, sent under the connection. */
  waitingId: number
}

/** A practice connected to the sandbox, with one client (assigned as given) and a request waiting for it. */
function agentPractice(assignedTo: Role | null): AgentKit {
  const k = practice()
  hmrc = AGENT_ANSWERS
  const clientId = addClient(k.db, { name: 'Birch Agent Ltd', assignedTo: assignedTo === null ? null : actorFor(assignedTo).id })
  const connectionId = saveConnection(k.db, { environment: 'sandbox', arn: ARN, scopes: AGENT_SCOPES, refreshToken: AGENT_REFRESH_TOKEN, grantedAt: k.clock.now, connectedBy: actorFor('partner').id }).id
  const at = k.clock.now.toISOString()
  const waitingId = Number(
    k.db
      .prepare(
        `INSERT INTO hmrc_invitations (environment, invitation_id, client_id, service, agent_type, connection_id, status, client_link, expires_on, created_at, updated_at)
         VALUES ('sandbox', 'B9SCS2T4NZBAX', ?, 'MTD-VAT', 'main', ?, 'pending', NULL, '2026-11-23', ?, ?)`
      )
      .run(clientId, connectionId, at, at).lastInsertRowid
  )
  return Object.assign(k, { clientId, connectionId, waitingId })
}

/** What each hmrcAgent channel is sent: a VAT client's facts. */
function agentInput(channel: Channel, k: AgentKit): never {
  switch (channel) {
    case 'hmrcAgent.authorisation':
    case 'hmrcAgent.refresh':
      return { clientId: k.clientId } as never
    case 'hmrcAgent.request':
      return { clientId: k.clientId, connectionId: k.connectionId, ...VAT_FACTS } as never
    case 'hmrcAgent.check':
      return { clientId: k.clientId, ...VAT_FACTS } as never
    case 'hmrcAgent.cancel':
      return { id: k.waitingId } as never
    case 'hmrcAgent.deauthorise':
      return { clientId: k.clientId, connectionId: k.connectionId, service: 'MTD-VAT', vrn: VRN } as never
    default:
      throw new Error(`no input for ${channel}`)
  }
}

/** How one hmrcAgent channel answers a person, on a practice of its own: 'served', or the refusal's code (with `reauth`). */
async function agentAnswer(o: { role: Role; assignedTo: Role | null; channel: Channel; reauth: boolean }): Promise<{ answer: string; sent: number }> {
  const k = agentPractice(o.assignedTo)
  k.signIn(o.role)
  if (o.reauth) await k.reauth()
  sentTo = []
  const r = await k.ipc.call(o.channel, agentInput(o.channel, k))
  const answer = r.ok ? 'served' : r.error.field === REAUTH_REQUIRED_FIELD ? `${r.error.code}:reauth` : r.error.code
  const sent = sentTo.length
  configureHmrcHandlers({})
  setHmrcLimiter(null)
  setLicenceService(null)
  clearAllReauth()
  return { answer, sent }
}

const DEAUTHORISE: Channel = 'hmrcAgent.deauthorise'
const WORK: Channel[] = ['hmrcAgent.authorisation', 'hmrcAgent.request', 'hmrcAgent.refresh', 'hmrcAgent.cancel', 'hmrcAgent.check']

describe('who may use the hmrcAgent channels (07 §30.7)', () => {
  it('covers every hmrcAgent channel, as work on a client or a partner’s de-authorise', () => {
    expect([...WORK, DEAUTHORISE].sort()).toEqual([...HMRC_AGENT].sort())
  })

  it('serves staff on their own clients, without the password asked for again', async () => {
    for (const channel of WORK) {
      const a = await agentAnswer({ role: 'staff', assignedTo: 'staff', channel, reauth: false })
      expect(a.answer, channel).toBe('served')
      // Each write asked HMRC; the authorisation section is read from the record alone.
      if (channel === 'hmrcAgent.authorisation') expect(a.sent, channel).toBe(0)
      else expect(a.sent, channel).toBeGreaterThan(0)
    }
  })

  it('refuses staff a client that isn’t theirs, or no one’s, before anything reaches HMRC', async () => {
    for (const assignedTo of ['manager', null] as const) {
      for (const channel of HMRC_AGENT) {
        expect(await agentAnswer({ role: 'staff', assignedTo, channel, reauth: true }), `${String(assignedTo)} ${channel}`).toEqual({ answer: 'forbidden', sent: 0 })
      }
    }
  })

  for (const role of ['manager', 'partner'] as const) {
    it(`serves a ${role} on every client, without the password asked for again`, async () => {
      for (const assignedTo of ['staff', null] as const) {
        for (const channel of WORK) expect(await agentAnswer({ role, assignedTo, channel, reauth: false }), `${String(assignedTo)} ${channel}`).toMatchObject({ answer: 'served' })
      }
    })
  }

  it('keeps de-authorise a partner’s: staff on their own client and managers are refused, even with the password just entered', async () => {
    expect(await agentAnswer({ role: 'staff', assignedTo: 'staff', channel: DEAUTHORISE, reauth: true })).toEqual({ answer: 'forbidden', sent: 0 })
    expect(await agentAnswer({ role: 'manager', assignedTo: 'manager', channel: DEAUTHORISE, reauth: true })).toEqual({ answer: 'forbidden', sent: 0 })
  })

  it('asks a partner for the password again before de-authorising, and sends nothing until then', async () => {
    expect(await agentAnswer({ role: 'partner', assignedTo: null, channel: DEAUTHORISE, reauth: false })).toEqual({ answer: 'forbidden:reauth', sent: 0 })
    const done = await agentAnswer({ role: 'partner', assignedTo: null, channel: DEAUTHORISE, reauth: true })
    expect(done.answer).toBe('served')
    expect(done.sent).toBeGreaterThan(0)
  })

  it('asks again once the proof has run out', async () => {
    const k = agentPractice(null)
    k.signIn('partner')
    await k.reauth()
    k.clock.set(new Date(k.clock.now.getTime() + (REAUTH_MINUTES + 1) * 60_000).toISOString())
    sentTo = []
    expect(await k.ipc.call(DEAUTHORISE, agentInput(DEAUTHORISE, k))).toMatchObject({ ok: false, error: { code: 'forbidden', field: REAUTH_REQUIRED_FIELD } })
    expect(sentTo).toEqual([])
  })

  it('tells the screen who may de-authorise', async () => {
    const k = agentPractice('staff')
    for (const [role, can] of [['staff', false], ['manager', false], ['partner', true]] as const) {
      k.signIn(role)
      expect(await k.ipc.ok('hmrcAgent.authorisation', { clientId: k.clientId }), role).toMatchObject({ canDeauthorise: can, connected: true })
    }
  })
})

describe('the hmrcAgent channels while read-only (07 §30.7, OD-37)', () => {
  it('flags none of the hmrcAgent writes as allowed', () => {
    const writes = HMRC_AGENT.filter((c) => CHANNELS[c].kind === 'write')
    expect(writes.sort()).toEqual(['hmrcAgent.cancel', 'hmrcAgent.check', 'hmrcAgent.deauthorise', 'hmrcAgent.refresh', 'hmrcAgent.request'])
    expect(writes.filter((c) => CHANNELS[c].allowWhenReadOnly)).toEqual([])
  })

  for (const role of ['staff', 'manager', 'partner'] as const) {
    it(`refuses a ${role} every write, with the password just entered, sends nothing and records nothing; the authorisation still shows`, async () => {
      const k = agentPractice('staff')
      k.clock.days(61) // the trial has ended
      k.signIn(role)
      await k.reauth()
      expect(isReadOnly()).toBe(true)
      sentTo = []
      const before = k.ipc.auditCount()
      for (const channel of HMRC_AGENT.filter((c) => CHANNELS[c].kind === 'write')) {
        expect(await k.ipc.call(channel, agentInput(channel, k)), channel).toMatchObject({ ok: false, error: { code: 'read_only' } })
      }
      expect(sentTo).toEqual([])
      expect(k.ipc.auditCount()).toBe(before)
      expect(k.db.prepare('SELECT status FROM hmrc_invitations WHERE id = ?').get(k.waitingId)).toEqual({ status: 'pending' })
      expect(await k.ipc.ok('hmrcAgent.authorisation', { clientId: k.clientId })).toMatchObject({ clientId: k.clientId, requests: [{ id: k.waitingId, status: 'pending' }] })
    })
  }
})

describe('what the hmrcAgent channels give back (07 §26.6, §30.2)', () => {
  /** What must never come back: the tokens, the secret, the client's identifiers and their fingerprints. */
  const withheld = (k: AgentKit): Array<[string, string]> => {
    const fps = (k.db.prepare('SELECT identifier_fp FROM hmrc_relationships').all() as Array<{ identifier_fp: string }>).map((r, i): [string, string] => [`fingerprint ${i}`, r.identifier_fp])
    return [
      ['secret', CREDENTIALS.sandboxClientSecret],
      ['connection refresh token', AGENT_REFRESH_TOKEN],
      ['access token', HMRC_ACCESS_TOKEN],
      ['refresh token', HMRC_REFRESH_TOKEN],
      ['VRN', VRN],
      ['NINO', NINO],
      ['NINO as typed', NINO_TYPED],
      ...fps
    ]
  }
  const found = (text: string, values: Array<[string, string]>): string[] => values.filter(([, v]) => text.toLowerCase().includes(v.toLowerCase())).map(([name]) => name)

  it('sends the identifiers and the secret where they belong, so a scan that finds nothing means something', async () => {
    const k = agentPractice(null)
    k.signIn('partner')
    const bodies: string[] = []
    hmrc = async (url, init) => {
      bodies.push(`${url}\n${init.body ?? ''}`)
      return AGENT_ANSWERS(url, init)
    }
    await k.ipc.ok('hmrcAgent.check', { clientId: k.clientId, ...VAT_FACTS })
    await k.ipc.ok('hmrcAgent.check', { clientId: k.clientId, ...IT_FACTS })
    const sent = bodies.join('\n')
    expect(sent).toContain(VRN)
    expect(sent).toContain(NINO)
    expect(sent).toContain(CREDENTIALS.sandboxClientSecret)
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM hmrc_relationships WHERE client_id = ?').get(k.clientId)).toEqual({ n: 2 })
  })

  it('returns no token, secret, VRN, NINO or fingerprint from any channel, for VAT or Income Tax, nor writes one into the audit log', async () => {
    const k = agentPractice(null)
    k.signIn('partner')
    await k.reauth()
    // De-authorise reads the NINO from the record (P8.29g), so the client has one.
    k.db.prepare('UPDATE clients SET nino_enc = ? WHERE id = ?').run(encryptField(NINO, SEALED.clientNino), k.clientId)
    const results: Record<string, unknown> = {}
    const calls: Array<[string, Channel, unknown]> = [
      ['request VAT', 'hmrcAgent.request', { clientId: k.clientId, connectionId: k.connectionId, ...VAT_FACTS }],
      ['request Income Tax', 'hmrcAgent.request', { clientId: k.clientId, connectionId: k.connectionId, ...IT_FACTS, agentType: 'supporting' }],
      ['refresh', 'hmrcAgent.refresh', { clientId: k.clientId }],
      ['check VAT', 'hmrcAgent.check', { clientId: k.clientId, ...VAT_FACTS }],
      ['check Income Tax', 'hmrcAgent.check', { clientId: k.clientId, ...IT_FACTS }],
      ['cancel', 'hmrcAgent.cancel', { id: k.waitingId }],
      ['de-authorise VAT', 'hmrcAgent.deauthorise', { clientId: k.clientId, connectionId: k.connectionId, service: 'MTD-VAT', vrn: VRN }],
      ['de-authorise Income Tax', 'hmrcAgent.deauthorise', { clientId: k.clientId, connectionId: k.connectionId, service: 'MTD-IT', nino: NINO_TYPED, agentType: 'main' }],
      ['authorisation', 'hmrcAgent.authorisation', { clientId: k.clientId }]
    ]
    for (const [name, channel, input] of calls) {
      const r = await k.ipc.call(channel, input as never)
      expect(r, name).toMatchObject({ ok: true })
      results[name] = r
    }
    const values = withheld(k)
    expect(values.filter(([name]) => name.startsWith('fingerprint')).length).toBe(2)
    const leaks: Record<string, string[]> = {}
    for (const [name, r] of Object.entries(results)) {
      const l = found(JSON.stringify(r), values)
      if (l.length > 0) leaks[name] = l
    }
    const events = found(JSON.stringify(k.ipc.events), values)
    if (events.length > 0) leaks.events = events
    const audit = found(JSON.stringify(k.db.prepare("SELECT * FROM audit_log WHERE action LIKE 'hmrcAgent.%'").all()), values)
    if (audit.length > 0) leaks.audit = audit
    expect(leaks).toEqual({})
  })

  it('refuses an identifier that is not HMRC’s shape on its field, before anything is sent, and does not repeat it', async () => {
    const k = agentPractice(null)
    k.signIn('partner')
    sentTo = []
    const badVrn = await k.ipc.call('hmrcAgent.check', { clientId: k.clientId, service: 'MTD-VAT', vrn: '12345', vatRegistrationDate: '2007-05-18' })
    expect(badVrn).toMatchObject({ ok: false, error: { code: 'invalid', field: 'vrn' } })
    const badNino = await k.ipc.call('hmrcAgent.check', { clientId: k.clientId, service: 'MTD-IT', nino: 'QQ123', postcode: 'TS1 1PA' })
    expect(badNino).toMatchObject({ ok: false, error: { code: 'invalid', field: 'nino' } })
    expect(JSON.stringify([badVrn, badNino])).not.toMatch(/12345|QQ123/)
    expect(sentTo).toEqual([])
  })

  it('de-authorises Income Tax with the NINO on the client’s record, never one the window sends (P8.29g; 07 §27.3)', async () => {
    const k = agentPractice(null)
    k.signIn('partner')
    await k.reauth()
    k.db.prepare('UPDATE clients SET nino_enc = ? WHERE id = ?').run(encryptField(NINO, SEALED.clientNino), k.clientId)
    const bodies: string[] = []
    hmrc = async (url, init) => {
      bodies.push(`${url}\n${init.body ?? ''}`)
      return AGENT_ANSWERS(url, init)
    }
    /** Another person's NINO, made up: one the window must not be able to end a relationship with. */
    const OTHER = 'WP472816B'
    // The contract has no `nino` here (P8.29ha); a window that ignored it could still send one.
    await k.ipc.ok('hmrcAgent.deauthorise', { clientId: k.clientId, connectionId: k.connectionId, service: 'MTD-IT', nino: OTHER, agentType: 'main' } as HmrcDeauthoriseInput)
    await k.ipc.ok('hmrcAgent.deauthorise', { clientId: k.clientId, connectionId: k.connectionId, service: 'MTD-IT', agentType: 'supporting' })
    const sent = bodies.filter((b) => b.includes('/deauthorise-client'))
    expect(sent).toHaveLength(2)
    for (const b of sent) {
      expect(b).toContain(NINO)
      expect(b).not.toContain(OTHER)
    }
  })

  it('refuses to de-authorise Income Tax for a client whose record has no NINO, with a sentence, before anything is sent (P8.29g)', async () => {
    const k = agentPractice(null)
    k.signIn('partner')
    await k.reauth()
    sentTo = []
    const r = await k.ipc.call('hmrcAgent.deauthorise', { clientId: k.clientId, connectionId: k.connectionId, service: 'MTD-IT', agentType: 'main' })
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid', field: 'nino' } })
    if (!r.ok) expect(r.error.message).toMatch(/^[A-Z].*\.$/)
    expect(JSON.stringify(r).toLowerCase()).not.toContain(NINO.toLowerCase())
    expect(sentTo).toEqual([])
  })
})

// ── The VAT and payment channels (P8.42a) ───────────────────────────────────

const HMRC_VAT = Object.keys(hmrcChannels).filter((c) => c.startsWith('hmrcVat.') || c.startsWith('hmrcPay.')) as Channel[]

/** A made-up period key, in HMRC's shape: held on the record and sent to HMRC, never returned. */
const PERIOD_KEY = '#Q7K'
/** The tokens HMRC's token endpoint hands back for the VAT channels, made up. */
const VAT_ACCESS_TOKEN = 'made-up-vat-access-token-5e2a91c7d0'
const VAT_REFRESH_TOKEN = 'made-up-vat-refresh-token-08b3f6d2e4'
/** The refresh token the practice's connection holds. */
const VAT_CONNECTION_TOKEN = 'made-up-vat-connection-token-c71d4a9e26'
/** A made-up Pay now journey, and HMRC's page for it (the one address Pay now may open); and one started earlier. */
const JOURNEY = '3f9e2b1c-7a4d-4e5f-8b6c-1d2e3f4a5b6c'
const EARLIER_JOURNEY = '7c1d0e9f-2b3a-4c5d-9e8f-6a7b8c9d0e1f'
/** The practice's own VAT number, made up: the requester HMRC's proof of a check names. */
const PRACTICE_VRN = '666119668'
const PAY_PAGE = `https://tax.gov.uk/payments/start/${JOURNEY}`
const RECEIPT = { processingDate: '2026-11-02T12:00:05.000Z', formBundleNumber: '256660290587', paymentIndicator: 'BANK', chargeRefNumber: 'aCxFaNx0FZsCvyWF' }
const VAT_SCOPES = ['read:vat', 'write:vat']

/** What HMRC does with a POSTed return in these tests: accepts it, or keeps it with the answer lost on the way back. */
let postMode: 'accept' | 'timeout' = 'accept'

/**
 * HMRC's sandbox for the VAT (MTD), Check a UK VAT number and Initiate
 * payment APIs and the token endpoint, every answer made up (shapes after
 * HMRC's OpenAPI files); every answer that may echo the period key does.
 */
const VAT_ANSWERS: HmrcRequest = async (url, init) => {
  const reply = (status: number, body?: unknown) => ({ status, headers: new Headers({ 'Content-Type': 'application/json' }), text: async () => (body === undefined ? '' : JSON.stringify(body)) })
  const path = new URL(url).pathname
  if (path === '/oauth/token') return reply(200, { access_token: VAT_ACCESS_TOKEN, refresh_token: VAT_REFRESH_TOKEN, token_type: 'bearer', expires_in: 14_400, scope: VAT_SCOPES.join(' ') })
  if (init.method === 'POST' && path === `/organisations/vat/${VRN}/returns`) {
    if (postMode === 'timeout') {
      const e = new Error('The operation timed out.')
      e.name = 'TimeoutError'
      throw e
    }
    return reply(201, { ...RECEIPT, periodKey: PERIOD_KEY })
  }
  if (init.method === 'GET' && path === `/organisations/vat/${VRN}/obligations`) return reply(200, { obligations: [{ periodKey: PERIOD_KEY, start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', status: 'O' }] })
  if (init.method === 'GET' && path.startsWith('/organisations/vat/check-vat-number/lookup/')) {
    const proof = path.endsWith(`/${PRACTICE_VRN}`) ? { requester: PRACTICE_VRN, consultationNumber: 'XYZ-123-456' } : {}
    return reply(200, { target: { vatNumber: VRN, name: 'Cedar Vat Ltd', address: { line1: '1 Abbey Road', postcode: 'TS1 1AA', countryCode: 'GB' } }, processingDate: '2026-11-02T12:00:00Z', ...proof })
  }
  if (init.method === 'POST' && path === '/payments/make-payment/pay') return reply(201, { clientJourneyId: JOURNEY, redirectURL: PAY_PAGE })
  if (init.method === 'GET' && path === '/payments/make-payment/status') {
    return reply(200, { clientJourneyId: new URL(url).searchParams.get('clientJourneyId'), taxRegime: 'Vat', amountInPence: 0, paymentStatus: 'InProgress' })
  }
  return reply(404, { code: 'MATCHING_RESOURCE_NOT_FOUND', message: 'A resource with the name in the request can not be found in the API' })
}

interface VatKit extends Kit {
  clientId: number
  connectionId: number
  /** The client's open, ended VAT period. */
  obligationId: number
  /** A Pay now journey started for the client, not settled at HMRC. */
  journeyId: number
}

/** A practice connected to the sandbox, with one VAT client (assigned as given), an open period that has ended, and a payment in progress. */
function vatPractice(assignedTo: Role | null): VatKit {
  const k = practice()
  hmrc = VAT_ANSWERS
  postMode = 'accept'
  const clientId = addClient(k.db, { name: 'Cedar Vat Ltd', assignedTo: assignedTo === null ? null : actorFor(assignedTo).id })
  k.db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(VRN, clientId)
  const connectionId = saveConnection(k.db, { environment: 'sandbox', arn: ARN, scopes: VAT_SCOPES, refreshToken: VAT_CONNECTION_TOKEN, grantedAt: k.clock.now, connectedBy: actorFor('partner').id }).id
  const obligationId = Number(
    k.db
      .prepare(
        `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, period_key)
         VALUES ('sandbox', ?, '2026-07-01', '2026-09-30', '2026-11-07', 'open', ?)`
      )
      .run(clientId, PERIOD_KEY).lastInsertRowid
  )
  const at = k.clock.now.toISOString()
  const journeyId = Number(
    k.db
      .prepare(
        `INSERT INTO hmrc_payment_journeys (environment, client_id, regime, reference_kind, amount_pence, journey_id, status, started_by, started_at, updated_at)
         VALUES ('sandbox', ?, 'Vat', 'vrn', 0, ?, 'InProgress', ?, ?, ?)`
      )
      .run(clientId, EARLIER_JOURNEY, actorFor('partner').id, at, at).lastInsertRowid
  )
  return Object.assign(k, { clientId, connectionId, obligationId, journeyId })
}

/** A return for the kit's period, approved by the client and with the declaration ticked. */
const returnInput = (k: VatKit, o: Record<string, unknown> = {}) => ({
  clientId: k.clientId,
  obligationId: k.obligationId,
  connectionId: k.connectionId,
  boxes: { box1: 10_000, box2: 0, box3: 10_000, box4: 2_000, box5: 8_000, box6: 50_000, box7: 10_000, box8: 0, box9: 0 },
  approval: { approvedOn: '2026-10-30', method: 'Email' },
  declaration: { confirmed: true, version: VAT_AGENT_DECLARATION_VERSION },
  ...o
})

/** A draft for the kit's period, part prepared: boxes 2 and 4 and the client's approval still to come. */
const draftInput = (k: VatKit, o: Record<string, unknown> = {}) => ({
  clientId: k.clientId,
  obligationId: k.obligationId,
  boxes: { box1: 10_000, box2: null, box3: 10_000, box5: 8_000, box6: 50_000, box7: 10_000, box8: 0, box9: 0 },
  ...o
})

/** What each hmrcVat and hmrcPay channel is sent: a working input. */
function vatInput(channel: Channel, k: VatKit): never {
  switch (channel) {
    case 'hmrcVat.client':
    case 'hmrcVat.returnForm':
    case 'hmrcVat.checkNumber':
    case 'hmrcPay.journeys':
      return { clientId: k.clientId } as never
    case 'hmrcVat.submit':
      return returnInput(k) as never
    case 'hmrcVat.saveDraft':
      return draftInput(k) as never
    case 'hmrcVat.checkReturn':
      return { obligationId: k.obligationId, connectionId: k.connectionId } as never
    case 'hmrcPay.start':
      return { clientId: k.clientId, regime: 'Vat' } as never
    case 'hmrcPay.check':
      return { id: k.journeyId } as never
    default:
      throw new Error(`no input for ${channel}`)
  }
}

const verdict = (r: Awaited<ReturnType<TestIpc['call']>>): string => (r.ok ? 'served' : r.error.field === REAUTH_REQUIRED_FIELD ? `${r.error.code}:reauth` : r.error.code)

/** How one channel answers a person, on a practice of its own: 'served', or the refusal's code (with `reauth`), and how many requests reached HMRC's stand-in. */
async function vatAnswer(o: { role: Role; assignedTo: Role | null; channel: Channel; reauth: boolean; input?: (k: VatKit) => unknown }): Promise<{ answer: string; sent: number }> {
  const k = vatPractice(o.assignedTo)
  k.signIn(o.role)
  if (o.reauth) await k.reauth()
  sentTo = []
  const r = await k.ipc.call(o.channel, (o.input ? o.input(k) : vatInput(o.channel, k)) as never)
  const result = { answer: verdict(r), sent: sentTo.length }
  configureHmrcHandlers({})
  setHmrcLimiter(null)
  setLicenceService(null)
  clearAllReauth()
  return result
}

/** A return for the kit's period that HMRC may hold: sent by a partner, the answer lost on the way back. */
async function unsettledReturn(k: VatKit): Promise<void> {
  k.signIn('partner')
  await k.reauth()
  postMode = 'timeout'
  expect(await k.ipc.ok('hmrcVat.submit', returnInput(k) as never)).toMatchObject({ state: 'unknown' })
  postMode = 'accept'
  clearAllReauth()
}

const FILE: Channel = 'hmrcVat.submit'
const CHECK_RETURN: Channel = 'hmrcVat.checkReturn'
/** The channels a member of staff uses on their own clients. */
const STAFF_WORK: Channel[] = ['hmrcVat.client', 'hmrcVat.returnForm', 'hmrcVat.saveDraft', 'hmrcVat.checkNumber', 'hmrcPay.journeys', 'hmrcPay.start', 'hmrcPay.check']

describe('who may use the hmrcVat and hmrcPay channels (07 §30.7)', () => {
  it('covers every hmrcVat and hmrcPay channel, as a member of staff’s work, filing or checking a return', () => {
    expect([...STAFF_WORK, FILE, CHECK_RETURN].sort()).toEqual([...HMRC_VAT].sort())
  })

  it('serves staff on their own clients, without the password asked for again', async () => {
    for (const channel of STAFF_WORK) {
      const a = await vatAnswer({ role: 'staff', assignedTo: 'staff', channel, reauth: false })
      expect(a.answer, channel).toBe('served')
      // The section, the dialog and the journeys are read from the record alone, and a draft is never sent; the rest ask HMRC.
      if (['hmrcVat.client', 'hmrcVat.returnForm', 'hmrcVat.saveDraft', 'hmrcPay.journeys'].includes(channel)) expect(a.sent, channel).toBe(0)
      else expect(a.sent, channel).toBeGreaterThan(0)
    }
  })

  it('refuses staff a client that isn’t theirs, or no one’s, on every channel, before anything reaches HMRC', async () => {
    for (const assignedTo of ['manager', null] as const) {
      for (const channel of HMRC_VAT) {
        expect(await vatAnswer({ role: 'staff', assignedTo, channel, reauth: true }), `${String(assignedTo)} ${channel}`).toEqual({ answer: 'forbidden', sent: 0 })
      }
    }
  })

  it('refuses staff filing and checking a return, even on their own client with the password just entered', async () => {
    for (const channel of [FILE, CHECK_RETURN]) expect(await vatAnswer({ role: 'staff', assignedTo: 'staff', channel, reauth: true }), channel).toEqual({ answer: 'forbidden', sent: 0 })
  })

  for (const role of ['manager', 'partner'] as const) {
    it(`serves a ${role} on every client; filing asks for the password again first, and sends nothing until then`, async () => {
      for (const assignedTo of ['staff', null] as const) {
        for (const channel of [...STAFF_WORK, CHECK_RETURN]) expect(await vatAnswer({ role, assignedTo, channel, reauth: false }), `${String(assignedTo)} ${channel}`).toMatchObject({ answer: 'served' })
        expect(await vatAnswer({ role, assignedTo, channel: FILE, reauth: false }), String(assignedTo)).toEqual({ answer: 'forbidden:reauth', sent: 0 })
        const filed = await vatAnswer({ role, assignedTo, channel: FILE, reauth: true })
        expect(filed.answer, String(assignedTo)).toBe('served')
        expect(filed.sent, String(assignedTo)).toBeGreaterThan(0)
      }
    })
  }

  it('asks again before filing once the proof has run out, and sends nothing', async () => {
    const k = vatPractice(null)
    k.signIn('manager')
    await k.reauth()
    k.clock.set(new Date(k.clock.now.getTime() + (REAUTH_MINUTES + 1) * 60_000).toISOString())
    sentTo = []
    expect(await k.ipc.call(FILE, returnInput(k) as never)).toMatchObject({ ok: false, error: { code: 'forbidden', field: REAUTH_REQUIRED_FIELD } })
    expect(sentTo).toEqual([])
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM vat_returns').get()).toEqual({ n: 0 })
  })

  it('files the return a manager confirmed, and records it', async () => {
    const k = vatPractice('staff')
    k.signIn('manager')
    await k.reauth()
    const r = await k.ipc.ok(FILE, returnInput(k) as never)
    expect(r).toMatchObject({ state: 'accepted', vatReturn: { obligationId: k.obligationId, state: 'accepted', formBundleNumber: RECEIPT.formBundleNumber, declarationVersion: VAT_AGENT_DECLARATION_VERSION } })
    expect(sentTo.filter((u) => u.endsWith('/returns'))).toHaveLength(1)
    expect(k.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'hmrcVat.submit' AND client_id = ?").get(k.clientId)).toEqual({ n: 1 })
  })
})

describe('sending while an earlier attempt’s outcome isn’t known (07 §28, §30.7)', () => {
  it('holds the period for everyone until it is settled', async () => {
    const k = vatPractice(null)
    await unsettledReturn(k)
    for (const role of ['manager', 'partner'] as const) {
      k.signIn(role)
      await k.reauth()
      sentTo = []
      expect(await k.ipc.call(FILE, returnInput(k) as never), role).toMatchObject({ ok: false, error: { code: 'conflict', field: 'obligationId' } })
      expect(sentTo, role).toEqual([])
    }
  })

  it('refuses a manager’s override, even with the password just entered, and sends nothing', async () => {
    const k = vatPractice(null)
    await unsettledReturn(k)
    k.signIn('manager')
    await k.reauth()
    sentTo = []
    expect(await k.ipc.call(FILE, returnInput(k, { override: true }) as never)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(sentTo).toEqual([])
    expect(k.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'hmrcVat.override'").get()).toEqual({ n: 0 })
  })

  it('asks a partner for the password again before an override, then sends once and records the override', async () => {
    const k = vatPractice(null)
    await unsettledReturn(k)
    k.signIn('partner')
    sentTo = []
    expect(await k.ipc.call(FILE, returnInput(k, { override: true }) as never)).toMatchObject({ ok: false, error: { code: 'forbidden', field: REAUTH_REQUIRED_FIELD } })
    expect(sentTo).toEqual([])
    await k.reauth()
    expect(await k.ipc.ok(FILE, returnInput(k, { override: true }) as never)).toMatchObject({ state: 'accepted' })
    expect(sentTo.filter((u) => u.endsWith('/returns'))).toHaveLength(1)
    expect(k.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'hmrcVat.override'").get()).toEqual({ n: 1 })
  })

  it('tells the screen who may file and who may override', async () => {
    const k = vatPractice('staff')
    for (const [role, canFile, canOverride] of [['staff', false, false], ['manager', true, false], ['partner', true, true]] as const) {
      k.signIn(role)
      expect(await k.ipc.ok('hmrcVat.client', { clientId: k.clientId }), role).toMatchObject({ canFile, canOverride })
      expect(await k.ipc.ok('hmrcVat.returnForm', { clientId: k.clientId }), role).toMatchObject({ canFile, canOverride })
    }
  })
})

describe('inputs the hmrcVat and hmrcPay channels refuse (07 §33)', () => {
  const cases: Array<[string, Channel, (k: VatKit) => unknown, string, string]> = [
    ['no client', 'hmrcVat.client', () => ({}), 'invalid', 'clientId'],
    ['a client that isn’t a number', 'hmrcVat.returnForm', () => ({ clientId: 'Cedar' }), 'invalid', 'clientId'],
    ['a client that isn’t whole', 'hmrcPay.journeys', () => ({ clientId: 1.5 }), 'invalid', 'clientId'],
    ['a box in fractions of a penny', FILE, (k) => returnInput(k, { boxes: { ...returnInput(k).boxes, box1: 100.5 } }), 'invalid', 'box1'],
    ['a box missing', FILE, (k) => returnInput(k, { boxes: { box1: 10_000 } }), 'invalid', 'box2'],
    ['a draft with no VAT period', 'hmrcVat.saveDraft', (k) => draftInput(k, { obligationId: undefined }), 'invalid', 'obligationId'],
    ['a draft box in fractions of a penny', 'hmrcVat.saveDraft', (k) => draftInput(k, { boxes: { box1: 100.5 } }), 'invalid', 'box1'],
    ['a draft box 6 with pence', 'hmrcVat.saveDraft', (k) => draftInput(k, { boxes: { box6: 50_050 } }), 'invalid', 'box6'],
    ['a draft approval date that isn’t a date', 'hmrcVat.saveDraft', (k) => draftInput(k, { approval: { approvedOn: '30/10/2026' } }), 'invalid', 'approval.approvedOn'],
    ['no client approval', FILE, (k) => returnInput(k, { approval: undefined }), 'invalid', 'approval'],
    ['an approval date that isn’t a date', FILE, (k) => returnInput(k, { approval: { approvedOn: '30/10/2026', method: 'Email' } }), 'invalid', 'approval.approvedOn'],
    ['an override that isn’t yes or no', FILE, (k) => returnInput(k, { override: 'yes' }), 'invalid', 'override'],
    ['the declaration not ticked', FILE, (k) => returnInput(k, { declaration: { confirmed: false, version: VAT_AGENT_DECLARATION_VERSION } }), 'invalid', 'declaration'],
    ['a declaration other than the one shown', FILE, (k) => returnInput(k, { declaration: { confirmed: true, version: 'made-up-version' } }), 'conflict', 'declaration'],
    ['no VAT period to check', CHECK_RETURN, (k) => ({ connectionId: k.connectionId }), 'invalid', 'obligationId'],
    ['a proof request that isn’t yes or no', 'hmrcVat.checkNumber', (k) => ({ clientId: k.clientId, withProof: 'please' }), 'invalid', 'withProof'],
    ['a tax that isn’t VAT or Self Assessment', 'hmrcPay.start', (k) => ({ clientId: k.clientId, regime: 'CorporationTax' }), 'invalid', 'regime'],
    ['an amount below nothing', 'hmrcPay.start', (k) => ({ clientId: k.clientId, regime: 'Vat', amountPence: -100 }), 'invalid', 'amountPence'],
    ['a payment that isn’t an id', 'hmrcPay.check', () => ({ id: 'latest' }), 'invalid', 'id']
  ]

  it('refuses each on its field, sends nothing, records nothing and keeps no return', async () => {
    const k = vatPractice(null)
    k.signIn('partner')
    await k.reauth()
    const before = k.ipc.auditCount()
    for (const [name, channel, input, code, field] of cases) {
      sentTo = []
      expect(await k.ipc.call(channel, input(k) as never), name).toMatchObject({ ok: false, error: { code, field } })
      expect(sentTo, name).toEqual([])
    }
    expect(k.ipc.auditCount()).toBe(before)
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM vat_returns').get()).toEqual({ n: 0 })
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM vat_return_drafts').get()).toEqual({ n: 0 })
    expect(opened).toEqual([])
  })

  it('refuses a period that has not ended yet before anything is sent', async () => {
    const k = vatPractice(null)
    k.db.prepare("UPDATE vat_obligations SET period_end = '2026-12-31', due_date = '2027-02-07' WHERE id = ?").run(k.obligationId)
    k.signIn('partner')
    await k.reauth()
    sentTo = []
    expect(await k.ipc.call(FILE, returnInput(k) as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'obligationId' } })
    expect(sentTo).toEqual([])
  })
})

describe('the hmrcVat and hmrcPay channels while read-only (07 §30.7, OD-37)', () => {
  const WRITES = HMRC_VAT.filter((c) => CHANNELS[c].kind === 'write')

  it('flags none of the writes as allowed', () => {
    expect([...WRITES].sort()).toEqual(['hmrcPay.check', 'hmrcPay.start', 'hmrcVat.checkNumber', 'hmrcVat.checkReturn', 'hmrcVat.saveDraft', 'hmrcVat.submit'])
    expect(WRITES.filter((c) => CHANNELS[c].allowWhenReadOnly)).toEqual([])
  })

  it('refuses a partner every write, with the password just entered, sends nothing and records nothing; the section, the dialog and the payments still show', async () => {
    const k = vatPractice(null)
    k.clock.days(61) // the trial has ended
    k.signIn('partner')
    await k.reauth()
    expect(isReadOnly()).toBe(true)
    sentTo = []
    const before = k.ipc.auditCount()
    for (const channel of WRITES) expect(await k.ipc.call(channel, vatInput(channel, k)), channel).toMatchObject({ ok: false, error: { code: 'read_only' } })
    expect(sentTo).toEqual([])
    expect(opened).toEqual([])
    expect(k.ipc.auditCount()).toBe(before)
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM vat_returns').get()).toEqual({ n: 0 })
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM vat_return_drafts').get()).toEqual({ n: 0 })
    expect(await k.ipc.ok('hmrcVat.client', { clientId: k.clientId })).toMatchObject({ clientId: k.clientId, obligations: [{ id: k.obligationId }] })
    expect(await k.ipc.ok('hmrcVat.returnForm', { clientId: k.clientId })).toMatchObject({ clientId: k.clientId, periods: [{ obligationId: k.obligationId }] })
    expect(await k.ipc.ok('hmrcPay.journeys', { clientId: k.clientId })).toMatchObject({ clientId: k.clientId, journeys: [{ id: k.journeyId }] })
  })

  it('still shows a draft prepared before the practice became read-only, and refuses a change to it', async () => {
    const k = vatPractice('staff')
    k.signIn('staff')
    await k.ipc.ok('hmrcVat.saveDraft', draftInput(k) as never)
    k.clock.days(61) // the trial has ended
    k.signIn('staff')
    expect(isReadOnly()).toBe(true)
    expect(await k.ipc.call('hmrcVat.saveDraft', draftInput(k, { boxes: { box1: 99_900 } }) as never)).toMatchObject({ ok: false, error: { code: 'read_only' } })
    expect((await k.ipc.ok('hmrcVat.returnForm', { clientId: k.clientId })).periods[0].draft).toMatchObject({ boxes: { box1: 10_000 } })
  })
})

describe('a prepared VAT return draft, saved and brought back with the dialog (P8.45h; OD-68 (a), 07 §30.3, §30.7)', () => {
  const EMPTY = { box1: null, box2: null, box3: null, box4: null, box5: null, box6: null, box7: null, box8: null, box9: null }

  it('opens the dialog with no draft before one is saved', async () => {
    const k = vatPractice('staff')
    k.signIn('staff')
    expect((await k.ipc.ok('hmrcVat.returnForm', { clientId: k.clientId })).periods).toMatchObject([{ obligationId: k.obligationId, draft: null }])
  })

  it('keeps what staff prepared, blanks included, sends nothing, and gives a manager the draft with who prepared it and when', async () => {
    const k = vatPractice('staff')
    k.signIn('staff')
    sentTo = []
    const saved = await k.ipc.ok('hmrcVat.saveDraft', draftInput(k) as never)
    const preparedAt = k.clock.now.toISOString()
    const expected = {
      clientId: k.clientId,
      obligationId: k.obligationId,
      boxes: { ...EMPTY, box1: 10_000, box3: 10_000, box5: 8_000, box6: 50_000, box7: 10_000, box8: 0, box9: 0 },
      approval: { approvedOn: null, method: null, documentId: null },
      preparedBy: { id: actorFor('staff').id, name: actorFor('staff').name },
      preparedAt,
      updatedBy: { id: actorFor('staff').id, name: actorFor('staff').name },
      updatedAt: preparedAt
    }
    expect(saved).toEqual(expected)
    expect(sentTo).toEqual([])

    // A manager, as on another PC, opens the same draft and carries it on; who prepared it stays.
    k.clock.days(1)
    k.signIn('manager')
    const form = await k.ipc.ok('hmrcVat.returnForm', { clientId: k.clientId })
    expect(form.periods).toHaveLength(1)
    expect(form.periods[0].draft).toEqual(expected)
    const carried = await k.ipc.ok('hmrcVat.saveDraft', draftInput(k, { boxes: { ...expected.boxes, box2: 0, box4: 2_000 }, approval: { approvedOn: '2026-10-30', method: 'Email' } }) as never)
    expect(carried).toMatchObject({
      boxes: { box2: 0, box4: 2_000 },
      approval: { approvedOn: '2026-10-30', method: 'Email', documentId: null },
      preparedBy: { id: actorFor('staff').id },
      preparedAt,
      updatedBy: { id: actorFor('manager').id, name: actorFor('manager').name },
      updatedAt: k.clock.now.toISOString()
    })
    expect((await k.ipc.ok('hmrcVat.returnForm', { clientId: k.clientId })).periods[0].draft).toEqual(carried)
    expect(sentTo).toEqual([])
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM vat_return_drafts').get()).toEqual({ n: 1 })
  })

  it('records a draft once when it is prepared and once when another person takes it over, never per save and never with a figure', async () => {
    const k = vatPractice('staff')
    const audits = (): Array<{ actor_id: number }> => k.db.prepare("SELECT * FROM audit_log WHERE action = 'hmrcVat.saveDraft' AND client_id = ? ORDER BY id").all(k.clientId) as Array<{ actor_id: number }>
    k.signIn('staff')
    await k.ipc.ok('hmrcVat.saveDraft', draftInput(k) as never)
    await k.ipc.ok('hmrcVat.saveDraft', draftInput(k, { boxes: { box1: 12_345_67 } }) as never)
    expect(audits()).toHaveLength(1)
    k.signIn('manager')
    await k.ipc.ok('hmrcVat.saveDraft', draftInput(k, { boxes: { box1: 12_345_67 } }) as never)
    await k.ipc.ok('hmrcVat.saveDraft', draftInput(k, { boxes: { box1: 12_345_67, box4: 76_543_21 } }) as never)
    expect(audits().map((a) => a.actor_id)).toEqual([actorFor('staff').id, actorFor('manager').id])
    const text = JSON.stringify(audits())
    for (const figure of ['1234567', '7654321', '10000', PERIOD_KEY]) expect(text, figure).not.toContain(figure)
  })

  it('names the period by its obligation, never by a period key, in what it takes and what it gives', async () => {
    const k = vatPractice('staff')
    k.signIn('staff')
    const saved = await k.ipc.call('hmrcVat.saveDraft', draftInput(k) as never)
    const form = await k.ipc.call('hmrcVat.returnForm', { clientId: k.clientId })
    expect(saved).toMatchObject({ ok: true })
    for (const r of [saved, form]) {
      expect(JSON.stringify(r)).not.toContain(PERIOD_KEY)
      expect(JSON.stringify(r).toLowerCase()).not.toContain('periodkey')
    }
    // A period key in place of the obligation is refused on the field.
    expect(await k.ipc.call('hmrcVat.saveDraft', draftInput(k, { obligationId: PERIOD_KEY }) as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'obligationId' } })
    expect(await k.ipc.call('hmrcVat.saveDraft', { ...draftInput(k, { obligationId: undefined }), periodKey: PERIOD_KEY } as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'obligationId' } })
  })

  it('refuses a draft for another client’s period', async () => {
    const k = vatPractice(null)
    const other = addClient(k.db, { name: 'Dogwood Vat Ltd', assignedTo: null })
    k.signIn('manager')
    expect(await k.ipc.call('hmrcVat.saveDraft', draftInput(k, { clientId: other }) as never)).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM vat_return_drafts').get()).toEqual({ n: 0 })
  })

  it('takes no draft for a period whose return may be with HMRC, and drops the draft once HMRC accepts the return', async () => {
    const k = vatPractice(null)
    k.signIn('partner')
    await k.ipc.ok('hmrcVat.saveDraft', draftInput(k) as never)
    await unsettledReturn(k)
    k.signIn('partner')
    expect(await k.ipc.call('hmrcVat.saveDraft', draftInput(k) as never)).toMatchObject({ ok: false, error: { code: 'conflict', field: 'obligationId' } })
    // The draft is still there while the outcome isn't known.
    expect((await k.ipc.ok('hmrcVat.returnForm', { clientId: k.clientId })).periods[0]).toMatchObject({ blocked: true, draft: { boxes: { box1: 10_000 } } })
    await k.reauth()
    expect(await k.ipc.ok('hmrcVat.submit', returnInput(k, { override: true }) as never)).toMatchObject({ state: 'accepted' })
    expect(k.db.prepare('SELECT COUNT(*) AS n FROM vat_return_drafts').get()).toEqual({ n: 0 })
    expect(await k.ipc.call('hmrcVat.saveDraft', draftInput(k) as never)).toMatchObject({ ok: false, error: { code: 'conflict', field: 'obligationId' } })
  })
})

describe('the running sync schedule reads Pay now journeys left in progress (P8.60ca; 07 §25.1, §26.4)', () => {
  it('records HMRC’s status of a journey whose tab was closed', async () => {
    const k = vatPractice(null)
    startJobs({ db: k.db, log: k.ipc.log, now: () => k.clock.now, emit: () => undefined })
    try {
      const s = hmrcSyncSchedule()
      expect(s).not.toBeNull()
      await s?.tick()
    } finally {
      stopJobs()
    }
    const row = k.db.prepare('SELECT status, status_checked_at FROM hmrc_payment_journeys WHERE id = ?').get(k.journeyId) as { status: string; status_checked_at: string | null }
    // The job's schedule keeps the wall clock; what matters is that HMRC was asked and its answer recorded.
    expect(row.status).toBe('InProgress')
    expect(row.status_checked_at).not.toBeNull()
  })
})

describe('what the hmrcVat and hmrcPay channels give back (07 §26.6, §30.2)', () => {
  /** What must never come back: the tokens, the secret, the period key and HMRC's payment page. */
  const WITHHELD: Array<[string, string]> = [
    ['secret', CREDENTIALS.sandboxClientSecret],
    ['connection refresh token', VAT_CONNECTION_TOKEN],
    ['access token', VAT_ACCESS_TOKEN],
    ['refresh token', VAT_REFRESH_TOKEN],
    ['period key', PERIOD_KEY],
    ['payment page', PAY_PAGE]
  ]
  const found = (text: string): string[] => WITHHELD.filter(([, v]) => text.includes(v)).map(([name]) => name)

  it('sends the period key and the access token where they belong, and opens HMRC’s page, so a scan that finds nothing means something', async () => {
    const k = vatPractice(null)
    k.signIn('partner')
    await k.reauth()
    const sent: string[] = []
    hmrc = async (url, init) => {
      sent.push(`${url}\n${JSON.stringify(init.headers)}\n${init.body ?? ''}`)
      return VAT_ANSWERS(url, init)
    }
    await k.ipc.ok(FILE, returnInput(k) as never)
    await k.ipc.ok('hmrcPay.start', { clientId: k.clientId, regime: 'Vat' })
    const all = sent.join('\n')
    expect(all).toContain(PERIOD_KEY)
    expect(all).toContain(VAT_ACCESS_TOKEN)
    expect(opened).toEqual([PAY_PAGE])
  })

  it('returns none from any channel, for any outcome, nor raises one in an event or writes one into the audit log', async () => {
    const k = vatPractice(null)
    k.signIn('partner')
    await k.reauth()
    const results: Record<string, unknown> = {}
    const call = async (name: string, channel: Channel, input: unknown): Promise<void> => {
      const r = await k.ipc.call(channel, input as never)
      expect(r, name).toMatchObject({ ok: true })
      results[name] = r
    }
    await call('section', 'hmrcVat.client', { clientId: k.clientId })
    await call('save a draft', 'hmrcVat.saveDraft', draftInput(k))
    await call('dialog', 'hmrcVat.returnForm', { clientId: k.clientId })
    postMode = 'timeout'
    await call('file, not answered', FILE, returnInput(k))
    postMode = 'accept'
    await call('check the return', CHECK_RETURN, { obligationId: k.obligationId, connectionId: k.connectionId })
    await call('file, overriding', FILE, returnInput(k, { override: true }))
    await call('check the number', 'hmrcVat.checkNumber', { clientId: k.clientId })
    k.db.prepare('UPDATE firm SET vat_number = ? WHERE id = 1').run(PRACTICE_VRN)
    await call('check the number with proof', 'hmrcVat.checkNumber', { clientId: k.clientId, withProof: true })
    await call('pay now', 'hmrcPay.start', { clientId: k.clientId, regime: 'Vat' })
    await call('check the payment', 'hmrcPay.check', { id: k.journeyId })
    await call('payments', 'hmrcPay.journeys', { clientId: k.clientId })
    await call('section after', 'hmrcVat.client', { clientId: k.clientId })
    // The dialog carries the declaration it shows, and its version, from vat-return.ts.
    expect(results.dialog).toMatchObject({ ok: true, data: { declaration: { text: VAT_AGENT_DECLARATION, version: VAT_AGENT_DECLARATION_VERSION } } })
    const leaks: Record<string, string[]> = {}
    for (const [name, r] of Object.entries(results)) {
      const l = found(JSON.stringify(r))
      if (l.length > 0) leaks[name] = l
    }
    const events = found(JSON.stringify(k.ipc.events))
    if (events.length > 0) leaks.events = events
    const audit = found(JSON.stringify(k.db.prepare("SELECT * FROM audit_log WHERE action LIKE 'hmrcVat.%' OR action LIKE 'hmrcPay.%'").all()))
    if (audit.length > 0) leaks.audit = audit
    expect(leaks).toEqual({})
  })
})

describe('HMRC’s deadline fact source, registered with the handlers (P8.59a; 07 §27.1, OD-47, OD-49)', () => {
  const VRN = '300000003'

  /** A made-up VAT client added through the clients channels, with HMRC's authorisation and obligations as the sync would leave them, confirmed. */
  async function fedClient(k: Kit, name: string): Promise<number> {
    k.signIn('partner')
    const { id } = await k.ipc.ok('clients.quickAdd', { name, type: 'company', assignedToId: null })
    await k.ipc.ok('clients.update', { id, values: { vatNumber: VRN, vatStagger: '1', yearEnd: { month: 3, day: 31 } } })
    await k.ipc.ok('clients.saveService', { clientId: id, values: { service: 'vat', frequency: 'annual' } })
    const at = k.clock.now.toISOString()
    k.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('sandbox', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
      )
      .run(id, vatFingerprint(VRN), at, at, at)
    k.db
      .prepare(
        `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at)
         VALUES ('sandbox', ?, '2026-07-01', '2026-09-30', '2026-11-07', 'open', NULL, '26A3', ?, ?)`
      )
      .run(id, at, at)
    confirmHmrcIdentity(k.db, actorFor('partner'), { environment: 'sandbox', clientId: id, now: k.clock.now })
    return id
  }
  const hmrcRows = (db: Db, clientId: number): string[] =>
    (db.prepare("SELECT period_end FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND rule GLOB 'vat.hmrc@*' ORDER BY period_end").all(clientId) as Array<{ period_end: string }>).map(
      (r) => r.period_end
    )
  const work = (db: Db, clientId: number, now: Date): void => void regenerateDeadlines(db, clientId, { actor: HMRC_ACTOR, now, trigger: 'sync' })

  it('feeds a confirmed client’s obligations to the deadline rules in a development build', async () => {
    const k = practice({ development: true })
    setSetting(k.db, 'hmrc', 'feeds_deadlines', 'all')
    setSetting(k.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(k.db, savedFeedEnvironment(k.db)))
    const alder = await fedClient(k, 'Alder Bakeries Ltd')
    work(k.db, alder, k.clock.now)
    expect(hmrcRows(k.db, alder)).toEqual(['2026-09-30'])
  })

  it('gives the client’s VAT section the feed’s stopped state, with why and since when (P8.59ha; 07 §30.2, OD-48)', async () => {
    const k = practice({ development: true })
    setSetting(k.db, 'hmrc', 'feeds_deadlines', 'all')
    setSetting(k.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(k.db, savedFeedEnvironment(k.db)))
    const alder = await fedClient(k, 'Alder Bakeries Ltd')
    const { id: birch } = await k.ipc.ok('clients.quickAdd', { name: 'Birch Joinery Ltd', type: 'company', assignedToId: null })
    work(k.db, alder, k.clock.now)
    const live = { stopped: false, why: null, since: null }
    expect((await k.ipc.ok('hmrcVat.client', { clientId: alder })).feed).toEqual(live)
    setSetting(k.db, 'hmrc', 'feeds_deadlines', 'off')
    const stopped = (await k.ipc.ok('hmrcVat.client', { clientId: alder })).feed
    expect(stopped).toMatchObject({ stopped: true, since: null })
    expect(stopped.why).toMatch(/switched off in Settings → HMRC/)
    expect((await k.ipc.ok('hmrcVat.client', { clientId: birch })).feed).toEqual(live)
  })

  it('never feeds the sandbox’s obligations in a packaged build', async () => {
    const k = practice()
    setSetting(k.db, 'hmrc', 'feeds_deadlines', 'all')
    setSetting(k.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(k.db, savedFeedEnvironment(k.db)))
    const alder = await fedClient(k, 'Alder Bakeries Ltd')
    work(k.db, alder, k.clock.now)
    expect(hmrcRows(k.db, alder)).toEqual([])
  })

  it('raises vat_number_shared when a second client is given the same VAT number', async () => {
    const k = practice({ development: true })
    const alder = await fedClient(k, 'Alder Bakeries Ltd')
    const { id: birch } = await k.ipc.ok('clients.quickAdd', { name: 'Birch Joinery Ltd', type: 'company', assignedToId: null })
    expect(k.db.prepare('SELECT count(*) AS n FROM data_issues WHERE dedupe_key = ?').get(sharedIssueKey(alder))).toEqual({ n: 0 })
    await k.ipc.ok('clients.update', { id: birch, values: { vatNumber: `GB${VRN}` } })
    for (const id of [alder, birch]) {
      expect(k.db.prepare('SELECT kind, status FROM data_issues WHERE dedupe_key = ?').get(sharedIssueKey(id))).toEqual({ kind: 'vat_number_shared', status: 'open' })
    }
  })
})

// ── HMRC's suggestions, the identity and the shared VAT number (P8.62b) ──────

const HMRC_SYNC: Channel[] = ['hmrcSync.identity', 'hmrcSync.checkIdentityChange', 'hmrcSync.suggestions', 'hmrcSync.applySuggestion', 'hmrcSync.confirmIdentity', 'hmrcSync.chooseVatFiler']
/**
 * The sync's own channels (C10.13b, P8.63b; 07 §33): Settings → HMRC's Sync
 * and Coverage and the client file's refresh. Their handlers are tested in
 * their own section (P8.63c), so the checks below leave them out by name; any
 * other hmrcSync channel still has to be one of the client file's five.
 */
const SYNC_OWN: readonly string[] = [
  'hmrcSync.status',
  'hmrcSync.syncNow',
  'hmrcSync.refreshClient',
  'hmrcSync.shadowDiff',
  'hmrcSync.markExplained',
  'hmrcSync.signOff',
  'hmrcSync.setFeed',
  'hmrcSync.setPilot',
  'hmrcSync.held',
  'hmrcSync.acceptHeld',
  'hmrcSync.rejectHeld',
  'hmrcSync.report',
  'hmrcSync.coverage'
]
/** The business HMRC returns for the sync kit's VAT number, made up. */
const HMRC_BUSINESS = 'ALDER BAKERIES LIMITED'
const SYNC_VRN = '400000004'

interface SyncKit extends Kit {
  clientId: number
}

/** A row of the client's record, as these tests compare it. */
const clientRecord = (k: SyncKit) => k.db.prepare('SELECT name, vat_number, vat_stagger, vat_scheme, vat_registered_on, mtd_vat FROM clients WHERE id = ?').get(k.clientId)
const servicesOf = (k: SyncKit) => k.db.prepare('SELECT service, frequency, starts_on, ends_on, active FROM client_services WHERE client_id = ? ORDER BY id').all(k.clientId)
const auditActions = (k: SyncKit, after: number): string[] =>
  (k.db.prepare('SELECT action FROM audit_log WHERE id > ? ORDER BY id').all(after) as Array<{ action: string }>).map((r) => r.action)
const lastAuditId = (k: SyncKit): number => (k.db.prepare('SELECT coalesce(max(id), 0) AS n FROM audit_log').get() as { n: number }).n

/**
 * A practice on the sandbox with one VAT client (assigned as given) on
 * stagger 1 with the VAT service running, and HMRC's rows as the sync would
 * leave them: the authorisation for its VAT number, two quarters showing
 * stagger 2, and the business details with a registration date. The identity
 * is confirmed when asked. Nothing reaches HMRC.
 */
function syncPractice(assignedTo: Role | null, o: { confirmed?: boolean } = {}): SyncKit {
  const k = practice()
  const clientId = addClient(k.db, { name: 'Alder Bakeries Ltd', assignedTo: assignedTo === null ? null : actorFor(assignedTo).id })
  k.db.prepare(`UPDATE clients SET vat_number = ?, vat_stagger = '1' WHERE id = ?`).run(SYNC_VRN, clientId)
  k.db.prepare(`INSERT INTO client_services (client_id, service, frequency, active) VALUES (?, 'vat', 'quarterly', 1)`).run(clientId)
  const at = k.clock.now.toISOString()
  k.db
    .prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('sandbox', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
    )
    .run(clientId, vatFingerprint(SYNC_VRN), at, at, at)
  const period = k.db.prepare(
    `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES ('sandbox', ?, ?, ?, ?, 'fulfilled', ?, ?, ?, ?)`
  )
  period.run(clientId, '2026-02-01', '2026-04-30', '2026-06-07', '2026-06-01', '26B1', at, at)
  period.run(clientId, '2026-05-01', '2026-07-31', '2026-09-07', '2026-09-01', '26B2', at, at)
  k.db
    .prepare(
      `INSERT INTO vat_customer_info (environment, client_id, effective_registration_date, frs_category, frs_start_date, business_name, first_seen_at, last_seen_at) VALUES ('sandbox', ?, '2019-04-01', NULL, NULL, ?, ?, ?)`
    )
    .run(clientId, HMRC_BUSINESS, at, at)
  if (o.confirmed) confirmHmrcIdentity(k.db, actorFor('partner'), { environment: 'sandbox', clientId, now: k.clock.now })
  return Object.assign(k, { clientId })
}

/** What each hmrcSync channel is sent: a working input. */
function syncInput(channel: Channel, k: SyncKit): never {
  switch (channel) {
    case 'hmrcSync.identity':
    case 'hmrcSync.suggestions':
    case 'hmrcSync.chooseVatFiler':
      return { clientId: k.clientId } as never
    case 'hmrcSync.checkIdentityChange':
      return { clientId: k.clientId, vatNumber: SYNC_VRN, name: 'Alder Bakeries Ltd', tradingName: null, vatRegisteredOn: null } as never
    case 'hmrcSync.confirmIdentity':
      return { clientId: k.clientId, businessName: HMRC_BUSINESS } as never
    case 'hmrcSync.applySuggestion':
      return { clientId: k.clientId, id: 'vatStagger', value: '2' } as never
    default:
      throw new Error(`no input for ${channel}`)
  }
}

/** How one channel answers a person, on a practice of its own (the identity confirmed for applying): 'served', or the refusal's code, and how many requests reached HMRC's stand-in. A refusal leaves the record and the audit log as they were. */
async function syncAnswer(o: { role: Role; assignedTo: Role | null; channel: Channel }): Promise<{ answer: string; sent: number }> {
  const k = syncPractice(o.assignedTo, { confirmed: o.channel === 'hmrcSync.applySuggestion' })
  k.signIn(o.role)
  sentTo = []
  const before = { record: clientRecord(k), audit: k.ipc.auditCount() }
  const r = await k.ipc.call(o.channel, syncInput(o.channel, k))
  const answer = verdict(r)
  if (!r.ok) expect({ record: clientRecord(k), audit: k.ipc.auditCount() }, `${o.role} ${o.channel}`).toEqual(before)
  const result = { answer, sent: sentTo.length }
  configureHmrcHandlers({})
  setHmrcLimiter(null)
  setLicenceService(null)
  clearAllReauth()
  return result
}

/** The channels a member of staff uses on their own clients, and the two a manager's or a partner's. */
const SYNC_STAFF_WORK: Channel[] = ['hmrcSync.identity', 'hmrcSync.checkIdentityChange', 'hmrcSync.suggestions', 'hmrcSync.applySuggestion']
const SYNC_DECISIONS: Channel[] = ['hmrcSync.confirmIdentity', 'hmrcSync.chooseVatFiler']

describe('who may use the hmrcSync channels (P8.62b; 07 §30.7, OD-36, OD-49)', () => {
  it('covers every hmrcSync channel, as a look, a member of staff’s change or a manager’s decision', () => {
    expect(HMRC_SYNC.filter((c) => SYNC_OWN.includes(c))).toEqual([])
    expect([...HMRC_SYNC].sort()).toEqual((Object.keys(hmrcChannels).filter((c) => c.startsWith('hmrcSync.') && !SYNC_OWN.includes(c)) as Channel[]).sort())
    expect([...SYNC_STAFF_WORK, ...SYNC_DECISIONS].sort()).toEqual([...HMRC_SYNC].sort())
    expect(HMRC_SYNC.filter((c) => CHANNELS[c].kind === 'read').sort()).toEqual(['hmrcSync.checkIdentityChange', 'hmrcSync.identity', 'hmrcSync.suggestions'])
  })

  it('serves staff on their own clients, without the password asked for again, and sends nothing to HMRC', async () => {
    for (const channel of SYNC_STAFF_WORK) expect(await syncAnswer({ role: 'staff', assignedTo: 'staff', channel }), channel).toEqual({ answer: 'served', sent: 0 })
  })

  it('refuses staff the identity confirmation and the shared-VRN choice, even on their own client, and changes nothing', async () => {
    for (const channel of SYNC_DECISIONS) expect(await syncAnswer({ role: 'staff', assignedTo: 'staff', channel }), channel).toEqual({ answer: 'forbidden', sent: 0 })
  })

  it('refuses staff a client that isn’t theirs, or no one’s, on every channel', async () => {
    for (const assignedTo of ['manager', null] as const) {
      for (const channel of HMRC_SYNC) expect(await syncAnswer({ role: 'staff', assignedTo, channel }), `${String(assignedTo)} ${channel}`).toEqual({ answer: 'forbidden', sent: 0 })
    }
  })

  for (const role of ['manager', 'partner'] as const) {
    it(`serves a ${role} on every client and every channel, without the password asked for again`, async () => {
      for (const assignedTo of ['staff', null] as const) {
        for (const channel of HMRC_SYNC) expect(await syncAnswer({ role, assignedTo, channel }), `${String(assignedTo)} ${channel}`).toEqual({ answer: 'served', sent: 0 })
      }
    })
  }

  it('tells the screen whether this person may confirm the identity', async () => {
    const k = syncPractice('staff')
    k.signIn('staff')
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).toMatchObject({
      hmrcBusinessName: HMRC_BUSINESS,
      namesMatch: true,
      confirmed: false,
      canConfirm: false,
      reason: 'Only a manager or partner can confirm the business HMRC returns.'
    })
    k.signIn('manager')
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).toMatchObject({ canConfirm: true, reason: null })
  })
})

describe('the shared VAT number on the client’s HMRC identity (P8.62g; 07 §27.4, §30.2, §30.7, OD-49)', () => {
  /** The sync kit's client (staff's own, ALD001) and a second live client holding the same VAT number (BIR001, nobody's). */
  function sharedPractice(): SyncKit & { birch: number } {
    const k = syncPractice('staff')
    k.db.prepare(`UPDATE clients SET code = 'ALD001' WHERE id = ?`).run(k.clientId)
    const birch = addClient(k.db, { name: 'Birch Joinery Ltd', code: 'BIR001' })
    k.db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(`GB${SYNC_VRN}`, birch)
    return Object.assign(k, { birch })
  }
  const group = (k: SyncKit & { birch: number }) => [
    { id: k.clientId, name: 'Alder Bakeries Ltd (ALD001)' },
    { id: k.birch, name: 'Birch Joinery Ltd (BIR001)' }
  ]

  it('sends null when no other live client holds the number', async () => {
    const k = syncPractice('staff')
    k.signIn('staff')
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).toMatchObject({ shared: null })
  })

  it('shows staff the group on their own client, with the reason they can’t choose, and never the VRN', async () => {
    const k = sharedPractice()
    k.signIn('staff')
    const r = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    expect(r.shared).toEqual({ clients: group(k), filer: null, canChoose: false, reason: 'Only a manager or partner can choose the client that files.' })
    expect(JSON.stringify(r)).not.toContain(SYNC_VRN)
  })

  it('tells a manager or a partner they may choose, on either client', async () => {
    const k = sharedPractice()
    for (const role of ['manager', 'partner'] as const) {
      k.signIn(role)
      for (const id of [k.clientId, k.birch]) {
        expect((await k.ipc.ok('hmrcSync.identity', { clientId: id })).shared, `${role} ${id}`).toEqual({ clients: group(k), filer: null, canChoose: true, reason: null })
      }
    }
  })

  it('names the filer on the next read after a choice, for both clients and for staff', async () => {
    const k = sharedPractice()
    k.signIn('manager')
    expect(await k.ipc.ok('hmrcSync.chooseVatFiler', { clientId: k.birch })).toMatchObject({ filingClientId: k.birch })
    const filer = { id: k.birch, name: 'Birch Joinery Ltd (BIR001)' }
    for (const id of [k.clientId, k.birch]) expect((await k.ipc.ok('hmrcSync.identity', { clientId: id })).shared, String(id)).toMatchObject({ clients: group(k), filer, canChoose: true })
    k.signIn('staff')
    expect((await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).shared).toMatchObject({ filer, canChoose: false })
  })

  it('sends the group with the confirmed identity too', async () => {
    const k = sharedPractice()
    k.signIn('partner')
    const r = await k.ipc.ok('hmrcSync.confirmIdentity', { clientId: k.clientId, businessName: HMRC_BUSINESS })
    expect(r).toMatchObject({ confirmed: true, shared: { clients: group(k), filer: null, canChoose: true, reason: null } })
  })

  it('still refuses staff another client’s identity, the group with it', async () => {
    const k = sharedPractice()
    k.signIn('staff')
    expect(await k.ipc.call('hmrcSync.identity', { clientId: k.birch })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })
})

describe('the warning, the possible matches and the recommended action on the client’s HMRC identity (P8.62l; 07 §27.1, §30.2, OD-78 (c))', () => {
  const NO_NAME = 'HMRC gives no business name for a VAT number. Decide on what is shown: the VAT number, HMRC’s registration date and the client’s authorisation.'
  /** The sync kit's client (staff's own, ALD001) as HMRC's VAT record leaves it: no name, the registration date the record holds too. */
  function namelessPractice(): SyncKit {
    const k = syncPractice('staff')
    k.db.prepare(`UPDATE clients SET code = 'ALD001', vat_registered_on = '2019-04-01' WHERE id = ?`).run(k.clientId)
    k.db.prepare('UPDATE vat_customer_info SET business_name = NULL WHERE client_id = ?').run(k.clientId)
    return k
  }
  const noVrn = (answer: unknown): void => expect(JSON.stringify(answer)).not.toContain(SYNC_VRN)

  it('sends the basis, the facts in words, the warning and the recommendation, and never the VAT number', async () => {
    const named = syncPractice('staff')
    named.signIn('manager')
    const withName = await named.ipc.ok('hmrcSync.identity', { clientId: named.clientId })
    expect(withName).toMatchObject({ basis: 'name', hmrcRegisteredOn: '2019-04-01', possibleMatches: [], otherPossibleMatches: 0 })
    expect(withName.facts?.map((f) => f.id)).toEqual(['name', 'registrationDate', 'postcode', 'authorisation'])
    expect(withName.facts?.[0]).toEqual({ id: 'name', label: 'Business name', record: 'Alder Bakeries Ltd', hmrc: HMRC_BUSINESS, agreement: 'match' })
    noVrn(withName)

    const k = namelessPractice()
    k.signIn('manager')
    const r = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    expect(r).toMatchObject({
      hmrcBusinessName: null,
      basis: 'facts',
      hmrcRegisteredOn: '2019-04-01',
      canConfirm: true,
      reason: null,
      possibleMatches: [],
      otherPossibleMatches: 0,
      recommended: { action: 'confirm', sentence: 'Confirm that this is the client: everything known agrees.' }
    })
    expect(r.warning).toBe(NO_NAME)
    expect(r.facts).toEqual([
      { id: 'name', label: 'Business name', record: 'Alder Bakeries Ltd', hmrc: null, agreement: 'unknown' },
      { id: 'registrationDate', label: 'Registration date', record: '1 Apr 2019', hmrc: '1 Apr 2019', agreement: 'match' },
      { id: 'postcode', label: 'Postcode', record: null, hmrc: null, agreement: 'unknown' },
      { id: 'authorisation', label: 'Authorisation', record: null, hmrc: 'Authorised', agreement: 'match' }
    ])
    noVrn(r)
  })

  it('lets a manager confirm with no name, on the registration date shown, audited, the record left as it was', async () => {
    const k = namelessPractice()
    k.signIn('manager')
    const before = clientRecord(k)
    const mark = lastAuditId(k)
    const shown = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    expect(shown.hmrcBusinessName).toBeNull()
    const r = await k.ipc.ok('hmrcSync.confirmIdentity', { clientId: k.clientId, businessName: shown.hmrcBusinessName, registeredOn: shown.hmrcRegisteredOn })
    expect(r).toMatchObject({ confirmed: true, canConfirm: false, hmrcBusinessName: null, basis: 'facts', warning: NO_NAME })
    expect(clientRecord(k)).toEqual(before)
    expect(auditActions(k, mark)).toEqual(['hmrc.confirmIdentity'])
    noVrn(r)
  })

  it('refuses the confirmation when what was shown has changed, and one with neither a name nor a date', async () => {
    const k = namelessPractice()
    k.signIn('manager')
    const before = { audit: k.ipc.auditCount(), record: clientRecord(k) }
    const refusals: Array<[string, unknown, string, string | undefined]> = [
      ['no name, no date', { clientId: k.clientId, businessName: null }, 'invalid', 'registeredOn'],
      ['a date that isn’t one', { clientId: k.clientId, businessName: null, registeredOn: '1 April 2019' }, 'invalid', 'registeredOn'],
      ['another date than HMRC’s', { clientId: k.clientId, businessName: null, registeredOn: '2019-05-01' }, 'conflict', undefined],
      ['no date where HMRC gives one', { clientId: k.clientId, businessName: null, registeredOn: null }, 'conflict', undefined],
      ['a name where HMRC gives none', { clientId: k.clientId, businessName: HMRC_BUSINESS, registeredOn: '2019-04-01' }, 'conflict', undefined]
    ]
    for (const [name, input, code, field] of refusals) {
      const r = await k.ipc.call('hmrcSync.confirmIdentity', input as never)
      expect(r, name).toMatchObject({ ok: false, error: { code } })
      if (!r.ok) expect(r.error.field, name).toBe(field)
    }
    // HMRC's record changes between the look and the decision.
    const shown = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    k.db.prepare(`UPDATE vat_customer_info SET effective_registration_date = '2020-01-01' WHERE client_id = ?`).run(k.clientId)
    expect(await k.ipc.call('hmrcSync.confirmIdentity', { clientId: k.clientId, businessName: shown.hmrcBusinessName ?? null, registeredOn: shown.hmrcRegisteredOn })).toMatchObject({
      ok: false,
      error: { code: 'conflict', message: expect.stringMatching(/different registration date/) }
    })
    expect({ audit: k.ipc.auditCount(), record: clientRecord(k) }).toEqual(before)
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).toMatchObject({ confirmed: false, canConfirm: true })
  })

  it('lets staff read it all on their own client, and not confirm', async () => {
    const k = namelessPractice()
    k.signIn('staff')
    const r = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    expect(r).toMatchObject({
      basis: 'facts',
      warning: NO_NAME,
      recommended: { action: 'confirm' },
      canConfirm: false,
      reason: 'Only a manager or partner can confirm the business HMRC returns.'
    })
    expect(r.facts).toHaveLength(4)
    const before = k.ipc.auditCount()
    expect(await k.ipc.call('hmrcSync.confirmIdentity', { clientId: k.clientId, businessName: null, registeredOn: r.hmrcRegisteredOn })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(k.ipc.auditCount()).toBe(before)
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).toMatchObject({ confirmed: false })
  })

  it('names a possible match only to a person who may open it, and counts it for the rest', async () => {
    const k = namelessPractice()
    const birch = addClient(k.db, { name: 'Birch Joinery Ltd', code: 'BIR001' })
    k.db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(`GB${SYNC_VRN}`, birch)

    k.signIn('manager')
    const all = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    expect(all.possibleMatches).toEqual([{ id: birch, name: 'Birch Joinery Ltd (BIR001)', shares: ['vatNumber'], sharesText: 'The same VAT number' }])
    expect(all.otherPossibleMatches).toBe(0)
    expect(all.warning).toContain('The same VAT number is on Birch Joinery Ltd (BIR001).')
    expect(all.recommended).toEqual({ action: 'chooseFiler', sentence: 'Choose the client that files for this VAT number: it is on more than one client.' })
    noVrn(all)

    // Birch is nobody's, so staff may not open it: it is counted, and its name is in no sentence.
    k.signIn('staff')
    const own = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    expect(own.possibleMatches).toEqual([])
    expect(own.otherPossibleMatches).toBe(1)
    expect(own.warning).toContain('The same VAT number is on another client.')
    expect(`${own.warning} ${own.recommended?.sentence}`).not.toContain('Birch')
    expect(own.recommended?.action).toBe('chooseFiler')
    noVrn(own)

    // Once it is theirs it is named.
    k.db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(actorFor('staff').id, birch)
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).toMatchObject({ possibleMatches: [{ id: birch, name: 'Birch Joinery Ltd (BIR001)' }], otherPossibleMatches: 0 })
  })
})

describe('an edit checked against the practice’s data before it is saved (P8.62o; OD-78, the owner’s addition; 07 §27.1, §28, §30.7)', () => {
  const OTHER_VRN = '500000005'
  const edit = (k: SyncKit, o: Record<string, unknown> = {}) => ({ clientId: k.clientId, vatNumber: SYNC_VRN, name: 'Alder Bakeries Ltd', tradingName: null, vatRegisteredOn: '2019-04-01', ...o })
  const silent = (answer: unknown, ...numbers: string[]): void => {
    for (const n of numbers) expect(JSON.stringify(answer)).not.toContain(n)
  }

  it('answers an edit that fits with the facts and nothing to warn of, writes nothing and never sends the VAT number back', async () => {
    const k = syncPractice('staff')
    k.signIn('staff')
    sentTo = []
    const before = { record: clientRecord(k), audit: k.ipc.auditCount() }
    const r = await k.ipc.ok('hmrcSync.checkIdentityChange', edit(k, { vatNumber: `GB ${SYNC_VRN.slice(0, 3)} ${SYNC_VRN.slice(3)}` }))
    expect(r).toMatchObject({ clientId: k.clientId, vatNumberChanged: false, hmrcRecord: 'fits', warning: null, possibleMatches: [], otherPossibleMatches: 0 })
    expect(r.facts.map((f) => f.id)).toEqual(['name', 'registrationDate', 'postcode', 'authorisation'])
    expect(r.facts[0]).toMatchObject({ record: 'Alder Bakeries Ltd', hmrc: HMRC_BUSINESS, agreement: 'match' })
    expect(typeof r.recommended.sentence).toBe('string')
    expect(Object.keys(r).sort()).toEqual(['clientId', 'facts', 'hmrcRecord', 'otherPossibleMatches', 'possibleMatches', 'recommended', 'vatNumberChanged', 'warning'])
    silent(r, SYNC_VRN)
    expect({ record: clientRecord(k), audit: k.ipc.auditCount() }).toEqual(before)
    expect(sentTo).toEqual([])

    // The edited values are the ones compared, not the stored ones.
    const moved = await k.ipc.ok('hmrcSync.checkIdentityChange', edit(k, { name: 'Elm Carpentry Ltd', vatRegisteredOn: '2020-01-01' }))
    expect(moved.hmrcRecord).toBe('differs')
    expect(moved.facts.find((f) => f.id === 'registrationDate')).toMatchObject({ agreement: 'differs' })
    expect(moved.warning).not.toBeNull()
    silent(moved, SYNC_VRN)
  })

  it('names another client the edited VAT number or name matches, and says what a changed number does', async () => {
    const k = syncPractice('staff')
    const birch = addClient(k.db, { name: 'Birch Joinery Ltd', code: 'BIR001' })
    k.db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(OTHER_VRN, birch)
    k.signIn('manager')

    const r = await k.ipc.ok('hmrcSync.checkIdentityChange', edit(k, { vatNumber: `GB${OTHER_VRN}` }))
    expect(r).toMatchObject({ vatNumberChanged: true, hmrcRecord: 'otherNumber', otherPossibleMatches: 0 })
    expect(r.possibleMatches).toEqual([{ id: birch, name: 'Birch Joinery Ltd (BIR001)', shares: ['vatNumber'], sharesText: 'The same VAT number' }])
    expect(r.warning).toContain('The VAT number is changing')
    expect(r.warning).toContain('Birch Joinery Ltd (BIR001)')
    silent(r, SYNC_VRN, OTHER_VRN)

    const byName = await k.ipc.ok('hmrcSync.checkIdentityChange', edit(k, { name: 'Birch Joinery Limited' }))
    expect(byName.vatNumberChanged).toBe(false)
    expect(byName.possibleMatches).toMatchObject([{ id: birch, shares: ['name'] }])
    expect(clientRecord(k)).toMatchObject({ name: 'Alder Bakeries Ltd', vat_number: SYNC_VRN })
  })

  it('counts, and never names, a match a member of staff may not open, and refuses them a client that isn’t theirs', async () => {
    const k = syncPractice('staff')
    const birch = addClient(k.db, { name: 'Birch Joinery Ltd', code: 'BIR001' })
    k.db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(OTHER_VRN, birch)
    k.signIn('staff')

    const own = await k.ipc.ok('hmrcSync.checkIdentityChange', edit(k, { vatNumber: OTHER_VRN }))
    expect(own).toMatchObject({ possibleMatches: [], otherPossibleMatches: 1 })
    expect(`${own.warning} ${own.recommended.sentence}`).not.toContain('Birch')
    expect(own.warning).toContain('another client')
    silent(own, SYNC_VRN, OTHER_VRN)

    expect(await k.ipc.call('hmrcSync.checkIdentityChange', { ...edit(k), clientId: birch })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })

  it('still gives the practice’s own matches for a client with no HMRC relationship', async () => {
    const k = practice()
    const elm = addClient(k.db, { name: 'Elm Carpentry Ltd', code: 'ELM001', assignedTo: actorFor('staff').id })
    const oak = addClient(k.db, { name: 'Oak Flooring Ltd', code: 'OAK001', assignedTo: actorFor('staff').id })
    k.db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(OTHER_VRN, oak)
    k.signIn('staff')
    sentTo = []

    const r = await k.ipc.ok('hmrcSync.checkIdentityChange', { clientId: elm, vatNumber: OTHER_VRN, name: 'Oak Flooring Limited', tradingName: null, vatRegisteredOn: null })
    expect(r).toMatchObject({ clientId: elm, vatNumberChanged: true, hmrcRecord: 'otherNumber', otherPossibleMatches: 0 })
    expect(r.possibleMatches).toEqual([{ id: oak, name: 'Oak Flooring Ltd (OAK001)', shares: ['vatNumber', 'name'], sharesText: 'The same VAT number and the same name' }])
    silent(r, OTHER_VRN)

    // With no VAT number at all the name alone is checked, and HMRC has nothing to compare.
    const noNumber = await k.ipc.ok('hmrcSync.checkIdentityChange', { clientId: elm, vatNumber: null, name: 'Elm Carpentry Ltd', tradingName: 'Oak Flooring Ltd', vatRegisteredOn: null })
    expect(noNumber).toMatchObject({ vatNumberChanged: false, hmrcRecord: 'none' })
    expect(noNumber.possibleMatches).toMatchObject([{ id: oak, shares: ['name'] }])
    expect(sentTo).toEqual([])
  })
})

describe('inputs the hmrcSync channels refuse (P8.62b; 07 §33)', () => {
  const cases: Array<[string, Channel, (k: SyncKit) => unknown, string, string | undefined]> = [
    ['no client', 'hmrcSync.identity', () => ({}), 'invalid', 'clientId'],
    ['a client that isn’t a number', 'hmrcSync.suggestions', () => ({ clientId: 'Alder' }), 'invalid', 'clientId'],
    ['a client that isn’t whole', 'hmrcSync.chooseVatFiler', () => ({ clientId: 1.5 }), 'invalid', 'clientId'],
    ['no client to check an edit for', 'hmrcSync.checkIdentityChange', () => ({ vatNumber: SYNC_VRN, name: 'Alder Bakeries Ltd' }), 'invalid', 'clientId'],
    ['an edit with no name', 'hmrcSync.checkIdentityChange', (k) => ({ clientId: k.clientId, vatNumber: SYNC_VRN, name: ' ' }), 'invalid', 'name'],
    ['an edited VAT number too long to be one', 'hmrcSync.checkIdentityChange', (k) => ({ clientId: k.clientId, vatNumber: '4'.repeat(41), name: 'Alder Bakeries Ltd' }), 'invalid', 'vatNumber'],
    ['an edited registration date that isn’t a date', 'hmrcSync.checkIdentityChange', (k) => ({ clientId: k.clientId, name: 'Alder Bakeries Ltd', vatRegisteredOn: '2019-02-30' }), 'invalid', 'vatRegisteredOn'],
    ['no client to confirm', 'hmrcSync.confirmIdentity', () => ({ businessName: HMRC_BUSINESS }), 'invalid', 'clientId'],
    ['no business name', 'hmrcSync.confirmIdentity', (k) => ({ clientId: k.clientId }), 'invalid', 'businessName'],
    ['a business name too long to be one shown', 'hmrcSync.confirmIdentity', (k) => ({ clientId: k.clientId, businessName: 'A'.repeat(201) }), 'invalid', 'businessName'],
    ['a business name other than HMRC’s', 'hmrcSync.confirmIdentity', (k) => ({ clientId: k.clientId, businessName: 'SOMEONE ELSE LTD' }), 'conflict', undefined],
    ['no client to apply to', 'hmrcSync.applySuggestion', () => ({ id: 'vatStagger', value: '2' }), 'invalid', 'clientId'],
    ['a suggestion that isn’t one', 'hmrcSync.applySuggestion', (k) => ({ clientId: k.clientId, id: 'vatNumber', value: '2' }), 'invalid', 'id'],
    ['no suggestion', 'hmrcSync.applySuggestion', (k) => ({ clientId: k.clientId, value: '2' }), 'invalid', 'id'],
    ['a value that is an object', 'hmrcSync.applySuggestion', (k) => ({ clientId: k.clientId, id: 'vatStagger', value: { stagger: 2 } }), 'invalid', 'value'],
    ['a value in fractions', 'hmrcSync.applySuggestion', (k) => ({ clientId: k.clientId, id: 'mtdVat', value: 1.5 }), 'invalid', 'value'],
    ['a value too long to be one shown', 'hmrcSync.applySuggestion', (k) => ({ clientId: k.clientId, id: 'vatStagger', value: '2'.repeat(101) }), 'invalid', 'value']
  ]

  it('refuses each on its field, sends nothing, records nothing and changes nothing', async () => {
    const k = syncPractice(null)
    k.signIn('partner')
    const before = { audit: k.ipc.auditCount(), record: clientRecord(k), services: servicesOf(k) }
    for (const [name, channel, input, code, field] of cases) {
      sentTo = []
      const r = await k.ipc.call(channel, input(k) as never)
      expect(r, name).toMatchObject({ ok: false, error: { code } })
      if (!r.ok) expect(r.error.field, name).toBe(field)
      expect(sentTo, name).toEqual([])
    }
    expect({ audit: k.ipc.auditCount(), record: clientRecord(k), services: servicesOf(k) }).toEqual(before)
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).toMatchObject({ confirmed: false })
  })

  it('refuses the shared-VRN choice for a client without a VAT number HMRC takes, on the client', async () => {
    const k = syncPractice(null)
    k.db.prepare('UPDATE clients SET vat_number = NULL WHERE id = ?').run(k.clientId)
    k.signIn('partner')
    const before = k.ipc.auditCount()
    expect(await k.ipc.call('hmrcSync.chooseVatFiler', { clientId: k.clientId })).toMatchObject({ ok: false, error: { code: 'conflict', field: 'clientId' } })
    expect(k.ipc.auditCount()).toBe(before)
  })
})

describe('the hmrcSync channels while read-only (P8.62b; 07 §30.7, OD-37)', () => {
  const WRITES = HMRC_SYNC.filter((c) => CHANNELS[c].kind === 'write')

  it('flags none of the writes as allowed', () => {
    expect([...WRITES].sort()).toEqual(['hmrcSync.applySuggestion', 'hmrcSync.chooseVatFiler', 'hmrcSync.confirmIdentity'])
    expect(WRITES.filter((c) => CHANNELS[c].allowWhenReadOnly)).toEqual([])
  })

  it('refuses a partner every write, records nothing and changes nothing; the identity and the suggestions still show', async () => {
    for (const confirmed of [false, true]) {
      const k = syncPractice(null, { confirmed })
      k.clock.days(61) // the trial has ended
      k.signIn('partner')
      expect(isReadOnly()).toBe(true)
      const before = { audit: k.ipc.auditCount(), record: clientRecord(k), services: servicesOf(k) }
      for (const channel of WRITES) expect(await k.ipc.call(channel, syncInput(channel, k)), `${String(confirmed)} ${channel}`).toMatchObject({ ok: false, error: { code: 'read_only' } })
      expect({ audit: k.ipc.auditCount(), record: clientRecord(k), services: servicesOf(k) }).toEqual(before)
      expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })).toMatchObject({ hmrcBusinessName: HMRC_BUSINESS, confirmed })
      expect(await k.ipc.ok('hmrcSync.suggestions', { clientId: k.clientId })).toMatchObject({ identityConfirmed: confirmed, suggestions: expect.arrayContaining([expect.objectContaining({ id: 'vatStagger' })]) })
    }
  })
})

describe('what the hmrcSync channels write (P8.62b; 07 §27.1, §27.3, OD-40, OD-49)', () => {
  it('previews and shows the identity without writing anything', async () => {
    const k = syncPractice('staff')
    k.signIn('staff')
    const before = { audit: k.ipc.auditCount(), record: clientRecord(k), services: servicesOf(k) }
    const s = await k.ipc.ok('hmrcSync.suggestions', { clientId: k.clientId })
    expect(s).toMatchObject({ environment: 'sandbox', clientId: k.clientId, identityConfirmed: false })
    expect(s.suggestions.map((x) => x.id)).toEqual(['vatStagger', 'vatRegisteredOn', 'mtdVat'])
    expect(s.suggestions[0]).toMatchObject({ kind: 'change', problem: 'vat_stagger_conflict', value: '2', action: 'Set VAT periods to stagger 2' })
    await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    expect({ audit: k.ipc.auditCount(), record: clientRecord(k), services: servicesOf(k) }).toEqual(before)
  })

  it('applies nothing before a manager or partner confirms the identity', async () => {
    const k = syncPractice('staff')
    k.signIn('staff')
    const before = { audit: k.ipc.auditCount(), record: clientRecord(k) }
    expect(await k.ipc.call('hmrcSync.applySuggestion', syncInput('hmrcSync.applySuggestion', k))).toMatchObject({ ok: false, error: { code: 'conflict', message: expect.stringMatching(/Confirm that the business/) } })
    expect({ audit: k.ipc.auditCount(), record: clientRecord(k) }).toEqual(before)
  })

  it('confirms the identity only for the name shown, audited, and never writes the name to the record', async () => {
    const k = syncPractice('staff')
    k.signIn('manager')
    const before = clientRecord(k)
    const mark = lastAuditId(k)
    const shown = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    const r = await k.ipc.ok('hmrcSync.confirmIdentity', { clientId: k.clientId, businessName: shown.hmrcBusinessName ?? '' })
    expect(r).toMatchObject({ confirmed: true, canConfirm: false, hmrcBusinessName: HMRC_BUSINESS })
    expect(clientRecord(k)).toEqual(before)
    expect(auditActions(k, mark)).toEqual(['hmrc.confirmIdentity'])
  })

  it('applies one previewed change as the person’s own, writes only that change and audits it', async () => {
    const k = syncPractice('staff', { confirmed: true })
    k.signIn('staff')
    const before = { record: clientRecord(k) as Record<string, unknown>, services: servicesOf(k) }
    const mark = lastAuditId(k)
    const r = await k.ipc.ok('hmrcSync.applySuggestion', { clientId: k.clientId, id: 'vatStagger', value: '2' })
    expect(clientRecord(k)).toEqual({ ...before.record, vat_stagger: '2' })
    expect(servicesOf(k)).toEqual(before.services)
    expect(r.suggestions.map((x) => x.id)).toEqual(['vatRegisteredOn', 'mtdVat'])
    const actions = auditActions(k, mark)
    expect(actions.filter((a) => a === 'hmrc.applySuggestion')).toHaveLength(1)
    expect(actions.filter((a) => a.startsWith('hmrc.') && a !== 'hmrc.applySuggestion')).toEqual([])
    const entry = k.db.prepare(`SELECT actor_id, client_id, summary FROM audit_log WHERE action = 'hmrc.applySuggestion'`).get()
    expect(entry).toEqual({ actor_id: actorFor('staff').id, client_id: k.clientId, summary: 'Applied HMRC’s suggestion: Set VAT periods to stagger 2' })
    // Every entry the change made is the person's own, on this client.
    expect(k.db.prepare('SELECT DISTINCT actor_id, client_id FROM audit_log WHERE id > ?').all(mark)).toEqual([{ actor_id: actorFor('staff').id, client_id: k.clientId }])
  })

  it('refuses a value other than the one previewed, and a suggestion no longer offered, writing nothing', async () => {
    const k = syncPractice('staff', { confirmed: true })
    k.signIn('staff')
    const before = { audit: k.ipc.auditCount(), record: clientRecord(k), services: servicesOf(k) }
    for (const input of [
      { clientId: k.clientId, id: 'vatStagger', value: '3' },
      { clientId: k.clientId, id: 'vatRegisteredOn', value: '2019-05-01' },
      { clientId: k.clientId, id: 'vatService', value: 'quarterly' },
      { clientId: k.clientId, id: 'mtdVat', value: null }
    ] as const) {
      expect(await k.ipc.call('hmrcSync.applySuggestion', input), input.id).toMatchObject({ ok: false, error: { code: 'conflict', message: expect.stringMatching(/look at the suggestions again/) } })
    }
    expect({ audit: k.ipc.auditCount(), record: clientRecord(k), services: servicesOf(k) }).toEqual(before)
  })

  it('records the client chosen to file for a shared VAT number, audited', async () => {
    const k = syncPractice('staff')
    const birch = addClient(k.db, { name: 'Birch Group Ltd' })
    k.db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(`GB${SYNC_VRN}`, birch)
    k.signIn('partner')
    const before = clientRecord(k)
    const mark = lastAuditId(k)
    expect(await k.ipc.ok('hmrcSync.chooseVatFiler', { clientId: k.clientId })).toEqual({
      filingClientId: k.clientId,
      message: expect.stringContaining('now files for its VAT number')
    })
    expect(clientRecord(k)).toEqual(before)
    expect(auditActions(k, mark)).toContain('hmrc.nameVatFiler')
    expect(k.db.prepare(`SELECT client_id FROM audit_log WHERE action = 'hmrc.nameVatFiler'`).all()).toEqual([{ client_id: k.clientId }])
  })
})

// ── The sync's own hmrcSync channels (P8.63c) ────────────────────────────────

/** The step a fake refresh found for its client: the latest quarter closed as received. */
const REFRESH_DIFF: DiffEntry = { kind: 'vat_return', periodEnd: '2026-07-31', change: 'closed', dueBefore: '2026-09-07', dueAfter: '2026-09-07', statusBefore: 'open', statusAfter: 'filed' }
/** The difference each of the shadow looks below found. */
const SHADOW_DIFF: DiffEntry = { kind: 'vat_return', periodEnd: '2026-03-31', change: 'closed', dueBefore: '2026-05-07', dueAfter: '2026-05-07', statusBefore: 'open', statusAfter: 'filed' }

interface OwnKit extends Kit {
  clientId: number
  /** What each look the handlers started was asked to do. */
  looks: LookInput[]
}

/**
 * A practice on the sandbox with one client (assigned as given), whose looks
 * at HMRC are a fake: each writes a completed run at the clock's time, with
 * the step REFRESH_DIFF applied for every client it was asked about. Nothing
 * reaches HMRC.
 */
function ownPractice(assignedTo: Role | null): OwnKit {
  const looks: LookInput[] = []
  let at: () => Date = () => new Date()
  const k = practice({
    syncLook: async (db, environment, input) => {
      looks.push(input)
      const now = at()
      const run = openRun(db, { environment, trigger: input.trigger, pcName: 'HANDLERS-PC', appVersion: '1.0.0', now })
      if (!run) return { runId: null, outcome: 'refused', stopReason: null, message: 'A look is already running.', warning: null, totals: noTotals(), applied: [], held: [], putOff: [] }
      const clients = [...(input.only ?? [])]
      for (const clientId of clients)
        writeClientResult(db, { runId: run.runId, environment, clientId, service: 'MTD-VAT', outcome: 'applied', calls: 2, obligationsSeen: 2, counts: { ...noTotals(), closed: 1 }, diff: [REFRESH_DIFF] })
      const totals = { ...noTotals(), clientsDue: clients.length, clientsDone: clients.length, closed: clients.length, calls: 2 * clients.length }
      closeRun(db, run.runId, { outcome: 'completed', totals }, now)
      return { runId: run.runId, outcome: 'completed', stopReason: null, message: null, warning: null, totals, applied: clients, held: [], putOff: [] }
    }
  })
  at = () => k.clock.now
  const clientId = addClient(k.db, { name: 'Cedar Joinery Ltd', assignedTo: assignedTo === null ? null : actorFor(assignedTo).id })
  return Object.assign(k, { clientId, looks })
}

/** `looks` shadow looks for the client, a day apart, the first 15 days ago, each with SHADOW_DIFF unless `clean`; returns the last one's result id. */
function shadowLooksFor(k: OwnKit, clientId: number, o: { looks?: number; clean?: boolean } = {}): number {
  let resultId = 0
  for (let i = 0; i < (o.looks ?? 1); i++) {
    const when = new Date(k.clock.now.getTime() - (15 - i) * 86_400_000)
    const run = openRun(k.db, { environment: 'sandbox', trigger: 'daily', pcName: 'HANDLERS-PC', appVersion: '1.0.0', now: when })
    if (!run) throw new Error('A look was already running.')
    writeClientResult(k.db, { runId: run.runId, environment: 'sandbox', clientId, service: 'MTD-VAT', outcome: 'shadow', calls: 1, obligationsSeen: 1, diff: o.clean ? [] : [SHADOW_DIFF] })
    closeRun(k.db, run.runId, { outcome: 'shadow', totals: { ...noTotals(), clientsDue: 1, clientsDone: 1 } }, when)
    resultId = (k.db.prepare('SELECT id FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?').get(run.runId, clientId) as { id: number }).id
  }
  return resultId
}

/** A change to one of the client's deadlines held for a partner, as the per-client breaker raises it. */
function holdChange(k: OwnKit): void {
  raiseIssue(
    k.db,
    {
      dedupeKey: heldIssueKey(k.clientId, 1),
      source: 'hmrc',
      kind: 'hmrc_change_held',
      title: 'A change to this deadline is held for a partner to accept or reject.',
      detail: 'VAT return to 31 March 2026: closed as received. Held because it closes old periods.',
      clientId: k.clientId,
      entity: 'deadline',
      entityId: 1
    },
    k.clock.now
  )
}

/** The sync's channels a manager and a partner read (Settings → HMRC), and the six a partner's with the password entered again. */
const SYNC_VIEWS: Channel[] = ['hmrcSync.status', 'hmrcSync.shadowDiff', 'hmrcSync.held', 'hmrcSync.report', 'hmrcSync.coverage']
const SYNC_PARTNER: Channel[] = ['hmrcSync.markExplained', 'hmrcSync.signOff', 'hmrcSync.setFeed', 'hmrcSync.setPilot', 'hmrcSync.acceptHeld', 'hmrcSync.rejectHeld']

/** What each of the sync's channels is sent: a working input, with what it needs arranged first. */
function ownInput(channel: Channel, k: OwnKit): never {
  switch (channel) {
    case 'hmrcSync.status':
    case 'hmrcSync.held':
    case 'hmrcSync.coverage':
    case 'hmrcSync.syncNow':
      return undefined as never
    case 'hmrcSync.shadowDiff':
    case 'hmrcSync.report':
      return {} as never
    case 'hmrcSync.refreshClient':
      return { clientId: k.clientId } as never
    case 'hmrcSync.markExplained':
      return { resultId: shadowLooksFor(k, k.clientId), note: 'Checked against the agent services account.' } as never
    case 'hmrcSync.signOff': {
      // A client of its own, with 10 clean shadow looks over 15 days.
      const clientId = addClient(k.db, { name: 'Birch Sign-off Ltd' })
      shadowLooksFor(k, clientId, { looks: 10, clean: true })
      return { scope: 'pilot', clientIds: [clientId] } as never
    }
    case 'hmrcSync.setFeed':
      return { mode: 'off' } as never
    case 'hmrcSync.setPilot':
      return { remove: [k.clientId] } as never
    case 'hmrcSync.acceptHeld':
      holdChange(k)
      return { clientId: k.clientId } as never
    case 'hmrcSync.rejectHeld':
      holdChange(k)
      return { clientId: k.clientId, note: 'HMRC’s answer was for another period.' } as never
    default:
      throw new Error(`no input for ${channel}`)
  }
}

/** How one of the sync's channels answers a person, on a practice of its own: 'served', or the refusal's code (with `reauth`). A refusal records nothing, starts no look and sends nothing to HMRC. */
async function ownAnswer(o: { role: Role; assignedTo?: Role | null; channel: Channel; reauth: boolean }): Promise<string> {
  const k = ownPractice(o.assignedTo === undefined ? 'staff' : o.assignedTo)
  k.signIn(o.role)
  if (o.reauth) await k.reauth()
  const input = ownInput(o.channel, k)
  sentTo = []
  const before = k.ipc.auditCount()
  const r = await k.ipc.call(o.channel, input)
  if (!r.ok) expect({ audit: k.ipc.auditCount(), looks: k.looks.length }, `${o.role} ${o.channel}`).toEqual({ audit: before, looks: 0 })
  expect(sentTo, o.channel).toEqual([])
  configureHmrcHandlers({})
  setHmrcLimiter(null)
  setLicenceService(null)
  clearAllReauth()
  return verdict(r)
}

describe('who may use the sync’s hmrcSync channels (P8.63c; 07 §30.7, OD-36, OD-42)', () => {
  it('covers every one of the sync’s channels', () => {
    expect([...SYNC_VIEWS, ...SYNC_PARTNER, 'hmrcSync.syncNow', 'hmrcSync.refreshClient'].sort()).toEqual([...SYNC_OWN].sort())
  })

  it('serves a manager and a partner Settings → HMRC’s views and Sync every client now, without the password asked for again', async () => {
    for (const role of ['manager', 'partner'] as const) {
      for (const channel of [...SYNC_VIEWS, 'hmrcSync.syncNow' as Channel]) expect(await ownAnswer({ role, channel, reauth: false }), `${role} ${channel}`).toBe('served')
    }
  })

  it('refuses staff the views and Sync every client now', async () => {
    for (const channel of [...SYNC_VIEWS, 'hmrcSync.syncNow' as Channel]) expect(await ownAnswer({ role: 'staff', channel, reauth: true }), channel).toBe('forbidden')
  })

  it('serves staff a refresh of their own client, and refuses one of another person’s client or no one’s', async () => {
    expect(await ownAnswer({ role: 'staff', assignedTo: 'staff', channel: 'hmrcSync.refreshClient', reauth: false })).toBe('served')
    for (const assignedTo of ['manager', null] as const) expect(await ownAnswer({ role: 'staff', assignedTo, channel: 'hmrcSync.refreshClient', reauth: false }), String(assignedTo)).toBe('forbidden')
    for (const role of ['manager', 'partner'] as const) expect(await ownAnswer({ role, assignedTo: null, channel: 'hmrcSync.refreshClient', reauth: false }), role).toBe('served')
  })

  it('refuses a manager and staff the explanations, the sign-off, the feed setting, the pilot list and the held changes, even with the password entered', async () => {
    for (const role of ['staff', 'manager'] as const) {
      for (const channel of SYNC_PARTNER) expect(await ownAnswer({ role, channel, reauth: true }), `${role} ${channel}`).toBe('forbidden')
    }
  })

  it('asks a partner for the password again before each of them, then serves them', async () => {
    for (const channel of SYNC_PARTNER) {
      expect(await ownAnswer({ role: 'partner', channel, reauth: false }), channel).toBe('forbidden:reauth')
      expect(await ownAnswer({ role: 'partner', channel, reauth: true }), channel).toBe('served')
    }
  })

  it('shows a manager the held changes read-only, and a partner that they may decide them', async () => {
    for (const role of ['manager', 'partner'] as const) {
      const k = ownPractice('staff')
      holdChange(k)
      k.signIn(role)
      const held = await k.ipc.ok('hmrcSync.held', undefined)
      expect(held.clients.map((c) => c.client.id), role).toEqual([k.clientId])
      const diff = await k.ipc.ok('hmrcSync.shadowDiff', {})
      expect(diff.canExplain, role).toBe(role === 'partner')
    }
  })

  it('carries the rejections still in force with the held changes, to a manager as well (P8.63pa, OD-71)', async () => {
    const k = ownPractice('staff')
    // A held deadline change that keeps its content, as compliance raises it.
    raiseIssue(
      k.db,
      {
        dedupeKey: heldIssueKey(k.clientId, 1),
        source: 'hmrc',
        kind: 'hmrc_change_held',
        title: 'A change to this deadline is held for a partner to accept or reject.',
        detail: 'VAT return: remove it.',
        clientId: k.clientId,
        entity: 'deadline',
        entityId: 1,
        field: 'remove:2026-03-31:'
      },
      k.clock.now
    )
    k.signIn('partner')
    expect((await k.ipc.ok('hmrcSync.held', undefined)).rejected).toEqual([])
    await k.reauth()
    const decided = await k.ipc.ok('hmrcSync.rejectHeld', { clientId: k.clientId, note: 'Still trading' })
    const listed = [expect.objectContaining({ note: 'Still trading', answers: 0, steps: [{ deadlineId: 1, detail: 'VAT return: remove it.' }] })]
    expect(decided.held.clients).toEqual([])
    expect(decided.held.rejected).toEqual(listed)
    const [r] = decided.held.rejected!
    expect(r.client.id).toBe(k.clientId)
    expect(r.by).not.toBe('')
    expect(Number.isNaN(Date.parse(r.at))).toBe(false)
    k.signIn('manager')
    const seen = await k.ipc.ok('hmrcSync.held', undefined)
    expect(seen.rejected).toEqual(listed)
    expect(seen.canDecide).toBe(false)
  })
})

describe('inputs the sync’s hmrcSync channels refuse (P8.63c; 07 §33)', () => {
  const cases: Array<[string, Channel, (k: OwnKit) => unknown, string, string | undefined]> = [
    ['no client to refresh', 'hmrcSync.refreshClient', () => ({}), 'invalid', 'clientId'],
    ['a client to refresh that isn’t a number', 'hmrcSync.refreshClient', () => ({ clientId: 'Cedar' }), 'invalid', 'clientId'],
    ['a client that no longer exists', 'hmrcSync.refreshClient', () => ({ clientId: 9_999 }), 'not_found', undefined],
    ['a shadow client that isn’t whole', 'hmrcSync.shadowDiff', () => ({ clientId: 1.5 }), 'invalid', 'clientId'],
    ['an unexplained-only that isn’t yes or no', 'hmrcSync.shadowDiff', () => ({ unexplainedOnly: 'yes' }), 'invalid', 'unexplainedOnly'],
    ['no shadow result', 'hmrcSync.markExplained', () => ({ note: 'Checked.' }), 'invalid', 'resultId'],
    ['differences that aren’t a list', 'hmrcSync.markExplained', (k) => ({ resultId: shadowLooksFor(k, k.clientId), entries: 'all' }), 'invalid', 'entries'],
    ['a difference below the first', 'hmrcSync.markExplained', (k) => ({ resultId: shadowLooksFor(k, k.clientId), entries: [-1] }), 'invalid', 'entries'],
    ['a difference not in the result', 'hmrcSync.markExplained', (k) => ({ resultId: shadowLooksFor(k, k.clientId), entries: [5] }), 'invalid', 'entries'],
    ['a note too long', 'hmrcSync.markExplained', (k) => ({ resultId: shadowLooksFor(k, k.clientId), note: 'n'.repeat(NOTE_MAX + 1) }), 'invalid', 'note'],
    ['a shadow result that doesn’t exist', 'hmrcSync.markExplained', () => ({ resultId: 9_999 }), 'not_found', undefined],
    ['a sign-off scope that isn’t one', 'hmrcSync.signOff', (k) => ({ scope: 'some', clientIds: [k.clientId] }), 'invalid', 'scope'],
    ['sign-off clients that aren’t a list', 'hmrcSync.signOff', (k) => ({ scope: 'pilot', clientIds: k.clientId }), 'invalid', 'clientIds'],
    ['no pilot clients to sign off', 'hmrcSync.signOff', () => ({ scope: 'pilot', clientIds: [] }), 'invalid', 'clientIds'],
    ['a sign-off with a difference not explained', 'hmrcSync.signOff', (k) => (shadowLooksFor(k, k.clientId, { looks: 10 }), { scope: 'pilot', clientIds: [k.clientId] }), 'conflict', 'clientIds'],
    ['a sign-off before 10 looks', 'hmrcSync.signOff', (k) => (shadowLooksFor(k, k.clientId, { looks: 9, clean: true }), { scope: 'pilot', clientIds: [k.clientId] }), 'conflict', 'clientIds'],
    ['a feed setting that isn’t one', 'hmrcSync.setFeed', () => ({ mode: 'some' }), 'invalid', 'mode'],
    ['the pilot fed with no pilot clients', 'hmrcSync.setFeed', () => ({ mode: 'pilot' }), 'invalid', 'mode'],
    ['every client fed without a sign-off', 'hmrcSync.setFeed', () => ({ mode: 'all' }), 'conflict', 'mode'],
    ['pilot clients that aren’t a list', 'hmrcSync.setPilot', () => ({ add: 'Cedar' }), 'invalid', 'add'],
    ['a pilot client that isn’t whole', 'hmrcSync.setPilot', () => ({ remove: [1.5] }), 'invalid', 'remove'],
    ['a client added to the pilot and removed at once', 'hmrcSync.setPilot', (k) => ({ add: [k.clientId], remove: [k.clientId] }), 'invalid', 'clientIds'],
    ['no client to accept for', 'hmrcSync.acceptHeld', () => ({}), 'invalid', 'clientId'],
    ['a client with nothing held, accepted', 'hmrcSync.acceptHeld', (k) => ({ clientId: k.clientId }), 'not_found', undefined],
    ['a client with nothing held, rejected', 'hmrcSync.rejectHeld', (k) => ({ clientId: k.clientId }), 'not_found', undefined],
    ['a rejection note too long', 'hmrcSync.rejectHeld', (k) => (holdChange(k), { clientId: k.clientId, note: 'n'.repeat(NOTE_MAX + 1) }), 'invalid', 'note'],
    ['a look that isn’t a number', 'hmrcSync.report', () => ({ runId: 'latest' }), 'invalid', 'runId']
  ]

  it('refuses each on its field, starts no look, sends nothing and records nothing', async () => {
    for (const [what, channel, input, code, field] of cases) {
      const k = ownPractice('staff')
      k.signIn('partner')
      await k.reauth()
      const body = input(k)
      sentTo = []
      const before = k.ipc.auditCount()
      const r = await k.ipc.call(channel, body as never)
      expect(r, what).toMatchObject({ ok: false, error: { code } })
      if (!r.ok) expect(r.error.field, what).toBe(field)
      expect({ audit: k.ipc.auditCount(), looks: k.looks.length, sent: sentTo.length }, what).toEqual({ audit: before, looks: 0, sent: 0 })
      configureHmrcHandlers({})
      setHmrcLimiter(null)
      setLicenceService(null)
      clearAllReauth()
    }
  })

  it('leaves the explanation and the held change as they were after a refusal', async () => {
    const k = ownPractice('staff')
    k.signIn('partner')
    await k.reauth()
    const resultId = shadowLooksFor(k, k.clientId)
    holdChange(k)
    expect(await k.ipc.call('hmrcSync.markExplained', { resultId, entries: [3] })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'entries' } })
    expect((await k.ipc.ok('hmrcSync.shadowDiff', { clientId: k.clientId })).results.flatMap((r) => r.diff.map((e) => e.explained))).toEqual([null])
    expect(await k.ipc.call('hmrcSync.rejectHeld', { clientId: k.clientId, note: 'n'.repeat(NOTE_MAX + 1) })).toMatchObject({ ok: false, error: { field: 'note' } })
    expect((await k.ipc.ok('hmrcSync.held', undefined)).clients.map((c) => c.client.id)).toEqual([k.clientId])
  })
})

describe('the sync’s hmrcSync channels while read-only (P8.63c; 07 §30.7, OD-37)', () => {
  const WRITES = SYNC_OWN.filter((c) => CHANNELS[c as Channel].kind === 'write') as Channel[]

  it('flags none of the writes as allowed', () => {
    expect([...WRITES].sort()).toEqual([...SYNC_PARTNER, 'hmrcSync.refreshClient', 'hmrcSync.syncNow'].sort())
    expect(WRITES.filter((c) => CHANNELS[c].allowWhenReadOnly)).toEqual([])
  })

  it('refuses a partner every write, starts no look and records nothing; the views still show', async () => {
    const k = ownPractice('staff')
    const inputs = new Map(WRITES.map((c) => [c, ownInput(c, k)] as const))
    k.clock.days(61) // the trial has ended
    k.signIn('partner')
    expect(isReadOnly()).toBe(true)
    const state = () => ({
      audit: k.ipc.auditCount(),
      held: k.db.prepare(`SELECT count(*) AS n FROM data_issues WHERE status = 'open'`).get(),
      pilot: k.db.prepare('SELECT count(*) AS n FROM hmrc_relationships WHERE feeds_deadlines = 1').get()
    })
    const before = state()
    for (const channel of WRITES) expect(await k.ipc.call(channel, inputs.get(channel) as never), channel).toMatchObject({ ok: false, error: { code: 'read_only' } })
    expect(state()).toEqual(before)
    expect(k.looks).toEqual([])
    expect(sentTo).toEqual([])
    for (const channel of SYNC_VIEWS) expect(await k.ipc.call(channel, ownInput(channel, k)), channel).toMatchObject({ ok: true })
  })
})

describe('Refresh from HMRC and Sync every client now (P8.63c; 07 §29.4, §30.7)', () => {
  it('returns the client’s diff, audited, and refuses a second refresh within 5 minutes', async () => {
    const k = ownPractice('staff')
    k.signIn('staff')
    const first = await k.ipc.ok('hmrcSync.refreshClient', { clientId: k.clientId })
    expect(k.looks).toEqual([{ trigger: 'manual_client', only: [k.clientId] }])
    expect(first).toMatchObject({ clientId: k.clientId, outcome: 'completed', clientOutcome: 'applied', diff: [REFRESH_DIFF] })
    expect(first.runId).not.toBeNull()
    expect(first.nextRefreshAt).toBe(new Date(k.clock.now.getTime() + REFRESH_EVERY_MS).toISOString())
    expect(k.db.prepare(`SELECT client_id FROM audit_log WHERE action = 'hmrcSync.refreshClient'`).all()).toEqual([{ client_id: k.clientId }])

    // A minute short of 5 minutes later: refused on the client, with no look started and nothing recorded.
    k.clock.set(new Date(k.clock.now.getTime() + REFRESH_EVERY_MS - 60_000).toISOString())
    const audit = k.ipc.auditCount()
    expect(await k.ipc.call('hmrcSync.refreshClient', { clientId: k.clientId })).toMatchObject({ ok: false, error: { code: 'conflict', field: 'clientId', message: expect.stringMatching(/less than 5 minutes ago/) } })
    expect({ looks: k.looks.length, audit: k.ipc.auditCount() }).toEqual({ looks: 1, audit })

    // Once the 5 minutes are up, it runs again.
    k.clock.set(new Date(k.clock.now.getTime() + 60_000).toISOString())
    expect(await k.ipc.ok('hmrcSync.refreshClient', { clientId: k.clientId })).toMatchObject({ clientOutcome: 'applied', diff: [REFRESH_DIFF] })
    expect(k.looks).toHaveLength(2)
  })

  it('keeps each client’s 5 minutes to itself', async () => {
    const k = ownPractice('staff')
    const other = addClient(k.db, { name: 'Elm Glazing Ltd', assignedTo: actorFor('staff').id })
    k.signIn('staff')
    await k.ipc.ok('hmrcSync.refreshClient', { clientId: k.clientId })
    expect(await k.ipc.ok('hmrcSync.refreshClient', { clientId: other })).toMatchObject({ clientId: other, clientOutcome: 'applied' })
  })

  it('syncs every client due for a manager, audited, and answers with the look and the Sync section', async () => {
    const k = ownPractice('staff')
    k.signIn('manager')
    const r = await k.ipc.ok('hmrcSync.syncNow', undefined)
    expect(k.looks.map((l) => l.trigger)).toEqual(['manual_all'])
    expect(r).toMatchObject({ outcome: 'completed' })
    expect(r.status).toBeDefined()
    expect(k.db.prepare(`SELECT action FROM audit_log WHERE action = 'hmrcSync.syncNow'`).all()).toEqual([{ action: 'hmrcSync.syncNow' }])
  })
})

// ── The Income Tax channel (P8.82a) ─────────────────────────────────────────

const HMRC_ITSA = Object.keys(hmrcChannels).filter((c) => c.startsWith('hmrcItsa.')) as Channel[]

/** The refresh token the Income Tax client's connection holds, made up. */
const ITSA_CONNECTION_TOKEN = 'made-up-itsa-connection-token-9b14e6c2a7'
/** The fingerprint of the client's NINO on the MTD-IT relationship, made up. */
const ITSA_FINGERPRINT = 'd'.repeat(64)
/** The day HMRC calculated the in-year estimate in these tests. */
const ITSA_CALCULATED_ON = '2026-10-20'

interface ItsaKit extends Kit {
  clientId: number
  connectionId: number
}

/**
 * A practice connected to the sandbox, with one Income Tax client (assigned
 * as given) whose NINO is on the record, sealed, and an MTD-IT relationship
 * under the connection with the agent type given (null: HMRC hasn't
 * confirmed it). Everything the Income Tax sync stores is there, the main
 * agent's parts included, as it would be for a client whose main agent the
 * practice was before: this and next year's status, a business reporting
 * annually, a quarterly update and the tax return obligation, an in-year
 * estimate, the account's balance with a payment on account, a payment and
 * the penalties. All made up.
 */
function itsaPractice(assignedTo: Role | null, agentType: 'main' | 'supporting' | null = 'main'): ItsaKit {
  const k = practice()
  const clientId = addClient(k.db, { name: 'Holly Income Tax', assignedTo: assignedTo === null ? null : actorFor(assignedTo).id })
  k.db.prepare('UPDATE clients SET nino_enc = ? WHERE id = ?').run(encryptField(NINO, SEALED.clientNino), clientId)
  const connectionId = saveConnection(k.db, { environment: 'sandbox', arn: ARN, scopes: ['read:self-assessment'], refreshToken: ITSA_CONNECTION_TOKEN, grantedAt: k.clock.now, connectedBy: actorFor('partner').id }).id
  const seen = '2026-11-01T09:00:00.000Z'
  k.db
    .prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, agent_type, state, state_since)
       VALUES ('sandbox', ?, 'MTD-IT', ?, ?, ?, 'ok', ?)`
    )
    .run(clientId, connectionId, ITSA_FINGERPRINT, agentType, seen)
  const status = k.db.prepare(`INSERT INTO itsa_status (environment, client_id, tax_year, status, first_seen_at, last_seen_at) VALUES ('sandbox', ?, ?, ?, ?, ?)`)
  status.run(clientId, '2026-27', 'mtd_voluntary', seen, seen)
  status.run(clientId, '2027-28', 'mtd_mandated', seen, seen)
  k.db
    .prepare(
      `INSERT INTO itsa_businesses (environment, client_id, business_id, type_of_business, trading_name, commencement_date, accounting_type, quarterly_period_type,
                                    latency_end_date, latency_tax_year_1, latency_indicator_1, latency_tax_year_2, latency_indicator_2, first_seen_at, last_seen_at)
       VALUES ('sandbox', ?, 'XAIS12345678901', 'self_employment', 'Holly Joinery', '2025-06-01', 'cash', 'standard', '2027-04-05', '2025-26', 'annual', '2026-27', 'annual', ?, ?)`
    )
    .run(clientId, seen, seen)
  const obligation = k.db.prepare(
    `INSERT INTO itsa_obligations (environment, client_id, kind, tax_year, business_id, type_of_business, period_start, period_end, due_date, status, received_on, first_seen_at, last_seen_at)
     VALUES ('sandbox', ?, ?, '2026-27', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  obligation.run(clientId, 'quarterly', 'XAIS12345678901', 'self_employment', '2026-04-06', '2026-07-05', '2026-08-07', 'fulfilled', '2026-08-01', seen, seen)
  obligation.run(clientId, 'tax_return', null, null, '2026-04-06', '2027-04-05', '2028-01-31', 'open', null, seen, seen)
  k.db
    .prepare(
      `INSERT INTO itsa_calculations (environment, client_id, calculation_id, calculation_type, tax_year, requested_by, calculated_at, outcome, summary, retrieved_at, first_seen_at, last_seen_at)
       VALUES ('sandbox', ?, '00000001', 'in_year', '2026-27', 'customer', '2026-10-20T09:00:00Z', 'processed', ?, ?, ?, ?)`
    )
    .run(clientId, JSON.stringify({ calculatedOn: ITSA_CALCULATED_ON, totalIncomeReceivedPence: 3_000_000, incomeTaxChargedPence: 340_000 }), seen, seen, seen)
  const account = k.db.prepare(`INSERT INTO sa_account_snapshots (environment, client_id, part, summary, details, retrieved_at, changed_at) VALUES ('sandbox', ?, ?, ?, ?, ?, ?)`)
  account.run(
    clientId,
    'balance_and_transactions',
    JSON.stringify({ totalBalancePence: 150_000, nextPaymentsOnAccount: [{ taxYear: '2026-27', description: 'ITSA- POA 1', dueOn: '2027-01-31', outstandingPence: 75_000 }] }),
    '[]',
    seen,
    seen
  )
  account.run(clientId, 'payments_and_allocations', JSON.stringify({ count: 1, totalPaidPence: 50_000, unallocatedPence: 0 }), JSON.stringify([{ receivedOn: '2026-07-31', amountPence: 50_000, method: 'Bank transfer' }]), seen, seen)
  k.db.prepare(`INSERT INTO sa_penalties (environment, client_id, active_points, threshold, first_seen_at, last_seen_at) VALUES ('sandbox', ?, 1, 4, ?, ?)`).run(clientId, seen, seen)
  return Object.assign(k, { clientId, connectionId })
}

/** How hmrcItsa.client answers a person, on a practice of its own: 'served', or the refusal's code, and how many requests reached HMRC's stand-in. */
async function itsaAnswer(o: { role: Role; assignedTo: Role | null }): Promise<{ answer: string; sent: number }> {
  const k = itsaPractice(o.assignedTo)
  k.signIn(o.role)
  sentTo = []
  const r = await k.ipc.call('hmrcItsa.client', { clientId: k.clientId })
  const result = { answer: verdict(r), sent: sentTo.length }
  configureHmrcHandlers({})
  setHmrcLimiter(null)
  setLicenceService(null)
  clearAllReauth()
  return result
}

describe('who may use the hmrcItsa channel (P8.82a; 07 §30.7, OD-36)', () => {
  it('covers the one hmrcItsa channel, a read', () => {
    expect(HMRC_ITSA).toEqual(['hmrcItsa.client'])
    expect(CHANNELS['hmrcItsa.client'].kind).toBe('read')
  })

  it('serves staff on their own client, from the record: nothing reaches HMRC', async () => {
    expect(await itsaAnswer({ role: 'staff', assignedTo: 'staff' })).toEqual({ answer: 'served', sent: 0 })
  })

  it('refuses staff a client that isn’t theirs, or no one’s, and says nothing of it', async () => {
    for (const assignedTo of ['manager', 'partner', null] as const) {
      expect(await itsaAnswer({ role: 'staff', assignedTo }), String(assignedTo)).toEqual({ answer: 'forbidden', sent: 0 })
    }
    const k = itsaPractice('manager')
    k.signIn('staff')
    const r = await k.ipc.call('hmrcItsa.client', { clientId: k.clientId })
    expect(r.ok).toBe(false)
    const text = JSON.stringify(r)
    for (const leak of ['Holly', 'XAIS12345678901', 'mtd_voluntary', NINO]) expect(text, leak).not.toContain(leak)
  })

  for (const role of ['manager', 'partner'] as const) {
    it(`serves a ${role} on every client, assigned or not, without the password asked for again`, async () => {
      for (const assignedTo of ['staff', null] as const) {
        expect(await itsaAnswer({ role, assignedTo }), String(assignedTo)).toEqual({ answer: 'served', sent: 0 })
      }
    })
  }

  it('refuses a caller who isn’t signed in', async () => {
    const k = itsaPractice('staff')
    expect(await k.ipc.call('hmrcItsa.client', { clientId: k.clientId })).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
  })

  it('still answers while the practice is read-only, a look like the others', async () => {
    const k = itsaPractice('staff')
    k.clock.days(61) // the trial has ended
    k.signIn('staff')
    expect(isReadOnly()).toBe(true)
    expect(await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })).toMatchObject({ clientId: k.clientId, agentType: 'main' })
  })
})

describe('inputs the hmrcItsa channel refuses (P8.82a; 07 §33)', () => {
  const cases: Array<[string, (k: ItsaKit) => unknown]> = [
    ['no client', () => ({})],
    ['a client that isn’t a number', () => ({ clientId: 'Holly' })],
    ['a client that isn’t a whole number', () => ({ clientId: 1.5 })]
  ]
  for (const [what, input] of cases) {
    it(`refuses ${what} on the client`, async () => {
      const k = itsaPractice('staff')
      k.signIn('partner')
      expect(await k.ipc.call('hmrcItsa.client', input(k) as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'clientId' } })
    })
  }

  it('refuses an input that isn’t an object at all', async () => {
    const k = itsaPractice('staff')
    k.signIn('partner')
    for (const input of [undefined, null, 7, 'Holly']) {
      expect(await k.ipc.call('hmrcItsa.client', input as never), String(input)).toMatchObject({ ok: false, error: { code: 'invalid' } })
    }
  })

  it('says a client that no longer exists is not found', async () => {
    const k = itsaPractice('staff')
    k.signIn('partner')
    expect(await k.ipc.call('hmrcItsa.client', { clientId: k.clientId + 1000 })).toMatchObject({ ok: false, error: { code: 'not_found' } })
  })
})

describe('what the hmrcItsa channel gives back (P8.82a; 07 §25.4, §26.6, §30.2)', () => {
  it('gives a main agent the whole section: status, businesses, obligations, the estimate with HMRC’s disclaimer, the account, the payments and the penalties', async () => {
    const k = itsaPractice('staff', 'main')
    k.signIn('staff')
    const v = await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })
    expect(v).toMatchObject({
      clientId: k.clientId,
      environment: 'sandbox',
      authorised: true,
      agentType: 'main',
      hasNino: true,
      taxYear: '2026-27',
      thisYear: { taxYear: '2026-27', status: 'mtd_voluntary' },
      nextYear: { taxYear: '2027-28', status: 'mtd_mandated' },
      businesses: [{ businessId: 'XAIS12345678901', tradingName: 'Holly Joinery', reportingAnnuallyUntil: '2027-04-05' }]
    })
    expect(v.obligations.map((o) => [o.kind, o.status])).toEqual([
      ['tax_return', 'open'],
      ['quarterly', 'fulfilled']
    ])
    expect(v.estimate).toMatchObject({ taxYear: '2026-27', calculatedOn: ITSA_CALCULATED_ON, outcome: 'processed', amounts: { totalIncomeReceivedPence: 3_000_000, incomeTaxChargedPence: 340_000 } })
    expect(v.estimate?.disclaimer).toBe(ITSA_IN_YEAR_DISCLAIMER(ITSA_CALCULATED_ON))
    expect(v.balance).toMatchObject({ totalBalancePence: 150_000, paymentsOnAccount: [{ dueOn: '2027-01-31', outstandingPence: 75_000 }] })
    expect(v.payments).toMatchObject({ count: 1, totalPaidPence: 50_000, payments: [{ receivedOn: '2026-07-31', amountPence: 50_000 }] })
    expect(v.penalties).toMatchObject({ activePoints: 1, threshold: 4 })
  })

  for (const agentType of ['supporting', null] as const) {
    it(`leaves out the main agent’s parts for ${agentType === null ? 'an agent HMRC hasn’t confirmed' : 'a supporting agent'}, even when the record holds them, and keeps the rest`, async () => {
      const k = itsaPractice('staff', agentType)
      for (const role of ['staff', 'partner'] as const) {
        k.signIn(role)
        const v = await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })
        expect(v, role).toMatchObject({ agentType, authorised: true, estimate: null, balance: null, payments: null, penalties: null })
        expect(v.thisYear, role).toMatchObject({ status: 'mtd_voluntary' })
        expect(v.businesses, role).toHaveLength(1)
        expect(v.obligations, role).toHaveLength(2)
        const text = JSON.stringify(v)
        for (const leak of ['150000', '75000', '340000', 'ITSA- POA 1', 'Bank transfer', 'disclaimer']) expect(text, `${role} ${leak}`).not.toContain(leak)
      }
    })
  }

  it('carries no NINO, token, secret or fingerprint, for a main agent or a supporting one', async () => {
    for (const agentType of ['main', 'supporting'] as const) {
      const k = itsaPractice('staff', agentType)
      k.signIn('partner')
      const text = JSON.stringify(await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })).toLowerCase()
      for (const [name, value] of [
        ['NINO', NINO],
        ['NINO as typed', NINO_TYPED],
        ['connection refresh token', ITSA_CONNECTION_TOKEN],
        ['secret', CREDENTIALS.sandboxClientSecret],
        ['fingerprint', ITSA_FINGERPRINT]
      ] as const) {
        expect(text.includes(value.toLowerCase()), `${agentType} ${name}`).toBe(false)
      }
      configureHmrcHandlers({})
      setLicenceService(null)
    }
  })
})

// ── The year-to-date profit per business (P8.83h) ───────────────────────────

/** A year-to-date summary as the Income Tax sync stores HMRC's (itsa_biss, P8.83g), for itsaPractice's one business. All made up. */
function addYearToDate(k: ItsaKit, o: { taxYear?: string; income: number | null; expenses: number | null; profit?: number; loss?: number; seenAt: string }): void {
  k.db
    .prepare(
      `INSERT INTO itsa_biss (environment, client_id, business_id, type_of_business, tax_year, income_pence, expenses_pence,
                              net_profit_pence, taxable_profit_pence, net_loss_pence, taxable_loss_pence, first_seen_at, last_seen_at)
       VALUES ('sandbox', ?, 'XAIS12345678901', 'self_employment', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(k.clientId, o.taxYear ?? '2026-27', o.income, o.expenses, o.profit ?? 0, o.profit ?? 0, o.loss ?? 0, o.loss ?? 0, o.seenAt, o.seenAt)
}

describe('the year-to-date profit per business over hmrcItsa.client (P8.83h; OD-73 (a), 07 §25.1, §30.2)', () => {
  const SEEN_AT = '2026-11-05T08:30:00.000Z'

  it('gives a main agent each business’s income, expenses and net profit in pence, with HMRC’s as-at and the in-year disclaimer', async () => {
    const k = itsaPractice('staff', 'main')
    addYearToDate(k, { income: 4_250_000, expenses: 1_175_050, profit: 3_074_950, seenAt: SEEN_AT })
    k.signIn('staff')
    const v = await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })
    expect(v.businesses).toHaveLength(1)
    expect(v.businesses[0]?.yearToDate).toEqual({
      taxYear: '2026-27',
      incomePence: 4_250_000,
      expensesPence: 1_175_050,
      netProfitPence: 3_074_950,
      netLossPence: 0,
      taxableProfitPence: 3_074_950,
      taxableLossPence: 0,
      asAt: SEEN_AT,
      disclaimer: ITSA_IN_YEAR_DISCLAIMER('2026-11-05')
    })
    // The estimate keeps its own disclaimer, dated the day HMRC calculated it.
    expect(v.estimate?.disclaimer).toBe(ITSA_IN_YEAR_DISCLAIMER(ITSA_CALCULATED_ON))
  })

  for (const agentType of ['supporting', null] as const) {
    it(`gives ${agentType === null ? 'an agent HMRC hasn’t confirmed' : 'a supporting agent'} the same figures, a loss as HMRC’s loss, and still none of the main agent’s parts`, async () => {
      const k = itsaPractice('staff', agentType)
      addYearToDate(k, { income: 900_000, expenses: 1_260_000, loss: 360_000, seenAt: SEEN_AT })
      for (const role of ['staff', 'partner'] as const) {
        k.signIn(role)
        const v = await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })
        expect(v, role).toMatchObject({ agentType, estimate: null, balance: null, payments: null, penalties: null })
        expect(v.businesses[0]?.yearToDate, role).toEqual({
          taxYear: '2026-27',
          incomePence: 900_000,
          expensesPence: 1_260_000,
          netProfitPence: 0,
          netLossPence: 360_000,
          taxableProfitPence: 0,
          taxableLossPence: 360_000,
          asAt: SEEN_AT,
          disclaimer: ITSA_IN_YEAR_DISCLAIMER('2026-11-05')
        })
        const text = JSON.stringify(v)
        for (const leak of ['150000', '75000', '340000', 'ITSA- POA 1', 'Bank transfer']) expect(text, `${role} ${leak}`).not.toContain(leak)
      }
    })
  }

  it('sends nothing for a business with no stored summary, or one stored only for another tax year or another client', async () => {
    const k = itsaPractice('staff', 'main')
    k.signIn('staff')
    const none = await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })
    expect(none.businesses).toHaveLength(1)
    expect(none.businesses[0]).not.toHaveProperty('yearToDate')
    expect(JSON.stringify(none.businesses)).not.toContain('yearToDate')

    addYearToDate(k, { taxYear: '2025-26', income: 100_000, expenses: 40_000, profit: 60_000, seenAt: SEEN_AT })
    const other = addClient(k.db, { name: 'Rowan Income Tax', assignedTo: actorFor('staff').id })
    addYearToDate({ ...k, clientId: other } as ItsaKit, { income: 700_000, expenses: 200_000, profit: 500_000, seenAt: SEEN_AT })
    const still = await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })
    expect(still.businesses[0]).not.toHaveProperty('yearToDate')
    expect(JSON.stringify(still)).not.toContain('500000')
  })

  it('keeps income and expenses null when HMRC gave none, and reads the record without a call to HMRC', async () => {
    const k = itsaPractice('staff', 'supporting')
    addYearToDate(k, { income: null, expenses: null, seenAt: SEEN_AT })
    k.signIn('staff')
    sentTo = []
    const v = await k.ipc.ok('hmrcItsa.client', { clientId: k.clientId })
    expect(v.businesses[0]?.yearToDate).toMatchObject({ incomePence: null, expensesPence: null, netProfitPence: 0, netLossPence: 0, asAt: SEEN_AT })
    expect(sentTo).toEqual([])
  })
})

// ── The Income Tax identity over hmrcSync (P8.83c) ──────────────────────────

/**
 * itsaPractice's client as the sync leaves one whose NINO HMRC has answered
 * for: the MTD-IT relationship carries the keyed fingerprint of the NINO on
 * the record, and the record has a self-employment income source.
 */
function itsaIdentityPractice(assignedTo: Role | null): ItsaKit {
  const k = itsaPractice(assignedTo)
  k.db.prepare(`UPDATE hmrc_relationships SET identifier_fp = ? WHERE service = 'MTD-IT'`).run(ninoFingerprint(encryptField(NINO, SEALED.clientNino)))
  k.db.prepare(`INSERT INTO client_income_sources (client_id, kind, detail) VALUES (?, 'self_employment', 'Joinery')`).run(k.clientId)
  return k
}

const itsaConfirmation = (k: ItsaKit) => k.db.prepare(`SELECT identity_confirmed_at AS at, identity_confirmed_by AS who FROM hmrc_relationships WHERE service = 'MTD-IT'`).get()

describe('the Income Tax identity over hmrcSync.identity and confirmIdentity (P8.83c; 07 §27.1, §30.2, §30.7, OD-74 (b))', () => {
  afterEach(() => {
    configureHmrcHandlers({})
    setHmrcLimiter(null)
    setLicenceService(null)
    clearAllReauth()
  })

  it('shows staff HMRC’s businesses beside the record’s income sources for their own client, never the NINO or a business id, and writes nothing', async () => {
    const k = itsaIdentityPractice('staff')
    k.signIn('staff')
    sentTo = []
    const before = k.ipc.auditCount()
    const r = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId, service: 'MTD-IT' })
    expect(r).toMatchObject({
      environment: 'sandbox',
      clientId: k.clientId,
      service: 'MTD-IT',
      clientName: expect.stringContaining('Holly Income Tax'),
      hmrcBusinessName: null,
      hmrcRegisteredOn: null,
      shared: null,
      confirmed: false,
      canConfirm: false,
      reason: 'Only a manager or partner can confirm the person HMRC returns.',
      facts: [{ id: 'authorisation', hmrc: 'Authorised', agreement: 'match' }],
      warning: null,
      possibleMatches: [],
      otherPossibleMatches: 0,
      recommended: { action: 'confirm' }
    })
    expect(r.itsa).toEqual({
      businesses: [{ typeLabel: 'Self-employment', tradingName: 'Holly Joinery', startedOn: '2025-06-01', ceasedOn: null }],
      incomeSources: [{ label: expect.any(String), detail: 'Joinery' }],
      feedWaits: expect.any(String),
      listKey: expect.stringMatching(/^[0-9a-f]{64}$/)
    })
    const sent = JSON.stringify(r)
    for (const secret of [NINO, NINO_TYPED, 'XAIS12345678901', ninoFingerprint(encryptField(NINO, SEALED.clientNino))!]) expect(sent).not.toContain(secret)
    expect(sentTo).toEqual([])
    expect(k.ipc.auditCount()).toBe(before)
    expect(itsaConfirmation(k)).toEqual({ at: null, who: null })
  })

  it('answers for the VAT number when no service is named, as before', async () => {
    const k = syncPractice(null)
    k.signIn('partner')
    const plain = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId })
    expect(plain).toMatchObject({ service: 'MTD-VAT', itsa: null, hmrcBusinessName: HMRC_BUSINESS })
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId, service: 'MTD-VAT' })).toEqual(plain)
  })

  it('refuses staff another person’s client, and a service that isn’t one', async () => {
    const k = itsaIdentityPractice('manager')
    k.signIn('staff')
    expect(await k.ipc.call('hmrcSync.identity', { clientId: k.clientId, service: 'MTD-IT' })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    k.signIn('partner')
    expect(await k.ipc.call('hmrcSync.identity', { clientId: k.clientId, service: 'PAYE' } as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'service' } })
    expect(await k.ipc.call('hmrcSync.confirmIdentity', { clientId: k.clientId, service: 'PAYE', listKey: 'a'.repeat(64) } as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'service' } })
  })

  it('lets a manager confirm the list shown, audited, and names another client holding the same NINO as a possible match', async () => {
    const k = itsaIdentityPractice('staff')
    const twin = addClient(k.db, { name: 'Hollie Incometax' })
    k.db.prepare('UPDATE clients SET nino_enc = ? WHERE id = ?').run(encryptField(NINO, SEALED.clientNino), twin)
    k.signIn('manager')
    const shown = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId, service: 'MTD-IT' })
    expect(shown).toMatchObject({
      canConfirm: true,
      reason: null,
      possibleMatches: [{ id: twin, name: expect.stringContaining('Hollie Incometax'), shares: [], sharesText: 'The same National Insurance number' }],
      warning: expect.stringContaining('Hollie Incometax'),
      recommended: { action: 'checkWithHmrc' }
    })
    const mark = lastAuditId(k as never)
    const r = await k.ipc.ok('hmrcSync.confirmIdentity', { clientId: k.clientId, service: 'MTD-IT', listKey: shown.itsa!.listKey })
    expect(r).toMatchObject({ service: 'MTD-IT', confirmed: true, confirmedAt: expect.any(String), canConfirm: false, reason: null })
    expect(r.itsa).toMatchObject({ businesses: shown.itsa!.businesses, feedWaits: null })
    expect(auditActions(k as never, mark)).toEqual(['hmrc.confirmIdentity'])
    expect(itsaConfirmation(k)).toEqual({ at: expect.any(String), who: actorFor('manager').id })
    expect(await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId, service: 'MTD-IT' })).toMatchObject({ confirmed: true })
  })

  it('refuses staff the confirmation, even on their own client, and a confirmation with no list', async () => {
    const k = itsaIdentityPractice('staff')
    k.signIn('manager')
    const shown = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId, service: 'MTD-IT' })
    const before = k.ipc.auditCount()
    k.signIn('staff')
    expect(await k.ipc.call('hmrcSync.confirmIdentity', { clientId: k.clientId, service: 'MTD-IT', listKey: shown.itsa!.listKey })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    k.signIn('manager')
    expect(await k.ipc.call('hmrcSync.confirmIdentity', { clientId: k.clientId, service: 'MTD-IT' } as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'listKey' } })
    expect(k.ipc.auditCount()).toBe(before)
    expect(itsaConfirmation(k)).toEqual({ at: null, who: null })
  })

  it('refuses the confirmation once HMRC’s list has changed since it was shown, and confirms the new list', async () => {
    const k = itsaIdentityPractice(null)
    k.signIn('manager')
    const shown = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId, service: 'MTD-IT' })
    // The sync finds another business for the NINO after the person looked.
    k.db
      .prepare(
        `INSERT INTO itsa_businesses (environment, client_id, business_id, type_of_business, trading_name, commencement_date, first_seen_at, last_seen_at)
         VALUES ('sandbox', ?, 'XPIS12345678902', 'uk_property', NULL, '2026-04-06', '2026-11-02T09:00:00.000Z', '2026-11-02T09:00:00.000Z')`
      )
      .run(k.clientId)
    const before = k.ipc.auditCount()
    const r = await k.ipc.call('hmrcSync.confirmIdentity', { clientId: k.clientId, service: 'MTD-IT', listKey: shown.itsa!.listKey })
    expect(r).toMatchObject({ ok: false, error: { code: 'conflict', message: expect.stringContaining('HMRC’s business list') } })
    expect(k.ipc.auditCount()).toBe(before)
    expect(itsaConfirmation(k)).toEqual({ at: null, who: null })
    const again = await k.ipc.ok('hmrcSync.identity', { clientId: k.clientId, service: 'MTD-IT' })
    expect(again.itsa!.businesses.map((b) => b.typeLabel)).toEqual(['Self-employment', 'UK property'])
    expect(again.itsa!.listKey).not.toBe(shown.itsa!.listKey)
    expect(await k.ipc.ok('hmrcSync.confirmIdentity', { clientId: k.clientId, service: 'MTD-IT', listKey: again.itsa!.listKey })).toMatchObject({ confirmed: true })
  })
})
