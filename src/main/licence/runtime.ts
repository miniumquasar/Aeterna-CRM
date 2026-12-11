/**
 * The running licence service, and the two Electron services it uses
 * (desktop notifications and the clipboard), set once at start-up step 5.
 * Kept apart from Electron so handlers, jobs and tests can import it under
 * plain Node: tests install their own service with setLicenceService().
 */
import type { NotificationSeverity } from '@shared/contracts/insights'
import type { LicenceService } from './service'

let current: LicenceService | null = null

export function setLicenceService(service: LicenceService | null): void {
  current = service
}

/** The service, or null before start-up step 5 (and in tests that don't install one). */
export function licenceService(): LicenceService | null {
  return current
}

export interface DesktopNotice {
  title: string
  body: string
  /** Called when the person clicks the notification. */
  onClick?: () => void
  /**
   * How urgent it is, as the bell shows it: on a Mac only a 'danger' notice
   * makes a sound (app/mac-notify.ts, M-133; P9.76n, pass 361). None is quiet.
   */
  severity?: NotificationSeverity
}

/** Shows a desktop notification; false when the system can't show one. */
export type DesktopNotifier = (notice: DesktopNotice) => boolean

let notifier: DesktopNotifier | null = null

export function setDesktopNotifier(next: DesktopNotifier | null): void {
  notifier = next
}

export function desktopNotifier(): DesktopNotifier | null {
  return notifier
}

/** Reads the clipboard's text (the Paste key button). */
export type ClipboardReader = () => string

let clipboard: ClipboardReader | null = null

export function setClipboardReader(next: ClipboardReader | null): void {
  clipboard = next
}

export function clipboardReader(): ClipboardReader | null {
  return clipboard
}

/** Brings the main window forward (after a click on a licence notification). */
let focusApp: (() => void) | null = null

export function setAppFocuser(next: (() => void) | null): void {
  focusApp = next
}

export function appFocuser(): (() => void) | null {
  return focusApp
}
