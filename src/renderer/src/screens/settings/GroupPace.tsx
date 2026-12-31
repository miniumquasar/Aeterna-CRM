/**
 * Settings → Email → Group reminders (block 11E, 08 §7.5): how fast their
 * emails go. EmailSection.tsx shows it while the `groupReminders` switch is
 * on. The container (03_UI_Spec §7.1): useGroupPace() holds the read and the
 * change; GroupPaceView draws it. Owned by the messages domain.
 */
import { GroupPaceView } from './GroupPaceView'
import { useGroupPace } from './useGroupPace'

export function GroupPace(): JSX.Element | null {
  const pace = useGroupPace()
  return pace && <GroupPaceView {...pace} />
}
