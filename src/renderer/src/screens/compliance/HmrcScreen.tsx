/**
 * HMRC: the submissions log (HmrcTab.tsx), under a page header of its own.
 * It and the AML screen (AmlScreen.tsx) were one screen with a tab each
 * until OD-63. Owned by the compliance domain.
 */
import { Landmark } from 'lucide-react'
import { PageHeader } from '@renderer/components/ui'
import HmrcTab from './HmrcTab'

export default function HmrcScreen(): JSX.Element {
  return (
    <>
      <PageHeader title="HMRC" subtitle="Every return filed with HMRC, with its receipt and what HMRC said" icon={Landmark} />
      <HmrcTab />
    </>
  )
}
