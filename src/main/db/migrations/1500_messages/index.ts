/**
 * Migrations for the messages domain (the review list, block 11C; mailboxes, group reminders and the WhatsApp link, blocks 11D to 11F): ids 1500 to 1599 ('1500_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration1501Messages } from './1501_messages'
import { migration1502Mailboxes } from './1502_mailboxes'
import { migration1503GroupMessages } from './1503_group_messages'
import { migration1504MicrosoftMailboxes } from './1504_microsoft_mailboxes'

export const messagesMigrations: readonly Migration[] = [migration1501Messages, migration1502Mailboxes, migration1503GroupMessages, migration1504MicrosoftMailboxes]
