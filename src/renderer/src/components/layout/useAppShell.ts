/**
 * The shell's state and listeners, for AppShell.tsx, which draws what this
 * returns (03_UI_Spec §7.1, OD-2 strict: events belong in a hook, not in a
 * file that renders). Owned by the design domain (the shell).
 *
 * It holds:
 *  - the route remembered for the person: where they were last time, unless
 *    the address already names a route, and the address kept in step with
 *    the route (on `actor.id`);
 *  - Go to…'s open state, toggled by Ctrl+K and opened by the application
 *    menu's `menu.openGoTo`; the menu's `menu.goTo` opens the route it names
 *    (src/main/app/menu.ts), on a Mac only when no dialog is open (P9.71o). On a Mac ⌘K is the View menu's key for Go to…
 *    (macOS ignores the item's `registerAccelerator: false`), so there the
 *    page leaves the key to the menu and `menu.openGoTo` toggles Go to…
 *    (P9.65c);
 *  - back and forward on Alt+← / Alt+→ and the mouse's side buttons, and on
 *    a Mac on ⌘[ and ⌘] as well (never from a field, where they would take
 *    the person off a form they are filling in), each standing aside while a
 *    dialog is open (`dialogOpen()`);
 *  - a two-finger swipe going back and forward on a Mac, when the Mac's own
 *    setting allows it (useSwipeNavigation, P9.71m); off a Mac nothing;
 *  - on a Mac, a link aeterna-crm://client/<n> or aeterna-crm://deadline/<n>
 *    (or a backup file opened from Finder) opening its screen: the main
 *    process sends `app.openRequested` (src/main/app/app-links.ts, P9.72f)
 *    and this opens the route it names while someone is signed in, the
 *    route's role rules applying as for any other way there (P9.72fa); the
 *    shell is mounted only after sign-in, so signed out the event finds no
 *    listener and is dropped. While a dialog is open it is dropped too, as
 *    the menu's `menu.goTo` is (P9.71o), so a form being filled in is never
 *    left (P9.72p). Off a Mac it subscribes to nothing;
 *  - the window title, `<route title> · AETERNA CRM`.
 *
 * It reads no query and runs no mutation, so it invalidates nothing.
 *
 *   const s = useAppShell(actor)
 *   <CommandPalette open={s.paletteOpen} onClose={s.closePalette} role={actor.role} />
 */
import { useEffect, useState } from 'react'
import type { Actor } from '@shared/domain/roles'
import { onEvent, useApiEvent } from '../../lib/api'
import { useHotkey } from '../../lib/hooks'
import { isMac } from '../../lib/platform'
import { canOpen } from '../../navigation/nav'
import { ROUTE_BY_ID, type RouteDef } from '../../navigation/routes'
import { installHashSync, recallRoute, rememberRoute, useRoute, useRouter, type RouteLocation } from '../../stores/router'
import { dialogOpen } from '../ui'
import { useSwipeNavigation } from './useSwipeNavigation'

export interface AppShellState {
  /** Where the app is: the route and its params. */
  location: RouteLocation
  /** The route's definition: its title and screen. */
  route: RouteDef
  /** The person may open the route (their role, and development-only routes in development). */
  allowed: boolean
  /** The route and its params as one key: the screen's boundary starts afresh when it changes. */
  routeKey: string
  /** Go to… is open. */
  paletteOpen: boolean
  /** Opens Go to… (the title bar's button). */
  openPalette: () => void
  /** Closes Go to…. */
  closePalette: () => void
}

export function useAppShell(actor: Actor): AppShellState {
  const location = useRoute()
  const [paletteOpen, setPaletteOpen] = useState(false)

  // Where this person was last time, unless the address already names a route.
  useEffect(() => {
    if (!window.location.hash) {
      const last = recallRoute(actor.id)
      if (last) useRouter.getState().navigate(last.id, last.params, { replace: true })
    }
    const stopSync = installHashSync()
    const stopRemember = useRouter.subscribe((s) => rememberRoute(actor.id, s.location))
    return () => {
      stopSync()
      stopRemember()
    }
  }, [actor.id])

  const mac = isMac()
  // On a Mac the View menu holds ⌘K (src/main/release/menu-template.ts; registerAccelerator is
  // Windows and Linux only), so the page leaves the key alone there and the menu's event toggles:
  // whichever sees the key first, only the menu acts, and a second ⌘K closes Go to….
  useHotkey('k', (e) => {
    e.preventDefault()
    setPaletteOpen((open) => !open)
  }, { mod: true, enabled: !mac })
  // The application menu's items (src/main/app/menu.ts): open a screen, or Go to…. On a Mac the Go
  // menu's ⌘1 to ⌘6 and the Dock icon's menu send menu.goTo too, and a menu's key works while the page
  // is inert under a dialog, so there it stands aside while one is open, as ⌘[ and ⌘] do, rather than
  // change the screen under a form being filled in (P9.71o). Off a Mac it opens the screen as before.
  useApiEvent('menu.goTo', ({ route }) => {
    if (isMac() && dialogOpen()) return
    useRouter.getState().navigate(route)
  })
  useApiEvent('menu.openGoTo', () => setPaletteOpen((open) => (isMac() ? !open : true)))
  useHotkey('ArrowLeft', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    useRouter.getState().goBack()
  }, { alt: true })
  useHotkey('ArrowRight', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    useRouter.getState().goForward()
  }, { alt: true })
  // ⌘[ and ⌘] go back and forward on a Mac, as in Apple's own apps (from Apple's conventions, not
  // checked here). Off a Mac they are not bound at all.
  // inFields is false on purpose: it defaults to true with `mod`, and these would then leave a form mid-entry.
  useHotkey('[', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    useRouter.getState().goBack()
  }, { mod: true, inFields: false, enabled: mac })
  useHotkey(']', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    useRouter.getState().goForward()
  }, { mod: true, inFields: false, enabled: mac })
  useEffect(() => {
    const onMouse = (e: MouseEvent): void => {
      if (dialogOpen()) return
      if (e.button === 3) useRouter.getState().goBack()
      if (e.button === 4) useRouter.getState().goForward()
    }
    window.addEventListener('mouseup', onMouse)
    return () => window.removeEventListener('mouseup', onMouse)
  }, [])
  // A two-finger swipe on a Mac, as ⌘[ and ⌘] (P9.71m); off a Mac it adds no listener.
  useSwipeNavigation()
  // A link the Mac app followed (P9.72fa): open the route it names, only while someone is signed in. While a
  // dialog is open the request is dropped, as 'menu.goTo' is (P9.71o, P9.72p): the screen never changes under a
  // form being filled in. A backup opened from Finder stays held in the main process, and Settings → Backups still
  // offers it (P9.72h, P9.72i). Off a Mac it subscribes to nothing, so Windows is as before.
  const signedIn = actor.id > 0
  useEffect(() => {
    if (!isMac() || !signedIn) return
    return onEvent('app.openRequested', ({ route, params }) => {
      if (dialogOpen()) return
      useRouter.getState().navigate(route, params ?? {})
    })
  }, [signedIn])

  const route = ROUTE_BY_ID[location.id]
  const allowed = canOpen(route, actor.role, import.meta.env.DEV)
  const routeKey = `${location.id}:${JSON.stringify(location.params)}`

  useEffect(() => {
    document.title = `${route.title} · AETERNA CRM`
  }, [route.title])

  return {
    location,
    route,
    allowed,
    routeKey,
    paletteOpen,
    openPalette: () => setPaletteOpen(true),
    closePalette: () => setPaletteOpen(false)
  }
}
