import { createHash } from 'node:crypto'
import { get } from 'node:http'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MICROSOFT, MicrosoftError, REQUEST_TIMEOUT_MS, authorizeUrl, explainSignInError, graphSendMail, refreshTokens, signIn, whoAmI, type FetchLike, type MicrosoftEndpoints } from '@main/email/microsoft'
import { MAILTO_LIMIT, checkEmail, mailtoLink, parseAddresses } from '@main/email/message'
import { microsoftSignIn, microsoftSignOut, sendEmail, sendTestEmail, type EmailDeps } from '@main/email/service'
import { SendError, proxyEntries, sendByResend, sendBySmtp } from '@main/email/transports'
import { electronCommsPlatformFor, setCommsPlatform } from '@main/records/comms/platform'
import { mailServer, type MailServer } from './mail-server'
import { manager, partner, practice, response, staff, type Practice } from './helpers'
import { selfSignedCertificate } from './test-cert'

const TLS = selfSignedCertificate()
const EMAIL = { to: ['client@example.org'], cc: [], subject: 'Your accounts', body: 'Dear client,\n\nYour accounts are ready.\n\nKind regards' }
const CREDENTIALS = { username: 'practice@example.org', password: 'app-password-1234' }

const server = (offerTls = true): Promise<MailServer> => mailServer({ key: TLS.key, cert: TLS.cert, offerTls, ...CREDENTIALS })

/** Chromium's proxy lookup (Electron's default session), played here: what SMTP asked it, and its answer (DIRECT unless a test says). */
const chromium = vi.hoisted(() => ({ asked: [] as string[], answer: (_url: string): Promise<string> => Promise.resolve('DIRECT') }))
vi.mock('electron', () => ({
  session: {
    defaultSession: {
      resolveProxy: (url: string) => {
        chromium.asked.push(url)
        return chromium.answer(url)
      }
    }
  }
}))
afterEach(() => {
  chromium.asked = []
  chromium.answer = () => Promise.resolve('DIRECT')
})

/** Closes a server and every connection it has open. */
const closing = (server: Server, sockets: Set<Socket>): Promise<void> =>
  new Promise((resolve) => {
    for (const s of sockets) s.destroy()
    server.close(() => resolve())
  })

interface StandInProxy {
  port: number
  /** What each CONNECT asked for (host:port). */
  targets: string[]
  close(): Promise<void>
}

/** A stand-in HTTP proxy on this PC: answers each CONNECT with `status` and, on 200, joins the tunnel to what it asked for. */
async function standInProxy(status = 200): Promise<StandInProxy> {
  const targets: string[] = []
  const sockets = new Set<Socket>()
  const keep = (s: Socket): void => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
    s.on('error', () => undefined)
  }
  const proxy = createServer((client) => {
    keep(client)
    let head = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf('\r\n\r\n')
      if (end < 0) return
      client.off('data', onData)
      const target = /^CONNECT (\S+) HTTP\/1\.[01]\r\n/.exec(head.toString('latin1'))?.[1] ?? ''
      targets.push(target)
      if (status !== 200 || !target) {
        client.end(`HTTP/1.1 ${status} Not here\r\nContent-Length: 0\r\n\r\n`)
        return
      }
      const at = target.lastIndexOf(':')
      const upstream = connect(Number(target.slice(at + 1)), target.slice(0, at), () => {
        client.write('HTTP/1.1 200 Connection established\r\n\r\n')
        client.pipe(upstream)
        upstream.pipe(client)
      })
      keep(upstream)
      upstream.on('close', () => client.destroy())
    }
    client.on('data', onData)
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', () => resolve()))
  return { port: (proxy.address() as { port: number }).port, targets, close: () => closing(proxy, sockets) }
}

/** A port on this PC with nothing listening: a proxy that can't be reached. */
async function deadPort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', () => resolve()))
  const port = (s.address() as { port: number }).port
  await new Promise<void>((resolve) => s.close(() => resolve()))
  return port
}

/** Stands in for a service that never answers: each call waits until its signal gives it up. `signals` keeps what each call carried. */
function silent(): { fetch: FetchLike; signals: Array<AbortSignal | undefined> } {
  const signals: Array<AbortSignal | undefined> = []
  const fetch: FetchLike = (_url, init) => {
    signals.push(init?.signal)
    return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)))
  }
  return { fetch, signals }
}

/**
 * Moves a faked clock on under `call`: it is still waiting a millisecond
 * before 30 seconds and has settled at 30. Returns the call.
 */
async function at30s<T>(call: Promise<T>): Promise<T> {
  let settled = false
  call.then(
    () => (settled = true),
    () => (settled = true)
  )
  await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1)
  expect(settled).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(settled).toBe(true)
  return call
}

describe('an email as the app sends it', () => {
  it('takes only plain addresses, and no line break into the subject', () => {
    expect(parseAddresses('a@example.org; b@example.org, A@example.org', 'to', 'To')).toEqual(['a@example.org', 'b@example.org'])
    expect(() => parseAddresses('Bob <bob@example.org>', 'to', 'To')).toThrow(/isn’t an email address/)
    expect(() => parseAddresses('bob@example.org\r\nBcc: spy@example.org', 'to', 'To')).toThrow(/line break/)
    expect(() => parseAddresses('bob@localhost', 'to', 'To')).toThrow()
    const e = checkEmail({ to: 'x@example.org', cc: 'X@example.org, y@example.org', subject: 'Line one\r\nBcc: spy@example.org', body: 'Hi\r\nthere' })
    expect(e).toEqual({ to: ['x@example.org'], cc: ['y@example.org'], subject: 'Line one Bcc: spy@example.org', body: 'Hi\nthere' })
    expect(() => checkEmail({ to: '', subject: 's', body: 'b' })).toThrow(/who the email is to/)
    expect(() => checkEmail({ to: 'x@example.org', subject: '', body: 'b' })).toThrow(/subject/)
  })

  it('opens in the mail app with a mailto: link, or with a note when it is too long', () => {
    const short = mailtoLink({ to: ['a@example.org'], cc: ['b@example.org'], subject: 'Hello & welcome', body: 'Line 1\nLine 2' })
    expect(short).toEqual({ url: 'mailto:a@example.org?subject=Hello%20%26%20welcome&cc=b@example.org&body=Line%201%0D%0ALine%202', tooLong: false })
    const long = mailtoLink({ to: ['a@example.org'], cc: [], subject: 'Long', body: 'word '.repeat(1000) })
    expect(long.tooLong).toBe(true)
    expect(long.url.length).toBeLessThanOrEqual(MAILTO_LIMIT)
    expect(decodeURIComponent(long.url)).toMatch(/on the clipboard/)
  })
})

