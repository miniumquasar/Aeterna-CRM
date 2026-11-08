/**
 * IPC handlers for the HMRC integration (07 §26.1, Main process). The rules
 * live in src/main/integrations/hmrc/; each handler checks its input with
 * ./input.ts and names the person signed in.
 *
 * Called from `registerIntegrationsHandlers()` (./integrations.ts), so
 * ./register-all.ts never changes for HMRC. The channels are declared in
 * src/shared/contracts/hmrc.ts and arrive, with their handlers and their
 * access classification, one task at a time (07 §33).
 *
 * Compliance's submission-log channels (`hmrc.list`, `hmrc.get`, `hmrc.save`,
 * `hmrc.delete`) are handled in ./compliance.ts and stay there.
 *
 * `hmrcConnection.*` (P8.14; 07 §26.2, §30.1, §30.7, OD-36, OD-37):
 *
 *   view        settings, status, testConnection, testHeaders, diagnostics:
 *               managers and partners.
 *   change      saveSettings (the credentials and the environment), connect
 *               (and reconnect) and disconnect: partners, with the password
 *               entered again in the last few minutes (requireRecentReauth).
 *   licence     a production connect is refused on the trial, before any key
 *               is entered (OD-37); the sandbox stays open.
 *
 * Nothing returned carries a token, the client secret (a development build
 * shows its last four characters) or a raw HMRC body: the main-process
 * types are mapped field by field onto the contract's.
 */
import {
  HMRC_ARN,
  type HmrcConnectionInfo,
  type HmrcConnectionStatus,
  type HmrcConnectionTest,
  type HmrcDeprecationInfo,
  type HmrcDiagnostics,
  type HmrcHeadersTest,
  type HmrcHeaderVerdictInfo
} from '@shared/contracts/hmrc'
import { instantToLondonDate, todayInLondon } from '@shared/domain/dates'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import { runtimeInfo } from '../app/runtime'
import { requireRecentReauth } from '../auth/reauth'
import type { Db } from '../db/connection'
import { currentLicenceHash } from '../licence/gate'
import { allValidationFeedback, validateHeaders, type FphVerdict } from '../integrations/hmrc/apis/test-fph'
import { testConnection } from '../integrations/hmrc/apis/hello'
import type { HmrcEnvironment } from '../integrations/hmrc/config'
import { disconnectConnection, getConnection, listConnections, saveConnection, type HmrcConnection } from '../integrations/hmrc/connections'
import { buildHeaderSet, HEADERS_BY_METHOD, type HeaderSet, type HeaderSetInput, type Omission } from '../integrations/hmrc/fph/headers'
import { HmrcCallError, HmrcClient, METHOD_FOR_KIND } from '../integrations/hmrc/http/client'
import { HmrcTokenError, signInToHmrc, type HmrcRequest, type HmrcUserTokens, type SignInInput } from '../integrations/hmrc/oauth/authorize'
import { HmrcApplicationTokens, type ApplicationCredentials } from '../integrations/hmrc/oauth/client-credentials'
import { HmrcSignInError } from '../integrations/hmrc/oauth/loopback'
import { HmrcConnectionTokens } from '../integrations/hmrc/oauth/refresh'
import { clientId, clientSecret, currentEnvironment, readSettings, saveSettings } from '../integrations/hmrc/settings'
import { UserFacingError } from './errors'
import { optionalInteger, record, requiredId, requiredText } from './input'
import { handle } from './registry'

/** What a production connect on the trial is told (OD-37). */
export const PRODUCTION_NEEDS_LICENCE =
  'Connecting to HMRC’s live service needs a licence key: the free trial works with HMRC’s sandbox only. A partner or manager can enter a licence key in Settings → Licence.'

/** What a second connect is told while the first waits in the browser. */
export const ALREADY_CONNECTING = 'A sign-in to HMRC is already waiting in the browser. Finish it there, or wait for it to time out, then try again.'

// ── Wiring ───────────────────────────────────────────────────────────────────

/** Tests replace HMRC's sign-in and transport, and say whether the build is a development one. */
export interface HmrcHandlerWiring {
  signIn?: (i: SignInInput) => ReturnType<typeof signInToHmrc>
  request?: HmrcRequest
  headerSet?: (input: HeaderSetInput) => Promise<HeaderSet>
  sleep?: (ms: number) => Promise<void>
  development?: boolean
}

