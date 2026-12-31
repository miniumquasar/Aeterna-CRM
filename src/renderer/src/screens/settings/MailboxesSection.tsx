/**
 * Settings → Mailboxes (block 11D, 08 §7.1; listed for managers and partners
 * while the mailboxes are switched on): the mailboxes the app reads, how each
 * stands, and checking them now. A partner adds and changes them. Owned by
 * the messages domain.
 *
 * The container (03_UI_Spec §7.1): useMailboxesSection() holds the reads and
 * the check; this picks the loading or problem state, or
 * MailboxesSectionView with what the hook returns.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { MailboxesSectionView } from './MailboxesSectionView'
import { useMailboxesSection } from './useMailboxesSection'

export default function MailboxesSection(): JSX.Element {
  const m = useMailboxesSection()
  if (m.state === 'loading') return <Loading label="Loading the mailboxes…" />
  if (m.state === 'error') return <LoadProblem size="sm" title="The mailboxes couldn’t be loaded" error={m.error} onRetry={m.retry} retrying={m.retrying} />
  return <MailboxesSectionView {...m} />
}
