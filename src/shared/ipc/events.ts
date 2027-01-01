/**
 * Main → renderer pushes, each with its payload.
 *
 * Domains append their events inside their own marked block, in BOTH places
 * below: the `ApiEvents` interface and the `EVENT_NAMES` table (the compiler
 * checks the two agree). Name events '<area>.<pastTense>' in camelCase.
 */
import type { BackupActivity } from '../contracts/backup'

export interface ApiEvents {
  // ── system (backup domain) ────────────────────────────────────────────────
  /** The database's health or the start-up notices changed; the status banner re-reads. */
  'system.statusChanged': { at: string }
  // ── end system ────────────────────────────────────────────────────────────

  // ── appearance (design domain) ────────────────────────────────────────────
  /** Windows switched between light and dark; Auto follows it. */
  'appearance.osChanged': { dark: boolean }
  // ── end appearance ────────────────────────────────────────────────────────

  // ── auth ──────────────────────────────────────────────────────────────────
  /** This window's session ended (signed out elsewhere, idle, access removed, locked after wrong passwords). */
  'session.ended': { reason: 'signed_out' | 'idle' | 'access_removed' | 'expired' | 'locked' }
  // ── end auth ──────────────────────────────────────────────────────────────

  // ── licence ───────────────────────────────────────────────────────────────
  /** The licence state changed (key entered, expired, grace began); screens re-read it. */
  'licence.changed': { readOnly: boolean }
  /** The person clicked a licence reminder on the desktop: the app opens the Licence screen. */
  'licence.reminderOpened': { at: string }
  // ── end licence ───────────────────────────────────────────────────────────

  // ── menu (release domain) ─────────────────────────────────────────────────
  /** A menu item asked for a screen (About and help, Settings): the shell opens it. */
  'menu.goTo': { route: 'about' | 'settings' }
  /** The menu's Go to… item was chosen: the shell opens the command palette. */
  'menu.openGoTo': { at: string }
  // ── end menu ──────────────────────────────────────────────────────────────

  // ── backup ────────────────────────────────────────────────────────────────
  /** A backup, a test, a restore, a putting back or a tidy moved on (null when it ended): Settings → Backups shows its progress. */
  'backup.progressed': BackupActivity | null
  /** Backups were made, tested, deleted or restored, or the settings changed: screens re-read them. */
  'backup.changed': { at: string }
  /** The recovery sheet was saved or printed, or the key changed: the prompt re-reads. */
  'recovery.changed': { at: string }
  // ── end backup ────────────────────────────────────────────────────────────

  // ── clients ───────────────────────────────────────────────────────────────
  // ── end clients ───────────────────────────────────────────────────────────

  // ── compliance ────────────────────────────────────────────────────────────
  // ── end compliance ────────────────────────────────────────────────────────

  // ── work ──────────────────────────────────────────────────────────────────
  // ── end work ──────────────────────────────────────────────────────────────

  // ── aml ───────────────────────────────────────────────────────────────────
  // ── end aml ───────────────────────────────────────────────────────────────

  // ── comms ─────────────────────────────────────────────────────────────────
  // ── end comms ─────────────────────────────────────────────────────────────

  // ── references ────────────────────────────────────────────────────────────
  /** The vault was set up, unlocked, locked, its passphrase changed or its switch moved: screens re-read it. */
  'vault.changed': { unlocked: boolean }
  // ── end references ────────────────────────────────────────────────────────

  // ── import ────────────────────────────────────────────────────────────────
  // ── end import ────────────────────────────────────────────────────────────

  // ── insights ──────────────────────────────────────────────────────────────
  /** The signed-in person's notifications changed; the bell re-reads its count. */
  'notifications.changed': { unread: number }
  /** Notifications were raised for the signed-in person just now: a toast for each (the newest few). */
  'notifications.raised': { items: Array<{ id: number; kind: string; severity: 'info' | 'success' | 'warning' | 'danger'; title: string; body: string | null; route: string | null; routeParams: Record<string, string | number> | null }>; open: number; unread: number; urgent: number }
  /** The person clicked a desktop notification: the app opens Activity → Notifications. */
  'notifications.openRequested': { at: string }
  // ── end insights ──────────────────────────────────────────────────────────

  // ── analytics ─────────────────────────────────────────────────────────────
  // ── end analytics ─────────────────────────────────────────────────────────

