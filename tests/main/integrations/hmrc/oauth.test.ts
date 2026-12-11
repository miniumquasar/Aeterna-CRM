/**
 * HMRC's sign-in, the parts before the token exchange (P8.3; 07 §25.3,
 * §26.2 items 2–3): PKCE S256 and `state`, and the one-shot loopback
 * listener on 127.0.0.1 and ::1 at /hmrc-callback. The listener is real but
 * bound to loopback only; the "browser" is a plain HTTP request from the
 * test. Nothing reaches HMRC.
 *
 * P9.71h (OD-142, M-089): once the browser hands the code back, and before
 * the exchange, the sign-in calls `onReturned`; by default, on a Mac only,
 * that brings the main window to the front (app/front.ts, a stand-in here).
 */
import { createHash } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger, log, setAppLogger } from '../../../../src/main/app/logger'
import { FALLBACK_REDIRECTS_REGISTERED, REDIRECT_URI, profileFor } from '../../../../src/main/integrations/hmrc/config'
import {
  CALLBACK_PATH,
  CALLBACK_TIMEOUT_MS,
  CANCELLED_MESSAGE,
  CLOSE_WINDOW_TEXT,
  HmrcSignInError,
  loopbackPort,
  openHmrcLoopback,
  portBusyMessage,
  type HmrcLoopback
} from '../../../../src/main/integrations/hmrc/oauth/loopback'
import { PKCE_METHOD, challengeFor, createPkce, createState, stateMatches } from '../../../../src/main/integrations/hmrc/oauth/pkce'
import {
  ACCESS_TOKEN_SECONDS,
  HmrcTokenError,
  authorizeUrl,
  exchangeCode,
  postToTokenEndpoint,
  returnedFor,
  signInToHmrc,
  type HmrcRequest
} from '../../../../src/main/integrations/hmrc/oauth/authorize'
import { EXPIRY_MARGIN_MS, HmrcApplicationTokens, requestApplicationToken } from '../../../../src/main/integrations/hmrc/oauth/client-credentials'
import type { HmrcRequestInit } from '../../../../src/main/integrations/hmrc/platform'

const B64URL = /^[A-Za-z0-9_-]+$/

/**
 * app/front.ts's bringMainToFront, as the sign-in's default lazily imports it (P9.71h): a stand-in that counts its
 * calls, so no Electron window is needed. Each call is also written to `front.order`.
 */
const front = vi.hoisted(() => ({ calls: 0, order: [] as string[] }))
vi.mock('../../../../src/main/app/front', () => ({
  bringMainToFront: () => {
    front.calls += 1
    front.order.push('front')
    return Promise.resolve(true)
  }
}))

describe('PKCE and state', () => {
  it('makes an S256 verifier of 43 unreserved characters and its challenge', () => {
    const p = createPkce()
    expect(p.method).toBe('S256')
    expect(PKCE_METHOD).toBe('S256')
    expect(p.verifier).toHaveLength(43)
    expect(p.verifier).toMatch(B64URL)
    expect(p.challenge).toBe(createHash('sha256').update(p.verifier).digest('base64url'))
    expect(p.challenge).not.toBe(p.verifier)
  })

  it('matches RFC 7636 Appendix B', () => {
    expect(challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('never repeats a verifier or a state', () => {
    const verifiers = new Set(Array.from({ length: 50 }, () => createPkce().verifier))
    const states = new Set(Array.from({ length: 50 }, () => createState()))
    expect(verifiers.size).toBe(50)
    expect(states.size).toBe(50)
    for (const s of states) {
      expect(s).toHaveLength(22)
      expect(s).toMatch(B64URL)
    }
  })

  it('compares the state exactly, and never matches a missing one', () => {
    const s = createState()
    expect(stateMatches(s, s)).toBe(true)
    expect(stateMatches(s, `${s}x`)).toBe(false)
    expect(stateMatches(s, s.slice(0, -1) + (s.endsWith('A') ? 'B' : 'A'))).toBe(false)
    expect(stateMatches(s, null)).toBe(false)
    expect(stateMatches(s, undefined)).toBe(false)
    expect(stateMatches(s, '')).toBe(false)
    expect(stateMatches('', '')).toBe(false)
  })
})

// ── The loopback listener ────────────────────────────────────────────────────

interface Answer {
  status: number
  body: string
}

/** What a browser does when HMRC sends it back: one GET to the loopback. */
function browse(port: number, path: string, opts: { host?: string; method?: string } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: opts.host ?? '127.0.0.1', port, path, method: opts.method ?? 'GET', agent: false }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c: string) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

const held: Server[] = []
const loopbacks: HmrcLoopback[] = []

/** Holds a port on 127.0.0.1, as another program would; resolves false if something else holds it already. */
function hold(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', (err: NodeJS.ErrnoException) => (err.code === 'EADDRINUSE' ? resolve(false) : reject(err)))
    s.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      held.push(s)
      resolve(true)
    })
  })
}

