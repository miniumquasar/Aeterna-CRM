/**
 * The app's root: data, theme, dialogs and toasts, the splash, and the gate —
 *
 *   nobody can sign in yet, or the first partner hasn't finished setup → the setup wizard
 *   signed out                                                         → sign-in
 *   signed in                                                          → the app shell
 *
 * A render error anywhere above the route screen is caught by a RootBoundary
 * (the whole window, sign-in and setup each on their own, and the dialog and
 * toast hosts quietly) instead of leaving an empty window (GAP-AF-01).
 *
 * Opened at #/unlock (by a start-up hook, before the database is open) it is
 * the backup domain's unlock page instead (components/recovery/UnlockApp.tsx);
 * opened at #/in-use (start-up step 2, while another PC holds the data
 * folder's lease) it is the in-use page (components/in-use/InUse.tsx).
 *
 * Every screen re-reads its data when the licence changes (read-only begins
 * or ends), and a refusal saying the session has ended sends the person
 * back to sign-in, whether it came from a query or a save.
 */
import { useEffect, useRef } from 'react'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { isInUsePage } from '@shared/in-use'
import { PRODUCT_NAME } from '@shared/product'
import { InUse } from './components/in-use/InUse'
import { AppShell } from './components/layout/AppShell'
import { ConfirmHost } from './components/layout/ConfirmHost'
import { FullScreen } from './components/layout/FullScreen'
import { RootBoundary } from './components/layout/RootBoundary'
import { Splash } from './components/layout/Splash'
import { Toaster } from './components/layout/Toaster'
import { UnlockApp } from './components/recovery/UnlockApp'
import { Loading, LoadProblem } from './components/ui'
import { ApiCallError, useApiEvent } from './lib/api'
import { useStaleWhenChanged } from './lib/live'
import { SignInScreen } from './screens/auth/SignInScreen'
import { SetupWizard } from './screens/setup/SetupWizard'
import { useRouter } from './stores/router'
import { useAuthStatus } from './stores/session'
import { ThemeProvider } from './theme'

/** Queries that don't belong to the person signed in, kept across sign-out. */
const KEEP_ON_SIGN_OUT = new Set(['auth.status', 'appearance.get', 'system.info', 'system.ping'])

/** A session that ended elsewhere (idle, access removed): back to sign-in. */
function onRefusal(error: unknown): void {
  if (error instanceof ApiCallError && error.code === 'unauthenticated') void queryClient.invalidateQueries({ queryKey: ['auth.status'] })
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onRefusal }),
  mutationCache: new MutationCache({ onError: onRefusal }),
  defaultOptions: {
    queries: {
      retry: (count, error) => !(error instanceof ApiCallError) && count < 2,
      refetchOnWindowFocus: false,
      staleTime: 15_000
    },
    mutations: { retry: false }
  }
})

function Gate(): JSX.Element {
  const status = useAuthStatus()
  const actorId = status.data?.actor?.id ?? null
  const previous = useRef<number | null>(actorId)

  useApiEvent('session.ended', () => void queryClient.invalidateQueries({ queryKey: ['auth.status'] }))
  // Read-only began or ended: everything on screen re-reads (buttons that save, banners, the title bar).
  useApiEvent('licence.changed', () => void queryClient.invalidateQueries())
  useStaleWhenChanged()

  // Signing out (or in as someone else) forgets the last person's data and route.
  useEffect(() => {
    if (previous.current !== null && previous.current !== actorId) {
      queryClient.removeQueries({ predicate: (q) => !KEEP_ON_SIGN_OUT.has(String(q.queryKey[0])) })
      useRouter.getState().reset()
      if (window.location.hash) window.history.replaceState(null, '', window.location.pathname)
    }
    previous.current = actorId
  }, [actorId])

  if (status.isPending) {
    return (
      <FullScreen>
        <Loading label="Opening AETERNA CRM…" />
      </FullScreen>
    )
  }
  if (status.isError) {
    return (
      <FullScreen>
        <LoadProblem title="AETERNA CRM couldn’t open" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
      </FullScreen>
    )
  }
  const s = status.data
  if (s.setupNeeded || (s.signedIn && !s.setupComplete && s.actor?.role === 'partner')) {
    return (
      <RootBoundary part="Setup">
        <SetupWizard status={s} />
      </RootBoundary>
    )
  }
  if (!s.signedIn || !s.actor) {
    return (
      <RootBoundary part="Sign-in">
        <SignInScreen status={s} />
      </RootBoundary>
    )
  }
  return <AppShell key={s.actor.id} actor={s.actor} firmName={s.firmName} />
}

/** True when this page was opened to unlock the database (see src/main/backup/startup.ts). */
export function isUnlockPage(hash: string = typeof window === 'undefined' ? '' : window.location.hash): boolean {
  return hash === '#/unlock' || hash.startsWith('#/unlock?')
}

export function App(): JSX.Element {
  const unlock = isUnlockPage()
  // Read once, as the unlock page is: the in-use page follows its own address from here (useInUse.ts).
  const inUse = !unlock && typeof window !== 'undefined' && isInUsePage(window.location.hash)
  const startupPage = unlock || inUse
  return (
    <QueryClientProvider client={queryClient}>
      <RootBoundary part={PRODUCT_NAME}>
        <ThemeProvider>
          <RootBoundary part={PRODUCT_NAME}>{unlock ? <UnlockApp /> : inUse ? <InUse /> : <Gate />}</RootBoundary>
          <RootBoundary part="Dialogs" fallback="none">
            <ConfirmHost />
          </RootBoundary>
          <RootBoundary part="Notifications" fallback="none">
            <Toaster />
          </RootBoundary>
          {!startupPage && <Splash />}
        </ThemeProvider>
      </RootBoundary>
    </QueryClientProvider>
  )
}
