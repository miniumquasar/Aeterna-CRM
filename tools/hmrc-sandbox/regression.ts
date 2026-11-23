/**
 * The weekly HMRC sandbox regression and fraud-header check (docs/06_Plan.md
 * P8.96; 07 §25.3, §29.9, §31 item 15; C13.6). Run by
 * .github/workflows/hmrc-sandbox.yml every week, and by hand:
 *
 *   npx tsx tools/hmrc-sandbox/regression.ts            the regression (CI)
 *   npx tsx tools/hmrc-sandbox/regression.ts connect    the owner, once: sign the
 *       test agent in on HMRC's sandbox page and store its refresh token as the
 *       GitHub secret HMRC_SANDBOX_AGENT_REFRESH_TOKEN (gh secret set), never printed
 *
 * It calls the **sandbox only**: every request must be on
 * https://test-api.service.hmrc.gov.uk, which is written here and checked
 * against config.ts's sandbox profile before anything is sent; there is no
 * setting that points it anywhere else. The calls go through the app's own
 * HmrcClient, VAT, Agent Authorisation, Hello World and Test Fraud Prevention
 * Headers modules, and the fraud headers are the app's own (fph/headers.ts and
 * fph/collect.ts), collected from a fixed test PC's facts (CI_PC below) since
 * a CI machine has no screen, window or licence.
 *
 * What a run does: Hello World (open and application); /validate with the
 * DESKTOP_APP_DIRECT set (with the second factor) and the BATCH_PROCESS_DIRECT
 * set; then, as the test agent (its refresh token is spent and the new one
 * stored back at once, since HMRC's refresh tokens are single-use), Hello
 * World /hello/user, the agent's relationship with the organisation test user
 * (asked for and accepted through Agent Authorisation Test Support when
 * missing), the organisation's VAT obligations, information and liabilities,
 * and validation-feedback for `vat-mtd`. It passes when every verdict is
 * VALID_HEADERS, or names only headers on HMRC's agreed list (none yet,
 * fph/headers.ts). The calls also keep the sandbox application and its test
 * users alive (HMRC deletes them after 6 months and 90 days unused).
 *
 * The credentials come from the environment only (the GitHub Actions
 * secrets of docs/HMRC.md §10). No secret, token or identifier is printed:
 * only header names, HMRC's codes and messages, and counts. With neither the
 * client id nor the secret set, the run says so and passes, so the weekly
 * job stays green until the owner stores them (S5.2).
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { networkInterfaces, release, type as osType, userInfo } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Db } from '../../src/main/db/connection'
import { checkRelationship, createInvitation, type AgentAccount, type VatClient } from '../../src/main/integrations/hmrc/apis/agent-authorisation'
import { acceptInvitation } from '../../src/main/integrations/hmrc/apis/agent-test-support'
import { hello } from '../../src/main/integrations/hmrc/apis/hello'
import { validateHeaders, validationFeedback, type FphFeedback, type FphVerdict } from '../../src/main/integrations/hmrc/apis/test-fph'
import { getCustomerInfo, getLiabilities, getObligations, type VatTarget } from '../../src/main/integrations/hmrc/apis/vat'
import { HMRC_PROFILES, type HmrcProfile } from '../../src/main/integrations/hmrc/config'
import { buildHeaderSet, HMRC_AGREED_OMISSIONS } from '../../src/main/integrations/hmrc/fph/headers'
import { HmrcClient, type UserTokenSource } from '../../src/main/integrations/hmrc/http/client'
import { HmrcRateLimiter } from '../../src/main/integrations/hmrc/http/limiter'
import { authorizeUrl, exchangeCode, type HmrcRequest } from '../../src/main/integrations/hmrc/oauth/authorize'
import { HmrcApplicationTokens } from '../../src/main/integrations/hmrc/oauth/client-credentials'
import { openHmrcLoopback } from '../../src/main/integrations/hmrc/oauth/loopback'
import { createPkce, createState } from '../../src/main/integrations/hmrc/oauth/pkce'
import { refreshUserToken } from '../../src/main/integrations/hmrc/oauth/refresh'
import { hmrcTransport, type HmrcPlatform } from '../../src/main/integrations/hmrc/platform'

/** The one host this runner sends to. */
export const SANDBOX_ORIGIN = 'https://test-api.service.hmrc.gov.uk'

