/**
 * Tasks: state and actions for TasksScreenView.tsx, which draws what this
 * returns (03_UI_Spec §7.1, OD-2 strict). Owned by the work domain.
 *
 * The channels:
 *  - `tasks.list`: the tasks in the chosen view, whose, client, priority and
 *    search, with the counts for the chips;
 *  - `tasks.summary`: what the header's line says, and whether nothing is
 *    open at all;
 *  - `clients.get`: the chosen client's name and code, for the client filter
 *    and the quick box's words;
 *  - `tasks.get`: a task opened by its id (a link from Go to… or a
 *    notification), asked for while that dialog is open: it says it is
 *    opening the task, then a problem with Try again if it can't be read
 *    (GAP-AF-07);
 *  - `tasks.save` (the quick add, for the person signed in), `tasks.complete`
 *    (Mark done on the ticked tasks) and `tasks.assign` (Give to), each with
 *    its toast and invalidating through WORK_QUERIES.
 *
 * Also here: a link that opens the list filtered, opens a task or starts a
 * new one for a client (read once and then taken off the route), the `/` and
 * `N` shortcuts, the quick box (a second Enter while the first add is with
 * the main process adds nothing), the ticked rows, the people to give tasks
 * to (usePeopleOptions), the groups the open tasks fall into, and which
 * dialog is open. The filters and the dialog live in tasksState.ts, so
 * coming back from a client file finds the list as it was.
 *
 *   const s = useTasksScreen(params)
 *   <TasksScreenView {...s} />
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { TaskAssigneeFilter, TaskFacets, TaskGroup, TaskPriority, TaskRow } from '@shared/contracts/work'
import { TASK_GROUPS, TASK_GROUP_LABELS } from '@shared/domain/work'
import { roleAtLeast } from '@shared/domain/roles'
import { dialogOpen, type RowKey, type SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced, useHotkey } from '@renderer/lib/hooks'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { WORK_QUERIES, usePeopleOptions } from './kit'
import type { TaskPrefill } from './TaskDialog'
import { stateFromParams, useTasksState, type TasksState } from './tasksState'

/**
 * The dialog drawn over the list: a new task, a task to change, or one
 * opened by its id, which is opening or couldn't be read (once it has come
 * it is a task to change, `byId` set).
 */
export type TasksDialog =
  | { kind: 'new'; prefill?: TaskPrefill }
  | { kind: 'edit'; task: TaskRow; byId?: boolean }
  | { kind: 'opening' }
  | { kind: 'problem'; error: ApiCallError; retry: () => void; retrying: boolean }

/** One group of the open list (Overdue, Due today, Next 7 days, Later, No due date), with its tasks. */
export interface TaskGroupRows {
  group: TaskGroup
  label: string
  rows: TaskRow[]
}

/** The chosen client, once its name has come. */
export interface TasksClient {
  id: number
  name: string
  code: string
}

export interface TasksScreenState {
  /** Managers and partners see every task; anyone else is told whose they see. */
  manager: boolean
  /** The licence is read-only: no quick box, and N does nothing. */
  readOnly: boolean
  view: 'open' | 'done'
  assignee: TaskAssigneeFilter | null
  priority: TaskPriority | null
  /** The search as typed. */
  search: string
  /** Changing the view clears the ticks. */
  setView: (view: 'open' | 'done') => void
  setAssignee: (assignee: TaskAssigneeFilter | null) => void
  setPriority: (priority: TaskPriority | null) => void
  setClientId: (clientId: number | null) => void
  setSearch: (search: string) => void
  /** The chosen client, or null for none (or while its name is on its way). */
  client: TasksClient | null
  /** A whose, client, priority or search filter is set. */
  filtered: boolean
  /** Clears the search and the whose, client and priority filters (the view stays). */
  clear: () => void
  /** The search box, which `/` focuses. */
  searchBox: RefObject<HTMLInputElement>
  /** The quick box, which `N` focuses. */
  quickBox: RefObject<HTMLInputElement>
  /** The quick box's words as typed. */
  quick: string
  setQuick: (quick: string) => void
  /** Adds the quick box's task, for the person signed in (and the chosen client). */
  quickAdd: () => void
  adding: boolean
  /** The header's line under the title. */
  subtitle: string
  /** The counts for the whose chips, once the list has come. */
  facets: TaskFacets | undefined
  /** The list couldn't be loaded and nothing is shown yet. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** Nothing is open at all, with no filter set: the screen's own empty state. */
  nothingToDo: boolean
  /** The list's rows, how many it found in all, and whether it is still on its way. */
  rows: TaskRow[]
  total: number
  loading: boolean
  /** The open view's groups that have tasks, soonest first; empty in the done view. */
  groups: TaskGroupRows[]
  /** Today in the UK, as the list was worked out. */
  today: string
  /** The ticked tasks' ids, across the groups. */
  ticked: ReadonlySet<RowKey>
  /** How many of the shown tasks are ticked. */
  tickedCount: number
  /** One group's table changed its ticks: the other groups' ticks are kept. */
  tick: (groupRows: readonly TaskRow[], keys: Set<RowKey>) => void
  clearTicks: () => void
  /** Marks the ticked tasks done. */
  markDone: () => void
  marking: boolean
  /** The people the ticked tasks can be given to, Nobody first. */
  giveToOptions: Array<SelectOption<string>>
  /** Gives the ticked tasks to a person ('none' for nobody). */
  giveTo: (value: string) => void
  giving: boolean
  /** The dialog drawn over the list, or null. */
  dialog: TasksDialog | null
  /** Opens a new task (for the chosen client, if any). */
  newTask: () => void
  openTask: (task: TaskRow) => void
  closeDialog: () => void
}