let wiring: HmrcHandlerWiring = {}

/** Points the handlers at stand-ins (tests); `{}` puts the real ones back. Drops the held tokens. */
export function configureHmrcHandlers(next: HmrcHandlerWiring): void {
  wiring = next
  runtimes = new WeakMap()
}

const isDevelopment = (): boolean => wiring.development ?? !runtimeInfo().packaged

/** The token holders and one client per environment, for one database (the app's, or a test's). */
interface HmrcRuntime {
  userTokens: HmrcConnectionTokens
  applicationTokens: HmrcApplicationTokens
  clients: Map<HmrcEnvironment, HmrcClient>
}

let runtimes = new WeakMap<Db, HmrcRuntime>()

function credentialsIn(db: Db): (env: HmrcEnvironment) => ApplicationCredentials | null {
  return (env) => {
    const id = clientId(db, env)
    const secret = clientSecret(db, env)
    return id && secret ? { clientId: id, clientSecret: secret } : null
  }
}

function runtimeFor(db: Db): HmrcRuntime {
  let r = runtimes.get(db)
  if (!r) {
    const credentials = credentialsIn(db)
    r = {
      userTokens: new HmrcConnectionTokens({ db, credentials, request: wiring.request, sleep: wiring.sleep }),
      applicationTokens: new HmrcApplicationTokens({ credentials, request: wiring.request }),
      clients: new Map()
    }
    runtimes.set(db, r)
  }
  return r
}

function clientFor(db: Db, environment: HmrcEnvironment): HmrcClient {
  const r = runtimeFor(db)
  let c = r.clients.get(environment)
  if (!c) {
    c = new HmrcClient({
      db,
      environment,
      userTokens: r.userTokens,
      applicationTokens: r.applicationTokens,
      request: wiring.request,
      headerSet: wiring.headerSet,
      sleep: wiring.sleep
    })
    r.clients.set(environment, c)
  }
  return c
}

// ── Views ────────────────────────────────────────────────────────────────────

const VIEW = 'see the HMRC settings'

function personRef(db: Db, id: number | null): HmrcConnectionInfo['connectedBy'] {
  if (id === null) return null
  return (db.prepare('SELECT id, name FROM users WHERE id = ?').get(id) as { id: number; name: string } | undefined) ?? null
}

function connectionInfo(db: Db, c: HmrcConnection): HmrcConnectionInfo {
  return {
    id: c.id,
    environment: c.environment,
    arn: c.arn,
    scopes: [...c.scopes],
    grantedAt: c.grantedAt,
    grantExpiresAt: c.grantExpiresAt,
    authorityEndsOn: instantToLondonDate(c.grantExpiresAt),
    lastRefreshedAt: c.lastRefreshedAt,
    status: c.status,
    connectedBy: personRef(db, c.connectedBy)
  }
}

/** A sign-in is waiting in the browser (one at a time, for the whole app). */
let connecting = false

const isTrial = (): boolean => currentLicenceHash() === null

function status(db: Db, actor: Actor): HmrcConnectionStatus {
  const environment = currentEnvironment(db)
  return {
    environment,
    connections: listConnections(db, environment).map((c) => connectionInfo(db, c)),
    configured: credentialsIn(db)(environment) !== null,
    canConnect: roleAtLeast(actor.role, 'partner'),
    productionNeedsLicence: environment === 'production' && isTrial(),
    connecting
  }
}

/** HMRC's verdict, field by field (no raw body). */
const verdictInfo = (v: FphVerdict): HmrcHeaderVerdictInfo => ({
  code: v.code,
  message: v.message,
  specVersion: v.specVersion,
  headers: v.headers.map((h) => ({ header: h.header, result: h.result, messages: [...h.messages], sent: h.sent }))
})

/** A sign-in or token failure as the screen should see it; anything else is left to the registry. */
function fromHmrc(err: unknown): never {
  if (err instanceof HmrcSignInError) throw new UserFacingError(err.kind === 'port-busy' ? 'conflict' : 'unavailable', err.message)
  if (err instanceof HmrcTokenError) throw new UserFacingError(err.kind === 'not-configured' ? 'invalid' : 'unavailable', err.message)
  if (err instanceof HmrcCallError) throw new UserFacingError('unavailable', err.message)
  throw err
}