/** A port free on both loopback addresses just now. */
async function freePort(): Promise<number> {
  for (;;) {
    const s = createServer()
    const port = await new Promise<number>((resolve) => s.listen(0, '127.0.0.1', () => resolve((s.address() as { port: number }).port)))
    await new Promise<void>((r) => s.close(() => r()))
    const v6 = createServer()
    const ok = await new Promise<boolean>((resolve) => {
      v6.once('error', (err: NodeJS.ErrnoException) => resolve(err.code !== 'EADDRINUSE'))
      v6.listen(port, '::1', () => v6.close(() => resolve(true)))
    })
    if (ok) return port
  }
}

const uri = (port: number): string => `http://localhost:${port}${CALLBACK_PATH}`

async function open(opts: Parameters<typeof openHmrcLoopback>[0]): Promise<HmrcLoopback> {
  const lb = await openHmrcLoopback(opts)
  loopbacks.push(lb)
  return lb
}

async function failure(p: Promise<unknown>): Promise<HmrcSignInError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e
  )
  expect(err).toBeInstanceOf(HmrcSignInError)
  return err as HmrcSignInError
}

/** Whether the port can be bound again, i.e. the listener has stopped. */
async function released(port: number): Promise<boolean> {
  const s = createServer()
  const ok = await new Promise<boolean>((resolve) => {
    s.once('error', () => resolve(false))
    s.listen({ port, host: '127.0.0.1', exclusive: true }, () => resolve(true))
  })
  if (ok) await new Promise<void>((r) => s.close(() => r()))
  return ok
}

const ipv6 = async (): Promise<boolean> => {
  const s = createServer()
  const ok = await new Promise<boolean>((resolve) => {
    s.once('error', () => resolve(false))
    s.listen(0, '::1', () => resolve(true))
  })
  if (ok) await new Promise<void>((r) => s.close(() => r()))
  return ok
}

afterEach(async () => {
  for (const lb of loopbacks.splice(0)) lb.close()
  await Promise.all(held.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))))
})