describe('sending by SMTP', () => {
  it('sends over STARTTLS with the username and password, as plain text from the practice', async () => {
    const s = await server()
    try {
      const r = await sendBySmtp({ host: '127.0.0.1', port: s.port, security: 'starttls', ...CREDENTIALS, testCa: TLS.cert }, { name: 'Made Up Accountants Ltd', address: 'practice@example.org' }, 'replies@example.org', EMAIL)
      expect(r.messageId).toMatch(/@/)
      expect(s.received).toHaveLength(1)
      const m = s.received[0]
      expect(m).toMatchObject({ from: 'practice@example.org', to: ['client@example.org'], user: 'practice@example.org', secure: true })
      expect(m.raw).toMatch(/^From: Made Up Accountants Ltd <practice@example.org>/m)
      expect(m.raw).toMatch(/^Reply-To: replies@example.org/m)
      expect(m.raw).toMatch(/^Subject: Your accounts/m)
      expect(m.raw).toMatch(/Content-Type: text\/plain/)
      expect(m.raw).toContain('Your accounts are ready.')
    } finally {
      await s.close()
    }
  })

  it('explains a wrong password, and never sends without TLS or to an untrusted certificate', async () => {
    const s = await server()
    const noTls = await server(false)
    try {
      await expect(sendBySmtp({ host: '127.0.0.1', port: s.port, security: 'starttls', username: CREDENTIALS.username, password: 'wrong', testCa: TLS.cert }, { name: 'P', address: 'practice@example.org' }, null, EMAIL)).rejects.toThrow(/app password/)
      await expect(sendBySmtp({ host: '127.0.0.1', port: noTls.port, security: 'starttls', ...CREDENTIALS, testCa: TLS.cert }, { name: 'P', address: 'practice@example.org' }, null, EMAIL)).rejects.toThrow()
      await expect(sendBySmtp({ host: '127.0.0.1', port: s.port, security: 'starttls', ...CREDENTIALS }, { name: 'P', address: 'practice@example.org' }, null, EMAIL)).rejects.toThrow()
      expect(s.received).toHaveLength(0)
      expect(noTls.received).toHaveLength(0)
    } finally {
      await s.close()
      await noTls.close()
    }
  })
})

