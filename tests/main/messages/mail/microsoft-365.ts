/**
 * A stand-in for Microsoft 365, for the tests of reading a mailbox there
 * (block 11I): its sign-in page, its token endpoint, and as much of Microsoft
 * Graph as the app asks for, with folders of made-up emails. It answers only
 * what Microsoft's own documentation says it does, and fails the test for
 * anything but a GET. Everyone in it is made up.
 */
import { createHash } from 'node:crypto'
import { get } from 'node:http'
import type { FetchLike, FetchResponse, MicrosoftEndpoints } from '@main/email/microsoft'

export const AT: MicrosoftEndpoints = { authority: 'https://login.example.test', graph: 'https://graph.example.test' }
export const TENANT = 'madeup.onmicrosoft.com'
export const CLIENT_ID = '11111111-2222-3333-4444-555555555555'

export interface KeptMail {
  id: string
  raw: Buffer
  /** When the service got it. */
  at?: string
}
export interface StandInMicrosoft {
  /** Whoever signs in. */
  account: string
  /** Each mailbox by its address: `inbox` and `sentitems`. Only the account's own and those in `shared` may be read. */
  mail: Record<string, { inbox: KeptMail[]; sentitems: KeptMail[] }>
  shared: Set<string>
  /** Every address asked for, without the server's name. */
  asked: string[]
  /** The same as they were written, with what is escaped in them. */
  links: string[]
  /** The scopes of the last sign-in or refresh. */
  scopes: string
  /** What it last gave for staying signed in, and whether that still works. */
  refreshToken: string
  refreshes: number
  signedOut: boolean
  /** What the sign-in page answers in place of a code. */
  says: string | null
  /** Answers these in place of the next ones, for calls whose address has this in it. */
  answers: Array<{ to: string; status: number; headers?: Record<string, string>; body?: unknown }>
  /** No mark given before now is known any more. */
  forgetMarks(): void
  /** Runs before a message is given. */
  before?: (id: string) => void
  endpoints: MicrosoftEndpoints
  fetch: FetchLike
  openBrowser(link: string): Promise<void>
}

const headers = (given: Record<string, string> = {}): FetchResponse['headers'] => ({ get: (name) => given[name.toLowerCase()] ?? null })
function answer(status: number, body: unknown, given?: Record<string, string>): FetchResponse {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  return { status, headers: headers(given), text: () => Promise.resolve(bytes.toString('utf8')), arrayBuffer: () => Promise.resolve(new Uint8Array(bytes).buffer) }
}