describe('the loopback listener', () => {
  it('serves the registered http://localhost:8095/hmrc-callback by default, waiting 10 minutes', () => {
    expect(REDIRECT_URI).toBe('http://localhost:8095/hmrc-callback')
    expect(loopbackPort(REDIRECT_URI)).toBe(8095)
    expect(CALLBACK_PATH).toBe('/hmrc-callback')
    expect(CALLBACK_TIMEOUT_MS).toBe(600_000)
  })

  it('accepts only http://localhost:<port>/hmrc-callback as a redirect URI', () => {
    for (const bad of ['https://localhost:8095/hmrc-callback', 'http://127.0.0.1:8095/hmrc-callback', 'http://localhost:8095/', 'http://localhost/hmrc-callback', 'http://localhost:8095/hmrc-callback?x=1', 'not a url']) {
      expect(() => loopbackPort(bad)).toThrow(/Not a loopback redirect URI/)
    }
  })

  it('returns the code once, with the friendly page, then stops listening', async () => {
    const port = await freePort()
    const state = createState()
    const lb = await open({ state, redirectUris: [uri(port)] })
    expect(lb.redirectUri).toBe(uri(port))
    expect(lb.port).toBe(port)
    const answer = await browse(port, `${CALLBACK_PATH}?code=abc123&state=${state}`)
    expect(answer.status).toBe(200)
    expect(answer.body).toContain(CLOSE_WINDOW_TEXT)
    expect(CLOSE_WINDOW_TEXT).toBe('You can close this window and return to AETERNA CRM.')
    await expect(lb.code).resolves.toBe('abc123')
    expect(await released(port)).toBe(true)
  })

  it('answers on ::1 as well as 127.0.0.1', async () => {
    if (!(await ipv6())) return
    const port = await freePort()
    const state = createState()
    const lb = await open({ state, redirectUris: [uri(port)] })
    const answer = await browse(port, `${CALLBACK_PATH}?code=v6code&state=${state}`, { host: '::1' })
    expect(answer.status).toBe(200)
    await expect(lb.code).resolves.toBe('v6code')
  })

  it('refuses a wrong or missing state, and goes on waiting for the real one', async () => {
    const port = await freePort()
    const state = createState()
    const lb = await open({ state, redirectUris: [uri(port)] })
    let done = false
    void lb.code.then(() => (done = true), () => (done = true))
    const wrong = await browse(port, `${CALLBACK_PATH}?code=forged&state=${createState()}`)
    expect(wrong.status).toBe(400)
    expect(wrong.body).not.toContain('forged')
    const missing = await browse(port, `${CALLBACK_PATH}?code=forged`)
    expect(missing.status).toBe(400)
    const denied = await browse(port, `${CALLBACK_PATH}?error=access_denied&state=nope`)
    expect(denied.status).toBe(400)
    expect(done).toBe(false)
    await browse(port, `${CALLBACK_PATH}?code=real&state=${encodeURIComponent(state)}`)
    await expect(lb.code).resolves.toBe('real')
  })

  it('turns error=access_denied into the friendly page and "HMRC sign-in was cancelled"', async () => {
    const port = await freePort()
    const state = createState()
    const lb = await open({ state, redirectUris: [uri(port)] })
    const answer = await browse(port, `${CALLBACK_PATH}?error=access_denied&error_description=user+denied&state=${state}`)
    expect(answer.status).toBe(200)
    expect(answer.body).toContain(CLOSE_WINDOW_TEXT)
    const err = await failure(lb.code)
    expect(err.message).toBe(CANCELLED_MESSAGE)
    expect(CANCELLED_MESSAGE).toBe('HMRC sign-in was cancelled')
    expect(err.kind).toBe('cancelled')
    expect(await released(port)).toBe(true)
  })

  it('reports another error from HMRC in a plain sentence, with the friendly page', async () => {
    const port = await freePort()
    const state = createState()
    const lb = await open({ state, redirectUris: [uri(port)] })
    const answer = await browse(port, `${CALLBACK_PATH}?error=invalid_scope&error_description=Unknown+scope%3Cb%3E&state=${state}`)
    expect(answer.body).toContain(CLOSE_WINDOW_TEXT)
    expect(answer.body).not.toContain('<b>')
    const err = await failure(lb.code)
    expect(err.kind).toBe('refused')
    expect(err.message).toBe('HMRC refused the sign-in: Unknown scope<b>')
  })

  it('answers only GET /hmrc-callback, and a callback with no code waits on', async () => {
    const port = await freePort()
    const state = createState()
    const lb = await open({ state, redirectUris: [uri(port)] })
    expect((await browse(port, `/?code=x&state=${state}`)).status).toBe(404)
    expect((await browse(port, `/hmrc-callback/extra?code=x&state=${state}`)).status).toBe(404)
    expect((await browse(port, `${CALLBACK_PATH}?code=x&state=${state}`, { method: 'POST' })).status).toBe(404)
    expect((await browse(port, `${CALLBACK_PATH}?state=${state}`)).status).toBe(400)
    await browse(port, `${CALLBACK_PATH}?code=ok&state=${state}`)
    await expect(lb.code).resolves.toBe('ok')
  })

  it('tries the next registered redirect URI, in order, when a port is busy', async () => {
    const [a, b, c] = [await freePort(), await freePort(), await freePort()]
    expect(await hold(a)).toBe(true)
    const state = createState()
    const lb = await open({ state, redirectUris: [uri(a), uri(b), uri(c)] })
    expect(lb.redirectUri).toBe(uri(b))
    expect(lb.port).toBe(b)
    await browse(b, `${CALLBACK_PATH}?code=next&state=${state}`)
    await expect(lb.code).resolves.toBe('next')
  })

  it('says which port is in use when every registered port is busy', async () => {
    const [a, b] = [await freePort(), await freePort()]
    expect(await hold(a)).toBe(true)
    expect(await hold(b)).toBe(true)
    const err = await failure(openHmrcLoopback({ state: createState(), redirectUris: [uri(a), uri(b)] }))
    expect(err.kind).toBe('port-busy')
    expect(err.message).toBe(portBusyMessage(a))
  })

  it('with no fallback registered (A3), a busy 8095 gives "Port 8095 is in use by another program"', async () => {
    expect(FALLBACK_REDIRECTS_REGISTERED).toBe(false)
    expect(profileFor('production').redirectUris).toEqual([REDIRECT_URI])
    expect(profileFor('sandbox').redirectUris).toEqual([REDIRECT_URI])
    await hold(8095) // false if something else on this PC holds it: busy either way
    const err = await failure(openHmrcLoopback({ state: createState(), redirectUris: profileFor('production').redirectUris }))
    expect(err.message).toBe('Port 8095 is in use by another program')
    expect(err.kind).toBe('port-busy')
    const byDefault = await failure(openHmrcLoopback({ state: createState() }))
    expect(byDefault.message).toBe('Port 8095 is in use by another program')
  })

  it('gives up after the wait, saying what to check, and stops listening', async () => {
    const port = await freePort()
    const lb = await open({ state: createState(), redirectUris: [uri(port)], timeoutMs: 30 })
    const err = await failure(lb.code)
    expect(err.kind).toBe('timed-out')
    expect(err.message).toMatch(/within 10 minutes/)
    expect(err.message).toMatch(/firewall/)
    expect(await released(port)).toBe(true)
  })

  it('stops when closed, and a later callback is not taken', async () => {
    const port = await freePort()
    const state = createState()
    const lb = await open({ state, redirectUris: [uri(port)] })
    lb.close()
    const err = await failure(lb.code)
    expect(err.kind).toBe('stopped')
    await expect(browse(port, `${CALLBACK_PATH}?code=late&state=${state}`)).rejects.toThrow()
  })

  it('needs a state and at least one redirect URI', async () => {
    await expect(openHmrcLoopback({ state: '', redirectUris: [uri(await freePort())] })).rejects.toThrow(/state/)
    await expect(openHmrcLoopback({ state: createState(), redirectUris: [] })).rejects.toThrow(/redirect URI/)
  })
})

