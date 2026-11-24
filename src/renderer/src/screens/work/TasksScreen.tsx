/**
 * Tasks: what needs doing, soonest first — overdue, due today, the next
 * seven days, later and undated — with a quick add (type and press Enter),
 * chips for whose (Mine, Unassigned, a person), a client and a priority, a
 * search, tick boxes with Mark done and Give to, and the done and cancelled
 * ones, which can be reopened. Owned by the work domain.
 *
 * Links can open it: { clientId, new: 'task', deadlineId } opens a new task
 * for that client (the client file's quick action, Home); { task: id } opens
 * a task; { assignee: 'me' | 'unassigned' | id, clientId, priority, search,
 * view: 'done' } filters the list.
 */
import { useEffect, useRef, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { Check, ListChecks, ListPlus, Plus, SearchX, UserRound, X } from 'lucide-react'
import type { TaskGroup, TaskRow } from '@shared/contracts/work'
import { TASK_GROUPS, TASK_GROUP_LABELS, TASK_PRIORITIES, TASK_PRIORITY_LABELS } from '@shared/domain/work'
import { roleAtLeast } from '@shared/domain/roles'
import { EmptyState, GlassButton, GlassModal, Kbd, LoadProblem, Loading, PageHeader, SearchInput, Segmented, Select, TextInput, dialogOpen, toast, type RowKey } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced, useHotkey } from '@renderer/lib/hooks'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { Chip } from '@renderer/screens/compliance/kit'
import { BulkBar, ClientFilter, WORK_QUERIES, usePeopleOptions } from './kit'
import { TaskDialog } from './TaskDialog'
import { TaskTable } from './TaskTable'
import { stateFromParams, useTasksState, type TasksState } from './tasksState'

