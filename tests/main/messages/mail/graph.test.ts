/**
 * Reading a mailbox through Microsoft Graph (block 11I;
 * src/main/messages/mail/graph.ts) against a stand-in: what is asked for, how
 * it goes on, and what is said when it can't. Everyone is made up.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FetchLike } from '@main/email/microsoft'
import { graphMailbox } from '@main/messages/mail/graph'
import { MailError, MarkLost, type FollowedSession } from '@main/messages/mail/reader'
import { microsoft365, type StandInMicrosoft } from './microsoft-365'

const DAY = '2026-12-01'
const raw = (n: number): Buffer => Buffer.from(`Subject: ${n}\r\n\r\nHello`)
function open(m: StandInMicrosoft, address: string | null = null, waits: number[] = []): FollowedSession {
  return graphMailbox({ fetch: m.fetch, accessToken: `access-${m.refreshes}`, address, endpoints: m.endpoints, pause: async (ms) => void waits.push(ms) })
}
async function refusal(work: Promise<unknown>): Promise<MailError> {
  const err = await work.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(MailError)
  return err as MailError
}

afterEach(() => void vi.useRealTimers())

describe('a mailbox at Microsoft 365', () => {
  it('gives what came since the first day, a few at a time and the oldest first, and then only what is new', async () => {
    const m = microsoft365()
    const { inbox } = m.mail[m.account]
    for (let n = 1; n <= 60; n++) inbox.push({ id: `m${n}`, raw: raw(n), at: `2026-12-10T10:${String(n % 60).padStart(2, '0')}:${n === 60 ? '01' : '00'}Z` })
    const s = open(m)
    const first = await s.next(s.inbox, null, DAY)
    expect([first.ids.length, first.ids[0], first.ids.at(-1), first.more]).toEqual([50, 'm1', 'm50', true])
    expect(m.asked[0]).toBe('me/mailFolders/inbox/messages/delta?changeType=created&$select=receivedDateTime&$filter=receivedDateTime+ge+2026-11-30T00:00:00Z')
    const rest = await s.next(s.inbox, first.mark, DAY)
    expect([rest.ids.length, rest.more]).toEqual([10, false])
    expect((await s.next(s.inbox, rest.mark, DAY)).ids).toEqual([])
    inbox.push({ id: 'later', raw: raw(61) })
    expect(await s.next(s.inbox, rest.mark, DAY)).toMatchObject({ ids: ['later'], more: false })
  })

  it('goes by the day in London the service got each one, and reads one that has no time', async () => {
    const m = microsoft365()
    // Half past eleven at night on 30 November; the first is over the line only in summer time.
    m.mail[m.account].inbox.push({ id: 'before', raw: raw(1), at: '2026-11-30T23:30:00Z' }, { id: 'on', raw: raw(2), at: '2026-12-01T00:10:00Z' })
    const s = open(m)
    expect((await s.next(s.inbox, null, DAY)).ids).toEqual(['on'])
    m.answers = [{ to: 'delta', status: 200, body: { '@odata.deltaLink': `${m.endpoints.graph}/v1.0/x`, value: [{ id: 'none' }, { id: 'gone', '@removed': { reason: 'deleted' } }, { nothing: 1 }] } }]
    expect((await s.next(s.inbox, null, DAY)).ids).toEqual(['none'])
  })

  it('gives an email byte for byte, and null for one that has gone', async () => {
    const m = microsoft365()
    const bytes = Buffer.from([0x53, 0x3a, 0xe9, 0xff, 0x0d, 0x0a, 0x00, 0x80])
    m.mail[m.account].inbox.push({ id: 'AAMk/=+', raw: bytes })
    const s = open(m)
    expect(await s.read('AAMk/=+')).toEqual(bytes)
    expect(m.links).toEqual(['me/messages/AAMk%2F%3D%2B/$value'])
    expect(await s.read('other')).toBeNull()
    expect(await s.count(s.inbox)).toBe(1)
    expect(await s.count(s.sent)).toBe(0)
  })

  it('reads another’s mailbox by its address, where that is shared', async () => {
    const m = microsoft365()
    m.mail['info@alder.example'] = { inbox: [{ id: 'i1', raw: raw(1) }], sentitems: [] }
    const s = open(m, 'info@alder.example')
    expect((await refusal(s.count(s.inbox))).message).toMatch(/^Whoever signed in may not read that mailbox\. .*Mail\.Read\.Shared\.$/)
    m.shared.add('info@alder.example')
    expect((await s.next(s.inbox, null, DAY)).ids).toEqual(['i1'])
    expect(await s.read('i1')).toEqual(raw(1))
    expect(m.links.every((a) => a.startsWith('users/info%40alder.example/'))).toBe(true)
    const none = open(m, 'nobody@alder.example')
    expect((await refusal(none.count(none.inbox))).message).toMatch(/no such mailbox/)
  })

  it('gives a whole email longer to come than an answer', async () => {
    vi.useFakeTimers()
    const after = (ms: number): FetchLike => (_url, init) =>
      new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('given up')))
        setTimeout(() => resolve({ status: 200, headers: { get: () => null }, text: async () => '{"totalItemCount":1}', arrayBuffer: async () => new Uint8Array([1]).buffer }), ms)
      })
    const slow = graphMailbox({ fetch: after(4 * 60_000), accessToken: 'a', address: null })
    const [one, count] = [slow.read('m1'), refusal(slow.count('inbox'))]
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    expect(await one).toEqual(Buffer.from([1]))
    expect((await count).message).toBe('Microsoft 365 didn’t answer in time. It is tried again at the next check.')
  })

  it('waits as long as a busy service asks, and gives up after a few tries', async () => {
    const m = microsoft365()
    const waits: number[] = []
    const s = open(m, null, waits)
    m.answers = [{ to: 'inbox', status: 429, headers: { 'retry-after': '7' } }, { to: 'inbox', status: 503 }, { to: 'inbox', status: 504, headers: { 'retry-after': '600' } }]
    expect(await s.count(s.inbox)).toBe(0)
    expect(waits).toEqual([7_000, 10_000, 60_000])
    m.answers = Array.from({ length: 4 }, () => ({ to: 'inbox', status: 429 }))
    expect(await refusal(s.count(s.inbox))).toMatchObject({ kind: 'later', message: 'Microsoft 365 is busy just now. It is tried again at the next check.' })
  })

  it('says what is wrong in words, and whether trying again is any use', async () => {
    const m = microsoft365()
    const s = open(m)
    const said = async (status: number): Promise<string> => {
      m.answers = [{ to: 'inbox', status }]
      const { kind, message } = await refusal(s.count(s.inbox))
      return `${kind}: ${message}`
    }
    expect(await said(401)).toBe('account: Microsoft 365 no longer accepts this sign-in. A partner signs in again in Settings → Mailboxes.')
    expect(await said(403)).toMatch(/^account: Microsoft 365 doesn’t let this app read the mailbox\. An administrator has to allow it Mail\.Read,/)
    expect(await said(404)).toBe('account: That account has no mailbox at Microsoft 365.')
    expect(await said(500)).toBe('later: Microsoft 365 answered with an error (500). It is tried again at the next check.')
    m.answers = [{ to: 'inbox', status: 200, body: '<html>' }]
    expect((await refusal(s.count(s.inbox))).message).toMatch(/something that can’t be read/)
    m.answers = [{ to: 'delta', status: 200, body: { value: [] } }]
    expect((await refusal(s.next(s.inbox, null, DAY))).message).toMatch(/didn’t say how to go on/)
    const offline = graphMailbox({ fetch: () => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED')), accessToken: 'a', address: null })
    expect(await refusal(offline.count('inbox'))).toMatchObject({ kind: 'later', message: 'Microsoft 365 couldn’t be reached. Check that this computer is online.' })
  })

  it('says that a mark is no longer known, and never takes the token anywhere but to Microsoft', async () => {
    const m = microsoft365()
    const s = open(m)
    const { mark } = await s.next(s.inbox, null, DAY)
    m.forgetMarks()
    await expect(s.next(s.inbox, mark, DAY)).rejects.toBeInstanceOf(MarkLost)
    m.answers = [{ to: 'delta', status: 400 }]
    await expect(s.next(s.inbox, mark, DAY)).rejects.toBeInstanceOf(MarkLost)
    // With no mark there is none to lose: it is an error like any other.
    m.answers = [{ to: 'delta', status: 400 }]
    expect((await refusal(s.next(s.inbox, null, DAY))).message).toMatch(/\(400\)/)
    m.asked = []
    for (const elsewhere of ['https://elsewhere.example/v1.0/me', `${m.endpoints.graph}.elsewhere.example/v1.0/`, 'http://graph.example.test/v1.0/me']) {
      expect((await refusal(s.next(s.inbox, elsewhere, DAY))).message).toMatch(/an address that isn’t its own/)
    }
    expect(m.asked).toEqual([])
  })
})