// ── The authorise URL, the code exchange and the client-credentials token ──

const SECRET = 'top-secret-client-secret-1234'
const CLIENT = 'client-id-abcdefgh'

interface Sent {
  url: string
  init: HmrcRequestInit
  form: URLSearchParams
}

/** A fake HMRC token endpoint: records every request and answers from `reply`. */
function fakeTokenEndpoint(reply: (form: URLSearchParams, n: number) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>): { request: HmrcRequest; sent: Sent[] } {
  const sent: Sent[] = []
  const request: HmrcRequest = async (url, init) => {
    const form = new URLSearchParams(init.body ?? '')
    sent.push({ url, init, form })
    const r = await reply(form, sent.length)
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body)
    return { status: r.status, headers: { get: () => null }, text: async () => text }
  }
  return { request, sent }
}

const userTokenBody = (n = 1): unknown => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 14400, scope: 'read:vat write:vat hello', token_type: 'bearer' })
const appTokenBody = (n = 1): unknown => ({ access_token: `app-${n}`, expires_in: 14400, scope: '', token_type: 'bearer' })

async function tokenFailure(p: Promise<unknown>): Promise<HmrcTokenError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e
  )
  expect(err).toBeInstanceOf(HmrcTokenError)
  return err as HmrcTokenError
}

describe('the authorise URL', () => {
  it('carries the PKCE challenge, state, every scope of §25.3 and the registered redirect URI, and never the secret', () => {
    const profile = profileFor('production')
    const pkce = createPkce()
    const state = createState()
    const url = new URL(authorizeUrl({ profile, clientId: CLIENT, redirectUri: REDIRECT_URI, challenge: pkce.challenge, state }))
    expect(`${url.origin}${url.pathname}`).toBe('https://www.tax.service.gov.uk/oauth/authorize')
    const q = url.searchParams
    expect(q.get('response_type')).toBe('code')
    expect(q.get('client_id')).toBe(CLIENT)
    expect(q.get('code_challenge')).toBe(pkce.challenge)
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('state')).toBe(state)
    expect(q.get('redirect_uri')).toBe('http://localhost:8095/hmrc-callback')
    expect(q.get('scope')?.split(' ')).toEqual([
      'read:vat',
      'write:vat',
      'read:sent-invitations',
      'write:sent-invitations',
      'write:cancel-invitations',
      'read:check-relationship',
      'write:relationships',
      'hello'
    ])
    expect(url.toString()).not.toContain(pkce.verifier)
    expect([...q.keys()].sort()).toEqual(['client_id', 'code_challenge', 'code_challenge_method', 'redirect_uri', 'response_type', 'scope', 'state'])
  })

  it('asks for Income Tax as well in the sandbox', () => {
    const url = new URL(authorizeUrl({ profile: profileFor('sandbox'), clientId: CLIENT, redirectUri: REDIRECT_URI, challenge: 'c', state: 's' }))
    expect(url.origin).toBe('https://test-www.tax.service.gov.uk')
    expect(url.searchParams.get('scope')?.split(' ')).toContain('read:self-assessment')
  })

  it('refuses a redirect URI the profile does not register, and a missing client id', () => {
    expect(() => authorizeUrl({ profile: profileFor('production'), clientId: CLIENT, redirectUri: 'http://localhost:8096/hmrc-callback', challenge: 'c', state: 's' })).toThrow(/registered redirect URI/)
    expect(() => authorizeUrl({ profile: profileFor('production'), clientId: '', redirectUri: REDIRECT_URI, challenge: 'c', state: 's' })).toThrow(HmrcTokenError)
  })
})