export default function TasksScreen({ params }: ScreenProps): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const { readOnly } = useReadOnly()
  const state = useTasksState()
  const { view, assignee, clientId, priority, search, dialog: open } = state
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
  const people = usePeopleOptions()
  const add = useApiMutation('tasks.save', { invalidates: WORK_QUERIES })
  const complete = useApiMutation('tasks.complete', { invalidates: WORK_QUERIES })
  const assign = useApiMutation('tasks.assign', { invalidates: WORK_QUERIES })
  const data = list.data
  const facets = data?.facets
  const filtered = assignee !== null || clientId !== null || priority !== null || query !== ''
  const clear = (): void => state.set({ assignee: null, clientId: null, priority: null, search: '' })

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

  const chosen = (data?.rows ?? []).filter((r) => selected.has(r.id))
  const bulkDone = (): void => {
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
  const bulkAssign = (v: string): void => {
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

  const header = (
    <PageHeader
      title="Tasks"
      icon={ListChecks}
      subtitle={subtitle}
      actions={
        <WriteButton variant="primary" icon={Plus} onClick={() => setOpen({ kind: 'new', prefill: { clientId } })} data-testid="task-new">
          New task
        </WriteButton>
      }
    >
      <div className="flex flex-col gap-3" data-print="hide">
        {!readOnly && (
          <div className="flex items-center gap-2">
            <TextInput
              ref={quickBox}
              value={quick}
              onChange={(e) => setQuick(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  quickAdd()
                }
              }}
              aria-label="Add a task"
              placeholder={clientRef.data ? `Add a task for ${clientRef.data.name} and press Enter` : 'Add a task for yourself and press Enter'}
              leading={<ListPlus size={15} aria-hidden />}
              trailing={quick ? undefined : <Kbd>N</Kbd>}
              className="flex-1"
              maxLength={300}
              data-testid="task-quick"
            />
            {quick.trim() && (
              <WriteButton icon={Plus} onClick={quickAdd} loading={add.isPending}>
                Add
              </WriteButton>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Which tasks"
            value={view}
            onChange={(v) => {
              state.set({ view: v })
              setSelected(new Set())
            }}
            options={[
              { value: 'open', label: 'To do' },
              { value: 'done', label: 'Done and cancelled' }
            ]}
          />
          <div className="min-w-[14rem] flex-1">
            <SearchInput ref={searchBox} value={search} onChange={(v) => state.set({ search: v })} label="Search tasks" placeholder="A task, a client, a deadline" shortcut="/" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Whose">
          <Chip label="Mine" count={facets?.mine} on={assignee === 'me'} onToggle={() => state.set({ assignee: assignee === 'me' ? null : 'me' })} />
          <Chip label="Unassigned" count={facets?.unassigned} on={assignee === 'unassigned'} onToggle={() => state.set({ assignee: assignee === 'unassigned' ? null : 'unassigned' })} />
          {(facets?.people.length ?? 0) > 0 && (
            <Select
              size="sm"
              aria-label="Given to"
              value={typeof assignee === 'number' ? String(assignee) : ''}
              placeholder="Anyone"
              options={(facets?.people ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${formatCount(p.count)})` }))}
              onChange={(v) => state.set({ assignee: v ? Number(v) : null })}
              className="w-52"
            />
          )}
          <Select
            size="sm"
            aria-label="Priority"
            value={priority ?? ''}
            placeholder="Any priority"
            options={TASK_PRIORITIES.map((p) => ({ value: p, label: TASK_PRIORITY_LABELS[p] }))}
            onChange={(v) => state.set({ priority: v || null })}
            className="w-40"
          />
          <ClientFilter value={clientRef.data ? { id: clientRef.data.id, name: clientRef.data.name, code: clientRef.data.code } : null} onChange={(c) => state.set({ clientId: c?.id ?? null })} />
          {filtered && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
              Clear the search and filters
            </GlassButton>
          )}
        </div>
      </div>
    </PageHeader>
  )

  const dialog =
    open?.kind === 'new' ? (
      <TaskDialog task={null} prefill={open.prefill} onClose={() => setOpen(null)} showClientLink />
    ) : open?.kind === 'edit' ? (
      <TaskDialog task={open.task} onClose={() => setOpen(null)} showClientLink />
    ) : open?.kind === 'id' ? (
      <TaskById id={open.id} onClose={() => setOpen(null)} />
    ) : null

  if (list.isError && !data) {
    return (
      <>
        {header}
        <LoadProblem title="The tasks couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
        {dialog}
      </>
    )
  }

  const rows = data?.rows ?? []
  const nothingAtAll = !!s && s.open === 0 && view === 'open' && !filtered
  if (data && nothingAtAll) {
    return (
      <>
        {header}
        <EmptyState
          icon={Check}
          tone="success"
          title="Nothing to do"
          body="Type a task above and press Enter, or add one with a client, a deadline and a due date. Tasks show here soonest first, with the person doing them."
          action={
            <>
              <WriteButton variant="primary" icon={Plus} onClick={() => setOpen({ kind: 'new' })}>
                New task
              </WriteButton>
              <GlassButton onClick={() => state.set({ view: 'done' })}>See done and cancelled</GlassButton>
            </>
          }
        />
        {dialog}
      </>
    )
  }

  const empty = filtered ? (
    <EmptyState size="sm" icon={SearchX} title="Nothing matches" body={view === 'open' ? 'No open task matches the search and filters.' : 'No done or cancelled task matches the search and filters.'} action={<GlassButton onClick={clear}>Clear the search and filters</GlassButton>} />
  ) : (
    <EmptyState size="sm" icon={ListChecks} title="Nothing closed yet" body="Tasks marked done or cancelled show here, newest first, and can be reopened." />
  )

  const groups = view === 'open' ? TASK_GROUPS.map((g) => ({ g, rows: rows.filter((r) => r.group === g) })).filter((x) => x.rows.length) : []
  const bulk = selected.size > 0 && view === 'open' && (
    <BulkBar label="Ticked tasks">
      <span className="text-sm font-medium text-fg">{plural(chosen.length, 'task')} ticked</span>
      <WriteButton size="sm" variant="primary" icon={Check} loading={complete.isPending} onClick={bulkDone}>
        Mark done
      </WriteButton>
      <Select size="sm" aria-label="Give the ticked tasks to" value="" placeholder="Give to…" options={people.options.map((o) => (o.value === 'none' ? { ...o, label: 'Nobody' } : o))} onChange={bulkAssign} className="w-48" disabled={assign.isPending} />
      <GlassButton size="sm" variant="ghost" icon={X} onClick={() => setSelected(new Set())} className="ml-auto">
        Clear
      </GlassButton>
    </BulkBar>
  )

  return (
    <>
      {header}
      {view === 'done' ? (
        <TaskTable caption="Done and cancelled" rows={rows} today={data?.today ?? s?.today ?? ''} onOpen={(t) => setOpen({ kind: 'edit', task: t })} loading={list.isPending} empty={empty} />
      ) : groups.length === 0 ? (
        list.isPending ? (
          <TaskTable caption="Tasks" rows={[]} today="" onOpen={() => undefined} loading />
        ) : (
          empty
        )
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]">
          {groups.map(({ g, rows: groupRows }) => (
            <section key={g} aria-labelledby={`tasks-${g}`}>
              <h2 id={`tasks-${g}`} className={cx('mb-2 flex items-baseline gap-2 text-[15px] font-semibold', g === 'overdue' ? 'text-danger' : 'text-fg')}>
                {TASK_GROUP_LABELS[g as TaskGroup]}
                <span className="tabular text-sm font-normal text-fg-muted">{formatCount(groupRows.length)}</span>
              </h2>
              <TaskTable caption={TASK_GROUP_LABELS[g as TaskGroup]} rows={groupRows} today={data?.today ?? ''} onOpen={(t) => setOpen({ kind: 'edit', task: t })} selectedKeys={selected} onSelectionChange={(keys) => setSelected(mergeSelection(selected, groupRows, keys))} />
            </section>
          ))}
        </div>
      )}
      {data && data.total > data.rows.length && (
        <p className="mt-3 text-[13px] text-fg-muted">
          Showing the first {formatCount(data.rows.length)} of {plural(data.total, 'task')}. Narrow the list with the search or the chips.
        </p>
      )}
      {bulk}
      {rows.length > 0 && (
        <p className="mt-4 hidden flex-wrap items-center gap-2 text-xs text-fg-muted lg:flex" data-print="hide">
          <Kbd>N</Kbd> add a task · <Kbd>/</Kbd> search · <Kbd keys={['↑', '↓']} /> move · <Kbd>Enter</Kbd> open a task
          {!manager && <span className="ml-2 inline-flex items-center gap-1"><UserRound size={12} aria-hidden /> You see your clients’ tasks and those given to you.</span>}
        </p>
      )}
      {dialog}
    </>
  )
}

/** A table's selection changed: keep the other groups' ticks, replace this group's. */
function mergeSelection(current: ReadonlySet<RowKey>, groupRows: readonly TaskRow[], keys: Set<RowKey>): Set<RowKey> {
  const next = new Set(current)
  for (const r of groupRows) next.delete(r.id)
  for (const k of keys) next.add(k)
  return next
}

/**
 * A task opened by its id (a link from Go to… or a notification): a modal
 * that says it is opening the task, then a problem with Try again if it
 * can't be read, as the invoice dialog does (GAP-AF-07).
 */
function TaskById({ id, onClose }: { id: number; onClose: () => void }): JSX.Element {
  const q = useApiQuery('tasks.get', { id })
  if (q.isError) {
    return (
      <GlassModal open onClose={onClose} title="Task">
        <LoadProblem size="sm" title="The task couldn’t be opened" error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
      </GlassModal>
    )
  }
  if (!q.data) {
    return (
      <GlassModal open onClose={onClose} title="Task">
        <Loading label="Opening the task…" />
      </GlassModal>
    )
  }
  return <TaskDialog task={q.data} onClose={onClose} showClientLink />
}
