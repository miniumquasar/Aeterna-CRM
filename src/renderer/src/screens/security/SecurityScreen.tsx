/**
 * Security: an overview of what protects the practice's data (OverviewTab,
 * which says first what needs a look), and the audit log. Owned by the
 * analytics domain; the Audit log tab (AuditLogTab.tsx) is the aml domain's.
 */
import { Suspense, lazy } from 'react'
import { LayoutDashboard, ScrollText, ShieldCheck } from 'lucide-react'
import { roleAtLeast } from '@shared/domain/roles'
import { Loading, PageHeader, Tabs } from '@renderer/components/ui'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'

const OverviewTab = lazy(() => import('./OverviewTab'))
const AuditLogTab = lazy(() => import('./AuditLogTab'))

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'audit', label: 'Audit log', icon: ScrollText }
] as const

export default function SecurityScreen({ params }: ScreenProps): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const tab = params.tab === 'audit' && manager ? 'audit' : 'overview'
  return (
    <>
      <PageHeader title="Security" subtitle={manager ? 'Database, licence, backups, the recovery sheet, the vault, sign-ins and the audit log' : 'The database, the licence and your own sign-ins'} icon={ShieldCheck} />
      {manager ? (
        <Tabs label="Security" tabs={TABS} value={tab} onChange={(id) => navigate('security', { tab: id }, { replace: true })}>
          <Suspense fallback={<Loading />}>{tab === 'audit' ? <AuditLogTab /> : <OverviewTab />}</Suspense>
        </Tabs>
      ) : (
        <Suspense fallback={<Loading />}>
          <OverviewTab />
        </Suspense>
      )}
    </>
  )
}
