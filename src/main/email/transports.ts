/**
 * Sending by SMTP (any mail provider) and by Resend. Microsoft 365 is in
 * microsoft.ts. Each returns the provider's message id when it gives one,
 * and throws a SendError with a plain sentence when it doesn't send. A call
 * to Resend is given up after 30 seconds, as Microsoft's are; SMTP has
 * nodemailer's own limits. Both take the way the PC's proxy settings say
 * (04_TRD.md §10.6, OD-16): Resend through Chromium's network stack, SMTP
 * through the proxy Chromium names for the mail server. Owned by the comms
 * domain.
 */
import { request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type Socket } from 'node:net'
import { createTransport } from 'nodemailer'
import { callWithTimeout, type FetchLike } from './microsoft'
import type { OutgoingEmail } from './message'

export class SendError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SendError'
  }
}

export interface Sender {
  name: string
  address: string
}

export interface SmtpConfig {
  host: string
  port: number
  /** starttls: plain connection upgraded to TLS (usually port 587); tls: TLS from the start (usually 465). */
  security: 'starttls' | 'tls'
  username: string
  password: string
  /** Only for tests: a certificate authority to trust for a local test server. */
  testCa?: string | Buffer
}

/** Why an SMTP send failed, in plain words. */
export function explainSmtpError(err: unknown): string {
  const e = err as { code?: string; responseCode?: number; response?: string; message?: string }
  const msg = String(e?.message ?? '')
  if (e?.code === 'EAUTH' || e?.responseCode === 535) {
    return /basic authentication is disabled|SmtpClientAuthentication/i.test(msg)
      ? 'The mail server no longer accepts a password for SMTP (Microsoft 365 has switched this off). Choose “Microsoft 365” as the email method instead.'
      : 'The mail server didn’t accept the username or password. Many providers (Gmail, iCloud, Yahoo) need an app password here, not the account password.'
  }
  if (e?.code === 'ESOCKET' && /certificate|self[- ]signed|CERT_/i.test(msg)) return 'The mail server’s security certificate isn’t trusted, so nothing was sent.'
  if (e?.code === 'ECONNECTION' || e?.code === 'ETIMEDOUT' || /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|timed? ?out/i.test(msg)) {
    return 'The mail server couldn’t be reached. Check the server name and port, and that this computer is online.'
  }
  if (/STARTTLS|TLS/i.test(msg)) return 'The mail server didn’t offer a secure connection on that port. Try port 465 with “TLS”, or 587 with “STARTTLS”.'
  if (e?.responseCode && e.responseCode >= 500) return `The mail server refused the message: ${(e.response?.trim() || msg).slice(0, 200)}`
  return `The email couldn’t be sent: ${msg.slice(0, 200) || 'unknown error'}`
}

/**
 * Chromium's answer to where a URL's traffic goes under the PC's proxy
 * settings, as `session.resolveProxy` gives it: entries in the order to try
 * them, separated by semicolons, each `DIRECT` or a kind and an address
 * ("PROXY proxy.example:8080; DIRECT").
 */
export type ResolveProxy = (url: string) => Promise<string>

/** The default session's answer, the one net.fetch follows; Electron is loaded when SMTP needs it. */
export const osProxy: ResolveProxy = async (url) => {
  const { session } = await import('electron')
  return session.defaultSession.resolveProxy(url)
}

/** A proxy SMTP can tunnel through: an HTTP one, or one reached over TLS (Chromium's HTTPS). `text` is the entry as Chromium wrote it. */
export interface TunnelProxy {
  kind: 'http' | 'https'
  host: string
  port: number
  text: string
}

/** One entry of Chromium's answer: connect directly, through a proxy SMTP can tunnel through, or through one it can't use (SOCKS, QUIC). */
export type ProxyEntry = { kind: 'direct' } | TunnelProxy | { kind: 'unusable'; text: string }

/** Chromium's answer as entries, in its order. */
export function proxyEntries(answer: string): ProxyEntry[] {
  return answer
    .split(';')
    .map((e) => e.trim())
    .filter(Boolean)
    .map((text): ProxyEntry => {
      const [word = '', address = ''] = text.split(/\s+/)
      const kind = word.toUpperCase()
      if (kind === 'DIRECT') return { kind: 'direct' }
      const at = /^\[?([^\]\s]+?)\]?:(\d{1,5})$/.exec(address)
      const port = Number(at?.[2] ?? 0)
      if (!at || port < 1 || port > 65535 || (kind !== 'PROXY' && kind !== 'HTTPS')) return { kind: 'unusable', text }
      return { kind: kind === 'PROXY' ? 'http' : 'https', host: at[1], port, text }
    })
}

