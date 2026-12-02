/**
 * Activity → Notifications: everything this person has been told — their
 * own, and what is sent to partners and managers — to work through. Open
 * goes where it points; Done takes it off the list; Mark all done clears
 * them. The app marks a notification done itself when what it was about is
 * dealt with (a deadline filed, a task completed). Done ones stay under
 * Done for 90 days and can be put back.
 *
 * The container (03_UI_Spec §7.1): useNotificationsTab() holds the queries,
 * mutations and choices; this draws NotificationsTabView with what the hook
 * returns.
 */
import { NotificationsTabView } from './NotificationsTabView'
import { useNotificationsTab } from './useNotificationsTab'

export default function NotificationsTab(): JSX.Element {
  return <NotificationsTabView {...useNotificationsTab()} />
}
