import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { motion, MotionConfig } from 'framer-motion'
import { AetherSidebar, AetherTitleBar, GodRays, detectHardwareProfile, EASE_PREMIUM } from '@aether/index'
import type { SessionUserInfo, SignedOutNotice, SystemStatus } from '@shared/types'
import { ErrorBoundary } from '@renderer/components/errors/ErrorBoundary'
import { ConfirmHost } from '@renderer/components/ui/Confirm'
import { ProblemReportHost } from '@renderer/components/problems/ProblemReport'
import { Home, GO_TO_KEYS } from '@renderer/screens/Home'
import { Clients } from '@renderer/screens/crm/Clients'
import { Companies } from '@renderer/screens/crm/Companies'
import { HMRC } from '@renderer/screens/crm/HMRC'
import { AML } from '@renderer/screens/crm/AML'
import { AIAssistant } from '@renderer/screens/crm/AIAssistant'
import { Tasks } from '@renderer/screens/crm/Tasks'
import { WIP } from '@renderer/screens/crm/WIP'
import { Communications } from '@renderer/screens/crm/Communications'
import { Calendar } from '@renderer/screens/crm/Calendar'
import { Payments } from '@renderer/screens/crm/Payments'
import { Reports } from '@renderer/screens/crm/Reports'
import { EmailTemplatesEditor } from '@renderer/screens/crm/EmailTemplatesEditor'
import { Settings } from '@renderer/screens/crm/Settings'
import { Licence } from '@renderer/screens/crm/Licence'
import { OnboardingGaps } from '@renderer/screens/crm/OnboardingGaps'
import { PracticeDetails } from '@renderer/screens/crm/PracticeDetails'
import { ClientReferences } from '@renderer/screens/crm/ClientReferences'
import { ClientFile } from '@renderer/screens/crm/ClientFile'
import { DataExplorer } from '@renderer/screens/crm/DataExplorer'
import { ImportScreen } from '@renderer/screens/crm/Import'
import { People } from '@renderer/screens/crm/People'
import { Deadlines } from '@renderer/screens/crm/Deadlines'
import { About } from '@renderer/screens/crm/About'
import { Notifications } from '@renderer/screens/crm/Notifications'
import { Pulse } from '@renderer/screens/crm/Pulse'
import { Sentinel } from '@renderer/screens/crm/Sentinel'
import { Oracle } from '@renderer/screens/crm/Oracle'
import { Fortress } from '@renderer/screens/crm/Fortress'
import { AuditLog } from '@renderer/screens/crm/AuditLog'
import { NotificationBell } from '@renderer/components/notifications/NotificationBell'
import { Toasts } from '@renderer/components/notifications/Toasts'
import { useNotificationsStore } from '@renderer/stores/notifications'
import { SetupWizard } from '@renderer/screens/setup/SetupWizard'
import { SignIn } from '@renderer/screens/auth/SignIn'
import { LicenceBanner } from '@renderer/components/licence/LicenceBanner'
import { DatabaseStatusBanner } from '@renderer/components/system/DatabaseStatusBanner'
import { RecoveryPrompt } from '@renderer/components/recovery/RecoveryPrompt'
import { IdleGuard } from '@renderer/components/session/IdleGuard'
import { ScreenHeader, screenTitle } from '@renderer/components/layout/ScreenTabs'
import { GoToPalette } from '@renderer/components/navigation/GoToPalette'
import { Splash } from '@renderer/components/Splash'
import { licenceLabel, licenceTitle, useLicence } from '@renderer/hooks/useLicence'
import { useMotionLevel } from '@renderer/lib/motion'
import { SKIP_SPLASH } from '@renderer/lib/session'
import { placeOf } from '@renderer/navigation/nav'
import { isNavRoute, type NavRoute } from '@renderer/navigation/routes'
import { useUiStore } from '@renderer/stores/ui'
import { useAuthStore } from '@renderer/stores/crm/auth'

