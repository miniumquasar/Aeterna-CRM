/**
 * Idle sign-out, as the person sees it. Rendered by the signed-in shell.
 *
 *  - Input (keys, the pointer, the wheel, touch) counts as using the app; it
 *    is reported to the main process at most every ACTIVITY_REPORT_SECONDS,
 *    which keeps the session open there. Background reads never count.
 *  - IDLE_WARNING_SECONDS before the person's idle time runs out, a warning
 *    counts down with Stay signed in. While it shows, only that answer (or
 *    Escape) keeps them signed in.
 *  - At the end, or straight away after the PC wakes from sleep past it,
 *    they are signed out and the sign-in screen says why.
 *
 * It also hosts the password re-entry dialog for the signed-in app.
 * Owned by the auth domain.
 *
 * The container (03_UI_Spec §7.1): useIdleWarning() holds the query, the
 * input and the clock, the reports, the sign-out and the warning's words;
 * this draws IdleWarningView with what the hook returns, and ReauthHost.
 */
import { IdleWarningView } from './IdleWarningView'
import { ReauthHost } from './ReauthDialog'
import { useIdleWarning } from './useIdleWarning'

export function IdleWarning(): JSX.Element {
  const warning = useIdleWarning()
  return (
    <>
      <IdleWarningView {...warning} />
      <ReauthHost />
    </>
  )
}