describe('the code exchange', () => {
  const now = (): Date => new Date('2026-11-08T10:00:00.000Z')

  it('posts the code, verifier, secret and redirect URI as a form to the token endpoint, and returns the tokens', async () => {
    const fake = fakeTokenEndpoint(() => ({ status: 200, body: userTokenBody() }))
    const tokens = await exchangeCode({ profile: profileFor('sandbox'), clientId: CLIENT, clientSecret: SECRET, code: 'the-code', verifier: 'the-verifier', redirectUri: REDIRECT_URI, request: fake.request, now })
    expect(fake.sent).toHaveLength(1)
    const [s] = fake.sent
    expect(s.url).toBe('https://test-api.service.hmrc.gov.uk/oauth/token')
    expect(s.url).not.toContain(SECRET)
    expect(s.init.method).toBe('POST')
    expect(s.init.headers['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(s.init.signal).toBeInstanceOf(AbortSignal)
    expect(Object.fromEntries(s.form)).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT,
      client_secret: SECRET,
      code_verifier: 'the-verifier'
    })
    expect(tokens).toEqual({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: new Date('2026-11-08T14:00:00.000Z'), scopes: ['read:vat', 'write:vat', 'hello'] })
  })

  it('turns invalid_grant, a bad client and an outage into plain sentences', async () => {
    const run = (status: number, body: unknown): Promise<HmrcTokenError> =>
      tokenFailure(
        exchangeCode({ profile: profileFor('sandbox'), clientId: CLIENT, clientSecret: SECRET, code: 'c', verifier: 'v', redirectUri: REDIRECT_URI, request: fakeTokenEndpoint(() => ({ status, body })).request })
      )
    const grant = await run(400, { error: 'invalid_grant', error_description: 'code expired' })
    expect(grant.kind).toBe('invalid-grant')
    expect(grant.code).toBe('invalid_grant')
    expect(grant.description).toBe('code expired')
    expect((await run(401, { error: 'invalid_client' })).kind).toBe('invalid-client')
    const down = await run(503, '<html>maintenance</html>')
    expect(down.kind).toBe('unavailable')
    expect(down.message).toContain('HTTP 503')
    expect(down.code).toBe('http_503')
    const other = await run(400, { error: 'invalid_request', error_description: 'redirect_uri mismatch\nsecond line' })
    expect(other.message).toBe('HMRC refused the token request: redirect_uri mismatch')
    for (const e of [grant, down, other]) expect(e.message).not.toContain(SECRET)
  })

  it('refuses a reply with no access token or no refresh token', async () => {
    const run = (body: unknown): Promise<HmrcTokenError> =>
      tokenFailure(
        exchangeCode({ profile: profileFor('sandbox'), clientId: CLIENT, clientSecret: SECRET, code: 'c', verifier: 'v', redirectUri: REDIRECT_URI, request: fakeTokenEndpoint(() => ({ status: 200, body })).request })
      )
    expect((await run({ refresh_token: 'r' })).kind).toBe('other')
    expect((await run({ access_token: 'a', expires_in: 14400 })).code).toBe('no_refresh_token')
    expect((await run({ access_token: 'a', refresh_token: 'r', token_type: 'mac' })).kind).toBe('other')
  })

  it('says HMRC could not be reached when the request fails, keeping the cause', async () => {
    const boom = new Error('ECONNRESET')
    const err = await tokenFailure(
      exchangeCode({ profile: profileFor('sandbox'), clientId: CLIENT, clientSecret: SECRET, code: 'c', verifier: 'v', redirectUri: REDIRECT_URI, request: () => Promise.reject(boom) })
    )
    expect(err.kind).toBe('no-reply')
    expect(err.cause).toBe(boom)
  })

  it('needs the client id and secret', async () => {
    const fake = fakeTokenEndpoint(() => ({ status: 200, body: userTokenBody() }))
    const err = await tokenFailure(exchangeCode({ profile: profileFor('sandbox'), clientId: CLIENT, clientSecret: '', code: 'c', verifier: 'v', redirectUri: REDIRECT_URI, request: fake.request }))
    expect(err.kind).toBe('not-configured')
    expect(fake.sent).toHaveLength(0)
  })

  it('takes 4 hours when HMRC leaves expires_in out, and the asked scopes when it leaves scope out', async () => {
    const reply = await postToTokenEndpoint(fakeTokenEndpoint(() => ({ status: 200, body: { access_token: 'a' } })).request, 'https://test-api.service.hmrc.gov.uk/oauth/token', {}, { now, asked: ['hello'] })
    expect(ACCESS_TOKEN_SECONDS).toBe(14400)
    expect(reply.expiresAt).toEqual(new Date('2026-11-08T14:00:00.000Z'))
    expect(reply.scopes).toEqual(['hello'])
    expect(reply.refreshToken).toBeNull()
  })
})

