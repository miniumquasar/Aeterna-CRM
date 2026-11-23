/**
 * The data issues table the Data issues screen and the client file's Issues
 * tab share: severity, the issue, the client and record it concerns, its
 * source, when it was last seen and its status; tick boxes for working
 * through many at once, with the bulk bar (in progress, resolved, waived
 * with a reason, reopened). Owned by the aml domain.
 *
 * The containers: state and actions come from useIssuesTable.ts, and
 * IssuesTableView.tsx draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { RowKey } from '@renderer/components/ui'
import { IssuesTableView, BulkBarView, WaiveDialogView, type IssuesTableProps } from './IssuesTableView'
import { useIssuesBulkBar, useWaiveDialog, type IssueActions } from './useIssuesTable'

export { useIssueActions, type IssueActions } from './useIssuesTable'
export type { IssuesTableProps } from './IssuesTableView'

/** Asks why the chosen issues aren't a problem. */
export function WaiveDialog({ count, onClose, onWaive, pending }: { count: number; onClose: () => void; onWaive: (reason: string) => void; pending: boolean }): JSX.Element {
  const dialog = useWaiveDialog(onWaive)
  return <WaiveDialogView count={count} pending={pending} onClose={onClose} dialog={dialog} />
}

/** The actions on the ticked issues. */
export function BulkBar({ selected, onClear, actions }: { selected: ReadonlySet<RowKey>; onClear: () => void; actions: IssueActions }): JSX.Element | null {
  const bar = useIssuesBulkBar(selected, onClear, actions)
  return <BulkBarView bar={bar} pending={actions.pending} onClear={onClear} waiveDialog={<WaiveDialog count={bar.ids.length} pending={actions.pending} onClose={bar.closeWaive} onWaive={bar.waive} />} />
}

export function IssuesTable(props: IssuesTableProps): JSX.Element {
  return <IssuesTableView {...props} />
}
