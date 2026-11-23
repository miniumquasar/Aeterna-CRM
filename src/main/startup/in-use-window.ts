/**
 * Start-up step 2's lease and the "In use on another PC" window (07 §15.3
 * item 1, §15.5; 02_AppFlow.md §3.1).
 *
 * takeDataFolderLease takes the data folder's lease at once when the folder
 * is free or the lease is this PC's own (app/lease.ts). While another PC
 * holds it, the window opens instead: the app's own page at #/in-use (App.tsx
 * shows InUse.tsx), loaded from the app scheme with the app's own bridge, as
 * the unlock window is (backup/unlock-window.ts). It shows the PC, the person
 * and since when, and offers
 *
 *   Try again   the lease is read again: free → the window closes and start-up
 *               carries on; still held → the page shows it as now read
 *   Take over   only for a lease that isn't fresh (stale, or a file that isn't
 *               a lease), after the page's confirmation. The lease is read
 *               again first: one found fresh, or held by another PC than the
 *               one shown, is shown instead, so a fresh lease is never taken
 *   Quit        (or closing the window) ends start-up without the error window
 *
 * No channel is declared for the window (07 §15.6 names only the data.*
 * channels): what the page shows, and what the person chose, travel in its
 * address (src/shared/in-use.ts), which this window watches. The page's
 * calls are refused as `unavailable`, only from this window, as the unlock
 * window refuses calls other than its own. Start-up reaches here before the
 * main window's scheme handler is installed, so the window answers the
 * scheme itself (answerAppScheme, with the CSP header) and removes that
 * handler and its invoke handler when it closes.
 */
import { dirname } from 'node:path'
import { inUseHash, mayTakeOver, readInUseChoice, type InUseChoice, type InUseView } from '@shared/in-use'
import { fail, type Result } from '@shared/ipc/result'
import { INVOKE_CHANNEL } from '@shared/ipc/transport'
import { PRODUCT_NAME } from '@shared/product'
import { LeaseInUseError, LeaseNotTakenError, type HeldLease, type LeaseReading } from '../app/lease'
import type { Logger } from '../app/logger'
import { installedCopy } from '../app/runtime'
import { answerAppScheme, APP_PAGE_URL, APP_SCHEME, appPageFor, fetchPageFile, isUrlOfAppPage } from '../app/window'

/** The app's own page and bridge, as the main and unlock windows load them. */
export interface InUseWindowFiles {
  preloadPath: string
  rendererFile: string
  devServerUrl: string | null
}

/**
 *   free      the folder can be opened (no lease, or this PC's own): start-up carries on
 *   takeOver  the person confirmed taking over the lease shown in `view`
 *   quit      Quit, or the window closed
 *   failed    the lease couldn't be read again, or the page couldn't open: start-up stops with its plain explanation
 */
export type InUseOutcome = { kind: 'free' } | { kind: 'takeOver'; view: InUseView } | { kind: 'quit' } | { kind: 'failed'; error?: unknown }

export interface InUseWindowContext {
  /** The lease as it is now. */
  read: () => LeaseReading
  now: () => Date
  window: InUseWindowFiles
  log: Logger
}

/** What the page shows for `reading`, read at `checked`; null when the folder is free for this PC. */
export function inUseView(reading: LeaseReading, checked: Date): InUseView | null {
  if (reading.state === 'none' || reading.state === 'own') return null
  const lease = reading.lease
  return {
    state: reading.state,
    pc: lease?.pc ?? null,
    user: lease?.user || null,
    since: lease?.since ?? null,
    heartbeat: lease?.heartbeat ?? null,
    checked: checked.toISOString()
  }
}

/** The same lease as one shown earlier: the same PC, opened at the same time (two unreadable files count as the same). */
export function sameHolder(a: InUseView, b: InUseView): boolean {
  if (a.state === 'unreadable' || b.state === 'unreadable') return a.state === b.state
  return a.pc === b.pc && a.since === b.since
}

const aborted = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ERR_ABORTED'

