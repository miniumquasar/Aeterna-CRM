/**
 * AML: every client's anti-money-laundering standing (AmlTab.tsx), under a
 * page header of its own. One of the two screens HMRC & AML became (OD-63).
 * Owned by the aml domain.
 */
import { UserCheck } from 'lucide-react'
import { PageHeader } from '@renderer/components/ui'
import AmlTab from './AmlTab'

export default function AmlScreen(): JSX.Element {
  return (
    <>
      <PageHeader title="AML" subtitle="Anti-money-laundering checks: due diligence, risk and reviews for each client" icon={UserCheck} />
      <AmlTab />
    </>
  )
}