describe('the whole sign-in', () => {
  it('opens the browser at the authorise URL, takes the code from the loopback and exchanges it at once with the verifier', async () => {
    const port = await freePort()
    const fake = fakeTokenEndpoint(() => ({ status: 200, body: userTokenBody(7) }))
    const opened: string[] = []
    const profile = { ...profileFor('sandbox'), redirectUris: [uri(port)] }
    const tokens = await signInToHmrc({
      environment: 'sandbox',
      clientId: CLIENT,
      clientSecret: SECRET,
      profile,
      request: fake.request,
      openBrowser: async (url) => {
        opened.push(url)
        const q = new URL(url).searchParams
        // The "browser": HMRC sends it back to the loopback with a code and the state.
        await browse(port, `${CALLBACK_PATH}?code=granted&state=${encodeURIComponent(q.get('state') ?? '')}`)
      }
    })
    expect(opened).toHaveLength(1)
    expect(opened[0]).not.toContain(SECRET)
    const q = new URL(opened[0]).searchParams
    expect(q.get('redirect_uri')).toBe(uri(port))
    expect(fake.sent).toHaveLength(1)
    const form = fake.sent[0].form
    expect(form.get('code')).toBe('granted')
    expect(form.get('redirect_uri')).toBe(uri(port))
    expect(form.get('client_secret')).toBe(SECRET)
    expect(challengeFor(form.get('code_verifier') ?? '')).toBe(q.get('code_challenge'))
    expect(tokens.accessToken).toBe('access-7')
    expect(tokens.refreshToken).toBe('refresh-7')
    expect(await released(port)).toBe(true)
  })

  it('does not reach the token endpoint when the sign-in is cancelled, and stops listening', async () => {
    const port = await freePort()
    const fake = fakeTokenEndpoint(() => ({ status: 200, body: userTokenBody() }))
    const err = await failure(
      signInToHmrc({
        environment: 'sandbox',
        clientId: CLIENT,
        clientSecret: SECRET,
        profile: { ...profileFor('sandbox'), redirectUris: [uri(port)] },
        request: fake.request,
        openBrowser: async (url) => {
          await browse(port, `${CALLBACK_PATH}?error=access_denied&state=${encodeURIComponent(new URL(url).searchParams.get('state') ?? '')}`)
        }
      })
    )
    expect(err.kind).toBe('cancelled')
    expect(fake.sent).toHaveLength(0)
    expect(await released(port)).toBe(true)
  })

  it('stops listening when the browser cannot be opened', async () => {
    const port = await freePort()
    await expect(
      signInToHmrc({
        environment: 'sandbox',
        clientId: CLIENT,
        clientSecret: SECRET,
        profile: { ...profileFor('sandbox'), redirectUris: [uri(port)] },
        request: fakeTokenEndpoint(() => ({ status: 200, body: userTokenBody() })).request,
        openBrowser: () => Promise.reject(new Error('no browser'))
      })
    ).rejects.toThrow('no browser')
    expect(await released(port)).toBe(true)
  })
})

