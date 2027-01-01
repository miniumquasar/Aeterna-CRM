/**
 * Mailboxes of Microsoft 365 (block 11I, 08 §7.6; OD-150), beside those read
 * by IMAP. Described in docs/05_Schema.md §6.7.14 and §6.7.15.
 *
 * Such a mailbox has the address that is read as its user name, Microsoft's
 * own server as its host, and in `password_enc`, sealed the same way, what
 * Microsoft gave for staying signed in: the app never has the password. How
 * far a folder has been read is a mark the service gave, not a number.
 */
import type { Migration } from '../../migrate'

// Written out here, not imported, so this migration never changes once released.
const SERVICES = ['imap', 'microsoft365'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1504MicrosoftMailboxes: Migration = {
  id: '1504_microsoft_mailboxes',
  up(db) {
    db.exec(`
ALTER TABLE mailboxes ADD COLUMN service TEXT NOT NULL DEFAULT 'imap' CHECK (service IN (${list(SERVICES)}));
-- Who signed in to it at Microsoft: for a shared mailbox, somebody who may open it.
ALTER TABLE mailboxes ADD COLUMN account TEXT CHECK (account IS NULL OR length(trim(account)) > 0);
-- What to ask the service with for what is new; NULL until a folder has been read to its end once, and for every folder read by IMAP.
ALTER TABLE mailbox_folders ADD COLUMN mark TEXT CHECK (mark IS NULL OR length(mark) > 0);`)
  }
}
