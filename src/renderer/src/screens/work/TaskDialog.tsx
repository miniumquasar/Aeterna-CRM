/**
 * One task: what needs doing, for which client (and which of its
 * deadlines), who has it, when it is due, its priority and status, and
 * notes; new from the Tasks screen, Home or a client file, or edited from a
 * row. Owned by the work domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useTaskDialog() reads the
 * client a new task starts from, and this shows Opening… in the dialog until
 * it is read; then useTaskForm() holds the form and TaskDialogView draws
 * what it returns.
 */
import { WorkFormDialog } from './kit'
import { TaskDialogView } from './TaskDialogView'
import { useTaskDialog, useTaskForm, type TaskDialogProps, type TaskFormInput } from './useTaskDialog'

export type { TaskDialogProps, TaskPrefill } from './useTaskDialog'

export function TaskDialog({ task, prefill, onClose, showClientLink = false }: TaskDialogProps): JSX.Element {
  const opening = useTaskDialog(task, prefill)
  if (opening.state === 'opening') {
    return <WorkFormDialog open onClose={onClose} title="New task" saveLabel="Add task" saving={false} onSave={() => undefined} what="add tasks"><p className="text-sm text-fg-muted">Opening…</p></WorkFormDialog>
  }
  return <TaskForm task={task} startClient={opening.startClient} prefill={prefill} onClose={onClose} showClientLink={showClientLink} />
}

/** The form, once the client it starts from is read: its state starts afresh from that. */
function TaskForm(props: TaskFormInput): JSX.Element {
  return <TaskDialogView {...useTaskForm(props)} />
}
