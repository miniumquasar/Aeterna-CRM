/**
 * Tasks, drawn: the header with its line and New task; the quick box (type
 * and press Enter, hidden while read-only); the view, the search and the
 * chips for whose (Mine, Unassigned, a person), priority and client; the
 * open tasks in their groups soonest first (overdue, due today, the next
 * seven days, later and undated), or the done and cancelled ones; the empty
 * states; the bulk bar for the ticked tasks (Mark done, Give to); the
 * keyboard hints; and the task dialog, including one opened by its id while
 * it opens or if it can't be read. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useTasksScreen().
 * Owned by the work domain.
 */
import { Check, ListChecks, ListPlus, Plus, SearchX, UserRound, X } from 'lucide-react'
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS } from '@shared/contracts/work'
import { EmptyState, GlassButton, GlassModal, Kbd, LoadProblem, Loading, PageHeader, SearchInput, Segmented, Select, TextInput } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { cx } from '@renderer/lib/cx'
import { formatCount, plural } from '@renderer/lib/format'
import { Chip } from '@renderer/screens/compliance/kit'
import { BulkBar, ClientFilter } from './kit'
import { TaskDialog } from './TaskDialog'
import { TaskTable } from './TaskTable'
import type { TasksDialog, TasksScreenState } from './useTasksScreen'

