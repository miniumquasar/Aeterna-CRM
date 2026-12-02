/**
 * Home: the first thing the practice sees every morning. A greeting with
 * the date; today's priorities (overdue and due this week, yours first,
 * each opening its record); the practice's real figures, each linking to
 * the screen it comes from; open deadlines by month; your tasks; recent
 * activity; the licence, backups, this PC and the data issues; and quick
 * actions. On the first day, before any client exists, it walks the
 * practice through importing the workbook or adding clients. Staff see their own clients'
 * figures; partners and managers the whole practice.
 *
 * Every figure comes from the domain that owns it, through home.summary,
 * so it agrees with the screen it links to. Owned by the insights domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useHomeScreen() holds the
 * summary, its events, the clock, the choices and where everything goes;
 * this draws HomeScreenView with what it returns, filling the quick-actions
 * slot with QuickActions and the task-dialog slot with TaskDialog while a
 * task from Your tasks is open.
 */
import { TaskDialog } from '@renderer/screens/work/TaskDialog'
import { HomeScreenView } from './HomeScreenView'
import { QuickActions } from './QuickActions'
import { useHomeScreen } from './useHomeScreen'

export { dayWords, greetingFor, longDate } from './useHomeScreen'

export default function HomeScreen(): JSX.Element {
  const home = useHomeScreen()
  return <HomeScreenView {...home} quickActions={<QuickActions />} taskDialog={home.task && <TaskDialog task={home.task} onClose={home.closeTask} showClientLink />} />
}
