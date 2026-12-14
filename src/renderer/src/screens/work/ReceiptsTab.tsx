/**
 * Billing's receipts: money received, newest first, with a search and a
 * date range; a row opens the receipt. Owned by the work domain.
 *
 * The container (03_UI_Spec §7.1): useReceiptsTab() holds the read, the
 * search and the dates; ReceiptsTabView draws what it returns, and a row and
 * Record a receipt call back to BillingScreen, which opens the receipt dialog.
 */
import type { ReceiptRow } from '@shared/contracts/work'
import { ReceiptsTabView } from './ReceiptsTabView'
import { useReceiptsTab } from './useReceiptsTab'

export interface ReceiptsTabProps {
  onOpen: (receipt: ReceiptRow) => void
  onNew: () => void
}

export function ReceiptsTab({ onOpen, onNew }: ReceiptsTabProps): JSX.Element {
  return <ReceiptsTabView {...useReceiptsTab()} onOpen={onOpen} onNew={onNew} />
}
