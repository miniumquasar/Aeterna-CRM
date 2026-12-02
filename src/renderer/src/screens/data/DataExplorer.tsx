/**
 * The Data explorer: every register in the database, organised by what it
 * is for, searchable and sortable, read-only. Column names come from the
 * database itself; what each column is and how it is shown comes from the
 * data dictionary, which the main process enforces (hidden columns never
 * arrive, sealed values only as held). Opens on { table, clientId }. Owned
 * by the import domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useDataExplorer() holds the
 * two reads, the register open, the client, the search, the sort, the page,
 * opening a client and Copy this page; DataExplorerView draws what it
 * returns. pageAsTsv stays importable from here.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { DataExplorerView } from './DataExplorerView'
import { useDataExplorer } from './useDataExplorer'

export { pageAsTsv } from './useDataExplorer'

export default function DataExplorer({ params }: ScreenProps): JSX.Element {
  return <DataExplorerView {...useDataExplorer(params)} />
}
