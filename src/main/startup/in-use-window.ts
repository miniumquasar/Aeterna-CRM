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
 *
 * takeNetworkFolderLease (P6.3c; 07 §58.2 item 4, §58.4, §62 rows 5 and 9)
 * does the same for a network folder's strict lease (app/lease.ts, P9.43 and
 * P9.44), which the caller passes in. Nothing calls it yet: it waits for the
 * `networkFolders` switch, and a local root keeps takeDataFolderLease. While
 * another PC holds the lock, the window shows that PC, the person and since
 * when, with no heartbeat, and the lock is watched by its counter:
 *
 *   fresh      its counter was seen to move: never taken over
 *   checking   its counter hasn't been seen to move yet, for up to 75 seconds
 *              of this PC's monotonic clock; the address then changes in
 *              place, to stale, or back to fresh when the counter moves
 *   stale      its counter hasn't moved for 75 seconds: Take over is offered
 *
 * A fresh lease from an older build on another PC, with no lock beside it
 * (§62 row 9), is shown as fresh. Try again tries to take the lease again.
 * Take over, after the page's confirmation, sets aside only the lock that was
 * shown, unchanged, and creates it again; one that moved since is shown
 * instead. Quit, or closing the window, ends start-up as today.
 *
 * On a Mac only (P9.67g, OD-132 (7)) the window opens on the display under
 * the pointer, as the main window does, cut to that display's work area where
 * it is smaller (macWindowAt in app/displays.ts). Off a Mac `screen` isn't
 * read and the window is asked for exactly as before.
 */
import { dirname } from 'node:path'
import { inUseHash, mayTakeOver, readInUseChoice, type InUseChoice, type InUseView } from '@shared/in-use'
import { fail, type Result } from '@shared/ipc/result'
import { INVOKE_CHANNEL } from '@shared/ipc/transport'
import { PRODUCT_NAME } from '@shared/product'
import {
  LeaseInUseError,
  LeaseNotTakenError,
  type DataLease,
  type HeldLease,
  type HeldStrictLease,
  type LeaseLock,
  type LeaseReading,
  type LeaseWatch,
  type LeaseWatchReading
} from '../app/lease'
import { macWindowAt } from '../app/displays'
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
  /** For tests: replaces the BrowserWindow. */
  open?: OpenInUsePage
}

/** The window as start-up sees it once it is open: the BrowserWindow, or a fake one in tests. */
export interface InUsePage {
  /** Loads the address that shows `view`. */
  show: (view: InUseView) => void
  /** Removes the window's handlers and closes it. Safe to call twice. */
  close: () => void
}

/** What the window tells start-up. */
export interface InUsePageEvents {
  /** The page moved to a choice's route. */
  choose: (choice: InUseChoice) => void
  /** The window was closed. */
  closed: () => void
  /** The page couldn't be loaded. */
  failed: () => void
}

/** Opens the window showing `first`. */
export type OpenInUsePage = (first: InUseView, on: InUsePageEvents) => Promise<InUsePage>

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

/**
 * The BrowserWindow at #/in-use: the app's own page and bridge, the scheme
 * answered by the window itself when nothing else answers it yet, and every
 * call refused. Choices are read from its own main frame's moves only.
 */
