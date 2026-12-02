/**
 * Settings → Your sign-in, for everyone: who you are signed in as, changing
 * your own password, the optional second factor at sign-in (TotpSetupView,
 * drawn from useTotpSetup), how soon you are signed out when you step away, and
 * your latest sign-ins (so anything unexpected stands out). Owned by the
 * auth domain.
 *
 * The container (03_UI_Spec §7.1): useAccountSection() holds the query, the
 * password form, the two saves and the second factor; this picks the loading
 * or problem state, or AccountSectionView with what the hook returns.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { AccountSectionView } from './AccountSectionView'
import { useAccountSection } from './useAccountSection'

export default function AccountSection(): JSX.Element {
  const s = useAccountSection()
  if (s.state === 'loading') return <Loading label="Loading your sign-in…" />
  if (s.state === 'error') return <LoadProblem title={s.title} error={s.error} onRetry={s.retry} retrying={s.retrying} />
  return <AccountSectionView {...s} />
}
