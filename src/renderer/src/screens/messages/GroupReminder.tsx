/**
 * One group reminder (block 11E, 08 §7.5): how far it has come, what became
 * of each client's email, and pausing it, going on with it and stopping it.
 * Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1): useGroupReminder() holds the reads and the
 * actions; GroupReminderView draws what it returns.
 */
import { GroupReminderView } from './GroupReminderView'
import { useGroupReminder } from './useGroupReminder'

export function GroupReminder({ id, seconds }: { id: number; seconds: number }): JSX.Element {
  return <GroupReminderView {...useGroupReminder(id)} seconds={seconds} />
}