describe('SMTP through the PC’s proxy (OD-16)', () => {
  const FROM = { name: 'P', address: 'practice@example.org' }
  const smtp = (port: number, security: 'starttls' | 'tls' = 'starttls') => ({ host: '127.0.0.1', port, security, ...CREDENTIALS, testCa: TLS.cert })

  it('reads Chromium’s answer as entries in its order', () => {
    expect(proxyEntries('DIRECT')).toEqual([{ kind: 'direct' }])
    expect(proxyEntries('PROXY proxy.example:8080; HTTPS secure.example:443;DIRECT')).toEqual([
      { kind: 'http', host: 'proxy.example', port: 8080, text: 'PROXY proxy.example:8080' },
      { kind: 'https', host: 'secure.example', port: 443, text: 'HTTPS secure.example:443' },
      { kind: 'direct' }
    ])
    expect(proxyEntries('PROXY [::1]:3128')).toEqual([{ kind: 'http', host: '::1', port: 3128, text: 'PROXY [::1]:3128' }])
    expect(proxyEntries('SOCKS5 socks.example:1080; SOCKS socks.example:1080; QUIC quic.example:443; PROXY nonsense; PROXY proxy.example:0').map((e) => e.kind)).toEqual(['unusable', 'unusable', 'unusable', 'unusable', 'unusable'])
    expect(proxyEntries('')).toEqual([])
  })

  it('asks Electron’s default session which way the PC’s settings send it, and tunnels through the proxy they name, STARTTLS end to end', async () => {
    const s = await server()
    const proxy = await standInProxy()
    chromium.answer = async () => `PROXY 127.0.0.1:${proxy.port}; DIRECT`
    try {
      const r = await sendBySmtp(smtp(s.port), FROM, null, EMAIL)
      expect(r.messageId).toMatch(/@/)
      expect(chromium.asked).toEqual([`https://127.0.0.1:${s.port}`])
      expect(proxy.targets).toEqual([`127.0.0.1:${s.port}`])
      expect(s.received).toHaveLength(1)
      expect(s.received[0]).toMatchObject({ to: ['client@example.org'], user: CREDENTIALS.username, secure: true })
    } finally {
      await proxy.close()
      await s.close()
    }
  })

  it('runs TLS from the start through the tunnel too', async () => {
    const s = await server()
    // A TLS front for the plain test server: TLS from the first byte, as on port 465.
    const sockets = new Set<Socket>()
    let handshakes = 0
    const front = createTlsServer({ key: TLS.key, cert: TLS.cert }, (secure) => {
      handshakes++
      const inner = connect(s.port, '127.0.0.1')
      for (const x of [secure, inner]) {
        sockets.add(x)
        x.on('error', () => undefined)
      }
      secure.pipe(inner).pipe(secure)
    })
    await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', () => resolve()))
    const frontPort = (front.address() as { port: number }).port
    const proxy = await standInProxy()
    chromium.answer = async () => `PROXY 127.0.0.1:${proxy.port}`
    try {
      await sendBySmtp(smtp(frontPort, 'tls'), FROM, null, EMAIL)
      expect(proxy.targets).toEqual([`127.0.0.1:${frontPort}`])
      expect(handshakes).toBe(1)
      expect(s.received).toHaveLength(1)
    } finally {
      await proxy.close()
      await closing(front, sockets)
      await s.close()
    }
  })

  it('goes directly only when the settings say so, passing over a proxy that can’t be reached or used', async () => {
    const s = await server()
    const proxy = await standInProxy()
    const dead = await deadPort()
    try {
      chromium.answer = async () => `PROXY 127.0.0.1:${dead}; SOCKS5 127.0.0.1:${dead}; DIRECT`
      await sendBySmtp(smtp(s.port), FROM, null, EMAIL)
      expect(s.received).toHaveLength(1)
      expect(proxy.targets).toEqual([])

      chromium.answer = async () => `SOCKS5 127.0.0.1:${dead}; PROXY 127.0.0.1:${dead}; PROXY 127.0.0.1:${proxy.port}; DIRECT`
      await sendBySmtp(smtp(s.port), FROM, null, EMAIL)
      expect(s.received).toHaveLength(2)
      expect(proxy.targets).toEqual([`127.0.0.1:${s.port}`])
    } finally {
      await proxy.close()
      await s.close()
    }
  })

  it('sends nothing, in plain words, when a proxy refuses or none can be reached, and never goes round it', async () => {
    const s = await server()
    const refusing = await standInProxy(403)
    const signIn = await standInProxy(407)
    const dead = await deadPort()
    try {
      chromium.answer = async () => `PROXY 127.0.0.1:${refusing.port}; DIRECT`
      const refused = await sendBySmtp(smtp(s.port), FROM, null, EMAIL).catch((e: unknown) => e)
      expect(refused).toBeInstanceOf(SendError)
      expect((refused as Error).message).toBe(
        `The PC’s proxy (PROXY 127.0.0.1:${refusing.port}) wouldn’t connect to the mail server (it answered 403), so nothing was sent. Ask whoever looks after the network to allow it, or choose Microsoft 365 or Resend in Settings → Email, which go through it as web traffic.`
      )
      expect(refusing.targets).toEqual([`127.0.0.1:${s.port}`])

      chromium.answer = async () => `PROXY 127.0.0.1:${signIn.port}; DIRECT`
      await expect(sendBySmtp(smtp(s.port), FROM, null, EMAIL)).rejects.toThrow(/asked for a sign-in before it would connect to the mail server, so nothing was sent/)

      chromium.answer = async () => `PROXY 127.0.0.1:${dead}`
      await expect(sendBySmtp(smtp(s.port), FROM, null, EMAIL)).rejects.toThrow(new RegExp(`^The mail server couldn’t be reached through the PC’s proxy settings \\(PROXY 127\\.0\\.0\\.1:${dead}: connect ECONNREFUSED [^)]*\\), so nothing was sent\\.`))

      chromium.answer = async () => 'SOCKS5 127.0.0.1:1080'
      await expect(sendBySmtp(smtp(s.port), FROM, null, EMAIL)).rejects.toThrow('(SOCKS5 127.0.0.1:1080 is a kind of proxy the app can’t use for SMTP)')

      const unreadable = new Error('The default session isn’t ready')
      chromium.answer = async () => {
        throw unreadable
      }
      const unread = await sendBySmtp(smtp(s.port), FROM, null, EMAIL).catch((e: unknown) => e)
      expect(unread).toMatchObject({ message: 'The PC’s proxy settings couldn’t be read, so nothing was sent. Try again; if it keeps happening, restart the app.', cause: unreadable })

      expect(s.received).toHaveLength(0)
    } finally {
      await refusing.close()
      await signIn.close()
      await s.close()
    }
  })
})

describe('sending by Resend', () => {
  it('posts the message with the key, and explains refusals', async () => {
    const calls: Array<{ url: string; init: Parameters<FetchLike>[1] }> = []
    const ok: FetchLike = async (url, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      calls.push({ url, init })
      return response(200, { id: 're-123' })
    }
    const r = await sendByResend(ok, 're_test_key_1234', { name: 'Made Up Accountants Ltd', address: 'office@example.org' }, null, EMAIL)
    expect(r.messageId).toBe('re-123')
    expect(calls[0].url).toBe('https://api.resend.com/emails')
    expect(calls[0].init?.headers).toMatchObject({ Authorization: 'Bearer re_test_key_1234' })
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({ from: 'Made Up Accountants Ltd <office@example.org>', to: ['client@example.org'], subject: 'Your accounts', text: EMAIL.body })
    await expect(sendByResend(async () => response(401, { message: 'API key is invalid' }), 're_x_12345678', { name: 'P', address: 'o@example.org' }, null, EMAIL)).rejects.toThrow(/refused the API key/)
    await expect(sendByResend(async () => response(422, { message: 'The example.org domain is not verified.' }), 're_x_12345678', { name: 'P', address: 'o@example.org' }, null, EMAIL)).rejects.toThrow(/not verified/)
  })
})

const TENANT = 'madeup.onmicrosoft.com'
const CLIENT_ID = '11111111-2222-3333-4444-555555555555'
const AUTH = 'https://login.example.test'
const GRAPH = 'https://graph.example.test'

interface StandInMicrosoft {
  state: { challenge: string; refreshes: number; sent: unknown[]; token: string; refreshValid: boolean; failNextSend: number }
  fetch: FetchLike
  openBrowser: (link: string, answer?: (u: URL) => string) => Promise<void>
}

