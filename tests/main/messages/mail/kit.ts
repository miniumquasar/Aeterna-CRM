/**
 * A practice with a mailbox that isn't on any server, for the tests of
 * reading mail (block 11D): the review list's kit (../kit.ts), emails written
 * here, and a stand-in for the server that counts what it was asked for.
 * Everyone in it is made up.
 */
import type { MailboxInput } from '@shared/contracts/mailboxes'
import type { MailFolderRole } from '@shared/domain/mailboxes'
import { ownAddresses } from '@main/messages/mail/own'
import { saveMailbox } from '@main/messages/mail/mailboxes'
import { MailError, type OpenMailbox } from '@main/messages/mail/reader'
import { takeEmail, type TakeDeps, type TakenEmail } from '@main/messages/mail/take'
import { actorFor } from '../../../helpers/db'
import { NOW, practice, type Practice } from '../kit'

export const OFFICE = 'office@alder.example'
const MAILBOX: MailboxInput = { name: 'Office', address: OFFICE, host: 'imap.alder.example', port: 993, security: 'tls', username: OFFICE, password: 'made-up pass', readsSent: true, readBack: 90 }

export interface Written {
  id?: string
  from?: string
  to?: string
  subject?: string
  date?: string
  text?: string
  headers?: readonly string[]
  files?: ReadonlyArray<readonly [name: string, content: string]>
}

/** An email as a server has it. */
export function email({ id, from = 'Ann Lee <ann.lee@example.com>', to = OFFICE, subject = 'Our accounts', date = 'Tue, 29 Dec 2026 18:30:00 +0000', text = 'Here they are.', headers = [], files = [] }: Written = {}): Buffer {
  const head = [...(id ? [`Message-ID: <${id}>`] : []), `From: ${from}`, `To: ${to}`, `Subject: ${subject}`, ...(date ? [`Date: ${date}`] : []), ...headers, 'MIME-Version: 1.0']
  if (files.length === 0) return Buffer.from([...head, 'Content-Type: text/plain; charset=utf-8', '', text, ''].join('\r\n'))
  const parts = files.flatMap(([name, content]) => [
    '--b', `Content-Type: application/octet-stream; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(content).toString('base64')
  ])
  return Buffer.from([...head, 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain; charset=utf-8', '', text, ...parts, '--b--', ''].join('\r\n'))
}

export interface StandInMail {
  uid: number
  raw: Buffer
  /** The day the server got it. */
  on?: string
  sizeBytes?: number
}
export interface StandInServer {
  inbox: StandInMail[]
  sent: StandInMail[]
  uidValidity: string
  hasSent: boolean
  /** What the server calls its Sent folder. */
  sentPath: string
  /** What was asked of it, in order. */
  asked: string[]
  /** Runs before a message is given. */
  before?: (uid: number) => void
  /** Refuses to be signed in to, or breaks off at this message. */
  refuses?: MailError
  breaksAt?: number
  open: OpenMailbox
}

export function standIn(): StandInServer {
  const server: StandInServer = {
    inbox: [], sent: [], uidValidity: '7', hasSent: true, sentPath: 'Sent', asked: [],
    async open(account) {
      if (server.refuses) throw server.refuses
      server.asked.push(`in ${account.username}`)
      let current: StandInMail[] = []
      const get = (uid: number, what: string): Buffer | null => {
        server.asked.push(`${what} ${uid}`)
        server.before?.(uid)
        if (server.breaksAt === uid) throw new MailError('The connection was lost.', 'later')
        return current.find((m) => m.uid === uid)?.raw ?? null
      }
      return {
        inbox: 'INBOX',
        sent: server.hasSent ? server.sentPath : null,
        async open(path) {
          current = path === 'INBOX' ? server.inbox : server.sent
          return { uidValidity: server.uidValidity, newest: Math.max(0, ...current.map((m) => m.uid)), count: current.length }
        },
        newer: async (after, since) => current.filter((m) => m.uid > after && (m.on ?? '2026-12-29') >= since).map((m) => ({ uid: m.uid, sizeBytes: m.sizeBytes ?? m.raw.length })),
        read: async (uid) => get(uid, 'read'),
        async readHeaders(uid) {
          const raw = get(uid, 'headers')
          return raw && raw.subarray(0, raw.indexOf('\r\n\r\n') + 4)
        },
        close: async () => void server.asked.push('out')
      }
    }
  }
  return server
}

export interface MailPractice extends Practice {
  mailboxId: number
  take(raw: Buffer, role?: MailFolderRole, whole?: boolean): Promise<TakenEmail>
  takeDeps(): TakeDeps
  logged: string[]
  /** A client that has this address. */
  clientWith(code: string, name: string, address: string): number
}

export async function mailPractice(): Promise<MailPractice> {
  const p = await practice()
  const logged: string[] = []
  const { id: mailboxId } = saveMailbox(p.db, actorFor('partner'), { values: MAILBOX }, NOW)
  const takeDeps = (): TakeDeps => ({ ...p.deps, dataRoot: p.dataRoot, own: ownAddresses(p.db), log: (message, err) => void logged.push(`${message} ${err instanceof Error ? err.message : ''}`) })
  return {
    ...p, mailboxId, logged, takeDeps,
    take: (raw, role = 'inbox', whole = true) => takeEmail(p.db, { mailboxId, role, raw, whole }, takeDeps(), NOW),
    clientWith(code, name, address) {
      const id = p.client(code, name)
      p.db.prepare('UPDATE clients SET email = ? WHERE id = ?').run(address, id)
      return id
    }
  }
}