/** How long a proxy has to open the tunnel: as long as a mail server has to answer (connectionTimeout). */
export const TUNNEL_TIMEOUT_MS = 15_000

/** A proxy that couldn't be reached, so the next entry is tried; its message says why. */
class ProxyUnreachable extends Error {}

/** The proxy said no: nothing is sent, and nothing else is tried. */
function refusedBy(proxy: string, status: number): SendError {
  return status === 407
    ? new SendError(`The PC’s proxy (${proxy}) asked for a sign-in before it would connect to the mail server, so nothing was sent. Choose Microsoft 365 or Resend in Settings → Email, which go through it as web traffic, or ask whoever looks after the network.`)
    : new SendError(`The PC’s proxy (${proxy}) wouldn’t connect to the mail server (it answered ${status}), so nothing was sent. Ask whoever looks after the network to allow it, or choose Microsoft 365 or Resend in Settings → Email, which go through it as web traffic.`)
}

/**
 * A connection to the mail server through a proxy's HTTP CONNECT, over TLS
 * to the proxy itself when it is an HTTPS one. SMTP, and its TLS, then run
 * inside it end to end with the mail server. Rejects with ProxyUnreachable
 * when the proxy can't be reached in time, or a SendError when it answers
 * and won't.
 */
function tunnel(proxy: TunnelProxy, host: string, port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const target = `${host}:${port}`
    const options: RequestOptions = { host: proxy.host, port: proxy.port, method: 'CONNECT', path: target, headers: { Host: target }, timeout: TUNNEL_TIMEOUT_MS }
    const req: ClientRequest = proxy.kind === 'https' ? httpsRequest({ ...options, ...(isIP(proxy.host) ? {} : { servername: proxy.host }) }) : httpRequest(options)
    let answered = false
    req.on('connect', (res: IncomingMessage, socket: Socket, head: Buffer) => {
      answered = true
      const status = res.statusCode ?? 0
      if (status < 200 || status >= 300) {
        socket.destroy()
        reject(refusedBy(proxy.text, status))
        return
      }
      socket.setTimeout(0)
      // The mail server's greeting may have come in with the proxy's answer.
      if (head.length) socket.unshift(head)
      resolve(socket)
    })
    req.on('response', (res: IncomingMessage) => {
      answered = true
      res.resume()
      reject(refusedBy(proxy.text, res.statusCode ?? 0))
    })
    req.on('timeout', () => req.destroy(new ProxyUnreachable('didn’t answer in time')))
    req.on('error', (err) => {
      if (!answered) reject(err instanceof ProxyUnreachable ? err : new ProxyUnreachable(err.message, { cause: err }))
    })
    req.end()
  })
}

/**
 * How SMTP reaches the mail server under the PC's proxy settings: null to
 * connect directly, when the settings say DIRECT, or a connection through a
 * proxy. Chromium is asked about the server's https:// address, since a
 * tunnel to it is what the HTTPS proxy setting gives. Entries are taken in
 * Chromium's order, the next only when a proxy can't be reached, as Chromium
 * falls back; a SOCKS entry, which this can't use, is passed over the same
 * way. A proxy that refuses, or no entry left, throws a SendError: never a
 * direct connection the settings don't list.
 */
export async function smtpRoute(host: string, port: number, resolveProxy: ResolveProxy = osProxy): Promise<Socket | null> {
  let answer: string
  try {
    answer = await resolveProxy(`https://${host}:${port}`)
  } catch (err) {
    throw new SendError('The PC’s proxy settings couldn’t be read, so nothing was sent. Try again; if it keeps happening, restart the app.', { cause: err })
  }
  const entries = proxyEntries(answer)
  const missed: string[] = []
  for (const entry of entries) {
    if (entry.kind === 'direct') return null
    if (entry.kind === 'unusable') {
      missed.push(`${entry.text} is a kind of proxy the app can’t use for SMTP`)
      continue
    }
    try {
      return await tunnel(entry, host, port)
    } catch (err) {
      if (!(err instanceof ProxyUnreachable)) throw err
      missed.push(`${entry.text}: ${err.message}`)
    }
  }
  const why = missed.length ? ` (${missed.join('; ')})` : ''
  throw new SendError(`The mail server couldn’t be reached through the PC’s proxy settings${why}, so nothing was sent. Check the proxy settings, or choose Microsoft 365 or Resend in Settings → Email, which go through the proxy as web traffic.`)
}