/** The notice a run without the sandbox secrets prints, and passes with. */
export const SKIPPED_NOTICE = 'sandbox secrets not set (S5.2): skipped'

/** The GitHub Actions secrets, by group (docs/HMRC.md §10). */
export const APP_SECRETS = ['HMRC_SANDBOX_CLIENT_ID', 'HMRC_SANDBOX_CLIENT_SECRET'] as const
export const AGENT_SECRETS = [
  'HMRC_SANDBOX_AGENT_REFRESH_TOKEN',
  'HMRC_SANDBOX_AGENT_ARN',
  'HMRC_SANDBOX_ORG_VRN',
  'HMRC_SANDBOX_ORG_VAT_REGISTRATION_DATE',
  'HMRC_SANDBOX_SECRETS_PAT'
] as const
export const REFRESH_TOKEN_SECRET = 'HMRC_SANDBOX_AGENT_REFRESH_TOKEN'

type Env = Readonly<Record<string, string | undefined>>

export interface AgentConfig {
  refreshToken: string
  arn: string
  vrn: string
  vatRegistrationDate: string
  /** The token `gh secret set` stores the rotated refresh token with. */
  secretsPat: string
}

/** What the environment allows: nothing (skip), the application calls only, or the whole run; or a group half set. */
export type RunPlan =
  | { kind: 'skip' }
  | { kind: 'incomplete'; missing: string[] }
  | { kind: 'run'; clientId: string; clientSecret: string; agent: AgentConfig | null }

const value = (env: Env, name: string): string => (env[name] ?? '').trim()

/** Reads the secrets: a group counts only when every one of its names is set; a group half set is refused, naming what is missing. */
export function planFrom(env: Env): RunPlan {
  const appSet = APP_SECRETS.filter((n) => value(env, n))
  const agentSet = AGENT_SECRETS.filter((n) => value(env, n))
  if (appSet.length === 0 && agentSet.length === 0) return { kind: 'skip' }
  const missing = [
    ...(appSet.length < APP_SECRETS.length ? APP_SECRETS.filter((n) => !value(env, n)) : []),
    ...(agentSet.length > 0 && agentSet.length < AGENT_SECRETS.length ? AGENT_SECRETS.filter((n) => !value(env, n)) : [])
  ]
  if (missing.length > 0) return { kind: 'incomplete', missing }
  const agent: AgentConfig | null =
    agentSet.length === 0
      ? null
      : {
          refreshToken: value(env, 'HMRC_SANDBOX_AGENT_REFRESH_TOKEN'),
          arn: value(env, 'HMRC_SANDBOX_AGENT_ARN'),
          vrn: value(env, 'HMRC_SANDBOX_ORG_VRN'),
          vatRegistrationDate: value(env, 'HMRC_SANDBOX_ORG_VAT_REGISTRATION_DATE'),
          secretsPat: value(env, 'HMRC_SANDBOX_SECRETS_PAT')
        }
  return { kind: 'run', clientId: value(env, 'HMRC_SANDBOX_CLIENT_ID'), clientSecret: value(env, 'HMRC_SANDBOX_CLIENT_SECRET'), agent }
}

/** True only for an HTTPS URL on the sandbox API host, with no credentials or port of its own. */
export function isSandboxUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  return url.origin === SANDBOX_ORIGIN && !url.username && !url.password && !url.port
}

/** The sandbox profile, refused unless its API and token hosts are the sandbox's. */
export function sandboxProfile(profile: HmrcProfile = HMRC_PROFILES.sandbox): HmrcProfile {
  if (profile.environment !== 'sandbox' || profile.apiBase !== SANDBOX_ORIGIN || !isSandboxUrl(profile.tokenUrl)) {
    throw new Error(`Refusing to run: the sandbox profile does not point at ${SANDBOX_ORIGIN}.`)
  }
  return profile
}

