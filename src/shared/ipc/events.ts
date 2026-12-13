/**
 * Main → renderer pushes, each with its payload.
 *
 * Domains append their events inside their own marked block, in BOTH places
 * below: the `ApiEvents` interface and the `EVENT_NAMES` table (the compiler
 * checks the two agree). Name events '<area>.<pastTense>' in camelCase.
 */

export interface ApiEvents {
  // ── system (backup domain) ────────────────────────────────────────────────
  /** The database's health or the start-up notices changed; the status banner re-reads. */
  'system.statusChanged': { at: string }
  // ── end system ────────────────────────────────────────────────────────────

  // ── appearance (design domain) ────────────────────────────────────────────
  /** Windows switched between light and dark; Auto follows it. */
  'appearance.osChanged': { dark: boolean }
  /** A Mac's window entered or left full screen, or its page finished loading; sent on a Mac only (the traffic lights are hidden in full screen). */
  'window.fullScreenChanged': { on: boolean }
  /**
   * Sent on a Mac only, each time the main window's page finishes loading: whether System Settings → Trackpad →
   * "Swipe between pages" is on, so a two-finger swipe goes back and forward (P9.71l, P9.71m); and, only while it is
   * on and System Settings → Trackpad → "Natural scrolling" is off, `naturalScrolling: false`, so the page reads a
   * swipe's direction the other way round (P9.71u, P9.71v). Left out, Natural scrolling is on, macOS's default.
   */
  'window.macInput': { swipeNavigates: boolean; naturalScrolling?: false }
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
  /**
   * A menu item asked for a screen: About and help or Settings, or on a Mac one of the main
   * screens from the Go menu (P9.71d) or the Dock icon's menu (P9.71e). The shell opens it, its
   * sign-in and role rules applying as for any other way there.
   */
  'menu.goTo': { route: 'about' | 'settings' | 'home' | 'clients' | 'deadlines' | 'calendar' | 'tasks' | 'activity' }
  /** The menu's Go to… item was chosen: the shell opens the command palette. */
  'menu.openGoTo': { at: string }
  /**
   * Sent on a Mac only: a link the app follows asked for a screen (P9.72e; OD-142, M-109). aeterna-crm://client/<n>
   * asks for that client's file ({ clientId }), aeterna-crm://deadline/<n> for that deadline ({ deadlineId }), and a
   * backup file opened from Finder for Settings → Backups ({ section: 'backups' }). The shell opens it only while
   * someone is signed in and no dialog is open (P9.72p), its role rules applying as for any other way there; the
   * main process reads and writes nothing for it, and the page reads only what that screen reads anyway (P9.72fb).
   */
  'app.openRequested': { route: 'clientFile' | 'deadlines' | 'settings'; params: Record<string, string | number> | null }
  // ── end menu ──────────────────────────────────────────────────────────────

  // ── backup ────────────────────────────────────────────────────────────────
  /** A backup, test, restore or tidy moved on (null when it ended): Settings → Backups shows its progress. */
  'backup.progressed': { activity: 'backup' | 'test' | 'restore' | 'tidy'; stage: string; done: number; total: number } | null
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
}

export type EventName = keyof ApiEvents & string

/** Every event name once; a missing or extra name is a compile error. */
const EVENT_NAMES = {
  // ── system ──
  'system.statusChanged': true,
  // ── end system ──

  // ── appearance ──
  'appearance.osChanged': true,
  'window.fullScreenChanged': true,
  'window.macInput': true,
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
  'app.openRequested': true,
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
} as const satisfies Record<EventName, true>

/** The runtime list the bridge checks `on()` against. */
export const EVENTS: readonly EventName[] = Object.freeze(Object.keys(EVENT_NAMES) as EventName[])

export function isEventName(name: unknown): name is EventName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(EVENT_NAMES, name)
}
