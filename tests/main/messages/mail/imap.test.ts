/**
 * Reading a mailbox by IMAP (block 11D; src/main/messages/mail/imap.ts)
 * against a small server on this computer (imap-server.ts), through the real
 * library: signing in, the two folders, what is newer, and that nothing is
 * ever changed on the server. Everyone is made up.
 */
import { createServer, connect, type Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { explainImapError, mailRoutes, openMailbox } from '@main/messages/mail/imap'
import type { ResolveProxy } from '@main/email/transports'
import { MailError, type MailAccount, type MailSession } from '@main/messages/mail/reader'
import { selfSignedCertificate } from '../../comms/test-cert'
import { imapServer, type FakeImapServer, type ImapServerOptions, type ServedMessage } from './imap-server'

const TLS = selfSignedCertificate()
const USER = { username: 'office@alder.example', password: 'made-up "pass" é' }
const DIRECT = async (): Promise<string> => 'DIRECT'
const letter = (n: number, body = 'Hello'): string => `From: Ann Lee <ann.lee@example.com>\r\nTo: office@alder.example\r\nSubject: Letter ${n}\r\nMessage-ID: <${n}@example.com>\r\n\r\n${body}\r\n`
const day = (d: string): Date => new Date(`${d}T09:00:00.000Z`)

let servers: FakeImapServer[] = []
let sessions: MailSession[] = []
afterEach(async () => {
  await Promise.all(sessions.map((s) => s.close()))
  await Promise.all(servers.map((s) => s.close()))
  servers = []
  sessions = []
})

const INBOX: ServedMessage[] = [
  { uid: 3, raw: letter(3), at: day('2026-12-01') },
  { uid: 5, raw: letter(5, 'é ü'), at: day('2026-12-20') },
  { uid: 9, raw: letter(9), at: day('2026-12-29') }
]
async function serve(over: Partial<ImapServerOptions> = {}): Promise<FakeImapServer> {
  const s = await imapServer({
    ...TLS, ...USER,
    folders: [{ name: 'INBOX', uidValidity: 77, messages: INBOX }, { name: 'Junk', use: '\\Junk', messages: [] }, { name: 'Sent Items', use: '\\Sent', uidValidity: 8, messages: [] }],
    ...over
  })
  servers.push(s)
  return s
}
const account = (s: { port: number }, over: Partial<MailAccount> = {}): MailAccount => ({ host: '127.0.0.1', port: s.port, security: 'tls', ...USER, testCa: TLS.cert, ...over })
async function open(s: { port: number }, over: Partial<MailAccount> = {}, proxy: ResolveProxy = DIRECT): Promise<MailSession> {
  const session = await openMailbox(account(s, over), proxy)
  sessions.push(session)
  return session
}
const refusal = async (what: Promise<unknown>): Promise<MailError> => {
  const err = await what.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(MailError)
  return err as MailError
}

describe('a mailbox', () => {
  it('is signed in to over TLS, and its Inbox and Sent folders found', async () => {
    const s = await serve()
    const mail = await open(s)
    expect([mail.inbox, mail.sent]).toEqual(['INBOX', 'Sent Items'])
    expect(await mail.open(mail.inbox)).toEqual({ uidValidity: '77', newest: 9, count: 3 })
    expect(await mail.open('Sent Items')).toEqual({ uidValidity: '8', newest: 0, count: 0 })
  })

  it('is signed in to over STARTTLS, and never where it isn’t offered', async () => {
    const s = await serve({ tls: 'starttls' })
    expect((await open(s, { security: 'starttls' })).sent).toBe('Sent Items')
    const bare = await serve({ tls: false })
    const err = await refusal(openMailbox(account(bare, { security: 'starttls' }), DIRECT))
    expect(err.kind).toBe('account')
    expect(err.message).toContain('didn’t offer a secure connection')
    expect(bare.commands.filter((c) => /LOGIN|AUTHENTICATE/.test(c))).toEqual([])
  })

  it('has a Sent folder by a usual name, or none', async () => {
    const named = await serve({ folders: [{ name: 'INBOX', messages: [] }, { name: 'Sent', messages: [] }] })
    expect((await open(named)).sent).toBe('Sent')
    const none = await serve({ folders: [{ name: 'INBOX', messages: [] }, { name: 'Sentiments', messages: [] }] })
    expect((await open(none)).sent).toBeNull()
  })

  it('gives what is newer than a number and a day, the oldest first, and each whole', async () => {
    const mail = await open(await serve())
    await mail.open('INBOX')
    expect((await mail.newer(0, '2026-01-01')).map((m) => m.uid)).toEqual([3, 5, 9])
    expect((await mail.newer(3, '2026-01-01')).map((m) => m.uid)).toEqual([5, 9])
    expect((await mail.newer(0, '2026-12-20')).map((m) => m.uid)).toEqual([5, 9])
    expect((await mail.newer(0, '2026-12-21')).map((m) => m.uid)).toEqual([9])
    // '10:*' names the last message there is, which is not newer.
    expect(await mail.newer(9, '2026-01-01')).toEqual([])
    const [, second] = await mail.newer(0, '2026-01-01')
    expect(second.sizeBytes).toBe(Buffer.byteLength(letter(5, 'é ü')))
    expect((await mail.read(5))?.toString('utf8')).toBe(letter(5, 'é ü'))
    const headers = (await mail.readHeaders(5))?.toString('utf8')
    expect(headers).toContain('Message-ID: <5@example.com>')
    expect(headers).not.toContain('é ü')
    expect(await mail.read(4)).toBeNull()
  })

  it('goes by the day it is in London when the server got a message, wherever the server is', async () => {
    const late = [{ uid: 1, raw: letter(1), at: new Date('2026-06-30T22:59:00.000Z') }, { uid: 2, raw: letter(2), at: new Date('2026-06-30T23:30:00.000Z') }]
    const mail = await open(await serve({ folders: [{ name: 'INBOX', messages: late }] }))
    await mail.open('INBOX')
    expect((await mail.newer(0, '2026-07-01')).map((m) => m.uid)).toEqual([2])
  })

  it('is only ever read: no message is marked, moved or deleted', async () => {
    const s = await serve()
    const mail = await openMailbox(account(s), DIRECT)
    await mail.open('INBOX')
    await mail.newer(0, '2026-01-01')
    await mail.read(3)
    await mail.readHeaders(3)
    await mail.open('Sent Items')
    await mail.close()
    const verbs = new Set(s.commands.map((c) => c.split(' ').slice(0, c.startsWith('UID') ? 2 : 1).join(' ')))
    const READS = ['AUTHENTICATE', 'CAPABILITY', 'EXAMINE', 'ID', 'LIST', 'LOGOUT', 'LSUB', 'NAMESPACE', 'NOOP', 'STATUS', 'UID FETCH', 'UID SEARCH']
    expect([...verbs].filter((v) => !READS.includes(v))).toEqual([])
    expect(verbs.has('EXAMINE')).toBe(true)
    // BODY[] would mark a message as read, where the folder let it; BODY.PEEK[] never does.
    expect(s.commands.filter((c) => /BODY\[/.test(c))).toEqual([])
    await vi.waitFor(() => expect(s.open()).toBe(0))
  })
})

describe('what can go wrong', () => {
  it('is said in words, and says whether trying again is any use', async () => {
    const s = await serve()
    const wrong = await refusal(openMailbox(account(s, { password: 'not it' }), DIRECT))
    expect([wrong.kind, wrong.message.includes('app password')]).toEqual(['account', true])
    const untrusted = await refusal(openMailbox(account(s, { testCa: undefined }), DIRECT))
    expect([untrusted.kind, untrusted.message]).toEqual(['account', 'The mail server’s security certificate isn’t trusted, so nothing was sent to it, the password included.'])
    const port = s.port
    await s.close()
    servers = []
    const away = await refusal(openMailbox(account({ port }), DIRECT))
    expect([away.kind, away.message.includes('couldn’t be reached')]).toEqual(['later', true])
    const microsoft = await serve({ refuse: 'LOGIN failed. Basic authentication is disabled' })
    expect((await refusal(openMailbox(account(microsoft), DIRECT))).message).toContain('Microsoft 365 no longer accepts a password')
    // Neither a password nor what a server said is ever passed on.
    for (const err of [wrong, untrusted, away]) expect(err.message).not.toMatch(/not it|made-up|127\.0\.0\.1/)
  })

  it('is never plain mail on a TLS port', async () => {
    const plain = await serve({ tls: 'starttls' })
    const err = await refusal(openMailbox(account(plain), DIRECT))
    expect(err.message).toContain('didn’t offer a secure connection')
  })

  it('is a line that goes while a message is read', async () => {
    const s = await serve()
    const mail = await open(s)
    await mail.open('INBOX')
    s.drop()
    const err = await refusal(mail.read(3))
    expect(err.kind).toBe('later')
  })

  it('is told apart by what the library throws', () => {
    expect(explainImapError(new Error('???')).message).toBe('The mail server stopped answering. It is tried again at the next check.')
    expect(explainImapError(Object.assign(new Error('getaddrinfo ENOTFOUND mail.example'), { code: 'ENOTFOUND' })).message).toContain('no mail server of that name')
    const mine = new MailError('As it is', 'account')
    expect(explainImapError(mine)).toBe(mine)
  })
})

describe('the way there', () => {
  /** An HTTP proxy that opens a tunnel to wherever it is asked, or says no. */
  async function proxy(allow = true): Promise<{ port: number; asked: string[]; close: () => Promise<void> }> {
    const asked: string[] = []
    const sockets = new Set<Socket>()
    const server = createServer((client) => {
      sockets.add(client)
      client.on('error', () => undefined)
      client.once('data', (head) => {
        const [, target] = /^CONNECT (\S+)/.exec(head.toString()) ?? []
        asked.push(target)
        if (!allow) return void client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
        const [host, port] = target.split(':')
        const out = connect(Number(port), host, () => {
          client.write('HTTP/1.1 200 Connection established\r\n\r\n')
          client.pipe(out).pipe(client)
        })
        sockets.add(out)
        out.on('error', () => undefined)
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return {
      port: (server.address() as { port: number }).port,
      asked,
      close: () => (sockets.forEach((x) => x.destroy()), new Promise((resolve) => server.close(() => resolve())))
    }
  }

  it('is the one the PC’s proxy settings give, TLS end to end with the mail server', async () => {
    const s = await serve()
    const p = await proxy()
    const mail = await open(s, {}, async (url) => (expect(url).toBe(`https://127.0.0.1:${s.port}`), `PROXY 127.0.0.1:${p.port}`))
    expect(mail.sent).toBe('Sent Items')
    expect(p.asked).toEqual([`127.0.0.1:${s.port}`])
    await p.close()
  })

  it('is the next when a proxy can’t be reached, and never one the settings don’t list', async () => {
    const s = await serve()
    const gone = await proxy()
    await gone.close()
    expect((await open(s, {}, async () => `PROXY 127.0.0.1:${gone.port}; DIRECT`)).sent).toBe('Sent Items')
    const before = s.commands.length
    const err = await refusal(openMailbox(account(s), async () => `PROXY 127.0.0.1:${gone.port}`))
    expect(err.kind).toBe('later')
    expect(s.commands).toHaveLength(before)
  })

  it('isn’t tried another way once the mail server has said no: a wrong password is sent once', async () => {
    const s = await serve({ refuse: 'Invalid credentials' })
    const p = await proxy()
    const err = await refusal(openMailbox(account(s), async () => `PROXY 127.0.0.1:${p.port}; DIRECT`))
    expect(err.kind).toBe('account')
    expect(s.commands.filter((c) => /^(AUTHENTICATE|LOGIN)/.test(c))).toHaveLength(1)
    await p.close()
  })

  it('is read from Chromium’s answer', async () => {
    const said = (answer: string): Promise<Array<string | null>> => mailRoutes('mail.example', 993, async () => answer)
    expect(await said('DIRECT; PROXY late:1')).toEqual([null])
    expect(await said('PROXY one.example:8080; HTTPS two.example:8443; DIRECT')).toEqual(['http://one.example:8080', 'https://two.example:8443', null])
    expect(await said('PROXY [2001:db8::1]:8080')).toEqual(['http://[2001:db8::1]:8080'])
    expect((await refusal(said('SOCKS5 socks.example:1080'))).kind).toBe('account')
    expect((await refusal(mailRoutes('mail.example', 993, () => Promise.reject(new Error('no'))))).message).toContain('proxy settings couldn’t be read')
  })
})
