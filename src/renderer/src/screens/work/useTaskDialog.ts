/**
 * One task: state and actions for TaskDialogView.tsx, which draws what this
 * returns (03_UI_Spec §7.1, OD-2 strict). Owned by the work domain.
 *
 * Two hooks, because a new task for a client starts from the client's name:
 *  - useTaskDialog() reads that client first (`clients.get`, only for a new
 *    task with a client to start from) and says when the form can open,
 *    with the client it starts from;
 *  - useTaskForm() holds the form once it can: what needs doing, the client
 *    and which of its open deadlines (`deadlines.forClient`, with the task's
 *    own deadline kept even when it is no longer open), who has it (nobody
 *    or the person signed in, for a new one), when it is due (with Today,
 *    Tomorrow, Next week and No date), its priority, where it stands (for a
 *    task being changed) and notes; the dialog's own check and the fields a
 *    refusal sends the person to. Save runs `tasks.save`, and Delete, after
 *    asking first, `tasks.delete`, each invalidating through WORK_QUERIES,
 *    with the same toasts; Open the client file closes the dialog and goes
 *    to the client's Work tab.
 *
 *   const opening = useTaskDialog(task, prefill)
 *   // once opening.state is 'ready':
 *   <TaskDialogView {...useTaskForm({ task, startClient: opening.startClient, prefill, onClose, showClientLink })} />
 */
import { useState } from 'react'
import type { TaskInput, TaskPriority, TaskRow, TaskStatus } from '@shared/contracts/work'
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_STATUSES, TASK_STATUS_LABELS } from '@shared/domain/work'
import { addDays, formatCivilDate, type CivilDate } from '@shared/domain/dates'
import type { SegmentedOption, SelectOption } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { WORK_QUERIES, usePeopleOptions, useToday } from './kit'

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

/** The client a task is for, as the picker shows it; null for the practice's own. */
export type TaskClient = { id: number; name: string; code: string } | null

/** Whether the form can open: still reading the client a new task starts from, or ready with it. */
export type TaskDialogOpening = { state: 'opening' } | { state: 'ready'; startClient: TaskClient }

export function useTaskDialog(task: TaskRow | null, prefill?: TaskPrefill): TaskDialogOpening {
  // A new task for a client needs the client's name for the picker: read it first.
  const prefillClient = useApiQuery('clients.get', { id: prefill?.clientId ?? 0 }, { enabled: !task && !!prefill?.clientId })
  if (!task && prefill?.clientId && !prefillClient.data && !prefillClient.isError) return { state: 'opening' }
  const startClient: TaskClient = task?.client
    ? { id: task.client.id, name: task.client.name, code: task.client.code }
    : prefillClient.data
      ? { id: prefillClient.data.id, name: prefillClient.data.name, code: prefillClient.data.code }
      : null
  return { state: 'ready', startClient }
}

/** A quick due-date button: Today, Tomorrow, Next week, or No date. */
export interface QuickDue {
  label: string
  on: CivilDate | null
  pressed: boolean
}

export interface TaskFormInput {
  task: TaskRow | null
  /** The client the form starts from, as useTaskDialog() read it. */
  startClient: TaskClient
  prefill?: TaskPrefill
  onClose: () => void
  showClientLink: boolean
}

export interface TaskFormState {
  onClose: () => void
  /** 'Task', or 'New task'. */
  title: string
  /** The task's client, by name and code; none for a new one. */
  description: string | undefined
  saveLabel: string
  saving: boolean
  save: () => void
  /** Delete, after asking first; undefined for a new task. */
  remove: (() => void) | undefined
  removing: boolean
  /** A refusal that names no field. */
  problem: string | null
  /** What saving does, for the read-only note. */
  what: string
  /** Close the dialog and open the client's Work tab; null when the dialog offers no way there. */
  openClientFile: (() => void) | null
  /** The dialog's check and the refusals that name a field, by field. */
  errors: Readonly<Record<string, string>>
  taskTitle: string
  changeTaskTitle: (text: string) => void
  client: TaskClient
  /** Choose another client (or none), which clears the deadline. */
  chooseClient: (client: TaskClient) => void
  /** Whether the deadline choice shows: a client is chosen and it has open deadlines, or they are being read. */
  showDeadline: boolean
  /** The deadlines are being read. */
  deadlinesReading: boolean
  deadlineValue: string
  deadlineOptions: ReadonlyArray<SelectOption<string>>
  chooseDeadline: (value: string) => void
  /** 'none', or the person's id. */
  assigneeValue: string
  assigneeOptions: ReadonlyArray<SelectOption<string>>
  peopleReading: boolean
  chooseAssignee: (value: string) => void
  dueDate: CivilDate | null
  changeDueDate: (on: CivilDate | null) => void
  quickDue: QuickDue[]
  /** A quick due-date button's date. */
  pickDue: (on: CivilDate | null) => void
  priority: TaskPriority
  setPriority: (priority: TaskPriority) => void
  priorityOptions: ReadonlyArray<SegmentedOption<TaskPriority>>
  /** Where it stands shows only for a task being changed. */
  showStatus: boolean
  status: TaskStatus
  setStatus: (status: TaskStatus) => void
  statusOptions: ReadonlyArray<SelectOption<TaskStatus>>
  notes: string
  setNotes: (text: string) => void
}

