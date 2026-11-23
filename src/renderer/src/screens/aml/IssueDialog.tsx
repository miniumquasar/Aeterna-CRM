/**
 * One data issue: what it is, the record it concerns with the way to put it
 * right, its history, a note, and its status (open, in progress, resolved,
 * waived with a reason). Owned by the aml domain.
 *
 * The container: state and actions come from useIssueDialog.ts, and
 * IssueDialogView.tsx draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { DataIssue } from '@shared/contracts/aml'
import { WaiveDialog } from './IssuesTable'
import { IssueDialogView } from './IssueDialogView'
import { useIssueDialog } from './useIssueDialog'

export function IssueDialog({ issue, onClose }: { issue: DataIssue; onClose: () => void }): JSX.Element {
  const dialog = useIssueDialog(issue, onClose)
  return (
    <IssueDialogView
      issue={issue}
      onClose={onClose}
      dialog={dialog}
      waiveDialog={<WaiveDialog count={1} pending={dialog.actions.pending} onClose={dialog.closeWaive} onWaive={dialog.waive} />}
    />
  )
}
