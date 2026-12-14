/**
 * Deleting a client clears the client link of its assistant conversations
 * (`client_id`, ON DELETE SET NULL in 1202_assistant), and SQLite finds them
 * by `client_id`: with no index that scans the whole table on every client
 * delete (GAP-SC-03, R-11). This indexes the client link. A conversation
 * need not be about a client, so the index leaves those without one out, as
 * notifications_client does; an equality look-up on client_id still uses it.
 *
 * Nothing else changes.
 */
import type { Migration } from '../../migrate'

export const migration1203ConversationClient: Migration = {
  id: '1203_conversation_client',
  up(db) {
    db.exec(`
CREATE INDEX assistant_conversations_client ON assistant_conversations(client_id) WHERE client_id IS NOT NULL;
`)
  }
}