/** A table's selection changed: keep the other groups' ticks, replace this group's. */
function mergeSelection(current: ReadonlySet<RowKey>, groupRows: readonly TaskRow[], keys: Set<RowKey>): Set<RowKey> {
  const next = new Set(current)
  for (const r of groupRows) next.delete(r.id)
  for (const k of keys) next.add(k)
  return next
}

export function useTasksScreen(params: RouteParams): TasksScreenState {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const { readOnly } = useReadOnly()
  const state = useTasksState()
  const { view, assignee, clientId, priority, search, dialog: request } = state
  const setOpen = (next: TasksState['dialog']): void => state.set({ dialog: next })
  const query = useDebounced(search.trim(), 150)
  const searchBox = useRef<HTMLInputElement>(null)
  const quickBox = useRef<HTMLInputElement>(null)
  const [quick, setQuick] = useState('')
  // Set while a quick add is with the main process, so a second Enter (or key repeat) doesn't add the task again.
  const quickAdding = useRef(false)
  const [selected, setSelected] = useState<Set<RowKey>>(new Set())

  // A link may open the list filtered, open a task, or start a new one for a client.
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const p = JSON.parse(paramsKey) as Record<string, string | number>
    if (Object.keys(p).length === 0) return
    const next = stateFromParams(p)
    const s = useTasksState.getState()
    if (next) s.set(next)
    if (p.new === 'task') s.set({ dialog: { kind: 'new', prefill: { clientId: typeof p.clientId === 'number' ? p.clientId : null, deadlineId: typeof p.deadlineId === 'number' ? p.deadlineId : null } } })
    else if (typeof p.task === 'number') s.set({ dialog: { kind: 'id', id: p.task } })
    navigate('tasks', {}, { replace: true })
  }, [paramsKey])

  useHotkey('/', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    searchBox.current?.focus()
  })
  useHotkey('n', (e) => {
    if (dialogOpen() || readOnly) return
    e.preventDefault()
    quickBox.current?.focus()
  })

  const list = useApiQuery('tasks.list', { view, assignee, clientId, priority, search: query }, { placeholderData: keepPreviousData })
  const summary = useApiQuery('tasks.summary', undefined)
  const clientRef = useApiQuery('clients.get', { id: clientId ?? 0 }, { enabled: clientId !== null })
  const byId = useApiQuery('tasks.get', { id: request?.kind === 'id' ? request.id : 0 }, { enabled: request?.kind === 'id' })
  const people = usePeopleOptions()
  const add = useApiMutation('tasks.save', { invalidates: WORK_QUERIES })
  const complete = useApiMutation('tasks.complete', { invalidates: WORK_QUERIES })
  const assign = useApiMutation('tasks.assign', { invalidates: WORK_QUERIES })
  const data = list.data
  const filtered = assignee !== null || clientId !== null || priority !== null || query !== ''

  const s = summary.data
  const subtitle = s
    ? s.open === 0
      ? 'Work to do, by person and due date'
      : [plural(s.open, 'open task'), s.overdue ? `${formatCount(s.overdue)} overdue` : null, s.dueToday ? `${formatCount(s.dueToday)} due today` : null].filter(Boolean).join(' · ')
    : 'Work to do, by person and due date'

  const quickAdd = (): void => {
    const title = quick.trim()
    if (!title || quickAdding.current) return
    quickAdding.current = true
    add.mutate(
      { values: { title, clientId, assigneeId: actor?.id ?? null } },
      {
        onSettled: () => {
          quickAdding.current = false
        },
        onSuccess: (t) => {
          setQuick('')
          toast.success('Task added', { description: t.title, action: { label: 'Open', onClick: () => setOpen({ kind: 'edit', task: t }) } })
        },
        onError: (e) => toast.error('The task couldn’t be added', { description: e.message })
      }
    )
  }

  const rows = data?.rows ?? []
  const chosen = rows.filter((r) => selected.has(r.id))
  const markDone = (): void => {
    complete.mutate(
      { ids: chosen.map((r) => r.id) },
      {
        onSuccess: (r) => {
          toast.success(r.changed === 1 ? '1 task marked done' : `${formatCount(r.changed)} tasks marked done`)
          setSelected(new Set())
        },
        onError: (e) => toast.error('The tasks couldn’t be marked done', { description: e.message })
      }
    )
  }
  const giveTo = (v: string): void => {
    const userId = v === 'none' ? null : Number(v)
    const name = people.options.find((o) => o.value === v)?.label ?? 'them'
    assign.mutate(
      { ids: chosen.map((r) => r.id), userId },
      {
        onSuccess: (r) => {
          toast.success(userId === null ? `${plural(r.changed, 'task')} now with nobody` : `${plural(r.changed, 'task')} given to ${name}`)
          setSelected(new Set())
        },
        onError: (e) => toast.error('The tasks couldn’t be given to them', { description: e.message })
      }
    )
  }

  // A task opened by its id says it is opening, then a problem with Try again if it can't be read, as the invoice dialog does.
  const dialog: TasksDialog | null =
    request?.kind === 'id'
      ? byId.isError
        ? { kind: 'problem', error: byId.error, retry: () => void byId.refetch(), retrying: byId.isFetching }
        : byId.data
          ? { kind: 'edit', task: byId.data, byId: true }
          : { kind: 'opening' }
      : request

  return {
    manager,
    readOnly,
    view,
    assignee,
    priority,
    search,
    setView: (v) => {
      state.set({ view: v })
      setSelected(new Set())
    },
    setAssignee: (a) => state.set({ assignee: a }),
    setPriority: (p) => state.set({ priority: p }),
    setClientId: (id) => state.set({ clientId: id }),
    setSearch: (v) => state.set({ search: v }),
    client: clientRef.data ? { id: clientRef.data.id, name: clientRef.data.name, code: clientRef.data.code } : null,
    filtered,
    clear: () => state.set({ assignee: null, clientId: null, priority: null, search: '' }),
    searchBox,
    quickBox,
    quick,
    setQuick,
    quickAdd,
    adding: add.isPending,
    subtitle,
    facets: data?.facets,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    nothingToDo: !!data && !!s && s.open === 0 && view === 'open' && !filtered,
    rows,
    total: data?.total ?? 0,
    loading: list.isPending,
    groups: view === 'open' ? TASK_GROUPS.map((g) => ({ group: g, label: TASK_GROUP_LABELS[g], rows: rows.filter((r) => r.group === g) })).filter((x) => x.rows.length) : [],
    today: data?.today ?? s?.today ?? '',
    ticked: selected,
    tickedCount: chosen.length,
    tick: (groupRows, keys) => setSelected(mergeSelection(selected, groupRows, keys)),
    clearTicks: () => setSelected(new Set()),
    markDone,
    marking: complete.isPending,
    giveToOptions: people.options.map((o) => (o.value === 'none' ? { ...o, label: 'Nobody' } : o)),
    giveTo,
    giving: assign.isPending,
    dialog,
    newTask: () => setOpen({ kind: 'new', prefill: { clientId } }),
    openTask: (task) => setOpen({ kind: 'edit', task }),
    closeDialog: () => setOpen(null)
  }
}