/** The screen for a route. */
function ScreenFor({ route, navigate, openGoTo }: { route: NavRoute; navigate: (r: NavRoute) => void; openGoTo: () => void }): JSX.Element {
  switch (route) {
    case 'dashboard':
      return <Home onGoTo={openGoTo} />
    case 'clients':
      return <Clients />
    case 'client-file':
      return <ClientFile />
    case 'companies':
      return <Companies />
    case 'tasks':
      return <Tasks />
    case 'calendar':
      return <Calendar />
    case 'communications':
      return <Communications />
    case 'email-templates':
      return <EmailTemplatesEditor />
    case 'deadlines':
      return <Deadlines />
    case 'compliance':
      return (
        <div className="space-y-10">
          <HMRC />
          <AML />
        </div>
      )
    case 'onboarding-gaps':
      return <OnboardingGaps />
    case 'references':
      return <ClientReferences />
    case 'payments':
      return <Payments />
    case 'wip':
      return <WIP />
    case 'reports':
      return <Reports />
    case 'settings':
      return <Settings />
    case 'practice':
      return <PracticeDetails />
    case 'data':
      return <DataExplorer />
    case 'import':
      return <ImportScreen />
    case 'people':
      return <People />
    case 'licence':
      return <Licence />
    case 'ai':
      return <AIAssistant />
    case 'about':
      return <About onOpenLicence={() => navigate('licence')} />
    case 'pulse':
      return <Pulse />
    case 'notifications':
      return <Notifications />
    case 'sentinel':
      return <Sentinel />
    case 'oracle':
      return <Oracle />
    case 'fortress':
      return <Fortress />
    case 'audit':
      return <AuditLog />
    default: {
      const unhandled: never = route
      return <p className="text-sm text-white/50">Unknown screen {String(unhandled)}.</p>
    }
  }
}

/** Skip the splash once after a sign-out (lib/session.ts reloads the window). */
function splashAlreadyShown(): boolean {
  try {
    if (sessionStorage.getItem(SKIP_SPLASH)) {
      sessionStorage.removeItem(SKIP_SPLASH)
      return true
    }
  } catch {
    /* storage unavailable: show the splash */
  }
  return false
}

/**
 * App.tsx — the shell: the launch splash, then sign-in or the setup wizard,
 * then the sidebar, title bar and the open screen. Every risky part has its
 * own error boundary, so one failing screen never takes the app down.
 */