export function microsoft365(account = 'office@alder.example', endpoints = AT): StandInMicrosoft {
  let challenge = ''
  let era = 1
  const m: StandInMicrosoft = {
    account, mail: { [account]: { inbox: [], sentitems: [] } }, shared: new Set(), asked: [], links: [], scopes: '', refreshToken: 'refresh-0', refreshes: 0, signedOut: false, says: null, answers: [], endpoints,
    forgetMarks: () => void era++,
    async fetch(url, init) {
      if (!init?.signal) throw new Error('a call that can’t be given up')
      if (url === `${endpoints.authority}/${TENANT}/oauth2/v2.0/token`) return Promise.resolve(token(new URLSearchParams(init.body ?? '')))
      const root = `${endpoints.graph}/v1.0/`
      if (!url.startsWith(root)) throw new Error('a call to somewhere else')
      if (init.method !== undefined && init.method !== 'GET') throw new Error(`the mailbox was asked for more than reading: ${init.method}`)
      if (init.headers?.Authorization !== `Bearer access-${m.refreshes}`) return answer(401, { error: { code: 'InvalidAuthenticationToken' } })
      const path = decodeURIComponent(url.slice(root.length))
      m.asked.push(path)
      m.links.push(url.slice(root.length))
      const at = m.answers.findIndex((a) => path.includes(a.to))
      if (at >= 0) {
        const [given] = m.answers.splice(at, 1)
        return answer(given.status, given.body ?? { error: { code: 'x' } }, given.headers)
      }
      return graph(path, init.headers.Prefer ?? '')
    },
    // Stands in for the browser: follows the sign-in link straight back to the app.
    async openBrowser(link) {
      const u = new URL(link)
      if (u.origin + u.pathname !== `${endpoints.authority}/${TENANT}/oauth2/v2.0/authorize`) throw new Error('not Microsoft’s sign-in page')
      challenge = u.searchParams.get('code_challenge') as string
      m.scopes = u.searchParams.get('scope') ?? ''
      const back = `${u.searchParams.get('redirect_uri')?.replace('localhost', '127.0.0.1')}/?${m.says ?? (m.signedOut ? 'error=access_denied&error_description=cancelled' : 'code=the-code')}&state=${u.searchParams.get('state')}`
      await new Promise<void>((resolve, reject) => get(back, (res) => res.resume().on('end', () => resolve())).on('error', reject))
    }
  }

  function token(form: URLSearchParams): FetchResponse {
    m.scopes = form.get('scope') ?? ''
    const fits =
      form.get('client_id') === CLIENT_ID &&
      (form.get('grant_type') === 'authorization_code'
        ? form.get('code') === 'the-code' && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === challenge
        : !m.signedOut && form.get('refresh_token') === m.refreshToken)
    if (!fits) return answer(400, { error: 'invalid_grant', error_description: 'AADSTS70043: The refresh token has expired.' })
    m.refreshes++
    m.refreshToken = `refresh-${m.refreshes}`
    return answer(200, { access_token: `access-${m.refreshes}`, refresh_token: m.refreshToken, expires_in: 3600 })
  }

  function graph(path: string, prefer: string): FetchResponse {
    if (path.startsWith('me?')) return answer(200, { mail: m.account })
    const [, whose, rest] = /^(me|users\/[^/]+)\/(.*)$/.exec(path) ?? []
    const address = whose === 'me' ? m.account : (whose ?? '').slice('users/'.length)
    const box = m.mail[address]
    if (!box) return answer(404, { error: { code: 'ErrorItemNotFound' } })
    if (address !== m.account && !m.shared.has(address)) return answer(403, { error: { code: 'ErrorAccessDenied' } })
    const message = /^messages\/(.+)\/\$value$/.exec(rest)
    if (message) {
      m.before?.(message[1])
      const found = [...box.inbox, ...box.sentitems].find((k) => k.id === message[1])
      return found ? answer(200, found.raw) : answer(404, { error: { code: 'ErrorItemNotFound' } })
    }
    const [, folder, what, query] = /^mailFolders\/(inbox|sentitems)(\/messages\/delta)?\?(.*)$/.exec(rest) ?? []
    if (!folder) return answer(400, { error: { code: 'ErrorInvalidRequest' } })
    const kept = box[folder as 'inbox' | 'sentitems']
    if (!what) return answer(200, { totalItemCount: kept.length })
    // A mark says which era it is of, the day it began from, and how many have been told.
    const q = new URLSearchParams(query)
    const mark = q.get('$deltatoken') ?? q.get('$skiptoken')
    const [born, from, told] = mark ? mark.split('~') : [String(era), /^receivedDateTime ge (\S+)$/.exec(q.get('$filter') ?? '')?.[1] ?? '', '0']
    if (Number(born) !== era) return answer(410, { error: { code: 'SyncStateNotFound' } })
    if (!mark && (q.get('changeType') !== 'created' || from === '')) return answer(400, { error: { code: 'ErrorInvalidRequest' } })
    const most = Number(/odata\.maxpagesize=(\d+)/.exec(prefer)?.[1] ?? 10)
    const wanted = kept.map((k) => ({ ...k, at: k.at ?? '2026-12-29T18:30:00Z' })).filter((k) => k.at >= from)
    const page = wanted.slice(Number(told), Number(told) + most)
    const on = `${born}~${from}~${Number(told) + page.length}`
    const more = Number(told) + page.length < wanted.length
    const next = `${endpoints.graph}/v1.0/${whose}/mailFolders/${folder}/messages/delta?${more ? '$skiptoken' : '$deltatoken'}=${on}`
    // In no order that can be relied on, as Microsoft says.
    return answer(200, { [more ? '@odata.nextLink' : '@odata.deltaLink']: next, value: page.map((k) => ({ id: k.id, receivedDateTime: k.at })).reverse() })
  }
  return m
}
