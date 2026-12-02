/**
 * The title bar's bell: how many notifications need attention (red when one
 * is urgent), and a panel with the newest of them — Open, Done, Mark all
 * done — and a way to the full list (Activity → Notifications). Opening it
 * brings the list up to date and counts everything as seen. Escape or a
 * click outside closes it.
 *
 * It also carries what the main process pushes: the count whenever the
 * person's notifications change, a toast for each new one (unless the
 * person has turned toasts off), and the list when a desktop notification
 * is clicked.
 *
 * The container (03_UI_Spec §7.1): useNotificationBell() holds the queries,
 * events, mutations, the bell's store and the panel's place and focus; this
 * draws NotificationBellView with what the hook returns.
 */
import { NotificationBellView } from './NotificationBellView'
import { useNotificationBell } from './useNotificationBell'

export function NotificationBell(): JSX.Element {
  return <NotificationBellView {...useNotificationBell()} />
}