/** The transport: the app's (HMRC hosts only, no cache, no redirects), behind a sandbox-only check. */
export function sandboxRequest(fetchImpl: typeof fetch = fetch): HmrcRequest {
  const send = hmrcTransport(async (url, init) => {
    const res = await fetchImpl(url, init)
    return { status: res.status, headers: { get: (name: string) => res.headers.get(name) }, text: () => res.text() }
  })
  return async (url, init) => {
    if (!isSandboxUrl(url)) throw new Error(`Refused: only ${SANDBOX_ORIGIN} is called from the sandbox regression.`)
    return send(url, init)
  }
}

/** One verdict judged: passed, or the headers HMRC found fault with. */
export interface Judgement {
  passed: boolean
  code: string
  problems: { header: string; result: 'warning' | 'error'; messages: string[] }[]
}

/** VALID_HEADERS passes; any other verdict passes only when every header HMRC named is on the agreed list. */
export function judge(v: Pick<FphVerdict, 'code' | 'headers'>, agreed: readonly string[] = HMRC_AGREED_OMISSIONS.map((a) => a.header)): Judgement {
  const allowed = new Set(agreed.map((h) => h.toLowerCase()))
  const problems = v.headers.filter((h) => h.result !== 'valid').map((h) => ({ header: h.header, result: h.result as 'warning' | 'error', messages: h.messages }))
  const blocking = problems.filter((p) => !allowed.has(p.header.toLowerCase()))
  const passed = v.code === 'VALID_HEADERS' ? blocking.length === 0 : v.code !== null && problems.length > 0 && blocking.length === 0
  return { passed, code: v.code ?? 'no verdict', problems }
}

/** The feedback's requests made at or after the run started (the feedback also holds earlier runs' requests). */
export function feedbackSince(f: FphFeedback, startedAt: Date): FphFeedback {
  const from = startedAt.getTime()
  return { ...f, requests: f.requests.filter((r) => r.requestTimestamp !== null && Date.parse(r.requestTimestamp) >= from) }
}

/**
 * The 10 November 2026 question (P8.96's note): does HMRC accept the
 * millisecond timestamp in Gov-Client-Multi-Factor (P8.95e)? Reported only;
 * a refusal is filed as a lettered task against fph/collect.ts, never changed here.
 */
export function multiFactorFinding(verdicts: readonly Pick<FphVerdict, 'headers'>[]): { state: 'accepted' | 'refused' | 'not-checked'; messages: string[] } {
  const results = verdicts.flatMap((v) => v.headers.filter((h) => h.header.toLowerCase() === 'gov-client-multi-factor' && h.sent))
  if (results.length === 0) return { state: 'not-checked', messages: [] }
  const faults = results.filter((h) => h.result !== 'valid')
  return faults.length ? { state: 'refused', messages: [...new Set(faults.flatMap((h) => h.messages))] } : { state: 'accepted', messages: [] }
}

// ── The fixed test PC the headers are collected from ────────────────────────

/** A stable id for "the CI PC", as a real install keeps one per device. Not a secret. */
const CI_DEVICE_ID = '5b0f6f2e-3c1d-4f7a-9d2b-8a41c6e0b7d3'
const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')

