/**
 * One task: what needs doing, for which client (and which of its
 * deadlines), who has it, when it is due, its priority and status, and
 * notes; new from the Tasks screen, Home or a client file, or edited from a
 * row. Owned by the work domain.
 */
import { useState } from 'react'
import type { TaskInput, TaskPriority, TaskRow, TaskStatus } from '@shared/contracts/work'
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_STATUSES, TASK_STATUS_LABELS } from '@shared/domain/work'
import { addDays, formatCivilDate } from '@shared/domain/dates'
import { DateInput, Field, GlassButton, Segmented, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { Pair, WORK_QUERIES, WorkFormDialog, usePeopleOptions, useToday } from './kit'

export interface TaskPrefill {
  clientId?: number | null
  deadlineId?: number | null
  title?: string
}

export interface TaskDialogProps {
  /** The task to change, or null for a new one. */
  task: TaskRow | null
  prefill?: TaskPrefill
  onClose: () => void
  /** Offer a way to the client's file (not on the client file itself). */
  showClientLink?: boolean
}

type ClientRef = { id: number; name: string; code: string } | null

export function TaskDialog({ task, prefill, onClose, showClientLink = false }: TaskDialogProps): JSX.Element {
  // A new task for a client needs the client's name for the picker: read it first.
  const prefillClient = useApiQuery('clients.get', { id: prefill?.clientId ?? 0 }, { enabled: !task && !!prefill?.clientId })
  if (!task && prefill?.clientId && !prefillClient.data && !prefillClient.isError) {
    return <WorkFormDialog open onClose={onClose} title="New task" saveLabel="Add task" saving={false} onSave={() => undefined} what="add tasks"><p className="text-sm text-fg-muted">Opening…</p></WorkFormDialog>
  }
  const startClient: ClientRef = task?.client ? { id: task.client.id, name: task.client.name, code: task.client.code } : prefillClient.data ? { id: prefillClient.data.id, name: prefillClient.data.name, code: prefillClient.data.code } : null
  return <TaskForm task={task} startClient={startClient} prefill={prefill} onClose={onClose} showClientLink={showClientLink} />
}

function TaskForm({ task, startClient, prefill, onClose, showClientLink }: { task: TaskRow | null; startClient: ClientRef; prefill?: TaskPrefill; onClose: () => void; showClientLink: boolean }): JSX.Element {
  const actor = useActor()
  const today = useToday()
  const confirm = useConfirm()
  const [title, setTitle] = useState(task?.title ?? prefill?.title ?? '')
  const [client, setClient] = useState<ClientRef>(startClient)
  const [deadlineId, setDeadlineId] = useState<number | null>(task?.deadline?.id ?? prefill?.deadlineId ?? null)
  const [assigneeId, setAssigneeId] = useState<number | null>(task ? (task.assignee?.id ?? null) : (actor?.id ?? null))
  const [dueDate, setDueDate] = useState<string | null>(task?.dueDate ?? null)
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'normal')
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'open')
  const [notes, setNotes] = useState(task?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const people = usePeopleOptions(task?.assignee)
  const deadlines = useApiQuery('deadlines.forClient', { clientId: client?.id ?? 0 }, { enabled: client !== null })
  const save = useApiMutation('tasks.save', { invalidates: WORK_QUERIES })
  const remove = useApiMutation('tasks.delete', { invalidates: WORK_QUERIES })

  const openDeadlines = deadlines.data?.open ?? []
  const deadlineOptions = openDeadlines.map((d) => ({ value: String(d.id), label: `${d.kindLabel} · ${d.period} · due ${formatCivilDate(d.dueDate)}` }))
  if (task?.deadline && !deadlineOptions.some((o) => o.value === String(task.deadline?.id))) {
    deadlineOptions.unshift({ value: String(task.deadline.id), label: `${task.deadline.kindLabel} · ${task.deadline.period} (${task.deadline.status === 'open' ? 'open' : task.deadline.status === 'filed' ? 'filed' : 'not needed'})` })
  }

  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))

  const submit = (): void => {
    setProblem(null)
    if (!title.trim()) {
      setErrors({ title: 'Say what needs doing.' })
      return
    }
    const values: Partial<TaskInput> = { title: title.trim(), notes: notes.trim() || null, clientId: client?.id ?? null, deadlineId: client ? deadlineId : null, assigneeId, dueDate, priority }
    if (task) values.status = status
    save.mutate(task ? { id: task.id, values } : { values: values as TaskInput }, {
      onSuccess: (t) => {
        toast.success(task ? 'Task saved' : 'Task added', { description: `${t.title}${t.client ? ` · ${t.client.name}` : ''}` })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field && ['title', 'notes', 'clientId', 'deadlineId', 'assigneeId', 'dueDate', 'priority', 'status'].includes(f.field)) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const del = async (): Promise<void> => {
    if (!task) return
    if (!(await confirm({ title: 'Delete this task?', body: `“${task.title}” goes from the list. This can’t be undone.`, confirmLabel: 'Delete task', tone: 'danger' }))) return
    remove.mutate(
      { id: task.id },
      {
        onSuccess: () => {
          toast.success('Task deleted', { description: task.title })
          onClose()
        },
        onError: (err) => setProblem(refusedField(err).message)
      }
    )
  }

  const quick = (label: string, date: string | null): JSX.Element => (
    <GlassButton key={label} size="sm" variant="ghost" onClick={() => setDueDate(date)} aria-pressed={dueDate === date}>
      {label}
    </GlassButton>
  )

  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={task ? 'Task' : 'New task'}
      description={task?.client ? `${task.client.name} (${task.client.code})` : undefined}
      size="md"
      saveLabel={task ? 'Save' : 'Add task'}
      saving={save.isPending}
      onSave={submit}
      onRemove={task ? () => void del() : undefined}
      removing={remove.isPending}
      problem={problem}
      what={task ? 'change tasks' : 'add tasks'}
      testId="task-save"
      secondary={
        showClientLink && task?.client ? (
          <GlassButton
            variant="ghost"
            onClick={() => {
              onClose()
              navigate('clientFile', { clientId: task.client!.id, tab: 'work' })
            }}
          >
            Open the client file
          </GlassButton>
        ) : undefined
      }
    >
      <Field label="What needs doing" required error={errors.title ?? null}>
        <TextInput
          value={title}
          onChange={(e) => {
            setTitle(e.target.value)
            clear('title')
          }}
          maxLength={300}
          autoFocus
          data-testid="task-title"
        />
      </Field>
      <ClientPicker
        label="Client (optional)"
        value={client}
        onChange={(c) => {
          setClient(c)
          setDeadlineId(null)
          clear('clientId')
        }}
        error={errors.clientId ?? null}
      />
      {client && (deadlineOptions.length > 0 || deadlines.isPending) && (
        <Field label="About a deadline" optional hint="The task shows beside the deadline it helps with." error={errors.deadlineId ?? null}>
          <Select
            value={deadlineId === null ? '' : String(deadlineId)}
            placeholder={deadlines.isPending ? 'Reading the deadlines…' : 'None in particular'}
            options={deadlineOptions}
            disabled={deadlines.isPending}
            onChange={(v) => {
              setDeadlineId(v ? Number(v) : null)
              clear('deadlineId')
            }}
          />
        </Field>
      )}
      <Pair>
        <Field label="Who is doing it" error={errors.assigneeId ?? null}>
          <Select
            value={assigneeId === null ? 'none' : String(assigneeId)}
            options={people.options}
            disabled={people.loading}
            onChange={(v) => {
              setAssigneeId(v === 'none' ? null : Number(v))
              clear('assigneeId')
            }}
          />
        </Field>
        <Field label="Due" optional error={errors.dueDate ?? null}>
          <DateInput
            value={dueDate}
            onChange={(v) => {
              setDueDate(v)
              clear('dueDate')
            }}
          />
          <div className="flex flex-wrap gap-1" data-print="hide">
            {quick('Today', today)}
            {quick('Tomorrow', addDays(today, 1))}
            {quick('Next week', addDays(today, 7))}
            {dueDate && quick('No date', null)}
          </div>
        </Field>
      </Pair>
      <Pair>
        <Field label="Priority">
          <Segmented size="sm" label="Priority" value={priority} onChange={setPriority} options={TASK_PRIORITIES.map((p) => ({ value: p, label: TASK_PRIORITY_LABELS[p] }))} />
        </Field>
        {task && (
          <Field label="Where it stands" error={errors.status ?? null}>
            <Select value={status} onChange={setStatus} options={TASK_STATUSES.map((s) => ({ value: s, label: TASK_STATUS_LABELS[s] }))} />
          </Field>
        )}
      </Pair>
      <Field label="Notes" optional error={errors.notes ?? null}>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={2000} />
      </Field>
    </WorkFormDialog>
  )
}
