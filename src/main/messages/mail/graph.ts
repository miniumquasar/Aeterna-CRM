/**
 * A mailbox of Microsoft 365, read through Microsoft Graph (block 11I,
 * 08 §7.6; docs/04_TRD.md §9.26). Owned by the messages domain.
 *
 * The permission it is read with can only read, and every call here is a GET,
 * so nothing in the mailbox can change, not even whether a message was read.
 * What is new is asked of the service itself, one folder and a few messages at
 * a time: with each answer it gives a mark, and with that mark it goes on, now
 * or at the next check. A mark is a whole address, so it is only ever followed
 * back to Microsoft Graph, with the token.
 *
 * Nothing of a message, a token or a mark goes into an error or a log.
 */
import { addDays, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { MICROSOFT, callFor, type FetchLike, type MicrosoftEndpoints } from '../../email/microsoft'
import { MailError, MarkLost, type FollowedSession } from './reader'

export interface GraphAccess {
  fetch: FetchLike
  accessToken: string
  /** The mailbox to read, or null for the one of whoever signed in. */
  address: string | null
  endpoints?: MicrosoftEndpoints
  /** Tests wait no time for a busy service. */
  pause?: (ms: number) => Promise<void>
}

/** How long one whole email may take to come. */
const EMAIL_MS = 5 * 60_000
/** How many are asked for at once: a check that ends half way reads at most these again. */
const AT_ONCE = 50
const MOST_TRIES = 4
/** The longest the service is waited for when it says it is busy. */
const MOST_WAIT_SECONDS = 60

const INBOX = 'inbox'
const SENT = 'sentitems'
const BUSY = new Set([429, 503, 504])

const waited = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const noReply = (timedOut: boolean): MailError =>
  new MailError(timedOut ? 'Microsoft 365 didn’t answer in time. It is tried again at the next check.' : 'Microsoft 365 couldn’t be reached. Check that this computer is online.', 'later')

interface Page {
  value?: Array<{ id?: unknown; receivedDateTime?: unknown; '@removed'?: unknown }>
  '@odata.nextLink'?: unknown
  '@odata.deltaLink'?: unknown
}

/** Why Microsoft said no, in words a person can act on. */
function explained(status: number, shared: boolean): MailError {
  if (status === 401) return new MailError('Microsoft 365 no longer accepts this sign-in. A partner signs in again in Settings → Mailboxes.', 'account')
  if (status === 403) {
    return new MailError(
      shared
        ? 'Whoever signed in may not read that mailbox. It has to be shared with them at Microsoft 365, and an administrator has to allow this app Mail.Read.Shared.'
        : 'Microsoft 365 doesn’t let this app read the mailbox. An administrator has to allow it Mail.Read, and the account needs an Exchange Online mailbox.',
      'account'
    )
  }
  if (status === 404) return new MailError(shared ? 'Microsoft 365 has no such mailbox, or hides it from whoever signed in. Check its address, and that it is shared with them.' : 'That account has no mailbox at Microsoft 365.', 'account')
  if (BUSY.has(status)) return new MailError('Microsoft 365 is busy just now. It is tried again at the next check.', 'later')
  return new MailError(`Microsoft 365 answered with an error (${status}). It is tried again at the next check.`, 'later')
}

export function graphMailbox({ fetch, accessToken, address, endpoints = MICROSOFT, pause = waited }: GraphAccess): FollowedSession {
  const root = `${endpoints.graph}/v1.0/`
  const mailbox = `${root}${address === null ? 'me' : `users/${encodeURIComponent(address)}`}`

  /** One GET, tried again while the service is busy. `read` is asked for the body of an answer that is one. */
  async function get<T>(url: string, read: (res: Parameters<Parameters<typeof callFor>[4]>[0]) => Promise<T>, mostMs?: number): Promise<{ status: number; body: T | null }> {
    // The token goes nowhere else, whatever address an answer gave.
    if (!url.startsWith(root)) throw new MailError('Microsoft 365 answered with an address that isn’t its own, so it wasn’t followed.', 'later')
    for (let attempt = 1; ; attempt++) {
      const init = { headers: { Authorization: `Bearer ${accessToken}`, Prefer: `odata.maxpagesize=${AT_ONCE}` } }
      const { status, headers, body } = await callFor(fetch, url, init, noReply, async (res) => (res.status === 200 ? await read(res) : null), mostMs)
      if (!BUSY.has(status) || attempt >= MOST_TRIES) return { status, body }
      await pause(Math.min(MOST_WAIT_SECONDS, Number(headers.get('retry-after')) || 5 * attempt) * 1_000)
    }
  }
  async function json<T>(url: string): Promise<{ status: number; body: T | null }> {
    const { status, body } = await get(url, (res) => res.text())
    if (body === null) return { status, body: null }
    try {
      return { status, body: JSON.parse(body) as T }
    } catch (err) {
      throw new MailError('Microsoft 365 answered with something that can’t be read. It is tried again at the next check.', 'later', { cause: err })
    }
  }

  return {
    inbox: INBOX,
    sent: SENT,

    async count(folder) {
      const { status, body } = await json<{ totalItemCount?: number }>(`${mailbox}/mailFolders/${folder}?$select=totalItemCount`)
      if (body === null) throw explained(status, address !== null)
      return Number(body.totalItemCount) || 0
    },

    async next(folder, mark, from: CivilDate) {
      // A day more is asked for, since the service goes by UTC; when it says it got each one decides.
      const first = new URLSearchParams({ changeType: 'created', $select: 'receivedDateTime', $filter: `receivedDateTime ge ${addDays(from, -1)}T00:00:00Z` })
      const { status, body } = await json<Page>(mark ?? `${mailbox}/mailFolders/${folder}/messages/delta?${first.toString()}`)
      // 410: the mark is too old, or the mailbox was moved. 400 is what one that can't be read any more gets.
      if (mark !== null && (status === 410 || status === 400)) throw new MarkLost()
      if (body === null) throw explained(status, address !== null)
      const items: Array<{ id: string; at: number }> = []
      for (const m of body.value ?? []) {
        if (typeof m.id !== 'string' || m['@removed'] !== undefined) continue
        const got = typeof m.receivedDateTime === 'string' ? new Date(m.receivedDateTime) : new Date(NaN)
        // One it gives no time for is read, rather than left out unsaid.
        if (Number.isNaN(got.getTime())) items.push({ id: m.id, at: 0 })
        else if (todayInLondon(got) >= from) items.push({ id: m.id, at: got.getTime() })
      }
      const more = typeof body['@odata.nextLink'] === 'string'
      const on = more ? body['@odata.nextLink'] : body['@odata.deltaLink']
      if (typeof on !== 'string') throw new MailError('Microsoft 365 didn’t say how to go on with the list of messages. It is tried again at the next check.', 'later')
      return { ids: items.sort((a, b) => a.at - b.at).map((m) => m.id), mark: on, more }
    },

    async read(id) {
      const { status, body } = await get(`${mailbox}/messages/${encodeURIComponent(id)}/$value`, async (res) => (res.arrayBuffer ? Buffer.from(await res.arrayBuffer()) : Buffer.from(await res.text())), EMAIL_MS)
      if (status === 404) return null
      if (body === null) throw explained(status, address !== null)
      return body
    }
  }
}
