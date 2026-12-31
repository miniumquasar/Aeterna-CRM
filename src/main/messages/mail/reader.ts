/**
 * What the app needs of a mailbox to read it (block 11D, 08 §7.2;
 * docs/04_TRD.md §9.22). Owned by the messages domain.
 *
 * Reading only: there is nothing here that could change, move, mark or delete
 * a message on the server, so nothing that uses it can. imap.ts opens a
 * session to a real server; the tests of everything above it use a stand-in.
 */
import type { CivilDate } from '@shared/domain/dates'
import type { MailSecurity } from '@shared/domain/mailboxes'

export interface MailAccount {
  host: string
  port: number
  security: MailSecurity
  username: string
  password: string
  /** Only for tests: a certificate authority to trust for a local test server. */
  testCa?: string | Buffer
}

/** A folder that has been opened to read. */
export interface OpenedFolder {
  /** While this stays the same, a message's number means the same message. */
  uidValidity: string
  /** The number of the newest message there has been; 0 when there has been none. */
  newest: number
  /** How many it holds. */
  count: number
}

export interface MailItem {
  uid: number
  sizeBytes: number
}

/** A mailbox that is signed in to. One thing is asked of it at a time. */
export interface MailSession {
  readonly inbox: string
  /** Where the server keeps what was sent, or null where it doesn't say. */
  readonly sent: string | null
  open(path: string): Promise<OpenedFolder>
  /** The messages of the open folder with a higher number than `after` that the server got on `since` or later, the oldest first. */
  newer(after: number, since: CivilDate): Promise<MailItem[]>
  /** One whole, as it was sent; null when it has gone meanwhile. */
  read(uid: number): Promise<Buffer | null>
  /** Its headers alone, for one that is too large to take in. */
  readHeaders(uid: number): Promise<Buffer | null>
  close(): Promise<void>
}

export type OpenMailbox = (account: MailAccount) => Promise<MailSession>

/** What went wrong, in words a person can act on. Nothing of a message or a password is ever in them. */
export class MailError extends Error {
  constructor(
    message: string,
    /** `account`: trying again is no use until somebody changes something. `later`: the next check may do better. */
    readonly kind: 'account' | 'later',
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = 'MailError'
  }
}