/** The CI PC: the runner's own network interfaces, time zone, OS and user; a fixed screen and window, since a CI machine has none. */
export function ciPlatform(request: HmrcRequest): HmrcPlatform {
  return {
    request,
    openBrowser: async () => {
      throw new Error('The sandbox regression opens no browser.')
    },
    displays: async () => [{ width: 1920, height: 1080, scalingFactor: 1, colourDepth: 24 }],
    windowSize: async () => ({ width: 1280, height: 800 }),
    networkInterfaces: () => networkInterfaces() as Record<string, NonNullable<ReturnType<typeof networkInterfaces>[string]>>,
    utcOffsetMinutes: () => -new Date().getTimezoneOffset(),
    osUser: () => {
      try {
        return userInfo().username || null
      } catch {
        return null
      }
    },
    os: () => ({ family: osType(), version: release(), maker: 'GitHub', model: 'Actions runner' }),
    deviceId: () => CI_DEVICE_ID
  }
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const appVersion = (): string => (JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as { version: string }).version

/** The CRM user the calls are "for": a fixed test id, so Gov-Client-User-IDs is complete. */
const CI_USER_ID = 1
const CONNECTION_ID = 1

function sandboxClient(profile: HmrcProfile, request: HmrcRequest, appTokens: HmrcApplicationTokens, userTokens: UserTokenSource, out: Report): HmrcClient {
  const platform = ciPlatform(request)
  return new HmrcClient({
    // HmrcClient writes an API log row per attempt; there is no database here, and a log row that can't be written never fails a call.
    db: {} as Db,
    environment: 'sandbox',
    profile: () => profile,
    request,
    userTokens,
    applicationTokens: appTokens,
    limiter: new HmrcRateLimiter(),
    headerSet: (input) =>
      buildHeaderSet({
        ...input,
        platform,
        appVersion: appVersion(),
        licenceHash: () => sha256('aeterna-crm sandbox regression licence'),
        // A session signed in with the second factor 30 seconds ago (the millisecond form of P8.95e).
        secondFactor: () => ({ type: 'TOTP', verifiedAt: new Date(Date.now() - 30_000).toISOString(), uniqueReference: sha256('aeterna-crm sandbox regression factor') })
      }),
    log: { warn: () => {} },
    deprecationNotice: (seen) => out.warn(`HMRC marks ${seen.api} as deprecated (Deprecation: ${seen.deprecation ?? '-'}, Sunset: ${seen.sunset ?? '-'}).`)
  })
}

// ── Output: plain lines, GitHub annotations and the step summary; never a secret ──

const inActions = (): boolean => process.env.GITHUB_ACTIONS === 'true'

/** Hides a value in GitHub's log. Only inside Actions: anywhere else the command would print the value itself. */
function mask(v: string): void {
  if (inActions() && v) process.stdout.write(`::add-mask::${v}\n`)
}

class Report {
  private readonly lines: string[] = []
  failed = false
  ok(text: string): void {
    this.line(`PASS  ${text}`)
  }
  info(text: string): void {
    this.line(`      ${text}`)
  }
  warn(text: string): void {
    if (inActions()) process.stdout.write(`::warning::${text}\n`)
    this.line(`WARN  ${text}`)
  }
  fail(text: string): void {
    this.failed = true
    if (inActions()) process.stdout.write(`::error::${text}\n`)
    this.line(`FAIL  ${text}`)
  }
  verdict(label: string, v: FphVerdict): void {
    const j = judge(v)
    if (j.passed) this.ok(`${label}: ${j.code}`)
    else this.fail(`${label}: ${j.code}`)
    for (const p of j.problems) this.info(`${p.result} ${p.header}: ${p.messages.join(' / ') || '(no message)'}`)
  }
  private line(text: string): void {
    console.log(text)
    this.lines.push(text)
  }
  summary(title: string): void {
    const file = process.env.GITHUB_STEP_SUMMARY
    if (!file) return
    appendFileSync(file, `## ${title}\n\n\`\`\`\n${this.lines.join('\n')}\n\`\`\`\n`)
  }
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Stores the new refresh token as the GitHub secret, through stdin, so it is never on a command line or in the log. */
function storeRefreshToken(token: string, ghToken: string | null): void {
  const args = ['secret', 'set', REFRESH_TOKEN_SECRET]
  if (process.env.GITHUB_REPOSITORY) args.push('--repo', process.env.GITHUB_REPOSITORY)
  const env = { ...process.env }
  if (ghToken) env.GH_TOKEN = ghToken
  const r = spawnSync('gh', args, { input: token, encoding: 'utf8', env, stdio: ['pipe', 'ignore', 'pipe'] })
  if (r.status !== 0) throw new Error(`gh secret set ${REFRESH_TOKEN_SECRET} failed${r.error ? ` (${r.error.message})` : ''}.`)
}

/** The test agent's part: the token, the relationship, the VAT reads and the feedback. */
async function agentPart(client: HmrcClient, agent: AgentConfig, out: Report): Promise<void> {
  const opts = { kind: 'interactive' as const, userId: CI_USER_ID }
  const h = await hello(client, 'user', { ...opts, connectionId: CONNECTION_ID })
  if (h.result === 'passed') out.ok('Hello World /hello/user (the test agent’s grant)')
  else out.fail(`Hello World /hello/user: ${h.detail ?? h.errorCode ?? 'failed'}`)

  const account: AgentAccount = { connectionId: CONNECTION_ID, arn: agent.arn }
  const vatClient: VatClient = { service: 'MTD-VAT', vrn: agent.vrn, vatRegistrationDate: agent.vatRegistrationDate }
  let related = await checkRelationship(client, account, vatClient, opts)
  if (!related) {
    out.info('The test agent is not authorised for the organisation: asking and accepting in the sandbox.')
    const { invitationId } = await createInvitation(client, account, vatClient, opts)
    const answer = await acceptInvitation(client, invitationId, opts)
    out.info(answer.detail)
    related = await checkRelationship(client, account, vatClient, opts)
  }
  if (related) out.ok('Agent Authorisation: the test agent is authorised for the organisation (MTD-VAT)')
  else out.fail('Agent Authorisation: the test agent is still not authorised for the organisation.')

  const target: VatTarget = { connectionId: CONNECTION_ID, vrn: agent.vrn }
  // The sandbox's canned data lies in 2017–2019 (07 §29.9).
  const year = { from: '2018-01-01', to: '2018-12-31' }
  const obligations = await getObligations(client, target, year, opts)
  out.ok(`VAT obligations (interactive): ${obligations.length} returned`)
  const batch = await getObligations(client, target, year, { kind: 'batch', userId: CI_USER_ID })
  out.ok(`VAT obligations (batch): ${batch.length} returned`)
  const info = await getCustomerInfo(client, target, opts)
  out.ok(`VAT information: ${info === null ? 'none held' : 'read'}`)
  const liabilities = await getLiabilities(client, target, year, opts)
  out.ok(`VAT liabilities: ${liabilities.length} returned`)
}

async function feedbackPart(client: HmrcClient, startedAt: Date, out: Report): Promise<FphVerdict[]> {
  const seen: FphVerdict[] = []
  for (const connectionMethod of ['DESKTOP_APP_DIRECT', 'BATCH_PROCESS_DIRECT'] as const) {
    const f = feedbackSince(await validationFeedback(client, 'vat-mtd', { kind: 'interactive', userId: CI_USER_ID, connectionMethod }), startedAt)
    if (f.requests.length === 0) {
      out.warn(`validation-feedback vat-mtd (${connectionMethod}): HMRC holds no feedback for this run’s requests yet (/validate above still checked the headers).`)
      continue
    }
    for (const r of f.requests) {
      out.verdict(`validation-feedback vat-mtd (${connectionMethod}) ${r.method ?? ''} ${r.path ?? ''}`.trim(), r)
      seen.push(r)
    }
  }
  return seen
}

/** The weekly run. Exit code 0 for a pass or a skip, 1 for a failure. */
export async function runRegression(env: Env = process.env): Promise<number> {
  const out = new Report()
  const plan = planFrom(env)
  if (plan.kind === 'skip') {
    out.warn(SKIPPED_NOTICE)
    out.summary('HMRC sandbox regression')
    return 0
  }
  if (plan.kind === 'incomplete') {
    out.fail(`Some sandbox secrets are set but not all; missing: ${plan.missing.join(', ')} (docs/HMRC.md §10).`)
    out.summary('HMRC sandbox regression')
    return 1
  }
  for (const v of [plan.clientId, plan.clientSecret, plan.agent?.refreshToken, plan.agent?.arn, plan.agent?.vrn, plan.agent?.secretsPat]) if (v) mask(v)

  const startedAt = new Date()
  const profile = sandboxProfile()
  const request = sandboxRequest()
  const appTokens = new HmrcApplicationTokens({ credentials: () => ({ clientId: plan.clientId, clientSecret: plan.clientSecret }), request, profile: () => profile })
  let accessToken: string | null = null
  const userTokens: UserTokenSource = {
    accessToken: async () => {
      if (!accessToken) throw new Error('The test agent has no token in this run.')
      return accessToken
    },
    // A 401 is retried with the same token, then probed: one refresh per run, since each one must be stored back.
    forget: () => {}
  }
  const client = sandboxClient(profile, request, appTokens, userTokens, out)
  const verdicts: FphVerdict[] = []
  out.info(`Sandbox only: ${SANDBOX_ORIGIN}`)

  try {
    for (const endpoint of ['world', 'application'] as const) {
      const h = await hello(client, endpoint, { kind: 'interactive', userId: CI_USER_ID })
      if (h.result === 'passed') out.ok(`Hello World /hello/${endpoint}`)
      else out.fail(`Hello World /hello/${endpoint}: ${h.detail ?? h.errorCode ?? 'failed'}`)
    }

    for (const kind of ['interactive', 'batch'] as const) {
      const v = await validateHeaders(client, { kind, userId: CI_USER_ID })
      out.verdict(`/validate (${v.connectionMethod})`, v)
      verdicts.push(v)
    }

    if (plan.agent === null) {
      out.warn(`The test agent's secrets are not set (${AGENT_SECRETS.join(', ')}): obligations, information, liabilities and validation-feedback were not read.`)
    } else {
      const tokens = await refreshUserToken({ clientId: plan.clientId, clientSecret: plan.clientSecret, profile, refreshToken: plan.agent.refreshToken, request })
      mask(tokens.accessToken)
      mask(tokens.refreshToken)
      try {
        storeRefreshToken(tokens.refreshToken, plan.agent.secretsPat)
        out.ok(`The test agent's refresh token was rotated and stored back (${REFRESH_TOKEN_SECRET})`)
      } catch (err) {
        out.fail(`${messageOf(err)} The old refresh token is spent: run "npx tsx tools/hmrc-sandbox/regression.ts connect" again (docs/HMRC.md §10).`)
        out.summary('HMRC sandbox regression')
        return 1
      }
      accessToken = tokens.accessToken
      await agentPart(client, plan.agent, out)
      verdicts.push(...(await feedbackPart(client, startedAt, out)))
    }
  } catch (err) {
    out.fail(messageOf(err))
  }

  const mf = multiFactorFinding(verdicts)
  if (mf.state === 'accepted') out.ok('Gov-Client-Multi-Factor: HMRC accepted the millisecond timestamp (P8.96 note, 10 Nov 2026)')
  else if (mf.state === 'refused')
    out.warn(`Gov-Client-Multi-Factor was faulted (${mf.messages.join(' / ')}): file a lettered task against src/main/integrations/hmrc/fph/collect.ts (P8.96 note, 10 Nov 2026).`)
  else out.info('Gov-Client-Multi-Factor: not checked in this run.')

  out.summary('HMRC sandbox regression')
  return out.failed ? 1 : 0
}

/** The owner's one-off: sign the test agent in on HMRC's sandbox page and store the refresh token as the GitHub secret. */
export async function connect(env: Env = process.env): Promise<number> {
  const clientId = value(env, 'HMRC_SANDBOX_CLIENT_ID')
  const clientSecret = value(env, 'HMRC_SANDBOX_CLIENT_SECRET')
  if (!clientId || !clientSecret) {
    console.error('Set HMRC_SANDBOX_CLIENT_ID and HMRC_SANDBOX_CLIENT_SECRET in this shell first (typed from the password manager; docs/HMRC.md §10).')
    return 1
  }
  const profile = sandboxProfile()
  const request = sandboxRequest()
  const pkce = createPkce()
  const state = createState()
  const loopback = await openHmrcLoopback({ state, redirectUris: profile.redirectUris })
  const url = authorizeUrl({ profile, clientId, redirectUri: loopback.redirectUri, challenge: pkce.challenge, state })
  console.log('Open this address in your browser and sign in as the sandbox TEST AGENT (its user ID and password from Create Test User), then grant access:')
  console.log(url)
  try {
    const code = await loopback.code
    const tokens = await exchangeCode({ profile, clientId, clientSecret, code, verifier: pkce.verifier, redirectUri: loopback.redirectUri, request })
    storeRefreshToken(tokens.refreshToken, null)
    console.log(`Stored the test agent's refresh token as the GitHub secret ${REFRESH_TOKEN_SECRET}. It was not printed.`)
    return 0
  } catch (err) {
    console.error(messageOf(err))
    return 1
  } finally {
    loopback.close()
  }
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) {
  const mode = process.argv[2] ?? 'run'
  const job = mode === 'connect' ? connect() : mode === 'run' ? runRegression() : Promise.resolve((console.error('Usage: regression.ts [run|connect]'), 2))
  job.then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(messageOf(err))
      process.exit(1)
    }
  )
}
