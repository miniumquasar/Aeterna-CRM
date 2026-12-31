/**
 * Settings → Email: how emails to clients go out. The mail app on this
 * computer by default; a partner or manager can instead have AETERNA CRM
 * send through an SMTP server, Microsoft 365 (Graph, after a browser
 * sign-in) or Resend, with a test email to check. Secrets are never shown
 * again once saved. Owned by the comms domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useEmailSection() reads the
 * settings, and this picks the loading or problem state, or the form. The
 * form, keyed by the settings saved so it starts afresh from them, draws
 * EmailSectionView from useEmailForm(). Under it, while the `groupReminders`
 * switch is on, how fast the emails of a group reminder go (GroupPace).
 */
import type { EmailSettings } from '@shared/contracts/comms'
import { Loading, LoadProblem } from '@renderer/components/ui'
import { currentSwitches } from '@renderer/lib/switches'
import { EmailSectionView } from './EmailSectionView'
import { GroupPace } from './GroupPace'
import { useEmailForm, useEmailSection } from './useEmailSection'

export default function EmailSection(): JSX.Element {
  const s = useEmailSection()
  if (s.state === 'loading') return <Loading label="Loading the email settings…" />
  if (s.state === 'error') return <LoadProblem title={s.title} error={s.error} onRetry={s.retry} retrying={s.retrying} />
  return (
    <>
      <EmailForm key={s.formKey} saved={s.saved} />
      {currentSwitches().groupReminders && <GroupPace />}
    </>
  )
}

function EmailForm({ saved }: { saved: EmailSettings }): JSX.Element {
  return <EmailSectionView {...useEmailForm(saved)} />
}
