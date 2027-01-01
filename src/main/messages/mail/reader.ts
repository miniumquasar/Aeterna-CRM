/**
 * What the app needs of a mailbox to read it (block 11D, 08 §7.2;
 * docs/04_TRD.md §9.22). Owned by the messages domain.
 *
 * Reading only: there is nothing here that could change, move, mark or delete
 * a message on the server, so nothing that uses it can. imap.ts opens a
 * session to a real server, and graph.ts one to Microsoft 365; the tests of
 * everything above them use a stand-in.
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

/**
 * A mailbox whose service says by itself what is new since a mark it gave
 * (Microsoft 365, graph.ts), and knows a message by a name instead of a
 * number. It only reads, as a MailSession does, and nothing has to be closed.
 */
export interface FollowedSession {
  readonly inbox: string
  readonly sent: string
  /** How many a folder holds. */
  count(folder: string): Promise<number>
  /**
   * The next few that a folder got since `mark`, and the mark to go on with;
   * with none, from the first it got on `from` or later. `more` says whether
   * there are others by now. Throws MarkLost for a mark the service knows no
   * more.
   */
  next(folder: string, mark: string | null, from: CivilDate): Promise<{ ids: string[]; mark: string; more: boolean }>
  /** One whole, as it was sent; null when it has gone meanwhile. */
  read(id: string): Promise<Buffer | null>
}

/** The service no longer knows how far a folder was read: it is read again from the mailbox's first day, and what is known is passed over. */
export class MarkLost extends Error {
  constructor() {
    super('the mark is no longer known')
    this.name = 'MarkLost'
  }
}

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
