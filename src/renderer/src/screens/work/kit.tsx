/**
 * Small pieces the work screens share: the status pills for tasks and
 * invoices, a task's due date with how far off it is, a client cell, a time
 * box that reads '1:30' or '90m', the form dialog every work record uses
 * (its save button explains itself while read-only), and the queries a
 * change makes stale. Owned by the work domain.
 *
 * The drawn pieces are in WorkKitView.tsx and the state and queries in
 * useWorkKit.ts; both are re-exported here, so importers do not change.
 * ClientFilter and MinutesInput keep their names and props: each takes its
 * state from the hook and draws its view.
 */
import { ClientFilterView, MinutesInputView } from './WorkKitView'
import { useClientFilter, useMinutesInput } from './useWorkKit'

export { BulkBar, ClientCell, PriorityBadge, StandingBadge, Sub, TaskDueCell, TaskStatusBadge, WorkFormDialog } from './WorkKitView'
export type { WorkFormDialogProps } from './WorkKitView'
export { WORK_QUERIES, usePeopleOptions, useToday } from './useWorkKit'

/** The design system's form problem and field pair, under the names this kit's screens use (D-05). */
export { FormProblem as Problem, FieldPair as Pair } from '@renderer/components/ui'

/**
 * Narrows a list to one client: a small box that finds clients as you type
 * (the same search as Go to…), showing the chosen one as a chip with a
 * clear button. ↑ ↓ move through the results, Enter chooses.
 */
export function ClientFilter({ value, onChange, label = 'Client' }: { value: { id: number; name: string; code: string } | null; onChange: (client: { id: number; name: string; code: string } | null) => void; label?: string }): JSX.Element {
  const filter = useClientFilter(value, onChange)
  return <ClientFilterView value={value} label={label} {...filter} />
}

/** Time typed as '1:30', '1h 30m', '90m' or '1.5', held as minutes; tidied to '1h 30m' when you leave it. */
export function MinutesInput({ value, onChange, onValidityChange, autoFocus }: { value: number | null; onChange: (minutes: number | null) => void; onValidityChange?: (error: string | null) => void; autoFocus?: boolean }): JSX.Element {
  const minutes = useMinutesInput(value, onChange, onValidityChange)
  return <MinutesInputView autoFocus={autoFocus} {...minutes} />
}