describe('coming back to the front after the sign-in (P9.71h)', () => {
  afterEach(() => {
    front.calls = 0
    front.order = []
  })

  /** A sign-in on a free port whose browser hands back `callback` (with the right state unless the path holds one). */
  async function signIn(o: {
    callback: (state: string) => string
    onReturned?: () => void | Promise<void>
    platform?: NodeJS.Platform
    order: string[]
    timeoutMs?: number
  }): Promise<{ tokens: Promise<unknown>; port: number; sent: unknown[] }> {
    const port = await freePort()
    const fake = fakeTokenEndpoint(() => ({ status: 200, body: userTokenBody(3) }))
    const tokens = signInToHmrc({
      environment: 'sandbox',
      clientId: CLIENT,
      clientSecret: SECRET,
      profile: { ...profileFor('sandbox'), redirectUris: [uri(port)] },
      request: (url, init) => {
        o.order.push('exchange')
        return fake.request(url, init)
      },
      ...(o.onReturned ? { onReturned: o.onReturned } : {}),
      ...(o.platform ? { platform: o.platform } : {}),
      ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
      openBrowser: async (url) => {
        o.order.push('browser')
        const path = o.callback(encodeURIComponent(new URL(url).searchParams.get('state') ?? ''))
        if (path) await browse(port, path)
      }
    })
    return { tokens, port, sent: fake.sent }
  }

  it('calls onReturned once, after the browser hands the code back and before the exchange', async () => {
    const order: string[] = []
    let returned = 0
    const run = await signIn({
      callback: (state) => `${CALLBACK_PATH}?code=granted&state=${state}`,
      onReturned: () => {
        returned += 1
        order.push('returned')
      },
      order
    })
    await expect(run.tokens).resolves.toMatchObject({ accessToken: 'access-3' })
    expect(returned).toBe(1)
    expect(order).toEqual(['browser', 'returned', 'exchange'])
    expect(await released(run.port)).toBe(true)
  })

  it('waits for an onReturned that takes a moment before the exchange', async () => {
    const order: string[] = []
    const run = await signIn({
      callback: (state) => `${CALLBACK_PATH}?code=granted&state=${state}`,
      onReturned: async () => {
        await new Promise((done) => setTimeout(done, 5))
        order.push('returned')
      },
      order
    })
    await run.tokens
    expect(order).toEqual(['browser', 'returned', 'exchange'])
  })

  it('never calls it when the sign-in is cancelled, refused or times out, and nothing reaches the token endpoint', async () => {
    for (const callback of [
      (state: string) => `${CALLBACK_PATH}?error=access_denied&state=${state}`,
      (state: string) => `${CALLBACK_PATH}?error=invalid_scope&state=${state}`
    ]) {
      const order: string[] = []
      let returned = 0
      const run = await signIn({ callback, onReturned: () => void (returned += 1), order })
      const err = await failure(run.tokens)
      expect(['cancelled', 'refused']).toContain(err.kind)
      expect(returned).toBe(0)
      expect(order).toEqual(['browser'])
      expect(run.sent).toHaveLength(0)
    }
    const order: string[] = []
    let returned = 0
    // A callback with a mismatched state is refused and the wait goes on, here until it times out.
    const run = await signIn({ callback: () => `${CALLBACK_PATH}?code=forged&state=${createState()}`, onReturned: () => void (returned += 1), order, timeoutMs: 200 })
    const err = await failure(run.tokens)
    expect(err.kind).toBe('timed-out')
    expect(returned).toBe(0)
    expect(order).toEqual(['browser'])
    expect(run.sent).toHaveLength(0)
  })

  it('connects all the same when the app can’t be brought to the front, and logs it', async () => {
    const before = log()
    const memory = createMemoryLogger()
    setAppLogger(memory)
    try {
      const order: string[] = []
      const run = await signIn({
        callback: (state) => `${CALLBACK_PATH}?code=granted&state=${state}`,
        onReturned: () => Promise.reject(new Error('no window')),
        order
      })
      await expect(run.tokens).resolves.toMatchObject({ refreshToken: 'refresh-3' })
      expect(order).toEqual(['browser', 'exchange'])
      expect(memory.lines).toHaveLength(1)
      expect(memory.lines[0]).toMatch(/ WARN The app couldn’t be brought to the front after the HMRC sign-in\. Error: no window/)
    } finally {
      setAppLogger(before)
    }
  })

  it('on a Mac, by default brings the main window to the front (app/front.ts) before the exchange', async () => {
    const run = await signIn({ callback: (state) => `${CALLBACK_PATH}?code=granted&state=${state}`, platform: 'darwin', order: front.order })
    await run.tokens
    expect(front.calls).toBe(1)
    expect(front.order).toEqual(['browser', 'front', 'exchange'])
  })

  it.each(['win32', 'linux'] as const)('on %s, by default brings nothing to the front', async (platform) => {
    const run = await signIn({ callback: (state) => `${CALLBACK_PATH}?code=granted&state=${state}`, platform, order: front.order })
    await run.tokens
    expect(front.calls).toBe(0)
    expect(front.order).toEqual(['browser', 'exchange'])
  })

  it('returnedFor: on a Mac calls what brings the window back; on Windows and Linux a no-op that calls (and so imports) nothing', async () => {
    let brought = 0
    const bring = (): Promise<void> => {
      brought += 1
      return Promise.resolve()
    }
    await returnedFor('darwin', bring)()
    expect(brought).toBe(1)
    for (const platform of ['win32', 'linux'] as const) {
      await expect(returnedFor(platform, bring)()).resolves.toBeUndefined()
    }
    expect(brought).toBe(1)
  })
})