export function TasksScreenView({ searchBox, quickBox, ...s }: TasksScreenState): JSX.Element {
  const { view, assignee, priority, search, facets, filtered, client } = s

  const header = (
    <PageHeader
      title="Tasks"
      icon={ListChecks}
      subtitle={s.subtitle}
      actions={
        <WriteButton variant="primary" icon={Plus} onClick={s.newTask} data-testid="task-new">
          New task
        </WriteButton>
      }
    >
      <div className="flex flex-col gap-3" data-print="hide">
        {!s.readOnly && (
          <div className="flex items-center gap-2">
            <TextInput
              ref={quickBox}
              value={s.quick}
              onChange={(e) => s.setQuick(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  s.quickAdd()
                }
              }}
              aria-label="Add a task"
              placeholder={client ? `Add a task for ${client.name} and press Enter` : 'Add a task for yourself and press Enter'}
              leading={<ListPlus size={15} aria-hidden />}
              trailing={s.quick ? undefined : <Kbd>N</Kbd>}
              className="flex-1"
              maxLength={300}
              data-testid="task-quick"
            />
            {s.quick.trim() && (
              <WriteButton icon={Plus} onClick={s.quickAdd} loading={s.adding}>
                Add
              </WriteButton>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Which tasks"
            value={view}
            onChange={s.setView}
            options={[
              { value: 'open', label: 'To do' },
              { value: 'done', label: 'Done and cancelled' }
            ]}
          />
          <div className="min-w-[14rem] flex-1">
            <SearchInput ref={searchBox} value={search} onChange={s.setSearch} label="Search tasks" placeholder="A task, a client, a deadline" shortcut="/" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Whose">
          <Chip label="Mine" count={facets?.mine} on={assignee === 'me'} onToggle={() => s.setAssignee(assignee === 'me' ? null : 'me')} />
          <Chip label="Unassigned" count={facets?.unassigned} on={assignee === 'unassigned'} onToggle={() => s.setAssignee(assignee === 'unassigned' ? null : 'unassigned')} />
          {(facets?.people.length ?? 0) > 0 && (
            <Select
              size="sm"
              aria-label="Given to"
              value={typeof assignee === 'number' ? String(assignee) : ''}
              placeholder="Anyone"
              options={(facets?.people ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${formatCount(p.count)})` }))}
              onChange={(v) => s.setAssignee(v ? Number(v) : null)}
              className="w-52"
            />
          )}
          <Select
            size="sm"
            aria-label="Priority"
            value={priority ?? ''}
            placeholder="Any priority"
            options={TASK_PRIORITIES.map((p) => ({ value: p, label: TASK_PRIORITY_LABELS[p] }))}
            onChange={(v) => s.setPriority(v || null)}
            className="w-40"
          />
          <ClientFilter value={client} onChange={(c) => s.setClientId(c?.id ?? null)} />
          {filtered && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
              Clear the search and filters
            </GlassButton>
          )}
        </div>
      </div>
    </PageHeader>
  )

  const dialog = <TasksDialogView dialog={s.dialog} onClose={s.closeDialog} />

  if (s.problem) {
    return (
      <>
        {header}
        <LoadProblem title="The tasks couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
        {dialog}
      </>
    )
  }

  if (s.nothingToDo) {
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
              <WriteButton variant="primary" icon={Plus} onClick={s.newTask}>
                New task
              </WriteButton>
              <GlassButton onClick={() => s.setView('done')}>See done and cancelled</GlassButton>
            </>
          }
        />
        {dialog}
      </>
    )
  }

  const empty = filtered ? (
    <EmptyState size="sm" icon={SearchX} title="Nothing matches" body={view === 'open' ? 'No open task matches the search and filters.' : 'No done or cancelled task matches the search and filters.'} action={<GlassButton onClick={s.clear}>Clear the search and filters</GlassButton>} />
  ) : (
    <EmptyState size="sm" icon={ListChecks} title="Nothing closed yet" body="Tasks marked done or cancelled show here, newest first, and can be reopened." />
  )

  return (
    <>
      {header}
      {view === 'done' ? (
        <TaskTable caption="Done and cancelled" rows={s.rows} today={s.today} onOpen={s.openTask} loading={s.loading} empty={empty} />
      ) : s.groups.length === 0 ? (
        s.loading ? (
          <TaskTable caption="Tasks" rows={[]} today="" onOpen={() => undefined} loading />
        ) : (
          empty
        )
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]">
          {s.groups.map(({ group, label, rows }) => (
            <section key={group} aria-labelledby={`tasks-${group}`}>
              <h2 id={`tasks-${group}`} className={cx('mb-2 flex items-baseline gap-2 text-[15px] font-semibold', group === 'overdue' ? 'text-danger' : 'text-fg')}>
                {label}
                <span className="tabular text-sm font-normal text-fg-muted">{formatCount(rows.length)}</span>
              </h2>
              <TaskTable caption={label} rows={rows} today={s.today} onOpen={s.openTask} selectedKeys={s.ticked} onSelectionChange={(keys) => s.tick(rows, keys)} />
            </section>
          ))}
        </div>
      )}
      {s.total > s.rows.length && (
        <p className="mt-3 text-[13px] text-fg-muted">
          Showing the first {formatCount(s.rows.length)} of {plural(s.total, 'task')}. Narrow the list with the search or the chips.
        </p>
      )}
      {s.ticked.size > 0 && view === 'open' && (
        <BulkBar label="Ticked tasks">
          <span className="text-sm font-medium text-fg">{plural(s.tickedCount, 'task')} ticked</span>
          <WriteButton size="sm" variant="primary" icon={Check} loading={s.marking} onClick={s.markDone}>
            Mark done
          </WriteButton>
          <Select size="sm" aria-label="Give the ticked tasks to" value="" placeholder="Give to…" options={s.giveToOptions} onChange={s.giveTo} className="w-48" disabled={s.giving} />
          <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clearTicks} className="ml-auto">
            Clear
          </GlassButton>
        </BulkBar>
      )}
      {s.rows.length > 0 && (
        <p className="mt-4 hidden flex-wrap items-center gap-2 text-xs text-fg-muted lg:flex" data-print="hide">
          <Kbd>N</Kbd> add a task · <Kbd>/</Kbd> search · <Kbd keys={['↑', '↓']} /> move · <Kbd>Enter</Kbd> open a task
          {!s.manager && <span className="ml-2 inline-flex items-center gap-1"><UserRound size={12} aria-hidden /> You see your clients’ tasks and those given to you.</span>}
        </p>
      )}
      {dialog}
    </>
  )
}

/**
 * The task dialog over the list: a new task, a task to change, or one opened
 * by its id, shown as a small modal while it opens and with a problem and
 * Try again if it can't be read (GAP-AF-07). A task opened by its id is a
 * dialog of its own, so it starts afresh rather than taking over a form
 * already open.
 */
function TasksDialogView({ dialog, onClose }: { dialog: TasksDialog | null; onClose: () => void }): JSX.Element | null {
  if (!dialog) return null
  if (dialog.kind === 'new') return <TaskDialog key="list" task={null} prefill={dialog.prefill} onClose={onClose} showClientLink />
  if (dialog.kind === 'edit') return <TaskDialog key={dialog.byId ? 'by-id' : 'list'} task={dialog.task} onClose={onClose} showClientLink />
  if (dialog.kind === 'problem') {
    return (
      <GlassModal open onClose={onClose} title="Task">
        <LoadProblem size="sm" title="The task couldn’t be opened" error={dialog.error} onRetry={dialog.retry} retrying={dialog.retrying} />
      </GlassModal>
    )
  }
  return (
    <GlassModal open onClose={onClose} title="Task">
      <Loading label="Opening the task…" />
    </GlassModal>
  )
}
