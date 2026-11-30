/**
 * The password question before a protected action (reauth.ts asks it).
 * <ReauthHost /> is mounted once by the signed-in shell (IdleWarning) and
 * once by the setup wizard; it shows the question that is waiting, if any.
 * Owned by the auth domain.
 *
 * The container: useReauthHost() and useReauthDialog() hold the question,
 * the password and the call, and ReauthDialogView draws them (03_UI_Spec
 * §7.1, OD-2 strict).
 */
import { ReauthDialogView } from './ReauthDialogView'
import { useReauthDialog, useReauthHost } from './useReauthDialog'

export function ReauthHost(): JSX.Element | null {
  const question = useReauthHost()
  if (!question) return null
  return <ReauthQuestion key={question.id} action={question.action} onAnswer={question.answer} />
}

/** One question, keyed by its id, so what was typed starts afresh for each. */
function ReauthQuestion({ action, onAnswer }: { action?: string; onAnswer: (confirmed: boolean) => void }): JSX.Element {
  const dialog = useReauthDialog(action, onAnswer)
  return <ReauthDialogView {...dialog} />
}
