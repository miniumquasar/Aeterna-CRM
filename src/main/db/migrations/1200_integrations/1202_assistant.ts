/**
 * The assistant's tables:
 *
 *  - assistant_conversations: each conversation a person has with the
 *    assistant, the client it was about (if any) and when. They are the
 *    person's own notes, not records the practice must keep: they go with
 *    the person if they are ever removed, and with the client (the link is
 *    cleared, the conversation stays).
 *  - assistant_messages: the messages in order, with the look-ups the
 *    assistant made to answer (as JSON) and the model that wrote each reply.
 *
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

export const migration1202Assistant: Migration = {
  id: '1202_assistant',
  up(db) {
    db.exec(`
CREATE TABLE assistant_conversations (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX assistant_conversations_user ON assistant_conversations(user_id, updated_at);

CREATE TABLE assistant_messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  tool_calls_json TEXT CHECK (tool_calls_json IS NULL OR json_valid(tool_calls_json)),
  model TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX assistant_messages_conversation ON assistant_messages(conversation_id, id);
`)
  }
}
