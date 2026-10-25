import type { Migration } from '../migrate'

/**
 * 0008 — data-integrity repairs found by the October 2026 audit.
 *
 *  • Adds columns the app's own code and shared types already use but the
 *    schema lacked. Without them every task and WIP edit fails (the update
 *    handler stamps updated_at) and the client timeline query fails.
 *      tasks: category, assigned_to, notes, updated_at
 *      interactions: contact_method, staff_member
 *      wip_items: updated_at
 *      aml_records: type
 *    updated_at is backfilled from created_at.
 *  • Indexes client_ref on the 11 core tables that were read in full for
 *    every per-client query.
 *  • Keeps legacy child tables linked when a client's ref changes. They have
 *    no foreign keys (SQLite cannot add one without rebuilding the table), so
 *    a trigger carries the rename through; the 0007 tables cascade via their
 *    own foreign keys. Phase-9 tables are deliberately left out — if a
 *    cleanup drops one, a trigger naming it would break every rename.
 */

const UNINDEXED = [
  'addresses', 'ai_conversations', 'communication_log', 'documents', 'email_templates', 'hmrc_submissions',
  'interactions', 'logins', 'payment_receipts', 'tasks', 'wip_items'
]

const LINKED = [
  'addresses', 'ai_conversations', 'aml_records', 'client_services', 'communication_log', 'documents',
  'email_templates', 'gdpr_consent', 'hmrc_submissions', 'interactions', 'logins', 'onboarding_observations',
  'partnership_members', 'payment_receipts', 'payments', 'personal_info', 'tasks', 'trust_members', 'wip_items'
]

export const migration0008: Migration = {
  id: '0008_data_integrity',
  description: 'Missing task/interaction/WIP/AML columns, client_ref indexes, ref-rename trigger',
  addColumns: [
    { table: 'tasks', column: 'category', definition: 'TEXT' },
    { table: 'tasks', column: 'assigned_to', definition: 'TEXT' },
    { table: 'tasks', column: 'notes', definition: 'TEXT' },
    { table: 'tasks', column: 'updated_at', definition: 'TEXT' },
    { table: 'interactions', column: 'contact_method', definition: 'TEXT' },
    { table: 'interactions', column: 'staff_member', definition: 'TEXT' },
    { table: 'wip_items', column: 'updated_at', definition: 'TEXT' },
    { table: 'aml_records', column: 'type', definition: 'TEXT' }
  ],
  up: `
UPDATE tasks SET updated_at = created_at WHERE updated_at IS NULL;
UPDATE wip_items SET updated_at = created_at WHERE updated_at IS NULL;
${UNINDEXED.map((t) => `CREATE INDEX IF NOT EXISTS idx_${t}_client_ref ON ${t}(client_ref);`).join('\n')}
CREATE TRIGGER IF NOT EXISTS trg_clients_ref_rename
AFTER UPDATE OF ref ON clients
WHEN OLD.ref IS NOT NULL AND OLD.ref IS NOT NEW.ref
BEGIN
${LINKED.map((t) => `  UPDATE ${t} SET client_ref = NEW.ref WHERE client_ref = OLD.ref;`).join('\n')}
END;
`
}
