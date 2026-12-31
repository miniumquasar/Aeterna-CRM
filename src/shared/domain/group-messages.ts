/**
 * Group reminders: their words and limits (block 11E, 08 §7.5; OD-152,
 * OD-153). The messages domain's; it extends messages.ts.
 *
 * A person picks a group of clients and a message, sees who gets it and who is
 * left out and why, and presses Send once. Each client gets an email of their
 * own, one at a time at a steady pace, and has it in their conversation. The
 * app starts none by itself.
 */

/**
 * Where one stands:
 *
 *   sending  one email after another goes out
 *   paused   it has stopped, and goes on when a person says so (PAUSED_FOR says why)
 *   done     everybody's turn has come
 *   stopped  a person ended it before that
 */
export const GROUP_STATES = ['sending', 'paused', 'done', 'stopped'] as const
export type GroupState = (typeof GROUP_STATES)[number]

/**
 * Why one is paused:
 *
 *   person     somebody paused it
 *   closed     the app was closed, everybody signed out, or another PC took the data over
 *   failing    several in a row couldn't be sent
 *   not_ready  email can't be sent from the app at present
 *   sender     whoever started it can no longer send for the practice
 */
export const PAUSED_FOR = ['person', 'closed', 'failing', 'not_ready', 'sender'] as const
export type PausedFor = (typeof PAUSED_FOR)[number]

/**
 * What became of one client's email. `unsure`: the app was stopped while it
 * was being sent, so it isn't known whether it went, and it isn't sent again.
 */
export const GROUP_ITEM_STATES = ['waiting', 'sending', 'sent', 'failed', 'unsure', 'left_out'] as const
export type GroupItemState = (typeof GROUP_ITEM_STATES)[number]

/** Why a client is left out: by hand, they take none, no address, a blank the record can't fill in, they are no longer a client, or it was stopped before their turn. */
export const LEFT_OUT_FOR = ['by_hand', 'takes_none', 'no_address', 'not_filled', 'not_current', 'stopped'] as const
export type LeftOutFor = (typeof LEFT_OUT_FOR)[number]

/** The time from one email to the next, in seconds: at first, and the least and the most it can be set to. Many mail services stop taking email that comes in a rush. */
export const GROUP_SECONDS = { usual: 20, min: 5, max: 300 } as const
/** The most clients one goes to. */
export const MOST_IN_A_GROUP = 500
/** So many in a row that can't be sent, and the rest wait for a person. */
export const FAILURES_IN_A_ROW = 3
/** Said where one is paused because the app can't send at all: in its list, and in the notification. */
export const GROUP_NOT_READY = 'Email can’t be sent from the app at present, so the rest wait. See Settings → Email.'
