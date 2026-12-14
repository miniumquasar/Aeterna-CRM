/**
 * Deadlines: every open statutory deadline the person may see, the overdue
 * ones in their own section above the list (C6.14b), then those due in the
 * chosen window, which opens on the next 90 days; chips for the due window,
 * the kind of work and whose (Mine, Unassigned, a person); a search;
 * sortable columns; Mark
 * filed (date, reference, optionally logging the HMRC submission) and Not
 * needed (reason) with Undo; and the filed and not-needed ones, which can
 * be reopened. / searches, ↑ ↓ move, Enter opens. Owned by the compliance
 * domain.
 *
 * Links can open it filtered: { due, kind, assignee: 'me' | 'unassigned' | id, search, view: 'done' }.
 * Managers and partners also get *Health check* in the header (C6.18b), the
 * read-only counts of deadlines.health, each linking to the list filtered.
 *
 * The container (03_UI_Spec §7.1): useDeadlinesScreen() holds the queries,
 * the filters, the link, the shortcut and the dialogs; DeadlinesScreenView
 * draws what it returns.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { DeadlinesScreenView } from './DeadlinesScreenView'
import { useDeadlinesScreen } from './useDeadlinesScreen'

export default function DeadlinesScreen({ params }: ScreenProps): JSX.Element {
  return <DeadlinesScreenView {...useDeadlinesScreen(params)} />
}
