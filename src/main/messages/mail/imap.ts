/**
 * A mailbox read by IMAP (block 11D, 08 §7.1, §7.2; OD-150). Owned by the
 * messages domain.
 *
 * openMailbox() signs in over TLS, finds the Inbox and the Sent folder, and
 * gives a session that only reads: a folder is opened with EXAMINE, which the
 * server itself holds read-only, and a message is fetched without marking it
 * as read. The connection goes the way the PC's proxy settings say
 * (04_TRD.md §10.6, OD-16), as sending by SMTP does.
 *
 * What the library throws is turned into words here, and nothing of a message
 * or a password goes into them, or into a log: its own logging is off.
 */
import { ImapFlow, type ImapFlowOptions, type ListResponse } from 'imapflow'
import { addDays, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { osProxy, proxyEntries, type ResolveProxy } from '../../email/transports'
import { MailError, type MailAccount, type MailItem, type MailSession, type OpenedFolder } from './reader'

/** How long the server has to be reached, to greet, and to go on answering. */
const CONNECT_MS = 20_000
const GREETING_MS = 15_000
const SILENCE_MS = 60_000

/** No response is let grow past this: more than the largest message the app takes in (take.ts), and never a server's whole word for it. */
const LARGEST_RESPONSE = 128 * 1024 * 1024

interface LibraryError {
  code?: string
  authenticationFailed?: boolean
  responseText?: string
  message?: string
  _err?: { code?: string; message?: string }
  cause?: { code?: string; message?: string }
}

/** Why a mailbox couldn't be opened or read, in plain words. */
export function explainImapError(err: unknown): MailError {
  if (err instanceof MailError) return err
  const e = (err ?? {}) as LibraryError
  const code = [e.code, e._err?.code, e.cause?.code].filter(Boolean).join(' ')
  const words = [e.responseText, e.message, e._err?.message, e.cause?.message].filter(Boolean).join(' ')
  if (e.authenticationFailed) {
    if (/basic auth|LOGIN failed.*(outlook|office)|modern auth/i.test(words)) {
      return new MailError('Microsoft 365 no longer accepts a password for reading mail, so this mailbox can’t be read this way.', 'account', { cause: err })
    }
    return new MailError('The mail server didn’t accept the user name or the password. Many providers (Gmail, iCloud, Yahoo) need an app password here, not the account password.', 'account', { cause: err })
  }
  if (/CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)|ERR_TLS_CERT/i.test(code) || /certificate|self[- ]signed/i.test(words)) {
    return new MailError('The mail server’s security certificate isn’t trusted, so nothing was sent to it, the password included.', 'account', { cause: err })
  }
  if (/STARTTLS|wrong version number|ERR_SSL|EPROTO/i.test(`${code} ${words}`)) {
    return new MailError('The mail server didn’t offer a secure connection on that port. Try port 993 with TLS, or 143 with STARTTLS.', 'account', { cause: err })
  }
  if (/ENOTFOUND/.test(code)) return new MailError('There is no mail server of that name. Check it with whoever provides the mailbox, and that this computer is online.', 'later', { cause: err })
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ETIMEDOUT|CONNECT_TIMEOUT|GREETING_TIMEOUT|proxy/i.test(`${code} ${words}`)) {
    return new MailError('The mail server couldn’t be reached. Check the server’s name and port, and that this computer is online.', 'later', { cause: err })
  }
  return new MailError('The mail server stopped answering. It is tried again at the next check.', 'later', { cause: err })
}

/** The proxies to go through, in the order the PC's settings give them; null stands for connecting directly. */
export async function mailRoutes(host: string, port: number, resolveProxy: ResolveProxy): Promise<Array<string | null>> {
  let answer: string
  try {
    answer = await resolveProxy(`https://${host}:${port}`)
  } catch (err) {
    throw new MailError('The PC’s proxy settings couldn’t be read, so the mailbox wasn’t opened. Try again; if it keeps happening, restart the app.', 'later', { cause: err })
  }
  const routes: Array<string | null> = []
  for (const entry of proxyEntries(answer)) {
    if (entry.kind === 'direct') {
      // As Chromium does: once it may connect directly, nothing after that is needed.
      routes.push(null)
      break
    }
    if (entry.kind === 'unusable') continue
    routes.push(`${entry.kind}://${entry.host.includes(':') ? `[${entry.host}]` : entry.host}:${entry.port}`)
  }
  if (routes.length === 0) throw new MailError('The PC’s proxy is of a kind the app can’t use for mail. Ask whoever looks after the network.', 'account')
  return routes
}

const SENT_NAMES = /^(sent|sent items|sent mail|sent messages)$/i

