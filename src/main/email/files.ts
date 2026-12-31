/**
 * The files of an email that is sent from the app (block 11D, 08 §7.4;
 * docs/04_TRD.md §9.22). Owned by the comms domain.
 *
 * Which files a client has, and where they lie, is the files domain's to
 * know, and it is built on this one. So it hands its side over at start-up
 * (setEmailFiles()), as it does for backups. Without it, which is while the
 * mailboxes' switch is off, emails are sent as they always were: with no
 * files, and with no copy kept.
 */
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'

/** A client's file, read whole to go with an email. */
export interface AttachedFile {
  id: number
  name: string
  content: Buffer
}

/** What a copy came to: the record it has in the client's folder, or why there is none, in words. Null: there are no client folders to keep one in. */
export type KeptCopy = { id: number; name: string; sizeBytes: number } | { reason: string } | null

export interface EmailFiles {
  /** The client's files with these numbers, in their order, read whole. Refused in words when one isn't the client's, isn't there, or they come to more than an email may hold. */
  read(db: Db, actor: Actor, clientId: number, ids: readonly number[], mostBytes: number): Promise<AttachedFile[]>
  /** Shows them in the system's own window, for a person to drag into the email the mail app has open, and says what they are. */
  show(db: Db, actor: Actor, clientId: number, ids: readonly number[]): Promise<Array<Omit<AttachedFile, 'content'> & { sizeBytes: number }>>
  /** Keeps the email that was sent in the client's folder. Never throws: the email has gone by then. */
  keepCopy(db: Db, actor: Actor, clientId: number, copy: { name: string; content: Buffer }, now: Date): Promise<KeptCopy>
}

let files: EmailFiles | null = null

/** Hands the files domain's side over; null takes it away (the switch is off, or a test has ended). */
export function setEmailFiles(next: EmailFiles | null): void {
  files = next
}

export const emailFiles = (): EmailFiles | null => files