/** Opens the window, unless the folder is free by now, and resolves with what the person chose. */
export async function openInUseWindow(ctx: InUseWindowContext): Promise<InUseOutcome> {
  let read: InUseView | null
  try {
    read = inUseView(ctx.read(), ctx.now())
  } catch (error) {
    return { kind: 'failed', error }
  }
  if (!read) return { kind: 'free' }
  const first: InUseView = read
  const { BrowserWindow, ipcMain, app, protocol } = await import('electron')
  return new Promise<InUseOutcome>((resolve) => {
    let settled = false
    let shown: InUseView = first
    // The built page comes from the app scheme; the dev server serves itself.
    const servesScheme = !ctx.window.devServerUrl && !protocol.isProtocolHandled(APP_SCHEME)
    if (servesScheme) {
      const rendererDir = dirname(ctx.window.rendererFile)
      protocol.handle(APP_SCHEME, (request) =>
        answerAppScheme(rendererDir, request.url, fetchPageFile, (url) => {
          ctx.log.warn(`Refused a request for ${url}: it isn’t a file of the app’s own page.`)
        })
      )
    }
    const win = new BrowserWindow({
      title: `${PRODUCT_NAME}: in use on another PC`,
      width: 720,
      height: 600,
      minWidth: 560,
      minHeight: 520,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#f4f1ee',
      webPreferences: {
        preload: ctx.window.preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        spellcheck: false,
        // Not in an installed copy, even one whose program file was renamed (04_TRD.md §9.13).
        devTools: !installedCopy(app)
      }
    })
    const wc = win.webContents
    const page = appPageFor(ctx.window)
    const base = ctx.window.devServerUrl ?? APP_PAGE_URL

    const finish = (outcome: InUseOutcome): void => {
      if (settled) return
      settled = true
      ipcMain.removeHandler(INVOKE_CHANNEL)
      // Removed now, not when the window goes: the unlock or main window installs its own handler next.
      if (servesScheme) protocol.unhandle(APP_SCHEME)
      resolve(outcome)
      if (!win.isDestroyed()) win.destroy()
    }

    const show = (view: InUseView): void => {
      shown = view
      win.loadURL(`${base}${inUseHash(view)}`).catch((err: unknown) => {
        // A load overtaken by the page's own next move is not a failure.
        if (settled || aborted(err)) return
        ctx.log.error('The in-use window couldn’t open the app’s page.')
        finish({ kind: 'failed' })
      })
    }

    const answer = (choice: InUseChoice): void => {
      if (choice === 'quit') {
        ctx.log.info('Quit was chosen in the in-use window.')
        finish({ kind: 'quit' })
        return
      }
      let view: InUseView | null
      try {
        view = inUseView(ctx.read(), ctx.now())
      } catch (error) {
        ctx.log.warn('The data folder’s lease couldn’t be read again.', error)
        finish({ kind: 'failed', error })
        return
      }
      if (!view) {
        ctx.log.info('The data folder is free now; start-up carries on.')
        finish({ kind: 'free' })
        return
      }
      if (choice === 'take-over' && mayTakeOver(view) && sameHolder(view, shown)) {
        ctx.log.info(`Taking over the data folder’s lease (${view.state}) was confirmed in the in-use window.`)
        finish({ kind: 'takeOver', view })
        return
      }
      // Try again, or a take-over the lease as now read doesn't allow: show it as it is.
      show(view)
    }

    ipcMain.handle(INVOKE_CHANNEL, (event): Result<never> =>
      event.sender !== wc
        ? fail('forbidden', 'That request didn’t come from AETERNA CRM itself, so it was refused.')
        : fail('unavailable', 'AETERNA CRM is waiting for the data folder, which is in use on another PC.')
    )

    // The page answers by moving to a choice route (src/shared/in-use.ts); only its own main frame counts.
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (settled || !isMainFrame || !isUrlOfAppPage(url, page)) return
      let choice: InUseChoice | null = null
      try {
        choice = readInUseChoice(new URL(url).hash)
      } catch {
        choice = null
      }
      if (choice) answer(choice)
    })
    win.on('closed', () => finish({ kind: 'quit' }))
    win.once('ready-to-show', () => win.show())
    show(first)
  })
}

export interface TakeLeaseOptions {
  /** The lease as it is now (readLease on the data folder, for this PC). */
  read: () => LeaseReading
  /** Takes the lease and keeps it fresh (holdLease), asking `confirmTakeOver` before a lease that isn't fresh is replaced. */
  hold: (confirmTakeOver: (reading: LeaseReading) => boolean) => Promise<HeldLease>
  now: () => Date
  window: InUseWindowFiles
  log: Logger
  /** A line for the start-up log. */
  line?: (message: string) => void
  /** For tests: replaces the window. */
  ask?: (ctx: InUseWindowContext) => Promise<InUseOutcome>
}

/**
 * Takes the data folder's lease (`hold`). While another PC holds it, the
 * in-use window asks, and the lease is tried again after Try again or Take
 * over; resolves null when the person chose Quit. A lease is taken over only
 * when it is the one the person agreed to in the window and still isn't fresh.
 */
export async function takeDataFolderLease(o: TakeLeaseOptions): Promise<HeldLease | null> {
  const ask = o.ask ?? openInUseWindow
  let agreed: InUseView | null = null
  for (;;) {
    try {
      return await o.hold((reading) => {
        const view = inUseView(reading, o.now())
        return agreed !== null && view !== null && mayTakeOver(view) && sameHolder(view, agreed)
      })
    } catch (err) {
      if (!(err instanceof LeaseInUseError) && !(err instanceof LeaseNotTakenError)) throw err
      o.line?.(err instanceof LeaseInUseError ? 'the data folder is in use on another PC: the in-use window is open' : 'the data folder’s lease isn’t fresh: the in-use window asks before it is taken over')
      const outcome = await ask({ read: o.read, now: o.now, window: o.window, log: o.log })
      if (outcome.kind === 'failed') throw outcome.error ?? err
      if (outcome.kind === 'quit') return null
      agreed = outcome.kind === 'takeOver' ? outcome.view : null
      if (agreed) o.line?.('taking over the data folder’s lease, as confirmed in the in-use window')
    }
  }
}
