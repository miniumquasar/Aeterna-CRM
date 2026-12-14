/**
 * Settings → Notifications. Your own: toasts when a notification arrives,
 * desktop notifications when AETERNA CRM isn't in front, and whether
 * deadlines and tasks are announced to you. The practice's (partners and
 * managers): how far ahead deadlines are announced, how many new notices
 * come as one summary, and desktop notifications on the practice's PCs.
 * Owned by the insights domain.
 *
 * The container (03_UI_Spec §7.1): useNotificationsSection() holds the
 * settings and their save; this picks the loading or problem state, or
 * NotificationsSectionView with what the hook returns.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { NotificationsSectionView } from './NotificationsSectionView'
import { useNotificationsSection } from './useNotificationsSection'

export default function NotificationsSection(): JSX.Element {
  const n = useNotificationsSection()
  if (n.state === 'loading') return <Loading label="Reading your notification settings…" />
  if (n.state === 'error') return <LoadProblem size="sm" title={n.title} error={n.error} onRetry={n.retry} retrying={n.retrying} />
  return <NotificationsSectionView {...n} />
}
