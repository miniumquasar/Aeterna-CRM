/**
 * The one-shot loopback listener HMRC's sign-in returns to (07 §25.3,
 * §26.2 items 2–3, §29's row for a busy port; C7.3).
 *
 * The partner signs in at HMRC in the system browser (HmrcPlatform.openBrowser,
 * P8.2); HMRC sends the browser back to the registered redirect URI,
 * `http://localhost:8095/hmrc-callback` (config.ts). This listener answers
 * there, on `127.0.0.1` and on `::1` (a browser may try either for
 * "localhost"), only to `GET /hmrc-callback`, only with the `state` this
 * sign-in sent, and stops after the first answer that settles the sign-in or
 * after 10 minutes, the life of HMRC's code (KB §B5). It never exchanges the
 * code: the caller does that at once, with the verifier and the secret (P8.4).
 *
 * The structure follows the Microsoft 365 sign-in
 * (src/main/email/microsoft.ts:63-81, :148-229), with HMRC's differences: a
 * fixed port and path; a 10-minute wait instead of 5; and fallback ports
 * 8096–8099 tried in order only when the owner has registered them with
 * HMRC (A3; `profile.redirectUris` lists them only then). A port held by
 * another program, with no registered fallback free, gives "Port 8095 is in
 * use by another program".
 *
 * Plain Node `http`: no Electron, so it runs, and is tested, under Node.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { REDIRECT_URI } from '../config'
import { stateMatches } from './pkce'

/** The path HMRC returns to (07 §26.2 item 2). */
export const CALLBACK_PATH = '/hmrc-callback'
/** How long the listener waits for HMRC: the life of HMRC's authorisation code. */
export const CALLBACK_TIMEOUT_MS = 10 * 60_000

/** The sentence the friendly page always ends with (07 §26.2 item 3). */
export const CLOSE_WINDOW_TEXT = 'You can close this window and return to AETERNA CRM.'
export const CANCELLED_MESSAGE = 'HMRC sign-in was cancelled'

export type HmrcSignInFailure = 'port-busy' | 'cancelled' | 'refused' | 'timed-out' | 'stopped'

export class HmrcSignInError extends Error {
  constructor(
    message: string,
    readonly kind: HmrcSignInFailure
  ) {
    super(message)
    this.name = 'HmrcSignInError'
  }
}

export const portBusyMessage = (port: number): string => `Port ${port} is in use by another program`

