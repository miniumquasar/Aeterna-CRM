/**
 * The main window, locked down:
 *
 *  - contextIsolation, sandbox, no Node in the page, webSecurity on, no
 *    webviews; developer tools only when run from source;
 *  - navigation away from the app's own page and every new window refused;
 *    a link opens in the OS only when it is on the allow-list
 *    (external-links.ts);
 *  - backgroundColor from the saved theme, so there is no white flash.
 *
 * Title bar: the window has no native title bar ('hidden'); the renderer
 * draws its own (components/layout/TitleBar.tsx) and marks it as the drag
 * region. On Windows and Linux the native minimise, maximise and close
 * buttons are kept through Electron's titleBarOverlay, drawn over the top
 * right corner in the theme's colours (applyWindowTheme keeps them in step),
 * so snap layouts and keyboard behaviour stay Windows' own. On macOS the
 * traffic lights stay, inset ('hiddenInset'). The page reads the space the
 * controls take from the CSS env(titlebar-area-*) values.
 *
 * Size: 1360 × 860, at least 1024 × 680, wherever the system puts it. On macOS
 * only, the size, the minimum and the place come from the display under the
 * pointer (displays.ts), each display is logged, and the minimum follows the
 * display the window is on.
 *
 * Full screen: on macOS only, the page is told when the window enters or
 * leaves full screen, and again each time it finishes loading
 * (followFullScreen), because the traffic lights are hidden there.
 *
 * Also on macOS only: a right-click menu with local entries only
 * (context-menu.ts, P9.71), and rubber-band scrolling, pinch zoom, the code
 * cache from a screen's first run and sheets dropped below the title bar
 * (mac-window.ts, P9.71a, P9.71aa), and the page told at each load whether
 * a two-finger swipe goes back and forward, from System Settings → Trackpad
 * (systemMacInput, P9.71l, P9.71la). Windows opens exactly as before.
 *
 * A page that stops responding (a hang, not a crash) is logged and written
 * to the PC's crash reports at once; if it is still stuck ten seconds later
 * the person is asked whether to wait or reload (watchForHang).
 */
import { BrowserWindow, dialog, net, screen, shell } from 'electron'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PRODUCT_NAME } from '@shared/product'
import { emit } from '../events'
import type { WindowColours } from '../preferences/appearance'
import { plainPageHtml } from '../startup/error-window'
import { installContextMenu } from './context-menu'
import { displayLine, followDisplays, windowGeometry } from './displays'
import { isAllowedExternalUrl } from './external-links'
import type { Logger } from './logger'
import { applyMacWindow, macWebPreferences, systemMacInput } from './mac-window'
import { dataPaths } from './paths'

export const TITLE_BAR_HEIGHT = 40

export interface MainWindowOptions {
  preloadPath: string
  /** electron-vite's dev server, or null to load the built page. */
  devServerUrl: string | null
  /** The built page: out/renderer/index.html. */
  rendererFile: string
  colours: WindowColours
  isPackaged: boolean
  log: Logger
  /** Called with the webContents id once the page has gone (its session ends). */
  onPageGone?: (webContentsId: number) => void
  /** Called when the page's process stops unexpectedly (for the PC's crash reports). */
  onPageCrashed?: (reason: string) => void
  /** Called when the page stops responding (for the PC's crash reports). */
  onPageHung?: () => void
}

let mainWindow: BrowserWindow | null = null

/**
 * The built page is served from the app's own privileged scheme (GAP-TRD-12),
 * not from file://. index.ts registers the scheme before the app is ready and
 * answers it with files from out/renderer only (resolveAppFile); while start-up
 * waits on the unlock window, before the main window, that window answers it
 * itself (backup/unlock-window.ts).
 */
export const APP_SCHEME = 'aeterna'
export const APP_HOST = 'app'
/** The main window's page. */
export const APP_PAGE_URL = `${APP_SCHEME}://${APP_HOST}/index.html`

/**
 * The app's own page: the built index.html served from the app scheme, or
 * (run from source) the dev server's origin. file:// is never the app's page
 * (GAP-TRD-12): the main window and the unlock window both load the scheme.
 */
export type AppPage = { kind: 'built' } | { kind: 'origin'; origin: string }

let appPage: AppPage | null = null

export function appPageFor(o: { devServerUrl: string | null }): AppPage {
  return o.devServerUrl ? { kind: 'origin', origin: new URL(o.devServerUrl).origin } : { kind: 'built' }
}

