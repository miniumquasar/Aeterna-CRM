/**
 * Settings → Enquiries and messages (block 11C, 08 §6; listed for managers
 * and partners while the `enquiries` switch is on): how long a lost enquiry
 * and a message on the review list are kept, and the senders that are blocked
 * or remembered for a client. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1): useEnquiriesSection() holds the reads and
 * the changes; this picks the loading or problem state, or
 * EnquiriesSectionView with what the hook returns.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { EnquiriesSectionView } from './EnquiriesSectionView'
import { useEnquiriesSection } from './useEnquiriesSection'

export default function EnquiriesSection(): JSX.Element {
  const e = useEnquiriesSection()
  if (e.state === 'loading') return <Loading label="Loading how long they are kept…" />
  if (e.state === 'error') return <LoadProblem size="sm" title="These settings couldn’t be loaded" error={e.error} onRetry={e.retry} retrying={e.retrying} />
  return <EnquiriesSectionView {...e} />
}
