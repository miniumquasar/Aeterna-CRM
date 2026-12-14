/**
 * Which group of the notification list a kind falls in, for both processes:
 * the main process stores it with each notification and the Activity screen
 * filters by it. Pure, with no channels: the groups, their labels, the kinds
 * the insights domain raises, the shapes and the channels stay in the
 * contract (src/shared/contracts/insights.ts), which re-exports everything
 * here.
 */
import type { NotificationGroup } from '../contracts/insights'

/** Which group a kind falls in: 'deadlines.overdue' → deadlines, 'backup.failed' → practice. */
export function notificationGroup(kind: string): NotificationGroup {
  const area = kind.split('.')[0]
  switch (area) {
    case 'deadlines':
      return 'deadlines'
    case 'tasks':
      return 'tasks'
    case 'comms':
      return 'followUps'
    case 'aml':
      return 'aml'
    case 'backup':
    case 'licence':
    case 'system':
      return 'practice'
    case 'people':
      return 'people'
    default:
      return 'other'
  }
}
