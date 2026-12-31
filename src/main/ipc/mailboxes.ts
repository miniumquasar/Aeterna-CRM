/**
 * The mailboxes' handlers and the check that runs by itself (block 11D,
 * 08 §7). The rules are in src/main/messages/mail/. Owned by the messages
 * domain.
 *
 * Every handler here starts with requireMailboxes(), so while the `mailboxes`
 * switch or the review list's is off they answer `unavailable` and look at
 * nothing, and the job isn't registered. The handlers arrive with the next
 * task (docs/06_Plan.md, block 11D): there are none yet.
 */

export function registerMailboxesHandlers(): void {
  // No channel yet.
}