/** Stands in for Microsoft: the token endpoint and Graph, at made-up addresses or, for a call through the channel, at the app's own. */
function microsoft(at: MicrosoftEndpoints = { authority: AUTH, graph: GRAPH }): StandInMicrosoft {
  const { authority: AUTH, graph: GRAPH } = at
  const state = { challenge: '', refreshes: 0, sent: [] as unknown[], token: 'access-1', refreshValid: true, failNextSend: 0 }
  const fetch: FetchLike = async (url, init) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    if (url === `${AUTH}/${TENANT}/oauth2/v2.0/token`) {
      const form = new URLSearchParams(init?.body ?? '')
      expect(form.get('client_id')).toBe(CLIENT_ID)
      if (form.get('grant_type') === 'authorization_code') {
        expect(form.get('code')).toBe('the-code')
        expect(createHash('sha256').update(form.get('code_verifier') as string).digest('base64url')).toBe(state.challenge)
        return response(200, { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
      }
      if (form.get('grant_type') === 'refresh_token') {
        state.refreshes++
        if (!state.refreshValid) return response(400, { error: 'invalid_grant', error_description: 'AADSTS70043: The refresh token has expired.' })
        state.token = `access-${state.refreshes + 1}`
        return response(200, { access_token: state.token, refresh_token: `refresh-${state.refreshes + 1}`, expires_in: 3600 })
      }
    }
    if (url.startsWith(`${GRAPH}/v1.0/me?`)) return response(200, { mail: 'office@madeup.example.org', userPrincipalName: 'office@madeup.onmicrosoft.com' })
    if (url === `${GRAPH}/v1.0/me/sendMail`) {
      if (init?.headers?.Authorization !== `Bearer ${state.token}` || state.failNextSend-- > 0) return response(401, { error: { message: 'expired' } })
      state.sent.push(JSON.parse(init?.body as string))
      return response(202, '')
    }
    return response(404, {})
  }
  // Stands in for the browser: follows the sign-in link straight back to the app.
  const openBrowser = async (link: string, answer: (u: URL) => string = (u) => `code=the-code&state=${u.searchParams.get('state')}`): Promise<void> => {
    const u = new URL(link)
    state.challenge = u.searchParams.get('code_challenge') as string
    expect(u.origin + u.pathname).toBe(`${AUTH}/${TENANT}/oauth2/v2.0/authorize`)
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('scope')).toContain('Mail.Send')
    const back = `${u.searchParams.get('redirect_uri')?.replace('localhost', '127.0.0.1')}/?${answer(u)}`
    await new Promise<void>((resolve, reject) =>
      get(back, (res) => {
        res.resume()
        res.on('end', () => resolve())
      }).on('error', reject)
    )
  }
  return { state, fetch, openBrowser }
}

describe('Microsoft 365', () => {
  it('signs in in the browser with PKCE, then sends through Graph', async () => {
    const ms = microsoft()
    const signed = await signIn({ tenant: TENANT, clientId: CLIENT_ID, fetch: ms.fetch, openBrowser: (u) => ms.openBrowser(u), endpoints: { authority: AUTH, graph: GRAPH } })
    expect(signed).toMatchObject({ accessToken: 'access-1', refreshToken: 'refresh-1', account: 'office@madeup.example.org' })
    await graphSendMail(ms.fetch, 'access-1', { ...EMAIL, cc: ['partner@example.org'] }, { authority: AUTH, graph: GRAPH })
    expect(ms.state.sent[0]).toEqual({
      message: { subject: 'Your accounts', body: { contentType: 'Text', content: EMAIL.body }, toRecipients: [{ emailAddress: { address: 'client@example.org' } }], ccRecipients: [{ emailAddress: { address: 'partner@example.org' } }] },
      saveToSentItems: true
    })
  })

  it('says why a sign-in failed, and ignores a reply that isn’t for this sign-in', async () => {
    const ms = microsoft()
    await expect(
      signIn({ tenant: TENANT, clientId: CLIENT_ID, fetch: ms.fetch, endpoints: { authority: AUTH, graph: GRAPH }, openBrowser: (u) => ms.openBrowser(u, (x) => `error=access_denied&error_description=cancelled&state=${x.searchParams.get('state')}`) })
    ).rejects.toThrow(/cancelled/)
    await expect(
      signIn({ tenant: TENANT, clientId: CLIENT_ID, fetch: ms.fetch, endpoints: { authority: AUTH, graph: GRAPH }, timeoutMs: 1500, openBrowser: (u) => ms.openBrowser(u, () => 'code=the-code&state=someone-else') })
    ).rejects.toThrow(/5 minutes/)
    await expect(signIn({ tenant: 'not a tenant', clientId: CLIENT_ID, fetch: ms.fetch, openBrowser: async () => undefined })).rejects.toThrow(/tenant/)
    expect(explainSignInError('invalid_client', 'AADSTS7000218: The request body must contain client_assertion')).toMatch(/Allow public client flows/)
    expect(explainSignInError('invalid_request', 'AADSTS50011: The redirect URI does not match')).toMatch(/http:\/\/localhost/)
    expect(authorizeUrl({ authority: AUTH, graph: GRAPH }, TENANT, CLIENT_ID, 'http://localhost:1234', 'c', 's')).toContain('prompt=select_account')
  })
})

