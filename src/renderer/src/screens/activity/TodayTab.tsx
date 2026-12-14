/**
 * Activity → Today: how things stand (this PC, the licence, and for partners
 * and managers the backups), the most pressing notifications, and the day's
 * changes from the audit log — the time, what was done, the client and who
 * did it, with chips for each kind of change. Yesterday or any date shows
 * another day. Staff see their own changes and their clients'.
 *
 * The container (03_UI_Spec §7.1): useTodayTab() holds the queries, events,
 * mutations and choices; this draws TodayTabView with what the hook returns.
 */
import { TodayTabView } from './TodayTabView'
import { useTodayTab } from './useTodayTab'

export { nextBackupWords } from './useTodayTab'

export default function TodayTab(): JSX.Element {
  return <TodayTabView {...useTodayTab()} />
}