  // ── integrations ──────────────────────────────────────────────────────────
  /** A model download started from the app moved on (done: it finished, failed or was cancelled). */
  'assistant.pullProgressed': { model: string; status: string; completed: number | null; total: number | null; done: boolean; error: string | null }
  /** The Companies House check moved on (null when it finished): Settings and the client file show its progress. */
  'companiesHouse.checkProgressed': { done: number; total: number } | null
  /** New Companies House changes were recorded, or the watch's status changed (a stream connected, a key saved): screens re-read. */
  'companiesHouse.changed': { at: string; changes: number }
  /** An HMRC connection was made, refreshed, marked as needing reconnecting or disconnected, or the HMRC settings changed: Settings → HMRC re-reads (07 §26.1, §30.1). */
  'hmrcConnection.changed': { at: string; environment: 'sandbox' | 'production' }
  /** The HMRC sync moved on, as "Synced {done} of {total} clients" (null when the run ended): Settings → HMRC shows its progress (07 §29.8). */
  'hmrcSync.progressed': { done: number; total: number } | null
  /** HMRC data was recorded (obligations, liabilities, relationships) for this many clients: screens showing HMRC values re-read (07 §26.1). */
  'hmrcData.changed': { at: string; clients: number }
  // ── end integrations ──────────────────────────────────────────────────────

  // ── files ─────────────────────────────────────────────────────────────────
  /**
   * A scan or an action changed the records of files in these clients' folders (null: more than 50 clients): a screen showing a client's files
   * re-reads (08 §5.2). `enquiries` is there when files in enquiries' folders changed (block 11C): an enquiry's screen re-reads.
   */
  'files.changed': { clientIds: number[] | null; enquiries?: boolean; at: string }
  // ── end files ─────────────────────────────────────────────────────────────

  // ── intake ────────────────────────────────────────────────────────────────
  /** An enquiry was added, changed, moved on, logged on, converted or erased (null: many at once): the list and the enquiry's own screen re-read. It names nobody. */
  'enquiries.changed': { enquiryId: number | null; at: string }
  /** A client's onboarding checklist started, changed or ended (null: many at once): the lists and the client's own re-read. It names nobody. */
  'clientOnboarding.changed': { clientId: number | null; at: string }
  /** A proposal or a letter was written, changed, made or answered, for this client or this enquiry: the lists and the letter's own screen re-read. It names nobody. */
  'letters.changed': { clientId: number | null; enquiryId: number | null; at: string }
  // ── end intake ────────────────────────────────────────────────────────────

  // ── messages ──────────────────────────────────────────────────────────────
  /** A message was held, attached, dismissed or deleted, or a sender remembered or blocked: the review list re-reads. It names nobody. */
  'messages.changed': { at: string }
  /** A mailbox was set up, changed or removed, or a check of them began or ended: what is shown of them is read again. */
  'mailboxes.changed': { at: string }
  /** A group reminder was started, paused, went on or ended, or one of its emails went: what is shown of them is read again. */
  'groupMessages.changed': { at: string }
  // ── end messages ──────────────────────────────────────────────────────────
}

export type EventName = keyof ApiEvents & string

/** Every event name once; a missing or extra name is a compile error. */
const EVENT_NAMES = {
  // ── system ──
  'system.statusChanged': true,
  // ── end system ──

  // ── appearance ──
  'appearance.osChanged': true,
  // ── end appearance ──

  // ── auth ──
  'session.ended': true,
  // ── end auth ──

  // ── licence ──
  'licence.changed': true,
  'licence.reminderOpened': true,
  // ── end licence ──

  // ── menu ──
  'menu.goTo': true,
  'menu.openGoTo': true,
  // ── end menu ──

  // ── backup ──
  'backup.progressed': true,
  'backup.changed': true,
  'recovery.changed': true,
  // ── end backup ──

  // ── clients ──
  // ── end clients ──

  // ── compliance ──
  // ── end compliance ──

  // ── work ──
  // ── end work ──

  // ── aml ──
  // ── end aml ──

  // ── comms ──
  // ── end comms ──

  // ── references ──
  'vault.changed': true,
  // ── end references ──

  // ── import ──
  // ── end import ──

  // ── insights ──
  'notifications.changed': true,
  'notifications.raised': true,
  'notifications.openRequested': true,
  // ── end insights ──

  // ── analytics ──
  // ── end analytics ──

  // ── integrations ──
  'assistant.pullProgressed': true,
  'companiesHouse.checkProgressed': true,
  'companiesHouse.changed': true,
  'hmrcConnection.changed': true,
  'hmrcSync.progressed': true,
  'hmrcData.changed': true,
  // ── end integrations ──

  // ── files ──
  'files.changed': true,
  // ── end files ──

  // ── intake ──
  'enquiries.changed': true,
  'clientOnboarding.changed': true,
  'letters.changed': true,
  // ── end intake ──

  // ── messages ──
  'messages.changed': true,
  'mailboxes.changed': true,
  'groupMessages.changed': true,
  // ── end messages ──
} as const satisfies Record<EventName, true>

/** The runtime list the bridge checks `on()` against. */
export const EVENTS: readonly EventName[] = Object.freeze(Object.keys(EVENT_NAMES) as EventName[])

export function isEventName(name: unknown): name is EventName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(EVENT_NAMES, name)
}
