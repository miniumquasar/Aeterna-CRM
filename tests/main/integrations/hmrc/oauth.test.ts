/**
 * HMRC's sign-in, the parts before the token exchange (P8.3; 07 §25.3,
 * §26.2 items 2–3): PKCE S256 and `state`, and the one-shot loopback
 * listener on 127.0.0.1 and ::1 at /hmrc-callback. The listener is real but
 * bound to loopback only; the "browser" is a plain HTTP request from the
 * test. Nothing reaches HMRC.
 */
import { createHash } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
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

const B64URL = /^[A-Za-z0-9_-]+$/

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