function AppShell(): JSX.Element {
  const activeRoute = useUiStore((s) => s.activeRoute)
  const navigateTo = useUiStore((s) => s.navigateTo)
  const hardwareTier = useUiStore((s) => s.hardwareTier)
  const setHardwareTier = useUiStore((s) => s.setHardwareTier)
  const goToOpen = useUiStore((s) => s.goToOpen)
  const setGoToOpen = useUiStore((s) => s.setGoToOpen)
  const motionLevel = useMotionLevel()

  // How much movement the whole window may use, for the styles too (index.css): none under
  // reduced motion or Visual effects: Lite.
  useEffect(() => {
    document.documentElement.dataset.motion = motionLevel
  }, [motionLevel])

  // Whose licence this is shows in the window's title and the title bar, on every screen.
  const { status: licence } = useLicence()
  useEffect(() => {
    document.title = licenceTitle(licence)
  }, [licence])

  // Detect the hardware tier once per start, unless the user has chosen one in Settings.
  const hasDetectedTier = useRef(false)
  useEffect(() => {
    if (hasDetectedTier.current || useUiStore.getState().hardwareTierChosen) return
    hasDetectedTier.current = true
    void detectHardwareProfile().then((profile) => {
      if (!useUiStore.getState().hardwareTierChosen) setHardwareTier(profile.tier)
    })
  }, [setHardwareTier])

  const [splashDone, setSplashDone] = useState(splashAlreadyShown)
  const finishSplash = useCallback(() => setSplashDone(true), [])

  // Who is signed in is the main process's answer, never a value saved in the page.
  const user = useAuthStore((s) => s.user)
  const [authChecked, setAuthChecked] = useState(false)
  const [system, setSystem] = useState<SystemStatus | null>(null)
  const [signedOutNotice, setSignedOutNotice] = useState<SignedOutNotice | null>(null)
  const [inSetup, setInSetup] = useState(false)
  useEffect(() => {
    void (async () => {
      const [s, sys] = await Promise.all([window.api.auth.status(), window.api.getSystemStatus().catch(() => null)])
      const mode = sys && sys.ok ? sys.data : null
      setSystem(mode)
      // A new installation sets up first; a locked database is unlocked on the sign-in screen instead.
      // A partner still signed in (the window was reloaded part-way through) carries on with setup.
      let setup = s.firstRun && mode?.mode !== 'locked'
      if (!setup && s.user?.role === 'partner') {
        const r = await window.api.setup.status().catch(() => null)
        setup = !!r?.ok && !r.data.complete
      }
      if (s.user) useAuthStore.getState().setUser(s.user)
      else useAuthStore.getState().clear()
      setSignedOutNotice(s.signedOut ?? null)
      setInSetup(setup)
      setAuthChecked(true)
    })()
  }, [])

  /** After signing in: a partner carries on with setup if it isn't finished (decided first, so the app never flashes up before it). */
  const signedIn = useCallback(async (person: SessionUserInfo) => {
    if (person.role === 'partner') {
      const r = await window.api.setup.status().catch(() => null)
      if (r?.ok && !r.data.complete) setInSetup(true)
    }
    useAuthStore.getState().setUser(person)
  }, [])

  // Go to… : Ctrl K, or ⌘K on a Mac.
  const shellOpen = !!user && !inSetup
  useEffect(() => {
    if (!shellOpen) return
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        // Not while a dialog is open over the app (it makes the app inert).
        if (document.getElementById('root')?.inert) return
        setGoToOpen(!useUiStore.getState().goToOpen)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shellOpen, setGoToOpen])

  // Notifications: the counts on the bell and the sidebar, toasts as new ones arrive, and a click on a
  // desktop notification opening the list. Signing out reloads the window, which clears them.
  const openCount = useNotificationsStore((s) => s.open)
  useEffect(() => {
    if (!shellOpen) return
    const store = useNotificationsStore.getState()
    void window.api.notifications.count().then((r) => r.ok && store.setCounts(r.data)).catch(() => undefined)
    const offChanged = window.api.notifications.onChanged((c) => {
      const { activeRoute: route } = useUiStore.getState()
      // No toast over the list itself, or the bell's panel.
      useNotificationsStore.getState().changed(c, route !== 'notifications' && !useNotificationsStore.getState().panelOpen)
    })
    const offOpen = window.api.notifications.onOpen(() => navigateTo('notifications'))
    return () => {
      offChanged()
      offOpen()
    }
  }, [shellOpen, navigateTo])
  // The app's menu (Help → Guides and help, Settings, Go to…), once someone is signed in.
  useEffect(() => {
    if (!shellOpen) return
    return window.api.menu?.onAction((action) => {
      if (action === 'about') navigateTo('about')
      else if (action === 'settings') navigateTo('settings')
      else if (action === 'goto') setGoToOpen(true)
    })
  }, [shellOpen, navigateTo, setGoToOpen])
  // The list itself shows them all, so toasts already on screen go when it opens.
  useEffect(() => {
    if (activeRoute === 'notifications') useNotificationsStore.getState().clearToasts()
  }, [activeRoute])

  // Automation hook for navigation only; there is no way round signing in.
  useEffect(() => {
    ;(window as unknown as { __setScreen?: (target: string) => void }).__setScreen = (target: string) => {
      if (isNavRoute(target)) navigateTo(target)
    }
  }, [navigateTo])

  if (!splashDone) {
    return (
      <ErrorBoundary errorBoundaryName="Splash" onReset={finishSplash}>
        <Splash onDone={finishSplash} />
      </ErrorBoundary>
    )
  }

  if (!authChecked) return <div className="h-screen w-screen bg-void" aria-busy="true" />

  if (inSetup) {
    return (
      <ErrorBoundary errorBoundaryName="Setup">
        {user && <IdleGuard />}
        <SetupWizard
          user={user}
          system={system}
          onSignedIn={(person) => useAuthStore.getState().setUser(person)}
          onFinished={() => {
            setInSetup(false)
            navigateTo('dashboard')
          }}
          onNotNow={() => setInSetup(false)}
        />
      </ErrorBoundary>
    )
  }

  if (!user) return <SignIn signedOut={signedOutNotice} onSignedIn={(person) => void signedIn(person)} />

  const enter =
    motionLevel === 'full'
      ? { initial: { opacity: 0, y: 10, scale: 0.995 }, animate: { opacity: 1, y: 0, scale: 1 }, transition: { duration: 0.32, ease: EASE_PREMIUM } }
      : motionLevel === 'calm'
        ? { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.18, ease: EASE_PREMIUM } }
        : { initial: false as const, animate: { opacity: 1 }, transition: { duration: 0 } }

  const named = screenTitle(activeRoute)
  const skipToScreen = (): void => {
    const target = document.getElementById('screen-title') ?? document.getElementById('screen')
    target?.focus()
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-void text-white">
      {/* For the keyboard: the first Tab offers to skip the sidebar and go straight to the screen. */}
      <a
        href="#screen"
        onClick={(e) => {
          e.preventDefault()
          skipToScreen()
        }}
        className="sr-only z-[90] rounded-lg bg-aether px-3 py-2 text-sm font-medium text-black focus:not-sr-only focus:fixed focus:left-4 focus:top-3"
        data-testid="skip-to-screen"
      >
        Skip to the screen
      </a>
      {/* Says which screen opened, for screen readers (the page itself doesn't reload). */}
      <p className="sr-only" aria-live="polite" data-testid="screen-announcer">
        {named ? `${named.title}${named.tab ? `, ${named.tab}` : ''}` : ''}
      </p>
      <RecoveryPrompt isPartner={user.role === 'partner'} openNow={false} onClosed={() => undefined} />
      <ErrorBoundary errorBoundaryName="IdleGuard" fallback={<></>}>
        <IdleGuard />
      </ErrorBoundary>
      {/* Persistent atmosphere — rendered once, never unmounted */}
      {hardwareTier !== 'LITE' && (
        <div className="pointer-events-none fixed inset-0 z-0 opacity-40">
          <ErrorBoundary errorBoundaryName="Atmosphere" fallback={<></>}>
            <GodRays tier={hardwareTier} intensity={0.5} />
          </ErrorBoundary>
        </div>
      )}

      <div className="relative z-10 flex h-full w-full">
        <ErrorBoundary errorBoundaryName="Sidebar" fallback={<></>}>
          <AetherSidebar activeRoute={activeRoute} onNavigate={navigateTo} badges={{ pulse: openCount }} />
        </ErrorBoundary>

        <main className="flex flex-1 flex-col overflow-hidden">
          <ErrorBoundary errorBoundaryName="TitleBar" fallback={<></>}>
            <AetherTitleBar
              licence={licenceLabel(licence)}
              goToKeys={GO_TO_KEYS}
              onGoTo={() => setGoToOpen(true)}
              onAssistant={() => navigateTo('ai')}
              onSettings={() => navigateTo('settings')}
              actions={
                <ErrorBoundary errorBoundaryName="NotificationBell" fallback={<></>}>
                  <NotificationBell />
                </ErrorBoundary>
              }
            />
          </ErrorBoundary>

          <ErrorBoundary errorBoundaryName="DatabaseStatusBanner" fallback={<></>}>
            <DatabaseStatusBanner />
          </ErrorBoundary>
          <ErrorBoundary errorBoundaryName="LicenceBanner" fallback={<></>}>
            <LicenceBanner onOpen={() => navigateTo('licence')} />
          </ErrorBoundary>

          <div className="flex-1 overflow-y-auto focus:outline-none" id="screen" tabIndex={-1}>
            <ScreenHeader route={activeRoute} onNavigate={navigateTo} />
            <motion.div
              key={activeRoute}
              initial={enter.initial}
              animate={enter.animate}
              transition={enter.transition}
              className="p-10"
              {...(placeOf(activeRoute)?.tab ? { role: 'tabpanel', 'aria-labelledby': `tab-${activeRoute}` } : {})}
            >
              <ErrorBoundary errorBoundaryName={activeRoute}>
                <ScreenFor route={activeRoute} navigate={navigateTo} openGoTo={() => setGoToOpen(true)} />
              </ErrorBoundary>
            </motion.div>
          </div>
        </main>
      </div>

      <GoToPalette open={goToOpen} onClose={() => setGoToOpen(false)} onNavigate={navigateTo} />
      <ErrorBoundary errorBoundaryName="Toasts" fallback={<></>}>
        <Toasts />
      </ErrorBoundary>
    </div>
  )
}

/** Framer Motion follows the same level: no transforms when the computer asks for reduced motion or effects are Lite. */
function MotionRules({ children }: { children: ReactNode }): JSX.Element {
  const level = useMotionLevel()
  // The level already follows the computer's setting, live: framer-motion's "user" would only read it once.
  return <MotionConfig reducedMotion={level === 'none' ? 'always' : 'never'}>{children}</MotionConfig>
}

export default function App(): JSX.Element {
  return (
    <>
      <ErrorBoundary errorBoundaryName="Global">
        <MotionRules>
          <AppShell />
          {/* The app's own questions ("Remove this contact?") and notices, over whatever is open. */}
          <ConfirmHost />
        </MotionRules>
      </ErrorBoundary>
      {/* Report a problem: outside the app's boundaries, so it still opens when the app itself has failed. */}
      <ErrorBoundary errorBoundaryName="ProblemReport" fallback={<></>}>
        <ProblemReportHost />
      </ErrorBoundary>
    </>
  )
}