const TIMED_OUT_MESSAGE =
  'HMRC sign-in wasn’t finished within 10 minutes. Check that the browser reached HMRC’s sign-in page and that a firewall isn’t blocking AETERNA CRM, then connect again.'

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** The page the browser shows after HMRC sends it back. */
export const callbackPage = (title: string, text: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font:16px system-ui,sans-serif;margin:15vh auto;max-width:32rem;color:#111}</style></head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></body></html>`

/** The port of a redirect URI the loopback may serve: `http://localhost:<port>/hmrc-callback` only. */
export function loopbackPort(redirectUri: string): number {
  let url: URL
  try {
    url = new URL(redirectUri)
  } catch {
    throw new Error(`Not a loopback redirect URI: ${redirectUri}`)
  }
  const port = Number(url.port)
  if (url.protocol !== 'http:' || url.hostname !== 'localhost' || url.pathname !== CALLBACK_PATH || url.search || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Not a loopback redirect URI: ${redirectUri}`)
  }
  return port
}

export interface HmrcLoopback {
  /** The redirect URI being served: the one the authorise URL and the token exchange must both carry. */
  redirectUri: string
  port: number
  /**
   * Resolves with HMRC's authorisation code; rejects with an HmrcSignInError
   * for a cancelled or refused sign-in, after the wait, or when stopped. The
   * listener has stopped by the time it settles.
   */
  code: Promise<string>
  /** Stops listening; a sign-in still waiting rejects as `stopped`. */
  close(): void
}

export interface OpenLoopbackOptions {
  /** The `state` the authorise URL carries. */
  state: string
  /** The redirect URIs to try, in order (the profile's `redirectUris`); by default the registered 8095 only. */
  redirectUris?: readonly string[]
  timeoutMs?: number
}

type ListenOutcome = 'ok' | 'busy' | 'unavailable'

function listen(server: Server, port: number, host: string): Promise<ListenOutcome> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException): void => {
      if (err.code === 'EADDRINUSE' || err.code === 'EACCES') resolve('busy')
      else if (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT') resolve('unavailable')
      else reject(err)
    }
    server.once('error', onError)
    server.listen({ port, host, exclusive: true }, () => {
      server.off('error', onError)
      resolve('ok')
    })
  })
}

/**
 * Binds `127.0.0.1` and, where the PC has IPv6, `::1` on one port. The port
 * counts as busy when another program holds either address, since the
 * browser could reach that program instead.
 */
async function bind(port: number, handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Server[] | null> {
  const v4 = createServer(handler)
  if ((await listen(v4, port, '127.0.0.1')) !== 'ok') return null
  const v6 = createServer(handler)
  const outcome = await listen(v6, port, '::1')
  if (outcome === 'busy') {
    v4.close()
    return null
  }
  return outcome === 'ok' ? [v4, v6] : [v4]
}

/**
 * Starts the listener on the first free redirect URI and returns once it is
 * listening, so the browser can be opened. Throws `port-busy` when every
 * port is taken.
 */
export async function openHmrcLoopback(opts: OpenLoopbackOptions): Promise<HmrcLoopback> {
  const uris = opts.redirectUris ?? [REDIRECT_URI]
  if (uris.length === 0) throw new Error('No redirect URI to listen on')
  const ports = uris.map(loopbackPort)
  if (!opts.state) throw new Error('A sign-in needs a state')

  let servers: Server[] = []
  let settled = false
  let timer: NodeJS.Timeout | undefined
  let settle!: { resolve: (code: string) => void; reject: (err: Error) => void }
  const code = new Promise<string>((resolve, reject) => {
    settle = { resolve, reject }
  })
  // The answer can come before anything awaits it (a fast browser): never an unhandled rejection.
  code.catch(() => undefined)

  const stop = (): void => {
    if (timer) clearTimeout(timer)
    for (const s of servers) {
      s.close()
      s.closeIdleConnections()
    }
  }
  const finish = (outcome: { code: string } | { error: HmrcSignInError }): void => {
    if (settled) return
    settled = true
    stop()
    if ('code' in outcome) settle.resolve(outcome.code)
    else settle.reject(outcome.error)
  }
  const page = (res: ServerResponse, status: number, title: string, text: string): void => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' }).end(callbackPage(title, text))
  }

  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    // Only the path and query matter; the registered URI is just a base to parse them against.
    const url = new URL(req.url ?? '/', REDIRECT_URI)
    if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH || settled) {
      res.writeHead(404, { Connection: 'close' }).end()
      return
    }
    const q = url.searchParams
    // A wrong or missing state is refused, and the real sign-in goes on waiting.
    if (!stateMatches(opts.state, q.get('state'))) {
      page(res, 400, 'This sign-in doesn’t match', 'Start connecting to HMRC again from AETERNA CRM.')
      return
    }
    const error = q.get('error')
    if (error === 'access_denied') {
      page(res, 200, 'HMRC sign-in cancelled', CLOSE_WINDOW_TEXT)
      finish({ error: new HmrcSignInError(CANCELLED_MESSAGE, 'cancelled') })
      return
    }
    if (error) {
      page(res, 200, 'Not connected to HMRC', CLOSE_WINDOW_TEXT)
      const said = (q.get('error_description') ?? '').split(/\r?\n/)[0].trim()
      finish({ error: new HmrcSignInError(said ? `HMRC refused the sign-in: ${said}` : `HMRC refused the sign-in (${error}).`, 'refused') })
      return
    }
    const got = q.get('code')
    if (!got) {
      page(res, 400, 'Not connected to HMRC', 'HMRC sent no authorisation code. Start connecting to HMRC again from AETERNA CRM.')
      return
    }
    page(res, 200, 'Signed in to HMRC', CLOSE_WINDOW_TEXT)
    finish({ code: got })
  }

  for (let i = 0; i < ports.length; i++) {
    const bound = await bind(ports[i], handler)
    if (!bound) continue
    servers = bound
    timer = setTimeout(() => finish({ error: new HmrcSignInError(TIMED_OUT_MESSAGE, 'timed-out') }), opts.timeoutMs ?? CALLBACK_TIMEOUT_MS)
    return {
      redirectUri: uris[i],
      port: ports[i],
      code,
      close: () => finish({ error: new HmrcSignInError('HMRC sign-in was stopped.', 'stopped') })
    }
  }
  throw new HmrcSignInError(portBusyMessage(ports[0]), 'port-busy')
}
