/**
 * Sends an error in the window's page to the main process, which saves it as
 * a 'page' crash report on this PC (system.reportRendererError, P2.4).
 *
 *   reportError('boundary', error, '/clients')
 *   installErrorReporting(window, () => '/home')   // once, in main.tsx
 *
 * Only the error's kind, message, stack and the screen's path are sent: never
 * a record, a form's values or a route's params. Each error is sent once,
 * however many listeners see it (React replays a boundary's error to the
 * window's `error` event in development). Reporting never throws: a report
 * that can't be sent is dropped.
 */
import type { RendererErrorKind, RendererErrorReport } from '@shared/contracts/system'
import { invoke } from './api'

/** The most of a message or stack sent; the main process cuts the whole report to 8 KB. */
const MAX_TEXT = 8192

const sent = new WeakSet<object>()

function text(value: unknown): string {
  try {
    const s = typeof value === 'string' ? value : String(value)
    return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s
  } catch {
    return 'An error that couldn’t be shown as text.'
  }
}

/** The report for `error`, holding only the four fields the channel takes. */
export function errorReport(kind: RendererErrorKind, error: unknown, route?: string): RendererErrorReport {
  const report: RendererErrorReport = { kind, message: 'An unknown error.' }
  try {
    if (error instanceof Error) {
      report.message = text(error.message || error.name)
      if (typeof error.stack === 'string' && error.stack) report.stack = text(error.stack)
    } else if (error !== undefined && error !== null) {
      report.message = text(error)
    }
  } catch {
    // An error whose message or stack throws when read: send the plain message.
  }
  if (typeof route === 'string' && route) report.route = text(route.split(/[?#]/)[0])
  return report
}

/**
 * Sends one report of `error`. An error object already sent is not sent
 * again. Resolves to whether the main process saved it; never rejects.
 */
export async function reportError(kind: RendererErrorKind, error: unknown, route?: string): Promise<boolean> {
  try {
    if (typeof error === 'object' && error !== null) {
      if (sent.has(error)) return false
      sent.add(error)
    }
    const result = await invoke('system.reportRendererError', errorReport(kind, error, route))
    return result.ok && result.data.saved
  } catch {
    return false
  }
}

/**
 * Listens for uncaught errors and unhandled rejections on `target` and
 * reports each one, with the screen's path from `route`. Returns a function
 * that stops listening.
 */
export function installErrorReporting(target: Window, route: () => string | undefined = () => undefined): () => void {
  const where = (): string | undefined => {
    try {
      return route()
    } catch {
      return undefined
    }
  }
  const onError = (event: ErrorEvent): void => {
    void reportError('error', event.error ?? event.message, where())
  }
  const onRejection = (event: PromiseRejectionEvent): void => {
    void reportError('unhandledrejection', event.reason, where())
  }
  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  return () => {
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
  }
}
