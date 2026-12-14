/**
 * One task, drawn: what needs doing, the client and which of its deadlines,
 * who is doing it, when it is due (with the quick dates), its priority,
 * where it stands for a task being changed, and notes, with Delete and the
 * way to the client's file for a task being changed. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes
 * from useTaskForm(). Owned by the work domain.
 */
import { DateInput, Field, GlassButton, Segmented, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { Pair, WorkFormDialog } from './kit'
import type { TaskFormState } from './useTaskDialog'

export function TaskDialogView({
  onClose,
  title,
  description,
  saveLabel,
  saving,
  save,
  remove,
  removing,
  problem,
  what,
  openClientFile,
  errors,
  taskTitle,
  changeTaskTitle,
  client,
  chooseClient,
  showDeadline,
  deadlinesReading,
  deadlineValue,
  deadlineOptions,
  chooseDeadline,
  assigneeValue,
  assigneeOptions,
  peopleReading,
  chooseAssignee,
  dueDate,
  changeDueDate,
  quickDue,
  pickDue,
  priority,
  setPriority,
  priorityOptions,
  showStatus,
  status,
  setStatus,
  statusOptions,
  notes,
  setNotes
}: TaskFormState): JSX.Element {
  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={title}
      description={description}
      size="md"
      saveLabel={saveLabel}
      saving={saving}
      onSave={save}
      onRemove={remove}
      removing={removing}
      problem={problem}
      what={what}
      testId="task-save"
      secondary={
        openClientFile ? (
          <GlassButton variant="ghost" onClick={openClientFile}>
            Open the client file
          </GlassButton>
        ) : undefined
      }
    >
      <Field label="What needs doing" required error={errors.title ?? null}>
        <TextInput value={taskTitle} onChange={(e) => changeTaskTitle(e.target.value)} maxLength={300} data-autofocus data-testid="task-title" />
      </Field>
      <ClientPicker label="Client (optional)" value={client} onChange={chooseClient} error={errors.clientId ?? null} />
      {showDeadline && (
        <Field label="About a deadline" optional hint="The task shows beside the deadline it helps with." error={errors.deadlineId ?? null}>
          <Select
            value={deadlineValue}
            placeholder={deadlinesReading ? 'Reading the deadlines…' : 'None in particular'}
            options={deadlineOptions}
            disabled={deadlinesReading}
            onChange={chooseDeadline}
          />
        </Field>
      )}
      <Pair>
        <Field label="Who is doing it" error={errors.assigneeId ?? null}>
          <Select value={assigneeValue} options={assigneeOptions} disabled={peopleReading} onChange={chooseAssignee} />
        </Field>
        <Field label="Due" optional error={errors.dueDate ?? null}>
          <DateInput value={dueDate} onChange={changeDueDate} />
          <div className="flex flex-wrap gap-1" data-print="hide">
            {quickDue.map((q) => (
              <GlassButton key={q.label} size="sm" variant="ghost" onClick={() => pickDue(q.on)} aria-pressed={q.pressed}>
                {q.label}
              </GlassButton>
            ))}
          </div>
        </Field>
      </Pair>
      <Pair>
        <Field label="Priority">
          <Segmented size="sm" label="Priority" value={priority} onChange={setPriority} options={priorityOptions} />
        </Field>
        {showStatus && (
          <Field label="Where it stands" error={errors.status ?? null}>
            <Select value={status} onChange={setStatus} options={statusOptions} />
          </Field>
        )}
      </Pair>
      <Field label="Notes" optional error={errors.notes ?? null}>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={2000} />
      </Field>
    </WorkFormDialog>
  )
}