describe('the client-credentials token', () => {
  it('asks with the client id and secret alone and keeps no refresh token', async () => {
    const fake = fakeTokenEndpoint(() => ({ status: 200, body: { ...(appTokenBody() as object), refresh_token: 'should-be-dropped' } }))
    const token = await requestApplicationToken({ profile: profileFor('production'), clientId: CLIENT, clientSecret: SECRET, request: fake.request, now: () => new Date('2026-11-08T10:00:00Z') })
    expect(fake.sent[0].url).toBe('https://api.service.hmrc.gov.uk/oauth/token')
    expect(Object.fromEntries(fake.sent[0].form)).toEqual({ grant_type: 'client_credentials', client_id: CLIENT, client_secret: SECRET })
    expect(token).toEqual({ accessToken: 'app-1', expiresAt: new Date('2026-11-08T14:00:00Z'), scopes: [] })
    expect(token).not.toHaveProperty('refreshToken')
  })

  it('is kept in memory for its 4 hours, shared by callers at the same moment, then asked for again', async () => {
    let clock = new Date('2026-11-08T10:00:00Z').getTime()
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const fake = fakeTokenEndpoint(async (_f, n) => {
      if (n === 1) await gate
      return { status: 200, body: appTokenBody(n) }
    })
    const tokens = new HmrcApplicationTokens({ credentials: () => ({ clientId: CLIENT, clientSecret: SECRET }), request: fake.request, now: () => new Date(clock) })
    const together = Promise.all(Array.from({ length: 10 }, () => tokens.get('production')))
    release()
    const all = await together
    expect(new Set(all.map((t) => t.accessToken))).toEqual(new Set(['app-1']))
    expect(fake.sent).toHaveLength(1)

    clock += 4 * 60 * 60_000 - EXPIRY_MARGIN_MS - 1
    expect((await tokens.get('production')).accessToken).toBe('app-1')
    expect(fake.sent).toHaveLength(1)

    clock += 1
    expect((await tokens.get('production')).accessToken).toBe('app-2')
    expect(fake.sent).toHaveLength(2)
  })

  it('holds one token per environment, drops it for a changed client id or when forgotten, and retries after a failure', async () => {
    let id = CLIENT
    let fail = true
    const fake = fakeTokenEndpoint((_f, n) => (fail && n === 1 ? { status: 503, body: '' } : { status: 200, body: appTokenBody(n) }))
    const tokens = new HmrcApplicationTokens({ credentials: () => ({ clientId: id, clientSecret: SECRET }), request: fake.request })
    expect((await tokenFailure(tokens.get('sandbox'))).kind).toBe('unavailable')
    fail = false
    expect((await tokens.get('sandbox')).accessToken).toBe('app-2')
    expect(fake.sent[1].url).toBe('https://test-api.service.hmrc.gov.uk/oauth/token')
    expect((await tokens.get('production')).accessToken).toBe('app-3')
    expect((await tokens.get('sandbox')).accessToken).toBe('app-2')
    tokens.forget('sandbox')
    expect((await tokens.get('sandbox')).accessToken).toBe('app-4')
    expect((await tokens.get('production')).accessToken).toBe('app-3')
    id = 'another-client-id'
    expect((await tokens.get('production')).accessToken).toBe('app-5')
    expect(fake.sent[4].form.get('client_id')).toBe('another-client-id')
  })

  it('sends a scope only when one is asked for, and holds a token per scope set', async () => {
    const fake = fakeTokenEndpoint((_f, n) => ({ status: 200, body: appTokenBody(n) }))
    const tokens = new HmrcApplicationTokens({ credentials: () => ({ clientId: CLIENT, clientSecret: SECRET }), request: fake.request })
    await tokens.get('sandbox')
    await tokens.get('sandbox', ['write:test'])
    expect(fake.sent[0].form.has('scope')).toBe(false)
    expect(fake.sent[1].form.get('scope')).toBe('write:test')
    expect(fake.sent).toHaveLength(2)
  })

  it('says to enter the credentials when none are saved, without calling HMRC', async () => {
    const fake = fakeTokenEndpoint(() => ({ status: 200, body: appTokenBody() }))
    const tokens = new HmrcApplicationTokens({ credentials: () => null, request: fake.request })
    expect((await tokenFailure(tokens.get('production'))).kind).toBe('not-configured')
    expect(fake.sent).toHaveLength(0)
  })
})
