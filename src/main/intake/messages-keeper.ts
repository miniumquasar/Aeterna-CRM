/**
 * What the intake domain asks of the messages domain (block 11C). Owned by
 * the intake domain.
 *
 * An enquiry's messages and their encrypted files are the messages domain's,
 * which is above this one and may use it, never the other way. So it
 * registers here what it does with them when the period they are held for is
 * changed, when an enquiry is erased and when one is made a client, as the
 * backup domain is told where the client folders are (src/main/ipc/files.ts).
 * With nobody registered, there are no messages.
 */
import type { CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'

export interface MessagesKeeper {
  /** How many held messages a period of so many days would bring due by a day. */
  dueBy(db: Db, today: CivilDate, days: number): number
  /** Moves the day of every held message to that period. */
  moveTo(db: Db, days: number): void
  /**
   * Lets go of a lost enquiry's messages, inside the change that erases the
   * enquiry. What it gives back removes their files from the disk, and is
   * called once that change is made.
   */
  erased(db: Db, enquiryId: number, now: Date): () => void
  /**
   * Makes ready what was kept encrypted with an enquiry, for the client it is
   * about to be, who will have this code. Called before the conversion's
   * change, and changes no record by itself.
   */
  converting(db: Db, actor: Actor, enquiryId: number, clientCode: string): Promise<KeptForClient>
}

/** What was kept with an enquiry, ready for its client. One of done() and discard() is always called. */
export interface KeptForClient {
  /** Gives the client the files and the messages, inside the conversion's change. Gives how many files. */
  give(clientId: number, now: Date): number
  /** Once that change is made: removes what is needed no longer. */
  done(): void
  /** For a conversion that was refused or undone: leaves everything as it was. */
  discard(): void
  /** What the person is told: a file that couldn't be read, and so is not among the client's. */
  notes: readonly string[]
}

let keeper: MessagesKeeper | null = null

export function setMessagesKeeper(next: MessagesKeeper | null): void {
  keeper = next
}

/** The messages domain's part, or null while it has registered none. */
export const messagesKeeper = (): MessagesKeeper | null => keeper