/**
 * Sends one email by SMTP, the way the PC's proxy settings say
 * (`smtpRoute`): directly, or through the proxy's tunnel, with STARTTLS or
 * TLS end to end with the mail server either way. `written` is the email in
 * its own bytes (compose.ts), which then go as they are.
 */
export async function sendBySmtp(config: SmtpConfig, from: Sender, replyTo: string | null, email: OutgoingEmail, resolveProxy: ResolveProxy = osProxy, written: Buffer | null = null): Promise<{ messageId: string | null }> {
  const tunnelled = await smtpRoute(config.host, config.port, resolveProxy)
  // nodemailer runs SMTP over the tunnel it is handed, STARTTLS or TLS included.
  const overTunnel = tunnelled ? { getSocket: (_options: unknown, callback: (err: Error | null, socketOptions: { connection: Socket }) => void): void => callback(null, { connection: tunnelled }) } : {}
  const transporter = createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === 'tls',
    requireTLS: config.security === 'starttls',
    auth: config.username ? { user: config.username, pass: config.password } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    // A server may take its time over an email with files in it.
    socketTimeout: written ? 120_000 : 30_000,
    // Never attach a file from a path or a URL, whatever a message says.
    disableFileAccess: true,
    disableUrlAccess: true,
    tls: { minVersion: 'TLSv1.2', ...(config.testCa ? { ca: config.testCa } : {}) },
    ...overTunnel
  })
  try {
    const info = await transporter.sendMail(
      written
        ? { envelope: { from: from.address, to: [...email.to, ...email.cc] }, raw: written }
        : {
            from: { name: from.name, address: from.address },
            to: email.to,
            cc: email.cc.length ? email.cc : undefined,
            replyTo: replyTo ?? undefined,
            subject: email.subject,
            text: email.body
          }
    )
    return { messageId: info.messageId ?? null }
  } catch (err) {
    throw new SendError(explainSmtpError(err), { cause: err })
  } finally {
    transporter.close()
    tunnelled?.destroy()
  }
}

export const RESEND_API = 'https://api.resend.com'

export async function sendByResend(fetch: FetchLike, apiKey: string, from: Sender, replyTo: string | null, email: OutgoingEmail, api = RESEND_API): Promise<{ messageId: string | null }> {
  const body = JSON.stringify({
    from: `${from.name.replace(/["<>\r\n]/g, '')} <${from.address}>`,
    to: email.to,
    cc: email.cc.length ? email.cc : undefined,
    reply_to: replyTo ?? undefined,
    subject: email.subject,
    text: email.body
  })
  // The same key on a retry, so Resend never sends twice.
  const idempotency = `aeterna-${Date.now()}-${Math.random().toString(36).slice(2)}`
  // Given up after 30 seconds, the email may have reached Resend.
  const noReply = (timedOut: boolean): SendError =>
    new SendError(timedOut ? 'Resend didn’t answer in time, so it isn’t known whether the email went. Check the Emails page in Resend before sending it again.' : 'Resend couldn’t be reached. Check this computer is online.')
  for (let attempt = 1; ; attempt++) {
    const res = await callWithTimeout(
      fetch,
      `${api}/emails`,
      { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotency }, body },
      noReply
    )
    let reply: { id?: string; message?: string; name?: string } = {}
    try {
      reply = JSON.parse(res.text)
    } catch {
      /* not JSON */
    }
    if (res.status === 200 || res.status === 201) return { messageId: reply.id ?? null }
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, Math.min(10, Number(res.headers.get('retry-after')) || attempt) * 1000))
      continue
    }
    if (res.status === 401 || res.status === 403) throw new SendError(`Resend refused the API key${reply.message ? `: ${reply.message}` : ''}. Check it in Settings → Email.`)
    throw new SendError(`Resend didn’t send it${reply.message ? `: ${reply.message}` : ` (HTTP ${res.status})`}.`)
  }
}
