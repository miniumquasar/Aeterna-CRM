/**
 * One data issue: what it is, the record it concerns with the way to put it
 * right, its history, a note, and its status (open, in progress, resolved,
 * waived with a reason); given the list it was opened from, **Previous** and
 * **Next** through it, and after a status change it stays open on the next
 * issue down (07_Onboarding_Corrections §9 row 4). Owned by the aml domain.
 *
 * The container: state and actions come from useIssueDialog.ts, and
 * IssueDialogView.tsx draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { DataIssue } from '@shared/contracts/aml'
import { WaiveDialog } from './IssuesTable'
import { IssueDialogView } from './IssueDialogView'
import { useIssueDialog } from './useIssueDialog'

export interface IssueDialogProps {
  /** The issue opened. */
  issue: DataIssue
  /** The rows of the list it was opened from, in their order, as last read; without them a status change closes the dialog. */
  issues?: readonly DataIssue[]
  onClose: () => void
}

export function IssueDialog({ issue, issues, onClose }: IssueDialogProps): JSX.Element {
  const dialog = useIssueDialog(issue, issues, onClose)
  return (
    <IssueDialogView
      issue={dialog.issue}
      onClose={onClose}
      dialog={dialog}
      waiveDialog={<WaiveDialog count={1} pending={dialog.actions.pending} onClose={dialog.closeWaive} onWaive={dialog.waive} />}
    />
  )
}