const PRIORITY_OPTIONS: ReadonlyArray<SegmentedOption<TaskPriority>> = TASK_PRIORITIES.map((p) => ({ value: p, label: TASK_PRIORITY_LABELS[p] }))
const STATUS_OPTIONS: ReadonlyArray<SelectOption<TaskStatus>> = TASK_STATUSES.map((s) => ({ value: s, label: TASK_STATUS_LABELS[s] }))

/** The fields a refusal can name, each shown under its own box. */
const FIELDS = ['title', 'notes', 'clientId', 'deadlineId', 'assigneeId', 'dueDate', 'priority', 'status']

export function useTaskForm({ task, startClient, prefill, onClose, showClientLink }: TaskFormInput): TaskFormState {
  const actor = useActor()
  const today = useToday()
  const confirm = useConfirm()
  const [title, setTitle] = useState(task?.title ?? prefill?.title ?? '')
  const [client, setClient] = useState<TaskClient>(startClient)
  const [deadlineId, setDeadlineId] = useState<number | null>(task?.deadline?.id ?? prefill?.deadlineId ?? null)
  const [assigneeId, setAssigneeId] = useState<number | null>(task ? (task.assignee?.id ?? null) : (actor?.id ?? null))
  const [dueDate, setDueDate] = useState<CivilDate | null>(task?.dueDate ?? null)
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'normal')
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'open')
  const [notes, setNotes] = useState(task?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const people = usePeopleOptions(task?.assignee)
  const deadlines = useApiQuery('deadlines.forClient', { clientId: client?.id ?? 0 }, { enabled: client !== null })
  const saveTask = useApiMutation('tasks.save', { invalidates: WORK_QUERIES })
  const removeTask = useApiMutation('tasks.delete', { invalidates: WORK_QUERIES })

  const openDeadlines = deadlines.data?.open ?? []
  const deadlineOptions: Array<SelectOption<string>> = openDeadlines.map((d) => ({ value: String(d.id), label: `${d.kindLabel} · ${d.period} · due ${formatCivilDate(d.dueDate)}` }))
  if (task?.deadline && !deadlineOptions.some((o) => o.value === String(task.deadline?.id))) {
    deadlineOptions.unshift({ value: String(task.deadline.id), label: `${task.deadline.kindLabel} · ${task.deadline.period} (${task.deadline.status === 'open' ? 'open' : task.deadline.status === 'filed' ? 'filed' : 'not needed'})` })
  }

  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))

  const save = (): void => {
    setProblem(null)
    if (!title.trim()) {
      setErrors({ title: 'Say what needs doing.' })
      return
    }
    const values: Partial<TaskInput> = { title: title.trim(), notes: notes.trim() || null, clientId: client?.id ?? null, deadlineId: client ? deadlineId : null, assigneeId, dueDate, priority }
    if (task) values.status = status
    saveTask.mutate(task ? { id: task.id, values } : { values: values as TaskInput }, {
      onSuccess: (t) => {
        toast.success(task ? 'Task saved' : 'Task added', { description: `${t.title}${t.client ? ` · ${t.client.name}` : ''}` })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field && FIELDS.includes(f.field)) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const remove = async (): Promise<void> => {
    if (!task) return
    if (!(await confirm({ title: 'Delete this task?', body: `“${task.title}” goes from the list. This can’t be undone.`, confirmLabel: 'Delete task', tone: 'danger' }))) return
    removeTask.mutate(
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

  const quick = (label: string, on: CivilDate | null): QuickDue => ({ label, on, pressed: dueDate === on })
  const taskClient = task?.client

  return {
    onClose,
    title: task ? 'Task' : 'New task',
    description: taskClient ? `${taskClient.name} (${taskClient.code})` : undefined,
    saveLabel: task ? 'Save' : 'Add task',
    saving: saveTask.isPending,
    save,
    remove: task ? () => void remove() : undefined,
    removing: removeTask.isPending,
    problem,
    what: task ? 'change tasks' : 'add tasks',
    openClientFile:
      showClientLink && taskClient
        ? () => {
            onClose()
            navigate('clientFile', { clientId: taskClient.id, tab: 'work' })
          }
        : null,
    errors,
    taskTitle: title,
    changeTaskTitle: (text) => {
      setTitle(text)
      clear('title')
    },
    client,
    chooseClient: (c) => {
      setClient(c)
      setDeadlineId(null)
      clear('clientId')
    },
    showDeadline: client !== null && (deadlineOptions.length > 0 || deadlines.isPending),
    deadlinesReading: deadlines.isPending,
    deadlineValue: deadlineId === null ? '' : String(deadlineId),
    deadlineOptions,
    chooseDeadline: (v) => {
      setDeadlineId(v ? Number(v) : null)
      clear('deadlineId')
    },
    assigneeValue: assigneeId === null ? 'none' : String(assigneeId),
    assigneeOptions: people.options,
    peopleReading: people.loading,
    chooseAssignee: (v) => {
      setAssigneeId(v === 'none' ? null : Number(v))
      clear('assigneeId')
    },
    dueDate,
    changeDueDate: (on) => {
      setDueDate(on)
      clear('dueDate')
    },
    quickDue: [quick('Today', today), quick('Tomorrow', addDays(today, 1)), quick('Next week', addDays(today, 7)), ...(dueDate ? [quick('No date', null)] : [])],
    pickDue: setDueDate,
    priority,
    setPriority,
    priorityOptions: PRIORITY_OPTIONS,
    showStatus: task !== null,
    status,
    setStatus,
    statusOptions: STATUS_OPTIONS,
    notes,
    setNotes
  }
}
