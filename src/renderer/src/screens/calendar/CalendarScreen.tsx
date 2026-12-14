/**
 * Calendar: open deadlines and tasks by the day they fall due, by month or
 * by week, from the same lists as Deadlines and Tasks. Overdue ones stay on
 * the day they were due, marked. Arrow keys move between days, Page Up and
 * Page Down between months (weeks, in the week view), Home and End to the
 * ends of the week, Enter shows a day's items below, each opening its
 * record. Owned by the insights domain.
 *
 * Links can open a month or a day: { month: 'YYYY-MM', day: 'YYYY-MM-DD', view: 'week' }.
 *
 * The container (03_UI_Spec §7.1): useCalendarScreen() holds the query, the
 * link, the view, the days with focus and chosen, the keys and the dialogs;
 * CalendarScreenView draws what it returns.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { CalendarScreenView } from './CalendarScreenView'
import { useCalendarScreen } from './useCalendarScreen'

export default function CalendarScreen({ params }: ScreenProps): JSX.Element {
  return <CalendarScreenView {...useCalendarScreen(params)} />
}