/** The Sent folder: the one the server says is, or the one of a usual name. */
function sentAmong(folders: readonly ListResponse[]): string | null {
  const open = folders.filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
  return (open.find((f) => f.specialUse === '\\Sent') ?? open.find((f) => SENT_NAMES.test(f.name)))?.path ?? null
}

async function connected(account: MailAccount, proxy: string | null): Promise<ImapFlow> {
  const options: ImapFlowOptions = {
    host: account.host,
    port: account.port,
    secure: account.security === 'tls',
    // Never signed in without TLS: where the server doesn't offer it, nothing is sent.
    ...(account.security === 'starttls' ? { doSTARTTLS: true } : {}),
    auth: { user: account.username, pass: account.password },
    tls: { minVersion: 'TLSv1.2', ...(account.testCa ? { ca: account.testCa } : {}) },
    ...(proxy ? { proxy } : {}),
    clientInfo: { name: 'AETERNA CRM' },
    logger: false,
    disableAutoIdle: true,
    disableAutoEnable: true,
    disableCompression: true,
    connectionTimeout: CONNECT_MS,
    greetingTimeout: GREETING_MS,
    socketTimeout: SILENCE_MS,
    maxLiteralSize: LARGEST_RESPONSE
  }
  const client = new ImapFlow(options)
  // An error on the connection is also given to whatever waits for an answer: nothing listens for it here but to keep it from ending the app.
  client.on('error', () => undefined)
  try {
    await client.connect()
    return client
  } catch (err) {
    client.close()
    throw err
  }
}

/** Signs in to a mailbox and finds its two folders. Throws a MailError. */
export async function openMailbox(account: MailAccount, resolveProxy: ResolveProxy = osProxy): Promise<MailSession> {
  const routes = await mailRoutes(account.host, account.port, resolveProxy)
  let client: ImapFlow | null = null
  let last: MailError | null = null
  for (const route of routes) {
    try {
      client = await connected(account, route)
      break
    } catch (err) {
      last = explainImapError(err)
      // The next proxy is for one that can't be reached. A server that answered, and said no, has answered.
      if (last.kind === 'account') break
    }
  }
  if (!client) throw last ?? new MailError('The mail server couldn’t be reached.', 'later')
  const mail = client

  const asked = async <T>(ask: () => Promise<T>): Promise<T> => {
    try {
      return await ask()
    } catch (err) {
      throw explainImapError(err)
    }
  }
  const sent = await asked(async () => sentAmong(await mail.list())).catch((err: unknown) => {
    mail.close()
    throw err
  })

  const whole = async (uid: number, query: { source: true } | { headers: true }): Promise<Buffer | null> => {
    const found = await asked(() => mail.fetchOne(String(uid), { uid: true, ...query }, { uid: true }))
    if (!found) return null
    return ('source' in query ? found.source : found.headers) ?? null
  }

  return {
    inbox: 'INBOX',
    sent,
    async open(path): Promise<OpenedFolder> {
      const folder = await asked(() => mail.mailboxOpen(path, { readOnly: true }))
      return { uidValidity: String(folder.uidValidity), newest: Math.max(0, Number(folder.uidNext ?? 1) - 1), count: folder.exists }
    },
    async newer(after, since: CivilDate): Promise<MailItem[]> {
      // The server goes by its own clock's days, wherever it is: a day more is asked for, and when it says it got each one decides.
      const from = new Date(`${addDays(since, -1)}T00:00:00.000Z`)
      const uids = await asked(() => mail.search({ uid: `${after + 1}:*`, since: from }, { uid: true }))
      // 'n:*' names the last message even when its number is lower than n.
      const wanted = (Array.isArray(uids) ? uids : []).filter((uid) => uid > after).sort((a, b) => a - b)
      if (wanted.length === 0) return []
      const items: MailItem[] = []
      await asked(async () => {
        for await (const m of mail.fetch(wanted, { uid: true, size: true, internalDate: true }, { uid: true })) {
          const got = new Date(m.internalDate ?? NaN)
          // One it gives no time for is read, rather than left out unsaid.
          if (Number.isNaN(got.getTime()) || todayInLondon(got) >= since) items.push({ uid: m.uid, sizeBytes: m.size ?? 0 })
        }
      })
      return items.sort((a, b) => a.uid - b.uid)
    },
    read: (uid) => whole(uid, { source: true }),
    readHeaders: (uid) => whole(uid, { headers: true }),
    async close() {
      // A server that doesn't answer to a goodbye isn't waited for.
      await Promise.race([mail.logout().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 3_000).unref())])
      mail.close()
    }
  }
}
