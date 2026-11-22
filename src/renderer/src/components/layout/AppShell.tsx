/**
 * The signed-in app: the colour field, the title bar, and two glass panels
 * floating over it — the sidebar and the main panel with the banners and
 * the current screen — with Go to… on Ctrl+K and back / forward on
 * Alt+← / Alt+→ and the mouse's side buttons. The main panel carries the
 * pointer highlight (Full effects only). The application menu's typed
 * events (menu.goTo, menu.openGoTo) open a screen or Go to…. The main
 * panel is one scrolling box around every screen, so opening another route
 * puts it back at the top; a change of the same route's params (a tab, a
 * section, a filter) keeps the scroll.
 *
 * Each part of the chrome (the title bar, the sidebar, each banner, Go to…,
 * the idle warning with its sign-in-again host) sits in its own
 * PartBoundary (GAP-AF-01): a part that throws while drawing shows a short
 * message with Try again in its own place, and the screen and the other
 * parts keep working. The error is saved as a crash report on this PC with
 * the route id only (reportError, P3.10).
 */
import { Component, Fragment, Suspense, useEffect, useLayoutEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react'
import { CircleAlert, RefreshCw } from 'lucide-react'
import type { Actor } from '@shared/domain/roles'
import { useApiEvent } from '../../lib/api'
import { useHotkey } from '../../lib/hooks'
import { reportError } from '../../lib/reportError'
import { canOpen } from '../../navigation/nav'
import { ROUTE_BY_ID } from '../../navigation/routes'
import { installHashSync, recallRoute, rememberRoute, useRoute, useRouter } from '../../stores/router'
import { LicenceBanner } from '../licence/LicenceBanner'
import { RecoveryPrompt } from '../recovery/RecoveryPrompt'
import { IdleWarning } from '../session/IdleWarning'
import { DatabaseStatusBanner } from '../system/DatabaseStatusBanner'
import { EmptyState, GlassButton, LoadProblem, Loading, dialogOpen, useSpecular } from '../ui'
import { CommandPalette } from './CommandPalette'
import { ScreenBoundary } from './ScreenBoundary'
import { Sidebar } from './Sidebar'
import { TitleBar } from './TitleBar'

interface PartBoundaryProps {
  /** The part, as the message names it: "The title bar", "Go to…". */
  part: string
  /**
   * Where the message goes: 'titlebar' keeps a title bar (still the window's
   * drag region), 'panel' a sidebar-sized glass panel, 'inline' a row in the
   * banners, 'floating' a card at the window's lower left (for an overlay),
   * 'floating-above' the same card one row higher, so two never overlap.
   */
  place: 'titlebar' | 'panel' | 'inline' | 'floating' | 'floating-above'
  children: ReactNode
}

interface PartBoundaryState {
  failed: boolean
  /** Bumped by Try again, so the part is drawn from scratch. */
  attempt: number
}

const PART_PLACE: Record<PartBoundaryProps['place'], string> = {
  titlebar: 'titlebar relative z-20 flex shrink-0 items-center gap-2 pl-5 pr-3',
  panel: 'glass-panel relative z-10 flex w-[244px] shrink-0 flex-col justify-center rounded-panel',
  inline: 'glass flex items-center gap-2 rounded-2xl px-4 py-2.5',
  floating: 'glass fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-2xl px-4 py-2.5 shadow-raised',
  'floating-above': 'glass fixed bottom-[4.5rem] left-4 z-50 flex items-center gap-2 rounded-2xl px-4 py-2.5 shadow-raised'
}

/** Catches a throw in one part of the chrome and shows a short message with Try again in that part's place. */
export class PartBoundary extends Component<PartBoundaryProps, PartBoundaryState> {
  override state: PartBoundaryState = { failed: false, attempt: 0 }

  static getDerivedStateFromError(): Partial<PartBoundaryState> {
    return { failed: true }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.part} failed to draw`, error, info.componentStack)
    void reportError('boundary', error, `/${useRouter.getState().location.id}`)
  }

  private readonly retry = (): void => {
    this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }))
  }

  override render(): ReactNode {
    if (!this.state.failed) return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
    const { part, place } = this.props
    const title = `${part} couldn’t be shown`
    if (place === 'panel') {
      return (
        <div className={PART_PLACE.panel} data-part-boundary={part}>
          <LoadProblem size="sm" title={title} message="The rest of the app still works. Try again; if it keeps happening, restart AETERNA CRM." onRetry={this.retry} />
        </div>
      )
    }
    return (
      <div role="alert" className={PART_PLACE[place]} data-part-boundary={part}>
        <CircleAlert size={15} strokeWidth={1.8} className="shrink-0 text-danger" aria-hidden />
        <span className="min-w-0 truncate text-[13px] text-fg-muted">{title}. The rest of the app still works.</span>
        <GlassButton variant="ghost" size="sm" icon={RefreshCw} onClick={this.retry}>
          Try again
        </GlassButton>
      </div>
    )
  }
}

export interface AppShellProps {
  actor: Actor
  firmName: string | null
}

export function AppShell({ actor, firmName }: AppShellProps): JSX.Element {
  const location = useRoute()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const lit = useSpecular(panel)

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

  useHotkey('k', (e) => {
    e.preventDefault()
    setPaletteOpen((open) => !open)
  }, { mod: true })
  // The application menu's items (src/main/app/menu.ts): open a screen, or Go to….
  useApiEvent('menu.goTo', ({ route }) => useRouter.getState().navigate(route))
  useApiEvent('menu.openGoTo', () => setPaletteOpen(true))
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
  useEffect(() => {
    const onMouse = (e: MouseEvent): void => {
      if (dialogOpen()) return
      if (e.button === 3) useRouter.getState().goBack()
      if (e.button === 4) useRouter.getState().goForward()
    }
    window.addEventListener('mouseup', onMouse)
    return () => window.removeEventListener('mouseup', onMouse)
  }, [])

  const route = ROUTE_BY_ID[location.id]
  const allowed = canOpen(route, actor.role, import.meta.env.DEV)
  const Screen = route.screen
  const routeKey = `${location.id}:${JSON.stringify(location.params)}`

  useEffect(() => {
    document.title = `${route.title} · AETERNA CRM`
  }, [route.title])

  // Another screen opens at the top, before it paints; the last one's offset would otherwise carry over.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [location.id])

  return (
    <div className="relative flex h-full flex-col" data-app-shell>
      <div className="app-backdrop" aria-hidden />
      <div className="app-grain" aria-hidden />
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main')?.focus()
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-12 focus:z-50 focus:rounded-xl focus:bg-surface-raised focus:px-4 focus:py-2.5 focus:text-sm focus:font-medium focus:text-fg focus:shadow-raised"
      >
        Skip to the screen
      </a>
      <PartBoundary part="The title bar" place="titlebar">
        <TitleBar firmName={firmName} onOpenPalette={() => setPaletteOpen(true)} />
      </PartBoundary>
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 px-3 pb-3">
        <PartBoundary part="The sidebar" place="panel">
          <Sidebar actor={actor} />
        </PartBoundary>
        <main ref={panel} id="main" tabIndex={-1} className="glass-panel min-w-0 flex-1 overflow-hidden rounded-panel outline-none" data-route={location.id} data-print-flow>
          {lit && <span className="specular" aria-hidden />}
          {/* The scrollbar's track stops 12px short of each end, inside the panel's 24px corners, which would cut the thumb. */}
          <div ref={scroller} className="h-full overflow-y-auto [scrollbar-gutter:stable] [&::-webkit-scrollbar-track]:my-3" data-main-scroll data-print-flow>
            <div className="mx-auto w-full max-w-[1360px] px-8 pb-10 pt-7" data-print-flow>
              <div className="mb-4 flex flex-col gap-3 empty:hidden">
                <PartBoundary part="The licence notice" place="inline">
                  <LicenceBanner />
                </PartBoundary>
                <PartBoundary part="The database notice" place="inline">
                  <DatabaseStatusBanner />
                </PartBoundary>
                <PartBoundary part="The recovery reminder" place="inline">
                  <RecoveryPrompt />
                </PartBoundary>
              </div>
              <ScreenBoundary resetKey={routeKey}>
                <Suspense fallback={<Loading label={`Opening ${route.title}…`} />}>
                  {allowed ? (
                    // Keyed by route only: a change of params (a tab, a section, another client) keeps the screen mounted and focus in place.
                    <Screen key={location.id} params={location.params} />
                  ) : (
                    <EmptyState title={`${route.title} isn’t open to you`} body="Ask a partner if you need it." />
                  )}
                </Suspense>
              </ScreenBoundary>
            </div>
          </div>
        </main>
      </div>
      <PartBoundary part="Go to…" place="floating">
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} role={actor.role} />
      </PartBoundary>
      <PartBoundary part="The idle warning" place="floating-above">
        <IdleWarning />
      </PartBoundary>
    </div>
  )
}