/** The deprecations HMRC's answers announced in this environment, newest per API version. */
function deprecations(db: Db, environment: HmrcEnvironment): HmrcDeprecationInfo[] {
  const rows = db
    .prepare(
      `SELECT api, api_version AS version, deprecation, sunset, max(requested_at) AS lastSeenAt FROM hmrc_api_log
       WHERE environment = ? AND (deprecation IS NOT NULL OR sunset IS NOT NULL)
       GROUP BY api, api_version ORDER BY api, api_version`
    )
    .all(environment) as HmrcDeprecationInfo[]
  return rows
}

// ── The handlers ─────────────────────────────────────────────────────────────

export function registerHmrcHandlers(): void {
  handle('hmrcConnection.settings', (_req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', VIEW)
    return { ...readSettings(ctx.db, actor, { development: isDevelopment() }), development: isDevelopment() }
  })

  handle('hmrcConnection.saveSettings', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'change the HMRC settings')
    requireRecentReauth(ctx, 'change the HMRC settings')
    const saved = saveSettings(ctx.db, actor, record(req), ctx.now(), { development: isDevelopment() })
    runtimeFor(ctx.db).applicationTokens.forget()
    return { ...saved, development: isDevelopment() }
  })

  handle('hmrcConnection.status', (_req, ctx) => status(ctx.db, requireRole(ctx.actor, 'manager', VIEW)))

  handle('hmrcConnection.connect', async (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'connect AETERNA CRM to HMRC')
    requireRecentReauth(ctx, 'connect AETERNA CRM to HMRC')
    const arn = requiredText(record(req).arn, 'arn', 'The agent reference number', { max: 20 }).replace(/\s+/g, '').toUpperCase()
    if (!HMRC_ARN.test(arn)) throw new UserFacingError('invalid', 'That isn’t an agent reference number: it is a letter, ARN and seven digits, such as XARN1234567.', 'arn')
    const environment = currentEnvironment(ctx.db)
    if (environment === 'production' && isTrial()) throw new UserFacingError('forbidden', PRODUCTION_NEEDS_LICENCE)
    const creds = credentialsIn(ctx.db)(environment)
    if (!creds) throw new UserFacingError('invalid', 'Enter the HMRC client ID and secret in Settings → HMRC first.')
    if (connecting) throw new UserFacingError('conflict', ALREADY_CONNECTING)
    connecting = true
    let tokens: HmrcUserTokens
    try {
      tokens = await (wiring.signIn ?? signInToHmrc)({ environment, ...creds, request: wiring.request, now: ctx.now })
    } catch (err) {
      fromHmrc(err)
    } finally {
      connecting = false
    }
    const now = ctx.now()
    const saved = ctx.db.transaction(() => {
      const c = saveConnection(ctx.db, { environment, arn, scopes: tokens.scopes, refreshToken: tokens.refreshToken, grantedAt: now, connectedBy: actor.id })
      recordChange(
        ctx.db,
        actor,
        {
          action: 'hmrcConnection.connect',
          entity: 'hmrc_connection',
          entityId: c.id,
          summary: `Connected HMRC agent services account ${arn} (${environment})`,
          after: { environment, arn, scopes: c.scopes, grantExpiresAt: c.grantExpiresAt }
        },
        now
      )
      return c
    })()
    runtimeFor(ctx.db).userTokens.remember(saved.id, tokens)
    return connectionInfo(ctx.db, saved)
  })

  handle('hmrcConnection.disconnect', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'disconnect AETERNA CRM from HMRC')
    requireRecentReauth(ctx, 'disconnect AETERNA CRM from HMRC')
    const id = requiredId(record(req).id, 'id', 'The HMRC connection')
    const c = getConnection(ctx.db, id)
    if (!c) throw new UserFacingError('not_found', 'That HMRC connection isn’t held here any more.')
    if (c.status !== 'disconnected') {
      const now = ctx.now()
      ctx.db.transaction(() => {
        disconnectConnection(ctx.db, id, now)
        recordChange(
          ctx.db,
          actor,
          {
            action: 'hmrcConnection.disconnect',
            entity: 'hmrc_connection',
            entityId: id,
            summary: `Disconnected HMRC agent services account ${c.arn} (${c.environment})`,
            before: { status: c.status },
            after: { status: 'disconnected' }
          },
          now
        )
      })()
    }
    runtimeFor(ctx.db).userTokens.forget(id)
    return status(ctx.db, actor)
  })

  handle('hmrcConnection.testConnection', async (req, ctx): Promise<HmrcConnectionTest> => {
    const actor = requireRole(ctx.actor, 'manager', 'test the HMRC connection')
    const environment = currentEnvironment(ctx.db)
    const asked = req === undefined || req === null ? null : optionalInteger(record(req).connectionId, 'connectionId', 'The HMRC connection', { min: 1 })
    let connectionId: number | null = null
    if (asked !== null) {
      const c = getConnection(ctx.db, asked)
      if (!c || c.environment !== environment || c.status === 'disconnected') throw new UserFacingError('not_found', 'That HMRC connection isn’t held in this environment.')
      connectionId = c.id
    } else {
      connectionId = listConnections(ctx.db, environment).find((c) => c.status === 'connected')?.id ?? null
    }
    const checks = await testConnection(clientFor(ctx.db, environment), { kind: 'interactive', userId: actor.id, ...(connectionId !== null ? { connectionId } : {}) })
    return {
      environment,
      connectionId,
      checks: checks.map((c) => ({ endpoint: c.endpoint, path: c.path, result: c.result, message: c.message, outcome: c.outcome, errorCode: c.errorCode, detail: c.detail })),
      testedAt: ctx.now().toISOString()
    }
  })

  handle('hmrcConnection.testHeaders', async (_req, ctx): Promise<HmrcHeadersTest> => {
    const actor = requireRole(ctx.actor, 'manager', 'check the fraud-prevention headers')
    const environment = currentEnvironment(ctx.db)
    const method = METHOD_FOR_KIND.interactive
    const set = await (wiring.headerSet ?? buildHeaderSet)({ environment, method, crmUserId: String(actor.id), now: ctx.now })
    const omitted = new Map<string, Omission>(set.omissions.map((o) => [o.header, o]))
    const local = {
      // Each header the method sends, in KB §C3's order: collected, or why not. Never its value.
      headers: HEADERS_BY_METHOD[method].map((header) => {
        const o = omitted.get(header)
        return { header, collected: !o, reason: o?.reason ?? null, agreed: o?.agreed ?? false }
      }),
      blocked: set.blocked,
      blockedBy: [...set.blockedBy]
    }
    const result: HmrcHeadersTest = {
      environment,
      connectionMethod: method,
      local,
      validation: null,
      feedback: [],
      problem: null,
      developerHubLink: environment === 'production',
      testedAt: ctx.now().toISOString()
    }
    if (environment !== 'sandbox') return result
    const client = clientFor(ctx.db, environment)
    try {
      result.validation = verdictInfo(await validateHeaders(client, { kind: 'interactive', userId: actor.id }))
      result.feedback = (await allValidationFeedback(client, { kind: 'interactive', userId: actor.id })).map((f) => ({
        api: f.api,
        nothingHeld: f.nothingHeld,
        requests: f.requests.map((r) => ({ ...verdictInfo(r), path: r.path, method: r.method, requestTimestamp: r.requestTimestamp }))
      }))
    } catch (err) {
      if (!(err instanceof HmrcCallError)) throw err
      result.problem = err.message
    }
    return result
  })

  handle('hmrcConnection.diagnostics', (_req, ctx): HmrcDiagnostics => {
    requireRole(ctx.actor, 'manager', VIEW)
    const environment = currentEnvironment(ctx.db)
    const now = ctx.now()
    const today = todayInLondon(now)
    // A London day is at most 25 hours long: read the last 26 and keep today's.
    const since = new Date(now.getTime() - 26 * 3_600_000).toISOString()
    const recent = ctx.db.prepare('SELECT requested_at AS at, status FROM hmrc_api_log WHERE environment = ? AND requested_at >= ?').all(environment, since) as { at: string; status: number | null }[]
    const todays = recent.filter((r) => instantToLondonDate(r.at) === today)
    return {
      environment,
      requestsToday: todays.length,
      throttledToday: todays.filter((r) => r.status === 429).length,
      deprecations: deprecations(ctx.db, environment),
      asAt: now.toISOString()
    }
  })
}