export function electronInUsePage(files: InUseWindowFiles, log: Logger): OpenInUsePage {
  return async (first, on) => {
    const { BrowserWindow, ipcMain, app, protocol } = await import('electron')
    // On a Mac only (P9.67g): the display under the pointer, and no larger than its work area (displays.ts).
    // Off a Mac Electron's `screen` isn't even looked up.
    const placed = process.platform === 'darwin' ? macWindowAt('darwin', { width: 720, height: 600, minWidth: 560, minHeight: 520 }, (await import('electron')).screen) : null
    let closed = false
    // The built page comes from the app scheme; the dev server serves itself.
    const servesScheme = !files.devServerUrl && !protocol.isProtocolHandled(APP_SCHEME)
    if (servesScheme) {
      const rendererDir = dirname(files.rendererFile)
      protocol.handle(APP_SCHEME, (request) =>
        answerAppScheme(rendererDir, request.url, fetchPageFile, (url) => {
          log.warn(`Refused a request for ${url}: it isn’t a file of the app’s own page.`)
        })
      )
    }
    const win = new BrowserWindow({
      title: `${PRODUCT_NAME}: in use on another PC`,
      width: 720,
      height: 600,
      minWidth: 560,
      minHeight: 520,
      ...(placed ?? {}),
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#f4f1ee',
      webPreferences: {
        preload: files.preloadPath,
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
    const page = appPageFor(files)
    const base = files.devServerUrl ?? APP_PAGE_URL

    const close = (): void => {
      if (closed) return
      closed = true
      ipcMain.removeHandler(INVOKE_CHANNEL)
      // Removed now, not when the window goes: the unlock or main window installs its own handler next.
      if (servesScheme) protocol.unhandle(APP_SCHEME)
      if (!win.isDestroyed()) win.destroy()
    }

    const show = (view: InUseView): void => {
      if (closed) return
      win.loadURL(`${base}${inUseHash(view)}`).catch((err: unknown) => {
        // A load overtaken by the page's own next move is not a failure.
        if (closed || aborted(err)) return
        log.error('The in-use window couldn’t open the app’s page.')
        on.failed()
      })
    }

    ipcMain.handle(INVOKE_CHANNEL, (event): Result<never> =>
      event.sender !== wc
        ? fail('forbidden', 'That request didn’t come from AETERNA CRM itself, so it was refused.')
        : fail('unavailable', 'AETERNA CRM is waiting for the data folder, which is in use on another PC.')
    )

    // The page answers by moving to a choice route (src/shared/in-use.ts); only its own main frame counts.
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (closed || !isMainFrame || !isUrlOfAppPage(url, page)) return
      let choice: InUseChoice | null = null
      try {
        choice = readInUseChoice(new URL(url).hash)
      } catch {
        choice = null
      }
      if (choice) on.choose(choice)
    })
    win.on('closed', () => on.closed())
    win.once('ready-to-show', () => win.show())
    show(first)
    return { show, close }
  }
}

/** What a choice comes to: the end of the window, or what the page shows instead. */
type InUseStep<T> = { end: T } | { show: InUseView }

/** How the window ends: with the conversation's own end, Quit (or the window closed), or a failure. */
type InUseEnd<T> = T | { kind: 'quit' } | { kind: 'failed'; error?: unknown }

/** What the window asks of the lease while it is open. */
interface InUseConversation<T> {
  /** Try again, or Take over once the page has asked: what to end with, or what to show instead. A throw ends the window as failed. */
  answer: (choice: Exclude<InUseChoice, 'quit'>, shown: InUseView) => InUseStep<T> | Promise<InUseStep<T>>
  /** Starts sending changes of what the page shows, to be shown in place; returns the way to stop. */
  follow?: (show: (view: InUseView) => void) => () => void
  /** An end that came after the window had already ended (it was closed while a choice was being answered). */
  late?: (end: T) => void
}

/**
 * Opens the window at `first` and answers the page's choices until one ends
 * it. A choice is answered one at a time; changes sent in place while one is
 * being answered are left to the answer's own view.
 */
function converse<T>(open: OpenInUsePage, first: InUseView, log: Logger, conv: InUseConversation<T>): Promise<InUseEnd<T>> {
  return new Promise<InUseEnd<T>>((resolve) => {
    let settled = false
    let busy = false
    let shown: InUseView = first
    let page: InUsePage | null = null
    let unfollow: (() => void) | null = null

    const finish = (end: InUseEnd<T>): void => {
      if (settled) return
      settled = true
      unfollow?.()
      page?.close()
      resolve(end)
    }

    const show = (view: InUseView): void => {
      if (settled) return
      shown = view
      page?.show(view)
    }

    const choose = (choice: InUseChoice): void => {
      if (settled) return
      if (choice === 'quit') {
        log.info('Quit was chosen in the in-use window.')
        finish({ kind: 'quit' })
        return
      }
      if (busy) return
      busy = true
      let step: Promise<InUseStep<T>>
      try {
        step = Promise.resolve(conv.answer(choice, shown))
      } catch (error) {
        step = Promise.reject(error)
      }
      step.then(
        (next) => {
          busy = false
          if ('end' in next) {
            if (settled) conv.late?.(next.end)
            else finish(next.end)
          } else show(next.show)
        },
        (error: unknown) => {
          busy = false
          finish({ kind: 'failed', error })
        }
      )
    }

    open(first, { choose, closed: () => finish({ kind: 'quit' }), failed: () => finish({ kind: 'failed' }) }).then(
      (opened) => {
        page = opened
        if (settled) {
          opened.close()
          return
        }
        unfollow =
          conv.follow?.((view) => {
            if (!busy) show(view)
          }) ?? null
      },
      (error: unknown) => finish({ kind: 'failed', error })
    )
  })
}

/** Opens the window, unless the folder is free by now, and resolves with what the person chose. */
export async function openInUseWindow(ctx: InUseWindowContext): Promise<InUseOutcome> {
  let first: InUseView | null
  try {
    first = inUseView(ctx.read(), ctx.now())
  } catch (error) {
    return { kind: 'failed', error }
  }
  if (!first) return { kind: 'free' }
  return converse<InUseOutcome>(ctx.open ?? electronInUsePage(ctx.window, ctx.log), first, ctx.log, {
    answer: (choice, shown) => {
      let view: InUseView | null
      try {
        view = inUseView(ctx.read(), ctx.now())
      } catch (error) {
        ctx.log.warn('The data folder’s lease couldn’t be read again.', error)
        throw error
      }
      if (!view) {
        ctx.log.info('The data folder is free now; start-up carries on.')
        return { end: { kind: 'free' } }
      }
      if (choice === 'take-over' && mayTakeOver(view) && sameHolder(view, shown)) {
        ctx.log.info(`Taking over the data folder’s lease (${view.state}) was confirmed in the in-use window.`)
        return { end: { kind: 'takeOver', view } }
      }
      // Try again, or a take-over the lease as now read doesn't allow: show it as it is.
      return { show: view }
    }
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

export interface TakeNetworkLeaseOptions {
  /**
   * Takes a network folder's strict lease and moves its counter on (app/lease.ts, P9.43 and P9.44).
   * `stale` is the one lock it may set aside, once `confirmTakeOver` says yes; null takes the folder only when it is free.
   */
  hold: (stale: LeaseLock | null, confirmTakeOver: (lock: LeaseLock) => boolean) => Promise<HeldStrictLease>
  /** Watches the folder's lock by its counter and this PC's monotonic clock (app/lease.ts, P9.44), calling `onChange` with each new reading. */
  watch: (onChange: (reading: LeaseWatchReading) => void) => LeaseWatch
  now: () => Date
  window: InUseWindowFiles
  log: Logger
  /** A line for the start-up log. */
  line?: (message: string) => void
  /** For tests: replaces the BrowserWindow. */
  open?: OpenInUsePage
}

const sameLock = (a: LeaseLock, b: LeaseLock): boolean => a.pcId === b.pcId && a.since === b.since && a.counter === b.counter

/** Another PC's lock as the watch judged it, or null when the reading names none. */
const lockJudged = (reading: LeaseWatchReading): { state: 'fresh' | 'checking' | 'stale'; lock: LeaseLock } | null =>
  reading.lock && (reading.state === 'fresh' || reading.state === 'checking' || reading.state === 'stale') ? { state: reading.state, lock: reading.lock } : null

/**
 * Takes a network folder's strict lease (`hold`, P9.44). While another PC
 * holds it, the in-use window shows that PC's lock as it is watched (`watch`):
 * `checking` while its counter hasn't been seen to move, for up to 75 seconds
 * of this PC's monotonic clock, then `stale`, or `fresh` once it moves; the
 * window's address changes in place. Try again tries the lease again; Take
 * over, for a `stale` lock only, sets aside that lock and no other. Resolves
 * null when the person chose Quit. Nothing calls it yet (the `networkFolders`
 * switch).
 */
export async function takeNetworkFolderLease(o: TakeNetworkLeaseOptions): Promise<HeldStrictLease | null> {
  // Whoever the last refusal named: shown when there is no other PC's lock to judge.
  let holder: DataLease
  try {
    return await o.hold(null, () => false)
  } catch (err) {
    if (!(err instanceof LeaseInUseError)) throw err
    holder = err.lease
  }
  o.line?.('the network folder is in use on another PC: the in-use window is open, watching its lock')

  // The lock behind each view shown, so Take over takes only the lock the person saw.
  const shownLocks = new WeakMap<InUseView, LeaseLock>()
  const viewOf = (reading: LeaseWatchReading): InUseView => {
    const checked = o.now().toISOString()
    const judged = lockJudged(reading)
    if (judged) {
      const { state, lock } = judged
      // No heartbeat: the lock's silence is judged by its counter, never by its clock.
      const view: InUseView = { state, pc: lock.pc, user: lock.user || null, since: lock.since, heartbeat: null, checked }
      shownLocks.set(view, lock)
      return view
    }
    // No other PC's lock to judge: an older build's fresh lease with no lock beside it (§62 row 9), a lock being
    // written or a damaged one (which the strict lease never takes over), or one let go just now. All are in use.
    return { state: 'fresh', pc: holder.pc, user: holder.user || null, since: holder.since, heartbeat: null, checked }
  }

  let listener: ((reading: LeaseWatchReading) => void) | null = null
  const watch = o.watch((reading) => listener?.(reading))
  try {
    const end = await converse<{ kind: 'held'; held: HeldStrictLease }>(o.open ?? electronInUsePage(o.window, o.log), viewOf(watch.current()), o.log, {
      answer: async (choice, shown) => {
        const agreed = choice === 'take-over' && mayTakeOver(shown) ? (shownLocks.get(shown) ?? null) : null
        if (agreed) {
          o.log.info(`Taking over the network folder’s lock from ${agreed.pc}, silent for 75 seconds, was confirmed in the in-use window.`)
          o.line?.('taking over the network folder’s lock, as confirmed in the in-use window')
        }
        try {
          const held = await o.hold(agreed, (lock) => agreed !== null && sameLock(lock, agreed))
          return { end: { kind: 'held', held } }
        } catch (err) {
          if (!(err instanceof LeaseInUseError) && !(err instanceof LeaseNotTakenError)) throw err
          if (err instanceof LeaseInUseError) holder = err.lease
          // Still held, or the lock moved since it was shown: show it as it is now.
          return { show: viewOf(watch.read()) }
        }
      },
      follow: (show) => {
        listener = (reading) => {
          const judged = lockJudged(reading)
          // A lock let go, or one that can't be read, waits for Try again; the page keeps what it shows.
          if (!judged) return
          if (judged.state === 'stale') o.log.info(`${judged.lock.pc}’s lock on the network folder hasn’t moved for 75 seconds: Take over is offered.`)
          show(viewOf(reading))
        }
        return () => {
          listener = null
        }
      },
      // The window was closed while the lease was being taken: it is let go again.
      late: (taken) => taken.held.release()
    })
    if (end.kind === 'failed') throw end.error ?? new LeaseInUseError(holder)
    if (end.kind === 'quit') return null
    return end.held
  } finally {
    watch.stop()
  }
}
