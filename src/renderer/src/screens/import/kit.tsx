/**
 * Small pieces the Import screen, Settings → Import and the setup step
 * share: the status query, the words for an import's standing, the dry
 * run's report laid out in the order someone checking it needs it, and the
 * list of earlier imports with Undo. Owned by the import domain.
 *
 * The drawn pieces are in ImportKitView.tsx and the state and actions in
 * useImportKit.ts; both are re-exported here, so importers do not change.
 * ReportView and BatchList keep their names and props: each takes its
 * state from the hook and draws its view.
 *
 * The report draws no way anywhere itself: the host passes `heldAction` to
 * put one under each *Held for later* line (07 §4.3), so nothing here moves
 * to another screen. What a preview leaves out on purpose (07 §5) is drawn
 * near the top, as the Markdown has it: how many, what leaving the clients
 * out also leaves out, which they are, and how to bring them in.
 */
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { ImportBatch, ImportExclusion, ImportReport } from '@shared/contracts/import'
import { BatchListView, ImportReportView } from './ImportKitView'
import { useBatchUndo, useReportFolds } from './useImportKit'

export { BatchStatusBadge, SeverityBadge, batchWords, n, sizeWords, totalsWords } from './ImportKitView'
export { useImportStatus, useRefreshEverything } from './useImportKit'

export interface ReportViewProps {
  report: ImportReport
  compact?: boolean
  /**
   * Drawn under each *Held for later* line's *Loaded later*: the host's way
   * to where that line is dealt with (07 §4.3). *Left out* lines get none,
   * and without it the fold has no action.
   */
  heldAction?: (item: ImportExclusion) => ReactNode
}

/** The dry run's report, in the order someone checking it needs it; What would change opens first unless compact. */
export function ReportView({ report, compact = false, heldAction }: ReportViewProps): JSX.Element {
  const folds = useReportFolds(compact)
  return <ImportReportView report={report} heldAction={heldAction} {...folds} />
}

/** The imports made, newest first, with Undo on the most recent one still in place (partners). */
export function BatchList({ batches, emptyIcon, compact = false }: { batches: ImportBatch[]; emptyIcon: LucideIcon; compact?: boolean }): JSX.Element {
  const undo = useBatchUndo()
  return <BatchListView batches={batches} emptyIcon={emptyIcon} compact={compact} {...undo} />
}
