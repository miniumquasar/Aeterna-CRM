/**
 * Logging a call, a meeting, a note, or a message received — or changing
 * one — with what was said, when, how long, who with, and a follow-up date.
 * A message sent from the app opens here too, but only its follow-up can
 * change. Owned by the comms domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useLogDialog() holds the
 * read, the saves and the form, and LogDialogView draws what it returns.
 */
import { LogDialogView } from './LogDialogView'
import { useLogDialog, type LogDialogProps } from './useLogDialog'

export type { LogDialogProps } from './useLogDialog'

export function LogDialog(props: LogDialogProps): JSX.Element {
  return <LogDialogView {...useLogDialog(props)} />
}
