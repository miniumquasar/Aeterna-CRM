/**
 * Activity: one screen, two tabs. Today — how this PC, the licence and the
 * backups stand, what needs attention, and the day's changes. Notifications
 * — everything this person has been told, to work through. Reached from
 * the bell, Home and Go to… (no sidebar entry). Owned by the insights domain.
 *
 * Links open a tab: { tab: 'today' | 'notifications' }.
 */
import { Suspense, lazy } from 'react'
import { Activity, Bell, CalendarDays } from 'lucide-react'
import { Loading, PageHeader, Tabs } from '@renderer/components/ui'
import { useBellStore } from '@renderer/components/notifications/kit'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'

const TodayTab = lazy(() => import('./TodayTab'))
const NotificationsTab = lazy(() => import('./NotificationsTab'))

export default function ActivityScreen({ params }: ScreenProps): JSX.Element {
  const tab = params.tab === 'notifications' ? 'notifications' : 'today'
  const counts = useBellStore((s) => s.counts)
  const open = counts?.open ?? 0
  return (
    <>
      <PageHeader title="Activity" subtitle="Today’s changes, how things stand, and your notifications" icon={Activity} />
      <Tabs
        label="Activity"
        tabs={[
          { id: 'today', label: 'Today', icon: CalendarDays },
          { id: 'notifications', label: 'Notifications', icon: Bell, badge: open > 0 ? open : undefined }
        ]}
        value={tab}
        onChange={(id) => navigate('activity', { tab: id }, { replace: true })}
      >
        <Suspense fallback={<Loading />}>{tab === 'notifications' ? <NotificationsTab /> : <TodayTab />}</Suspense>
      </Tabs>
    </>
  )
}
