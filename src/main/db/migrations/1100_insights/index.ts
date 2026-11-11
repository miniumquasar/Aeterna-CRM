/**
 * Migrations for the insights domain: ids 1100 to 1149 ('1100_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration1101NotificationSeen } from './1101_notification_seen'
import { migration1102NotificationClient } from './1102_notification_client'
import { migration1103InstantShape } from './1103_instant_shape'

export const insightsMigrations: readonly Migration[] = [migration1101NotificationSeen, migration1102NotificationClient, migration1103InstantShape]
