/**
 * Group reminders (block 11E; 08 §7.5, 02_AppFlow §11.6): one message to a
 * chosen group of clients, each with an email of their own. It is a tab of
 * Communications for managers and partners while the `groupReminders` switch
 * is on. Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useGroupTab() holds the query
 * and which one is open; GroupTabView draws what it returns, with the open
 * one beside the list, and New group reminder while it is open.
 */
import { GroupReminder } from './GroupReminder'
import { GroupTabView } from './GroupTabView'
import { NewGroupDialog } from './NewGroupDialog'
import { useGroupTab } from './useGroupTab'

export default function GroupTab(): JSX.Element {
  const t = useGroupTab()
  return (
    <GroupTabView
      {...t}
      reminder={t.openId !== null && <GroupReminder key={t.openId} id={t.openId} seconds={t.seconds} />}
      dialog={t.starting && <NewGroupDialog seconds={t.seconds} started={t.started} onClose={t.closeStarting} />}
    />
  )
}