/**
 * True when `url` is the app's own page: exactly aeterna://app/index.html,
 * with any #route or ?query (never a sibling file, nor a longer path that
 * merely starts the same), or any page on the dev server's own origin. A
 * file:// address is always refused.
 */
export function isUrlOfAppPage(url: string, page: AppPage | null): boolean {
  if (!page) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (page.kind === 'origin') return u.origin === page.origin
  u.hash = ''
  u.search = ''
  return u.protocol === `${APP_SCHEME}:` && !u.username && !u.password && !u.port && u.href === APP_PAGE_URL
}

/**
 * The page's Content-Security-Policy, sent as a response header on every
 * app-scheme response (GAP-TRD-11, GAP-TRD-12). It is the same string as the
 * meta tag in src/renderer/index.html, which stays for the dev server (whose
 * relaxations electron.vite.config.ts makes to the tag); tests/main/app.test.ts
 * compares the two so they cannot drift.
 */
export const APP_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'self' blob:"

/** `res` with the page's Content-Security-Policy header added (a fetched response's headers can't be changed in place). */
export function withContentSecurityPolicy(res: Response): Response {
  const headers = new Headers(res.headers)
  headers.set('content-security-policy', APP_CONTENT_SECURITY_POLICY)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

/**
 * Reads one of the page's own files (a file:// URL resolveAppFile allowed)
 * with Electron's net.fetch, which gives it its content type. It reaches no
 * host; it lives here, in a module the egress register already lists
 * (04_TRD.md §10.1), so the scheme's handlers in index.ts and
 * unlock-window.ts make no network call of their own.
 */
export function fetchPageFile(fileUrl: string): Promise<Response> {
  return net.fetch(fileUrl)
}

/**
 * The answer to an app-scheme request: the file resolveAppFile allows,
 * fetched with `fetchFile` (fetchPageFile by default), or 404 when it is
 * refused or can't be read. Every answer, a 404 included, carries the page's
 * Content-Security-Policy header.
 */
export async function answerAppScheme(
  rendererDir: string,
  requestUrl: string,
  fetchFile: (fileUrl: string) => Promise<Response> = fetchPageFile,
  onRefused?: (requestUrl: string) => void
): Promise<Response> {
  const notFound = (): Response => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  const file = resolveAppFile(rendererDir, requestUrl)
  if (!file) {
    onRefused?.(requestUrl)
    return withContentSecurityPolicy(notFound())
  }
  const res = await fetchFile(pathToFileURL(file).href).catch(notFound)
  return withContentSecurityPolicy(res)
}

/** A `.` or `..` path segment, also when written with %2e, before the URL parser folds it away. */
const DOT_SEGMENT = /(^|[/\\])(\.|%2e){1,2}([/\\?#]|$)/i

/**
 * The file an app-scheme request is answered with: a file inside the
 * renderer folder (out/renderer), or null to refuse it. Refused: another
 * scheme or host, a user, password or port, any `.` or `..` segment (written
 * plainly, with %2e, or hidden behind an encoded slash), a backslash or NUL,
 * a folder rather than a file, and anything that would resolve outside the
 * folder. The query and #route are ignored.
 */
export function resolveAppFile(rendererDir: string, requestUrl: string): string | null {
  const rest = requestUrl.startsWith(`${APP_SCHEME}://${APP_HOST}/`) ? requestUrl.slice(`${APP_SCHEME}://${APP_HOST}`.length) : null
  if (rest === null) return null
  const rawPath = rest.split(/[?#]/, 1)[0]
  if (DOT_SEGMENT.test(rawPath) || rawPath.includes('\\')) return null
  let u: URL
  try {
    u = new URL(requestUrl)
  } catch {
    return null
  }
  if (u.protocol !== `${APP_SCHEME}:` || u.hostname !== APP_HOST || u.username || u.password || u.port) return null
  const segments: string[] = []
  for (const raw of u.pathname.split('/').slice(1)) {
    let segment: string
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (!segment || segment === '.' || segment === '..' || /[/\\\0]/.test(segment)) return null
    segments.push(segment)
  }
  if (!segments.length) return null
  const root = resolve(rendererDir)
  const file = resolve(root, ...segments)
  const inside = relative(root, file)
  if (!inside || inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside)) return null
  return file
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

/** True for a URL inside the app's own page (any route, since routes are #hashes). */
export function isAppUrl(url: string): boolean {
  return isUrlOfAppPage(url, appPage)
}

/** The page reloads after a crash; more than this many crashes in a minute and it stops trying. */
const MAX_CRASHES_PER_MINUTE = 3

/** Crash times within the last minute, newest last; true when the page may be reloaded once more. */
export function mayReloadAfterCrash(crashes: number[], now: number): boolean {
  while (crashes.length && now - crashes[0] > 60_000) crashes.shift()
  crashes.push(now)
  return crashes.length <= MAX_CRASHES_PER_MINUTE
}

/** How long a page may stay unresponsive before the person is asked what to do. */
export const HANG_ASK_DELAY_MS = 10_000

export interface HangWatchOptions {
  log: Logger
  /** Called once for each hang, when it starts. */
  onPageHung?: () => void
  /** Asks Wait or Reload; the signal is aborted if the page answers again while the question is open. */
  ask: (signal: AbortSignal) => Promise<'wait' | 'reload'>
  reload: () => void
  delayMs?: number
}

export interface HangWatch {
  /** The window's `unresponsive` event. */
  unresponsive: () => void
  /** The window's `responsive` event. */
  responsive: () => void
  /** Forgets the hang without logging (the page's process has gone, or the window has closed). */
  clear: () => void
}

/**
 * What happens when the page stops responding: it is logged and reported at
 * once; if it is still stuck after the delay the person is asked to wait or
 * reload, and asked again after each further delay they choose to wait.
 * When the page answers again that is logged and any open question is closed.
 */
export function watchForHang(o: HangWatchOptions): HangWatch {
  const delay = o.delayMs ?? HANG_ASK_DELAY_MS
  let hung = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let asking: AbortController | null = null

  const clear = (): void => {
    hung = false
    if (timer) clearTimeout(timer)
    timer = null
    asking?.abort()
    asking = null
  }
  const askLater = (): void => {
    timer = setTimeout(() => {
      timer = null
      const question = new AbortController()
      asking = question
      void o
        .ask(question.signal)
        .catch((err: unknown): 'wait' => {
          o.log.warn('The question about the page that stopped responding couldn’t be shown.', err)
          return 'wait'
        })
        .then((answer) => {
          // Answered by the page itself (or the window went) while the question was open.
          if (asking !== question) return
          asking = null
          if (answer === 'wait') {
            o.log.info(`The page is still not responding; waiting another ${Math.round(delay / 1000)} seconds, as asked.`)
            askLater()
            return
          }
          hung = false
          o.log.warn('The page was still not responding; reloading it, as asked.')
          o.reload()
        })
    }, delay)
  }

  return {
    unresponsive: () => {
      if (hung) return
      hung = true
      o.log.error('The page stopped responding.')
      o.onPageHung?.()
      askLater()
    },
    responsive: () => {
      if (!hung) return
      clear()
      o.log.info('The page is responding again.')
    },
    clear
  }
}

function askWaitOrReload(win: BrowserWindow, signal: AbortSignal): Promise<'wait' | 'reload'> {
  return dialog
    .showMessageBox(win, {
      type: 'warning',
      title: PRODUCT_NAME,
      message: `${PRODUCT_NAME} has stopped responding`,
      detail: 'You can wait for it, or reload the window. Everything already saved is safe; anything typed but not yet saved will be lost if you reload.',
      buttons: ['Wait', 'Reload'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal
    })
    .then((r) => (r.response === 1 ? 'reload' : 'wait'))
}

function overlayFor(colours: WindowColours): Electron.TitleBarOverlayOptions {
  return { color: '#00000000', symbolColor: colours.symbol, height: TITLE_BAR_HEIGHT }
}

export function openExternalIfAllowed(url: string, log: Logger): void {
  if (isAllowedExternalUrl(url)) {
    void shell.openExternal(url).catch((err: unknown) => log.warn(`Couldn’t open ${url} outside the app.`, err))
  } else {
    log.warn(`Refused to open ${url}: it isn’t on the list of places the app may open.`)
  }
}

/** What followFullScreen needs of the window: a BrowserWindow, or a test's stand-in. */
export interface FullScreenWindow {
  isFullScreen(): boolean
  on(event: 'enter-full-screen' | 'leave-full-screen', listener: () => void): unknown
  webContents: { on(event: 'did-finish-load', listener: () => void): unknown }
}

/**
 * Tells the page when a Mac's window enters or leaves full screen, where the traffic lights are hidden and the title
 * bar needs no room for them. The state is sent again each time the page finishes loading, so a page loaded afresh in
 * full screen (after a crash, or a reload when run from source) learns it too. Off a Mac nothing is listened to, so
 * the event is never sent.
 */
export function followFullScreen(
  win: FullScreenWindow,
  platform: string = process.platform,
  send: (on: boolean) => void = (on) => emit('window.fullScreenChanged', { on })
): void {
  if (platform !== 'darwin') return
  win.on('enter-full-screen', () => send(true))
  win.on('leave-full-screen', () => send(false))
  win.webContents.on('did-finish-load', () => send(win.isFullScreen()))
}

export function createMainWindow(o: MainWindowOptions): BrowserWindow {
  appPage = appPageFor(o)
  const mac = process.platform === 'darwin'
  // On a Mac the window is sized for the display under the pointer and opens in the middle of it (displays.ts, OD-132).
  const geometry = mac ? windowGeometry('darwin', screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea) : null

  const win = new BrowserWindow({
    title: PRODUCT_NAME,
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    ...(geometry ?? {}),
    show: false,
    backgroundColor: o.colours.background,
    autoHideMenuBar: true,
    ...(mac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarStyle: 'hidden' as const, titleBarOverlay: overlayFor(o.colours) }),
    webPreferences: {
      preload: o.preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: true,
      devTools: !o.isPackaged,
      ...macWebPreferences(process.platform)
    }
  })
  mainWindow = win
  if (mac) {
    // Which displays this Mac has, one line each, and the window's minimum kept right for the one it is on.
    for (const display of screen.getAllDisplays()) o.log.info(displayLine(display))
    followDisplays(win, screen, o.log)
  }
  followFullScreen(win)
  installContextMenu(win.webContents)
  applyMacWindow(win, process.platform, TITLE_BAR_HEIGHT, o.log, systemMacInput)
  const wc = win.webContents
  const id = wc.id

  wc.setWindowOpenHandler(({ url }) => {
    openExternalIfAllowed(url, o.log)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return
    event.preventDefault()
    openExternalIfAllowed(url, o.log)
  })
  wc.on('will-redirect', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault()
  })
  wc.on('will-attach-webview', (event) => event.preventDefault())
  const crashes: number[] = []
  const hang = watchForHang({
    log: o.log,
    onPageHung: o.onPageHung,
    ask: (signal) => askWaitOrReload(win, signal),
    // A stuck page can't run a reload itself: its process is stopped, and the handler below loads the page again.
    reload: () => {
      if (!wc.isDestroyed()) wc.forcefullyCrashRenderer()
    }
  })
  win.on('unresponsive', hang.unresponsive)
  win.on('responsive', hang.responsive)
  wc.on('render-process-gone', (_event, details) => {
    hang.clear()
    o.onPageCrashed?.(details.reason)
    if (win.isDestroyed()) return
    if (mayReloadAfterCrash(crashes, Date.now())) {
      o.log.error(`The page stopped (${details.reason}); reloading it.`)
      void loadPage(win, o)
      return
    }
    o.log.error(`The page stopped (${details.reason}) again; it has stopped ${crashes.length} times in a minute, so it isn’t reloaded.`)
    let logPath: string | null = null
    try {
      logPath = dataPaths().appLog
    } catch {
      // Start-up always sets the data folder before the window exists.
    }
    const html = plainPageHtml({
      title: `${PRODUCT_NAME} stopped`,
      message: `${PRODUCT_NAME}’s window stopped working several times in a minute, so it hasn’t been reopened. Everything saved before then is safe. Close this window and start ${PRODUCT_NAME} again.`,
      logPath
    })
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => undefined)
  })
  wc.on('destroyed', () => o.onPageGone?.(id))
  win.on('closed', () => {
    hang.clear()
    if (mainWindow === win) mainWindow = null
  })
  win.once('ready-to-show', () => win.show())

  void loadPage(win, o)
  return win
}

function loadPage(win: BrowserWindow, o: MainWindowOptions): Promise<void> {
  return win.loadURL(o.devServerUrl ?? APP_PAGE_URL)
}

/** Recolours the window behind the page and its window controls (after an appearance change). */
export function applyWindowTheme(colours: WindowColours): void {
  const win = getMainWindow()
  if (!win) return
  try {
    win.setBackgroundColor(colours.background)
    if (process.platform !== 'darwin') win.setTitleBarOverlay(overlayFor(colours))
  } catch {
    // Older window managers without overlay support: the page still recolours.
  }
}
