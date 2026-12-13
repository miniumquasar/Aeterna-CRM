/**
 * Links that open a client or a deadline on a Mac (P9.72e; OD-142, the
 * catalogue's M-109, with M-129 folded in).
 *
 * The Mac app registers its own link name, aeterna-crm (electron-builder.yml's
 * mac.protocols, P9.72b), apart from the page's aeterna://app/. A link such as
 * aeterna-crm://client/12 written in Notes or Calendar opens the app, and
 * after sign-in the client whose number is 12; aeterna-crm://deadline/34
 * opens that deadline.
 *
 * parseAppLink is the only door: it takes exactly the two shapes,
 * 'aeterna-crm://client/<n>' and 'aeterna-crm://deadline/<n>', where <n> is
 * a record number of one to nine digits that doesn't start with 0. Anything
 * else (a query, a fragment, a user, a password, a port, another path, another
 * scheme, a trailing slash, a space or a longer number) is null, and the
 * refusal is logged by the link's length alone, so nothing a stranger wrote
 * reaches the log.
 *
 * What a link can do (the security review is in P9.72e's note in
 * docs/06_Plan.md): it carries a record number and nothing else; the main
 * process reads no data and writes none for it, and the page reads only what
 * the screen would read anyway: for a deadline link, that deadline through
 * the client-scoped deadlines.get (P9.72fb). It only asks the shell to open a
 * screen, and the shell drops the request while nobody is signed in (P9.72fa)
 * or while a dialog is open (P9.72p), so the screen's own access rules decide
 * what the person sees, as for any other way there.
 *
 * followAppLinks (P9.72f) is the main process's half: on a Mac only, it
 * listens for macOS handing the app a link ('open-url', registered inside
 * 'will-finish-launching' so a link that starts the app is not missed),
 * passes each through parseAppLink, brings the window to the front and
 * emits 'app.openRequested'. Until index.ts says the main window's page is
 * ready, the newest link is held and older ones dropped. The page's half,
 * the shell answering the event, is useAppShell's (P9.72fa).
 *
 * A backup file opened from Finder or the Dock (P9.72g; M-112): beside
 * 'open-url', followAppLinks listens for 'open-file'. A path ending in
 * '.aeterna' is held here in the main process for ten minutes
 * (openedBackup()), and the shell is asked for Settings → Backups through
 * the same event, held the same way until the window is ready. The page
 * never sees the path: backup/platform.ts's chooseBackupFile takes it
 * (takeOpenedBackup()) instead of showing the dialog while it is fresh, and
 * forgets it. The restore itself is unchanged: it still needs a partner
 * signed in, the backup's password and the restart. Any other file is
 * refused and logged by its length alone.
 *
 * This file imports no Electron (index.ts hands it Electron's app), so it
 * runs the same anywhere; off a Mac followAppLinks adds no listener at all,
 * and nothing in it registers the link name on Windows.
 */
import type { ApiEvents } from '@shared/ipc/events'
import { log, type Logger } from './logger'

/** The link name the Mac app registers (electron-builder.yml, mac.protocols). */
export const APP_LINK_SCHEME = 'aeterna-crm'

/** A link the app follows: which kind of record and its number. */
export type AppLink = { kind: 'client'; id: number } | { kind: 'deadline'; id: number }

/** The whole link, nothing before or after it: a kind, then a record number of 1 to 9 digits, not starting with 0. */
const LINK = /^aeterna-crm:\/\/(client|deadline)\/([1-9][0-9]{0,8})$/

/** Longer than any link the app follows ('aeterna-crm://deadline/' and nine digits is 32 characters). */
const LONGEST = 32

/**
 * The client or deadline a link names, or null when it isn't exactly one of the two shapes the app follows.
 * A refused link is logged by its length only.
 */
export function parseAppLink(url: unknown, logger: Logger = log()): AppLink | null {
  const m = typeof url === 'string' && url.length <= LONGEST ? LINK.exec(url) : null
  if (!m) {
    logger.warn(`An app link was refused: it is not aeterna-crm://client/<number> or aeterna-crm://deadline/<number> (${typeof url === 'string' ? `${url.length} characters` : typeof url})`)
    return null
  }
  return { kind: m[1] === 'client' ? 'client' : 'deadline', id: Number(m[2]) }
}