describe('a call that gets no answer', () => {
  const ENDPOINTS = { authority: AUTH, graph: GRAPH }
  const FROM = { name: 'Made Up Accountants Ltd', address: 'office@example.org' }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('gives up the Microsoft token, Graph and Resend calls after 30 seconds, in plain words', async () => {
    expect(REQUEST_TIMEOUT_MS).toBe(30_000)
    const ms = silent()
    const token = at30s(refreshTokens({ tenant: TENANT, clientId: CLIENT_ID, refreshToken: 'refresh-1', fetch: ms.fetch, endpoints: ENDPOINTS }))
    await expect(token).rejects.toBeInstanceOf(MicrosoftError)
    await expect(token).rejects.toThrow(/^Microsoft 365 didn’t answer in time. Check the internet connection and try again.$/)
    await expect(at30s(whoAmI(ms.fetch, 'access-1', ENDPOINTS))).rejects.toThrow(/^Microsoft 365 didn’t answer in time/)
    const send = at30s(graphSendMail(ms.fetch, 'access-1', EMAIL, ENDPOINTS))
    await expect(send).rejects.toBeInstanceOf(MicrosoftError)
    await expect(send).rejects.toThrow(/isn’t known whether the email went. Check Sent Items/)
    const resend = silent()
    const viaResend = at30s(sendByResend(resend.fetch, 're_test_key_1234', FROM, null, EMAIL))
    await expect(viaResend).rejects.toBeInstanceOf(SendError)
    await expect(viaResend).rejects.toThrow(/^Resend didn’t answer in time, so it isn’t known whether the email went/)
    // Each call carried its own signal, and each was given up by it.
    const signals = [...ms.signals, ...resend.signals]
    expect(signals).toHaveLength(4)
    for (const signal of signals) {
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal?.aborted).toBe(true)
    }
  })

  it('gives up a reply that stops half-way, but never an email already accepted', async () => {
    const stalls: FetchLike = async (_url, init) => ({
      status: 200,
      headers: { get: () => null },
      text: () => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)))
    })
    await expect(at30s(refreshTokens({ tenant: TENANT, clientId: CLIENT_ID, refreshToken: 'refresh-1', fetch: stalls, endpoints: ENDPOINTS }))).rejects.toThrow(/didn’t answer in time/)
    await expect(at30s(sendByResend(stalls, 're_test_key_1234', FROM, null, EMAIL))).rejects.toThrow(/didn’t answer in time/)
    // Graph has accepted the email (202): its body is never waited for.
    const accepted: FetchLike = async (url, init) => ({ ...(await stalls(url, init)), status: 202 })
    await expect(graphSendMail(accepted, 'access-1', EMAIL, ENDPOINTS)).resolves.toBeUndefined()
  })

  it('says plainly when a service can’t be reached at all', async () => {
    const offline: FetchLike = async () => {
      throw new TypeError('net::ERR_NAME_NOT_RESOLVED')
    }
    const token = refreshTokens({ tenant: TENANT, clientId: CLIENT_ID, refreshToken: 'refresh-1', fetch: offline, endpoints: ENDPOINTS })
    await expect(token).rejects.toThrow('Microsoft 365 couldn’t be reached. Check this computer is online.')
    // The network's own words are kept for the log, not shown.
    await expect(token).rejects.toMatchObject({ cause: expect.objectContaining({ message: 'net::ERR_NAME_NOT_RESOLVED' }) })
    await expect(graphSendMail(offline, 'access-1', EMAIL, ENDPOINTS)).rejects.toThrow(/^Microsoft 365 couldn’t be reached/)
    await expect(sendByResend(offline, 're_test_key_1234', FROM, null, EMAIL)).rejects.toThrow('Resend couldn’t be reached. Check this computer is online.')
  })
})

describe('the email service', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, email: 'office@alder.example' })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
  })
  afterEach(() => {
    p.close()
    setCommsPlatform(null)
  })

  it('opens the mail app by default and records it as opened, for the client’s own staff only', async () => {
    expect(await p.ok('staff', 'email.status', undefined)).toEqual({ method: 'mail_app', sendsDirectly: false, from: 'the mail app on this computer', ready: true, problem: null, canChange: false })
    const r = await p.ok('staff', 'email.send', { clientId: alder, to: 'client@example.org', subject: 'Documents we need', body: 'Please send your bank statements.', templateKey: 'records_request', followUpOn: '2026-11-03' })
    expect(r).toMatchObject({ outcome: 'opened', via: 'mail_app', error: null, onClipboard: false })
    expect(r.communication).toMatchObject({ channel: 'email', direction: 'outgoing', status: 'opened', sentVia: 'mail_app', recipients: 'client@example.org', templateKey: 'records_request', subject: 'Documents we need', author: { id: staff.id }, followUpOn: '2026-11-03', followUpState: 'due', followUpDaysLeft: 7 })
    expect(p.platform.opened[0]).toMatch(/^mailto:client@example.org\?subject=Documents%20we%20need/)
    expect(p.audit('comms.opened')[0].summary).toBe('Opened an email to Alder Bakeries Ltd (client@example.org) in the mail app')
    expect((await p.refused('staff', 'email.send', { clientId: cedar, to: 'other@example.org', subject: 'Hi', body: 'Hi' })).code).toBe('forbidden')
    expect((await p.refused('staff', 'email.send', { clientId: alder, to: 'not an address', subject: 'Hi', body: 'Hi' })).field).toBe('to')
    const long = await p.ok('partner', 'email.send', { clientId: cedar, to: 'other@example.org', subject: 'Long one', body: 'A long message. '.repeat(300) })
    expect(long.onClipboard).toBe(true)
    expect(p.platform.clipboard).toHaveLength(1)
    const timeline = await p.ok('manager', 'comms.timeline', { clientId: cedar })
    expect(timeline.items.map((i) => i.subject)).toEqual(['Long one'])
  })

  it('keeps the settings for partners and managers, refusing a way that isn’t ready, and never gives a secret back', async () => {
    expect((await p.refused('staff', 'email.settings', undefined)).code).toBe('forbidden')
    expect((await p.refused('manager', 'email.saveSettings', { method: 'smtp' })).message).toMatch(/SMTP server/)
    const s = await p.ok('manager', 'email.saveSettings', { method: 'smtp', smtp: { host: 'smtp.example.org', port: 587, security: 'starttls', username: 'practice@example.org', from: 'practice@example.org', password: 'app-password-1234' } })
    expect(s.smtp).toEqual({ host: 'smtp.example.org', port: 587, security: 'starttls', username: 'practice@example.org', from: 'practice@example.org', hasPassword: true })
    expect(JSON.stringify(s)).not.toContain('app-password-1234')
    expect(JSON.stringify(p.db.prepare('SELECT * FROM settings').all())).not.toContain('app-password-1234')
    expect(JSON.stringify(p.db.prepare('SELECT * FROM audit_log').all())).not.toContain('app-password-1234')
    expect(p.audit('email.saveSettings')[0].after).toMatchObject({ method: 'smtp', smtp_host: 'smtp.example.org', replaced: ['smtp_password'] })
    expect(await p.ok('staff', 'email.status', undefined)).toMatchObject({ method: 'smtp', sendsDirectly: true, ready: true, from: 'Test Practice LLP <practice@example.org> via SMTP server' })
    expect((await p.refused('manager', 'email.saveSettings', { smtp: { host: 'not a host name!' } })).field).toBe('smtp.host')
    expect((await p.refused('manager', 'email.saveSettings', { method: 'resend' })).message).toMatch(/Resend API key/)
    expect((await p.refused('manager', 'email.saveSettings', { resend: { apiKey: 'nope' } })).field).toBe('resend.apiKey')
  })

  it('sends by SMTP once set up, recording sent or failed with the reason', async () => {
    const s = await server()
    const deps: EmailDeps = { platform: p.platform, smtpTestCa: TLS.cert }
    try {
      await p.ok('manager', 'email.saveSettings', { method: 'smtp', smtp: { host: '127.0.0.1', port: s.port, security: 'starttls', username: CREDENTIALS.username, from: 'practice@example.org', password: CREDENTIALS.password } })
      const sent = await sendEmail(p.db, partner, { clientId: alder, to: 'client@example.org', cc: 'director@example.org', subject: 'Year end', body: 'Your accounts are ready.' }, deps, new Date('2026-10-27T10:00:00Z'))
      expect(sent).toMatchObject({ outcome: 'sent', via: 'smtp', error: null })
      expect(sent.communication).toMatchObject({ status: 'sent', recipients: 'client@example.org; cc director@example.org', sentVia: 'smtp' })
      expect(sent.communication.messageId).toMatch(/@/)
      expect(s.received[0].to).toEqual(['client@example.org', 'director@example.org'])
      expect(await sendTestEmail(p.db, manager, { to: 'pat@example.org' }, deps, new Date())).toEqual({ to: 'pat@example.org', via: 'smtp', outcome: 'sent' })

      await p.ok('manager', 'email.saveSettings', { smtp: { password: 'wrong-password' } })
      const failed = await sendEmail(p.db, partner, { clientId: alder, to: 'client@example.org', subject: 'Second', body: 'x' }, deps, new Date())
      expect(failed).toMatchObject({ outcome: 'failed', via: 'smtp' })
      expect(failed.error).toMatch(/username or password/)
      expect(failed.communication).toMatchObject({ status: 'failed', error: expect.stringMatching(/username or password/) })
      const actions = (p.db.prepare("SELECT action FROM audit_log WHERE entity = 'communication' ORDER BY id").all() as Array<{ action: string }>).map((a) => a.action)
      expect(actions).toEqual(['comms.sending', 'comms.sent', 'comms.sending', 'comms.failed'])
      await expect(sendTestEmail(p.db, manager, { to: 'pat@example.org' }, deps, new Date())).rejects.toThrow(/username or password/)
    } finally {
      await s.close()
    }
  })

  it('keeps the Microsoft 365 sign-in sealed, refreshes it when it expires, and asks to sign in again when it stops working', async () => {
    const ms = microsoft()
    p.platform.fetchImpl = ms.fetch
    p.platform.openBrowser = (u) => ms.openBrowser(u)
    const deps: EmailDeps = { platform: p.platform, microsoft: { authority: AUTH, graph: GRAPH } }
    expect((await p.refused('manager', 'email.saveSettings', { method: 'microsoft365', microsoft365: { tenant: TENANT, clientId: CLIENT_ID } })).message).toMatch(/Sign in to Microsoft 365 first/)
    await p.ok('manager', 'email.saveSettings', { microsoft365: { tenant: TENANT, clientId: CLIENT_ID } })
    expect(await microsoftSignIn(p.db, manager, deps, new Date())).toEqual({ account: 'office@madeup.example.org' })
    await p.ok('manager', 'email.saveSettings', { method: 'microsoft365' })
    const stored = (p.db.prepare("SELECT value FROM settings WHERE \"group\" = 'email' AND key = 'm365RefreshToken_enc'").get() as { value: string }).value
    expect(stored).toMatch(/^"v1:/)
    expect(stored).not.toContain('refresh-1')
    expect(await p.ok('staff', 'email.status', undefined)).toMatchObject({ method: 'microsoft365', ready: true, from: 'office@madeup.example.org via Microsoft 365' })

    expect(await sendEmail(p.db, partner, { clientId: alder, to: 'client@example.org', subject: 'Hello', body: 'Hi' }, deps, new Date())).toMatchObject({ outcome: 'sent', via: 'microsoft365' })
    // The access token is rejected: refreshed once, then sent.
    ms.state.failNextSend = 1
    expect(await sendEmail(p.db, partner, { clientId: alder, to: 'client@example.org', subject: 'Again', body: 'Hi' }, deps, new Date())).toMatchObject({ outcome: 'sent' })
    expect(ms.state.refreshes).toBe(1)
    // The refresh token stops working: the send fails, recorded, and the sign-in is dropped.
    ms.state.failNextSend = 1
    ms.state.refreshValid = false
    const failed = await sendEmail(p.db, partner, { clientId: alder, to: 'client@example.org', subject: 'Third', body: 'Hi' }, deps, new Date())
    expect(failed).toMatchObject({ outcome: 'failed' })
    expect(failed.error).toMatch(/sign in again/)
    expect((await p.ok('manager', 'email.settings', undefined)).microsoft365.connected).toBe(false)
    expect(await p.ok('staff', 'email.status', undefined)).toMatchObject({ method: 'microsoft365', ready: false })
    const log = p.db.prepare('SELECT subject, status, sent_via FROM communications WHERE client_id = ? ORDER BY id').all(alder)
    expect(log).toEqual([
      { subject: 'Hello', status: 'sent', sent_via: 'microsoft365' },
      { subject: 'Again', status: 'sent', sent_via: 'microsoft365' },
      { subject: 'Third', status: 'failed', sent_via: 'microsoft365' }
    ])
    expect(microsoftSignOut(p.db, manager, new Date()).method).toBe('mail_app')
    expect((await p.refused('staff', 'email.microsoftSignOut', undefined)).code).toBe('forbidden')
  })

  it('signs in to Microsoft 365 through its channel for a manager or a partner, and records who is signed in and nothing secret', async () => {
    // The channel uses the app's own Microsoft addresses; the stand-in answers at them, so nothing leaves this PC.
    const ms = microsoft(MICROSOFT)
    p.platform.fetchImpl = ms.fetch
    const browsed: string[] = []
    const browser = (answer?: (u: URL) => string) => (link: string): Promise<void> => {
      browsed.push(link)
      return ms.openBrowser(link, answer)
    }
    p.platform.openBrowser = browser()
    const signedIn = async (): Promise<unknown> => (await p.ok('manager', 'email.settings', undefined)).microsoft365

    // Staff are refused, and so is anyone before both IDs are saved: no sign-in page opens.
    expect(await p.refused('staff', 'email.microsoftSignIn', undefined)).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can sign in to Microsoft 365 for the practice.' })
    expect(await p.refused('manager', 'email.microsoftSignIn', undefined)).toEqual({ code: 'invalid', message: 'Enter and save the tenant ID and the application (client) ID first.', field: 'microsoft365.tenant' })
    await p.ok('manager', 'email.saveSettings', { microsoft365: { tenant: TENANT, clientId: CLIENT_ID } })
    expect(await p.refused('staff', 'email.microsoftSignIn', undefined)).toMatchObject({ code: 'forbidden' })
    expect(browsed).toEqual([])
    expect(await signedIn()).toEqual({ tenant: TENANT, clientId: CLIENT_ID, account: null, connected: false })

    // Microsoft says no (the person closed the page): a plain refusal, and nothing is kept or recorded.
    p.platform.openBrowser = browser((u) => `error=access_denied&error_description=cancelled&state=${u.searchParams.get('state')}`)
    expect(await p.refused('manager', 'email.microsoftSignIn', undefined)).toEqual({ code: 'unavailable', message: 'The sign-in was cancelled, or permission wasn’t given.' })
    expect(await signedIn()).toMatchObject({ account: null, connected: false })
    expect(p.audit('email.microsoftSignIn')).toEqual([])

    // The sign-in: the page opened is Microsoft's own for this organisation, and the answer names the mailbox.
    p.platform.openBrowser = browser()
    expect(await p.ok('manager', 'email.microsoftSignIn', undefined)).toEqual({ account: 'office@madeup.example.org' })
    expect(browsed).toHaveLength(2)
    expect(browsed[1].startsWith(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize?`)).toBe(true)
    expect(new URL(browsed[1]).searchParams.get('client_id')).toBe(CLIENT_ID)
    expect(await signedIn()).toEqual({ tenant: TENANT, clientId: CLIENT_ID, account: 'office@madeup.example.org', connected: true })
    // What Microsoft handed over is sealed on disk, and no token is in the audit log.
    const stored = (p.db.prepare("SELECT value FROM settings WHERE \"group\" = 'email' AND key = 'm365RefreshToken_enc'").get() as { value: string }).value
    expect(stored).toMatch(/^"v1:/)
    expect(p.audit('email.microsoftSignIn')).toEqual([
      { actor_name: 'Morgan Manager', summary: 'Signed in to Microsoft 365 for email as office@madeup.example.org', client_id: null, before: null, after: { m365_account: 'office@madeup.example.org' } }
    ])
    for (const secret of ['refresh-1', 'access-1']) expect(JSON.stringify(p.db.prepare('SELECT * FROM audit_log').all()) + stored).not.toContain(secret)
    // Only now can emails be set to go by Microsoft 365, and the token just given is the one used.
    await p.ok('partner', 'email.saveSettings', { method: 'microsoft365' })
    expect(await p.ok('staff', 'email.status', undefined)).toMatchObject({ method: 'microsoft365', ready: true, from: 'office@madeup.example.org via Microsoft 365' })
    expect(await p.ok('partner', 'email.send', { clientId: alder, to: 'client@example.org', subject: 'Hello', body: 'Hi' })).toMatchObject({ outcome: 'sent', via: 'microsoft365' })
    expect(ms.state.refreshes).toBe(0)

    // A partner signs in too. Signed out of the app, or while it is read-only, nobody does, and no page opens.
    expect(await p.ok('partner', 'email.microsoftSignIn', undefined)).toEqual({ account: 'office@madeup.example.org' })
    expect(p.audit('email.microsoftSignIn').map((e) => e.actor_name)).toEqual(['Morgan Manager', 'Pat Partner'])
    p.ipc.signOut()
    expect(await p.ipc.call('email.microsoftSignIn', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    const ro = practice({ readOnly: true })
    try {
      ro.platform.openBrowser = browser()
      expect((await ro.refused('partner', 'email.microsoftSignIn', undefined)).code).toBe('read_only')
    } finally {
      ro.close()
    }
    expect(browsed).toHaveLength(3)
  })

  it('brings the app back to the front on a Mac once the sign-in has finished, before it is saved, and not when it fails (P9.71i)', async () => {
    const ms = microsoft()
    p.platform.fetchImpl = ms.fetch
    await p.ok('manager', 'email.saveSettings', { microsoft365: { tenant: TENANT, clientId: CLIENT_ID } })
    const steps: string[] = []
    const account = (): unknown => p.db.prepare("SELECT value FROM settings WHERE \"group\" = 'email' AND key = 'm365Account'").get()
    const mac: EmailDeps = {
      platform: {
        ...p.platform,
        openBrowser: (u) => {
          steps.push('browser')
          return ms.openBrowser(u)
        },
        bringToFront: async () => {
          steps.push(`front, saved: ${account() === undefined || (account() as { value: string }).value === 'null' ? 'no' : 'yes'}, audited: ${p.audit('email.microsoftSignIn').length}`)
        }
      },
      microsoft: { authority: AUTH, graph: GRAPH }
    }
    expect(await microsoftSignIn(p.db, manager, mac, new Date())).toEqual({ account: 'office@madeup.example.org' })
    expect(steps).toEqual(['browser', 'front, saved: no, audited: 0'])
    expect(account()).toEqual({ value: '"office@madeup.example.org"' })
    expect(p.audit('email.microsoftSignIn')).toHaveLength(1)
    // Cancelled in the browser: refused as before, and the app isn't brought forward.
    steps.length = 0
    const cancelled: EmailDeps = { ...mac, platform: { ...mac.platform, openBrowser: (u) => ms.openBrowser(u, (x) => `error=access_denied&error_description=cancelled&state=${x.searchParams.get('state')}`) } }
    await expect(microsoftSignIn(p.db, manager, cancelled, new Date())).rejects.toMatchObject({ code: 'unavailable', message: 'The sign-in was cancelled, or permission wasn’t given.' })
    expect(steps).toEqual([])
    // A Mac that can't bring the window forward still keeps the sign-in.
    const stuck: EmailDeps = { ...mac, platform: { ...mac.platform, bringToFront: () => Promise.reject(new Error('no window')) } }
    expect(await microsoftSignIn(p.db, partner, stuck, new Date())).toEqual({ account: 'office@madeup.example.org' })
    expect(p.audit('email.microsoftSignIn')).toHaveLength(2)
  })

  it('makes no new call on Windows: its platform has no bringToFront, and the sign-in path is as it was (P9.71i)', async () => {
    const windows = electronCommsPlatformFor('win32')
    expect(windows.bringToFront).toBeUndefined()
    expect('bringToFront' in windows).toBe(false)
    expect(typeof electronCommsPlatformFor('darwin').bringToFront).toBe('function')
    // A stand-in shaped as Windows' (no bringToFront): the sign-in looks for bringToFront, finds none, and calls only what it called before.
    const ms = microsoft()
    p.platform.fetchImpl = ms.fetch
    const asked: string[] = []
    const standIn = new Proxy(p.platform, {
      get(target, key, receiver) {
        if (typeof key === 'string') asked.push(key)
        return Reflect.get(target, key, receiver)
      }
    })
    p.platform.openBrowser = (u) => ms.openBrowser(u)
    await p.ok('manager', 'email.saveSettings', { microsoft365: { tenant: TENANT, clientId: CLIENT_ID } })
    expect('bringToFront' in p.platform).toBe(false)
    expect(await microsoftSignIn(p.db, manager, { platform: standIn, microsoft: { authority: AUTH, graph: GRAPH } }, new Date())).toEqual({ account: 'office@madeup.example.org' })
    expect([...new Set(asked)].sort()).toEqual(['bringToFront', 'fetch', 'openBrowser'])
    expect(p.audit('email.microsoftSignIn')).toHaveLength(1)
  })

  it('records a send that timed out as not sent, and refuses a test email that timed out as unavailable', async () => {
    await p.ok('manager', 'email.saveSettings', { method: 'resend', resend: { from: 'office@example.org', apiKey: 're_test_key_1234' } })
    p.platform.fetchImpl = silent().fetch
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const failed = await at30s(sendEmail(p.db, partner, { clientId: alder, to: 'client@example.org', subject: 'Year end', body: 'Hi' }, { platform: p.platform }, new Date()))
      expect(failed).toMatchObject({ outcome: 'failed', via: 'resend', error: expect.stringMatching(/^Resend didn’t answer in time/) })
      expect(failed.communication).toMatchObject({ status: 'failed', error: failed.error })
      const refused = await at30s(p.refused('manager', 'email.sendTest', { to: 'pat@example.org' }))
      expect(refused).toMatchObject({ code: 'unavailable', message: expect.stringMatching(/^Resend didn’t answer in time/) })
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends a test email by the mail app and refuses it while read-only', async () => {
    expect(await p.ok('manager', 'email.sendTest', { to: 'pat@example.org' })).toEqual({ to: 'pat@example.org', via: 'mail_app', outcome: 'opened' })
    expect(p.platform.opened[0]).toMatch(/^mailto:pat@example.org\?subject=AETERNA%20CRM%20test%20email/)
    expect((await p.refused('staff', 'email.sendTest', { to: 'pat@example.org' })).code).toBe('forbidden')
    const ro = practice({ readOnly: true })
    try {
      expect((await ro.refused('partner', 'email.send', { clientId: 1, to: 'a@example.org', subject: 's', body: 'b' })).code).toBe('read_only')
    } finally {
      ro.close()
    }
  })
})