/** What 'app.openRequested' carries for a link: the client's file or the deadline, by its number. */
export function openRequestFor(link: AppLink): ApiEvents['app.openRequested'] {
  return link.kind === 'client' ? { route: 'clientFile', params: { clientId: link.id } } : { route: 'deadlines', params: { deadlineId: link.id } }
}

/** The part of Electron's app this needs. */
export interface LinkApp {
  on(event: 'will-finish-launching', listener: () => void): unknown
  on(event: 'open-url', listener: (event: { preventDefault(): void }, url: string) => void): unknown
  on(event: 'open-file', listener: (event: { preventDefault(): void }, path: string) => void): unknown
}

/** How long a backup file opened from Finder is held for the restore to take (P9.72g). */
export const OPENED_BACKUP_MS = 10 * 60_000

/** What 'app.openRequested' carries for a backup file opened from Finder: Settings → Backups. */
export const BACKUPS_REQUEST: ApiEvents['app.openRequested'] = { route: 'settings', params: { section: 'backups' } }

/** The backup file opened from Finder, its name and when; held here in the main process, never sent to the page. */
let opened: { path: string; name: string; at: number } | null = null

/** The last part of a path, by either separator. */
function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** Holds a backup file opened from Finder, replacing any held before (P9.72g). */
export function holdOpenedBackup(path: string, now: number = Date.now()): void {
  opened = { path, name: baseName(path), at: now }
}

/** The backup file opened from Finder while it is fresh (ten minutes), or null; off a Mac always null. */
export function openedBackup(now: number = Date.now(), platform: string = process.platform): { path: string; name: string } | null {
  if (platform !== 'darwin' || !opened) return null
  if (now - opened.at >= OPENED_BACKUP_MS || now < opened.at) {
    opened = null
    return null
  }
  return { path: opened.path, name: opened.name }
}

/** The fresh backup file opened from Finder, forgotten as it is taken; null when there is none, and always off a Mac. */
export function takeOpenedBackup(now: number = Date.now(), platform: string = process.platform): { path: string; name: string } | null {
  const held = openedBackup(now, platform)
  opened = null
  return held
}

/** What followAppLinks does with a link it follows. */
export interface LinkDeps {
  emit: (event: 'app.openRequested', payload: ApiEvents['app.openRequested']) => void
  /** Brings the main window to the front (front.ts's bringToFront). */
  showWindow: () => void
  log?: Logger
  /** The time, for how long a backup file opened from Finder is held (tests). */
  now?: () => number
}

/** What followAppLinks hands back: index.ts calls windowReady once the main window's page has loaded. */
export interface AppLinks {
  windowReady(): void
}

/**
 * On a Mac, follows the links macOS hands the app (P9.72f): each is parsed; a link the app follows brings the
 * window to the front and emits 'app.openRequested'; before windowReady() only the newest is held, then sent once.
 * A backup file opened from Finder is held (holdOpenedBackup) and asks for Settings → Backups the same way (P9.72g).
 * Off a Mac it adds no listener, holds nothing and never emits.
 */
export function followAppLinks(app: LinkApp, deps: LinkDeps, platform: string = process.platform): AppLinks {
  let ready = false
  let held: ApiEvents['app.openRequested'] | null = null
  const send = (request: ApiEvents['app.openRequested']): void => {
    deps.showWindow()
    deps.emit('app.openRequested', request)
  }
  const follow = (request: ApiEvents['app.openRequested']): void => {
    if (ready) send(request)
    else held = request
  }
  if (platform === 'darwin') {
    app.on('will-finish-launching', () => {
      app.on('open-url', (event, url) => {
        event.preventDefault()
        const link = parseAppLink(url, deps.log)
        if (link) follow(openRequestFor(link))
      })
      // A backup file opened from Finder or dropped on the Dock icon (P9.72g): held here, and Settings → Backups asked for.
      app.on('open-file', (event, path) => {
        event.preventDefault()
        if (!/\.aeterna$/i.test(path)) {
          const logger = deps.log ?? log()
          logger.warn(`A file opened from Finder was refused: it is not an AETERNA CRM backup (.aeterna) (${path.length} characters)`)
          return
        }
        holdOpenedBackup(path, (deps.now ?? Date.now)())
        follow(BACKUPS_REQUEST)
      })
    })
  }
  return {
    windowReady() {
      if (ready) return
      ready = true
      const request = held
      held = null
      if (request) send(request)
    }
  }
}
