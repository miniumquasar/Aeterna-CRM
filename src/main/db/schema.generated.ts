/**
 * The schema as the migrations leave it, generated from a freshly migrated
 * database by src/main/db/schema-describe.ts. Never edit it by hand: after a
 * migration, regenerate it with
 *
 *   UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts
 */
import type { TableDescription } from './schema-describe'

/** Every table, sorted by name: columns, foreign keys and indexes. */
export const SCHEMA: readonly TableDescription[] = [
  {
    name: 'accounting_periods',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'scope', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'starts_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'ends_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'change', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'reference_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notice_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'reason', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'evidence', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'origin', type: 'TEXT', notNull: true, default: "'person'", primaryKey: 0 },
      { name: 'limit_exception', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'limit_exception_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'ct_notice_served_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'accounting_periods_client', unique: false, origin: 'index', columns: ['client_id', 'scope', 'ends_on'], partial: false, sql: 'CREATE INDEX accounting_periods_client ON accounting_periods(client_id, scope, ends_on)' },
      { name: 'accounting_periods_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX accounting_periods_created_by ON accounting_periods(created_by) WHERE created_by IS NOT NULL' },
      { name: 'accounting_periods_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX accounting_periods_updated_by ON accounting_periods(updated_by) WHERE updated_by IS NOT NULL' },
      { name: 'sqlite_autoindex_accounting_periods_1', unique: true, origin: 'unique', columns: ['client_id', 'scope', 'starts_on'], partial: false, sql: null }
    ]
  },
  {
    name: 'agent_authorisations',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'method', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'not_requested'", primaryKey: 0 },
      { name: 'requested_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'code_posted_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'code_received_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'authorised_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'expires_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'removed_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'code_enc', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'code_key_version', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['code_key_version'], table: 'vault_keys', references: ['version'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'agent_authorisations_waiting', unique: false, origin: 'index', columns: ['status', 'expires_on'], partial: false, sql: 'CREATE INDEX agent_authorisations_waiting ON agent_authorisations(status, expires_on)' },
      { name: 'sqlite_autoindex_agent_authorisations_1', unique: true, origin: 'unique', columns: ['client_id', 'service'], partial: false, sql: null }
    ]
  },
  {
    name: 'aml_checks',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: "'cdd'", primaryKey: 0 },
      { name: 'checked_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'risk_level', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'risk_reasons', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'edd_done', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'edd_notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'source_of_funds', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'source_of_wealth', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'id_type', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'id_number_enc', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'id_expires_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'verification_method', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'electronic_check_ref', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'pep_outcome', type: 'TEXT', notNull: true, default: "'not_checked'", primaryKey: 0 },
      { name: 'sanctions_outcome', type: 'TEXT', notNull: true, default: "'not_checked'", primaryKey: 0 },
      { name: 'outcome', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'review_due_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'checked_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['checked_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'aml_checks_checked_by', unique: false, origin: 'index', columns: ['checked_by'], partial: true, sql: 'CREATE INDEX aml_checks_checked_by ON aml_checks(checked_by) WHERE checked_by IS NOT NULL' },
      { name: 'aml_checks_client', unique: false, origin: 'index', columns: ['client_id', 'checked_on', 'id'], partial: false, sql: 'CREATE INDEX aml_checks_client ON aml_checks(client_id, checked_on, id)' },
      { name: 'aml_checks_review', unique: false, origin: 'index', columns: ['review_due_on'], partial: false, sql: 'CREATE INDEX aml_checks_review ON aml_checks(review_due_on)' }
    ]
  },
  {
    name: 'app_meta',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'key', type: 'TEXT', notNull: true, default: null, primaryKey: 1 },
      { name: 'value', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [],
    indexes: [
      { name: 'sqlite_autoindex_app_meta_1', unique: true, origin: 'primary key', columns: ['key'], partial: false, sql: null }
    ]
  },
  {
    name: 'assistant_conversations',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'user_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'title', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['user_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'assistant_conversations_client', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX assistant_conversations_client ON assistant_conversations(client_id) WHERE client_id IS NOT NULL' },
      { name: 'assistant_conversations_user', unique: false, origin: 'index', columns: ['user_id', 'updated_at'], partial: false, sql: 'CREATE INDEX assistant_conversations_user ON assistant_conversations(user_id, updated_at)' }
    ]
  },
  {
    name: 'assistant_messages',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'conversation_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'role', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'content', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'tool_calls_json', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'model', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['conversation_id'], table: 'assistant_conversations', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'assistant_messages_conversation', unique: false, origin: 'index', columns: ['conversation_id', 'id'], partial: false, sql: 'CREATE INDEX assistant_messages_conversation ON assistant_messages(conversation_id, id)' }
    ]
  },
  {
    name: 'audit_log',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'actor_kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'actor_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'actor_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'action', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'entity', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'entity_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'summary', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'before_json', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'after_json', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'prev_hash', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'hash', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 }
    ],
    foreignKeys: [],
    indexes: [
      { name: 'audit_log_actor', unique: false, origin: 'index', columns: ['actor_id', 'id'], partial: false, sql: 'CREATE INDEX audit_log_actor ON audit_log(actor_id, id)' },
      { name: 'audit_log_client', unique: false, origin: 'index', columns: ['client_id', 'id'], partial: true, sql: 'CREATE INDEX audit_log_client ON audit_log(client_id, id) WHERE client_id IS NOT NULL' },
      { name: 'audit_log_entity', unique: false, origin: 'index', columns: ['entity', 'entity_id'], partial: false, sql: 'CREATE INDEX audit_log_entity ON audit_log(entity, entity_id)' },
      { name: 'audit_log_time', unique: false, origin: 'index', columns: ['created_at'], partial: false, sql: 'CREATE INDEX audit_log_time ON audit_log(created_at)' },
      { name: 'sqlite_autoindex_audit_log_1', unique: true, origin: 'unique', columns: ['hash'], partial: false, sql: null }
    ]
  },
  {
    name: 'backup_document_hashes',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'rel', type: 'TEXT', notNull: true, default: null, primaryKey: 1 },
      { name: 'size', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'mtime_ms', type: 'REAL', notNull: true, default: null, primaryKey: 0 },
      { name: 'ctime_ms', type: 'REAL', notNull: true, default: null, primaryKey: 0 },
      { name: 'sha256', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [],
    indexes: [
      { name: 'sqlite_autoindex_backup_document_hashes_1', unique: true, origin: 'primary key', columns: ['rel'], partial: false, sql: null }
    ]
  },
  {
    name: 'backups',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'file_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'file_path', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'folder', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'bytes', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'key_fingerprint', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'app_version', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'schema_version', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'clients', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'documents', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'documents_bytes', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'documents_missing', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'new_documents', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'made_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'tested_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'test_ok', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'test_summary', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'test_problems', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'tested_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'client_folders', type: 'TEXT', notNull: true, default: "'none'", primaryKey: 0 },
      { name: 'client_files', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'client_files_bytes', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'client_files_missing', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['made_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['tested_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'backups_created', unique: false, origin: 'index', columns: ['created_at'], partial: false, sql: 'CREATE INDEX backups_created ON backups(created_at)' },
      { name: 'backups_kind', unique: false, origin: 'index', columns: ['kind', 'created_at'], partial: false, sql: 'CREATE INDEX backups_kind ON backups(kind, created_at)' },
      { name: 'sqlite_autoindex_backups_1', unique: true, origin: 'unique', columns: ['file_path'], partial: false, sql: null }
    ]
  },
  {
    name: 'ch_changes',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'company_number', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'source', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'category', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'red_flag', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'summary', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'detail', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'change_key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'published_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'found_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'ch_changes_client', unique: false, origin: 'index', columns: ['client_id', 'found_at'], partial: false, sql: 'CREATE INDEX ch_changes_client ON ch_changes(client_id, found_at)' },
      { name: 'ch_changes_company', unique: false, origin: 'index', columns: ['company_number', 'found_at'], partial: false, sql: 'CREATE INDEX ch_changes_company ON ch_changes(company_number, found_at)' },
      { name: 'ch_changes_found', unique: false, origin: 'index', columns: ['found_at'], partial: false, sql: 'CREATE INDEX ch_changes_found ON ch_changes(found_at)' },
      { name: 'sqlite_autoindex_ch_changes_1', unique: true, origin: 'unique', columns: ['change_key'], partial: false, sql: null }
    ]
  },
  {
    name: 'ch_company_state',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'company_number', type: 'TEXT', notNull: true, default: null, primaryKey: 1 },
      { name: 'company_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status_detail', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'accounts_next_due', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'accounts_overdue', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_accounts_made_up_to', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'cs_next_due', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'cs_overdue', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'cs_last_made_up_to', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'registered_office', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'has_insolvency_history', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'has_charges', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'profile_json', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'checked_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'problem', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [],
    indexes: [
      { name: 'sqlite_autoindex_ch_company_state_1', unique: true, origin: 'primary key', columns: ['company_number'], partial: false, sql: null }
    ]
  },
  {
    name: 'client_contacts',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'role', type: 'TEXT', notNull: true, default: "'contact'", primaryKey: 0 },
      { name: 'email', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'phone', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'mobile', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'is_primary', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'ch_personal_code', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'date_of_birth', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'address_line1', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'address_line2', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'town', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'county', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'postcode', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'country', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'position', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'idv_status', type: 'TEXT', notNull: true, default: "'unknown'", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_contacts_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX client_contacts_client ON client_contacts(client_id)' },
      { name: 'client_contacts_one_primary', unique: true, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE UNIQUE INDEX client_contacts_one_primary ON client_contacts(client_id) WHERE is_primary = 1' }
    ]
  },
  {
    name: 'client_file_tags',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'file_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 1 },
      { name: 'tag_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 2 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['file_id'], table: 'client_files', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['tag_id'], table: 'file_tags', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_file_tags_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX client_file_tags_created_by ON client_file_tags(created_by) WHERE created_by IS NOT NULL' },
      { name: 'client_file_tags_tag', unique: false, origin: 'index', columns: ['tag_id'], partial: false, sql: 'CREATE INDEX client_file_tags_tag ON client_file_tags(tag_id)' },
      { name: 'sqlite_autoindex_client_file_tags_1', unique: true, origin: 'primary key', columns: ['file_id', 'tag_id'], partial: false, sql: null }
    ]
  },
  {
    name: 'client_files',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'folder_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'rel_path', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'file_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'size_bytes', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'modified_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'os_file_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sha256', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'present'", primaryKey: 0 },
      { name: 'missing_since', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'source', type: 'TEXT', notNull: true, default: "'folder'", primaryKey: 0 },
      { name: 'document_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'added_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['folder_id'], table: 'file_folders', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['document_id'], table: 'documents', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['added_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_files_added_by', unique: false, origin: 'index', columns: ['added_by'], partial: true, sql: 'CREATE INDEX client_files_added_by ON client_files(added_by) WHERE added_by IS NOT NULL' },
      { name: 'client_files_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX client_files_created_by ON client_files(created_by) WHERE created_by IS NOT NULL' },
      { name: 'client_files_document', unique: false, origin: 'index', columns: ['document_id'], partial: true, sql: 'CREATE INDEX client_files_document ON client_files(document_id) WHERE document_id IS NOT NULL' },
      { name: 'client_files_file_id', unique: false, origin: 'index', columns: ['os_file_id'], partial: true, sql: 'CREATE INDEX client_files_file_id ON client_files(os_file_id) WHERE os_file_id IS NOT NULL' },
      { name: 'client_files_folder', unique: false, origin: 'index', columns: ['folder_id', 'state'], partial: false, sql: 'CREATE INDEX client_files_folder ON client_files(folder_id, state)' },
      { name: 'client_files_place', unique: true, origin: 'index', columns: ['folder_id', 'rel_path'], partial: true, sql: "CREATE UNIQUE INDEX client_files_place ON client_files(folder_id, rel_path) WHERE state = 'present'" },
      { name: 'client_files_sha', unique: false, origin: 'index', columns: ['sha256'], partial: true, sql: 'CREATE INDEX client_files_sha ON client_files(sha256) WHERE sha256 IS NOT NULL' },
      { name: 'client_files_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX client_files_updated_by ON client_files(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'client_identifiers',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'value', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'issuer', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'context', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'issued_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'valid_to', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'active'", primaryKey: 0 },
      { name: 'note_verdict', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_identifiers_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX client_identifiers_client ON client_identifiers(client_id)' },
      { name: 'client_identifiers_value', unique: false, origin: 'index', columns: ['value'], partial: false, sql: 'CREATE INDEX client_identifiers_value ON client_identifiers(value)' },
      { name: 'sqlite_autoindex_client_identifiers_1', unique: true, origin: 'unique', columns: ['client_id', 'kind', 'value'], partial: false, sql: null }
    ]
  },
  {
    name: 'client_income_sources',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'detail', type: 'TEXT', notNull: true, default: "''", primaryKey: 0 },
      { name: 'active', type: 'INTEGER', notNull: true, default: '1', primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_income_sources_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX client_income_sources_client ON client_income_sources(client_id)' },
      { name: 'sqlite_autoindex_client_income_sources_1', unique: true, origin: 'unique', columns: ['client_id', 'kind', 'detail'], partial: false, sql: null }
    ]
  },
  {
    name: 'client_links',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'from_client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'to_client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'basis', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['from_client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['to_client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_links_to', unique: false, origin: 'index', columns: ['to_client_id'], partial: false, sql: 'CREATE INDEX client_links_to ON client_links(to_client_id)' },
      { name: 'sqlite_autoindex_client_links_1', unique: true, origin: 'unique', columns: ['from_client_id', 'to_client_id', 'kind'], partial: false, sql: null }
    ]
  },
  {
    name: 'client_members',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'utr', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'nino_enc', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'date_of_birth', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'share_basis_points', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'capital_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'appointed_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'resigned_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'email', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'phone', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_members_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX client_members_client ON client_members(client_id)' }
    ]
  },
  {
    name: 'client_onboarding_files',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'step_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_file_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'file_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['step_id'], table: 'client_onboarding_steps', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_file_id'], table: 'client_files', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_onboarding_files_client_file', unique: false, origin: 'index', columns: ['client_file_id'], partial: true, sql: 'CREATE INDEX client_onboarding_files_client_file ON client_onboarding_files(client_file_id) WHERE client_file_id IS NOT NULL' },
      { name: 'client_onboarding_files_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX client_onboarding_files_created_by ON client_onboarding_files(created_by) WHERE created_by IS NOT NULL' },
      { name: 'client_onboarding_files_once', unique: true, origin: 'index', columns: ['step_id', 'client_file_id'], partial: true, sql: 'CREATE UNIQUE INDEX client_onboarding_files_once ON client_onboarding_files(step_id, client_file_id) WHERE client_file_id IS NOT NULL' },
      { name: 'client_onboarding_files_step', unique: false, origin: 'index', columns: ['step_id'], partial: false, sql: 'CREATE INDEX client_onboarding_files_step ON client_onboarding_files(step_id)' }
    ]
  },
  {
    name: 'client_onboarding_steps',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'onboarding_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'position', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'label', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'about', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'asked', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'required', type: 'INTEGER', notNull: true, default: '1', primaryKey: 0 },
      { name: 'expected_days', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'waits_for', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'outstanding'", primaryKey: 0 },
      { name: 'open_since', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'settled_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'settled_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_asked_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'times_asked', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'stalled_told_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['onboarding_id'], table: 'client_onboardings', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['settled_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_onboarding_steps_once', unique: true, origin: 'index', columns: ['onboarding_id', 'key'], partial: false, sql: 'CREATE UNIQUE INDEX client_onboarding_steps_once ON client_onboarding_steps(onboarding_id, key)' },
      { name: 'client_onboarding_steps_settled_by', unique: false, origin: 'index', columns: ['settled_by'], partial: true, sql: 'CREATE INDEX client_onboarding_steps_settled_by ON client_onboarding_steps(settled_by) WHERE settled_by IS NOT NULL' }
    ]
  },
  {
    name: 'client_onboardings',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'open'", primaryKey: 0 },
      { name: 'started_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'ended_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'override_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'steps_left', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_onboardings_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX client_onboardings_client ON client_onboardings(client_id)' },
      { name: 'client_onboardings_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX client_onboardings_created_by ON client_onboardings(created_by) WHERE created_by IS NOT NULL' },
      { name: 'client_onboardings_open', unique: true, origin: 'index', columns: ['client_id'], partial: true, sql: "CREATE UNIQUE INDEX client_onboardings_open ON client_onboardings(client_id) WHERE state = 'open'" },
      { name: 'client_onboardings_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX client_onboardings_updated_by ON client_onboardings(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'client_other_names',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'name_key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: "'also_known_as'", primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_other_names_key', unique: false, origin: 'index', columns: ['name_key'], partial: false, sql: 'CREATE INDEX client_other_names_key ON client_other_names(name_key)' },
      { name: 'sqlite_autoindex_client_other_names_1', unique: true, origin: 'unique', columns: ['client_id', 'name_key'], partial: false, sql: null }
    ]
  },
  {
    name: 'client_services',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'frequency', type: 'TEXT', notNull: true, default: "'annual'", primaryKey: 0 },
      { name: 'fee_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'starts_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'ends_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'active', type: 'INTEGER', notNull: true, default: '1', primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'client_services_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX client_services_client ON client_services(client_id)' },
      { name: 'client_services_service', unique: false, origin: 'index', columns: ['service'], partial: true, sql: 'CREATE INDEX client_services_service ON client_services(service) WHERE active = 1' }
    ]
  },
  {
    name: 'clients',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'code', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'trading_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'type', type: 'TEXT', notNull: true, default: "'company'", primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'active'", primaryKey: 0 },
      { name: 'company_number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'company_status', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'incorporation_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'year_end_month', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'year_end_day', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'utr', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'ct_utr', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'nino_enc', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'vat_number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'vat_stagger', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'vat_scheme', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'mtd_vat', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'paye_ref', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'accounts_office_ref', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'ch_auth_code_enc', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'email', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'phone', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'address_line1', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'address_line2', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'town', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'county', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'postcode', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'country', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'assigned_to', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'partner_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'engagement_letter_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'relationship_ended_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'fee_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'legacy_ref', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'date_of_birth', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'charity_number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'website', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'vat_registered_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'ceased_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'trading_ceased_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['assigned_to'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['partner_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'clients_assigned', unique: false, origin: 'index', columns: ['assigned_to'], partial: false, sql: 'CREATE INDEX clients_assigned ON clients(assigned_to)' },
      { name: 'clients_company_number', unique: false, origin: 'index', columns: ['company_number'], partial: true, sql: 'CREATE INDEX clients_company_number ON clients(company_number) WHERE company_number IS NOT NULL' },
      { name: 'clients_legacy_ref', unique: false, origin: 'index', columns: ['legacy_ref'], partial: true, sql: 'CREATE INDEX clients_legacy_ref ON clients(legacy_ref) WHERE legacy_ref IS NOT NULL' },
      { name: 'clients_name', unique: false, origin: 'index', columns: ['name'], partial: false, sql: 'CREATE INDEX clients_name ON clients(name COLLATE NOCASE)' },
      { name: 'clients_partner', unique: false, origin: 'index', columns: ['partner_id'], partial: false, sql: 'CREATE INDEX clients_partner ON clients(partner_id)' },
      { name: 'clients_status', unique: false, origin: 'index', columns: ['status'], partial: false, sql: 'CREATE INDEX clients_status ON clients(status)' },
      { name: 'clients_type', unique: false, origin: 'index', columns: ['type'], partial: false, sql: 'CREATE INDEX clients_type ON clients(type)' },
      { name: 'clients_updated', unique: false, origin: 'index', columns: ['updated_at'], partial: false, sql: 'CREATE INDEX clients_updated ON clients(updated_at)' },
      { name: 'sqlite_autoindex_clients_1', unique: true, origin: 'unique', columns: ['code'], partial: false, sql: null }
    ]
  },
  {
    name: 'communication_files',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'communication_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_file_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'file_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'size_bytes', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'part', type: 'TEXT', notNull: true, default: "'file'", primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['communication_id'], table: 'communications', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_file_id'], table: 'client_files', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'communication_files_client_file', unique: false, origin: 'index', columns: ['client_file_id'], partial: true, sql: 'CREATE INDEX communication_files_client_file ON communication_files(client_file_id) WHERE client_file_id IS NOT NULL' },
      { name: 'communication_files_communication', unique: false, origin: 'index', columns: ['communication_id'], partial: false, sql: 'CREATE INDEX communication_files_communication ON communication_files(communication_id)' }
    ]
  },
  {
    name: 'communication_returns',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'communication_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'returned_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'address', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['communication_id'], table: 'communications', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_communication_returns_1', unique: true, origin: 'unique', columns: ['communication_id'], partial: false, sql: null }
    ]
  },
  {
    name: 'communications',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'channel', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'direction', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'subject', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'logged'", primaryKey: 0 },
      { name: 'recipients', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sent_via', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'message_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'error', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'template_key', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'happened_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'duration_minutes', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'with_whom', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'follow_up_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'follow_up_done_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'follow_up_done_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'author_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['follow_up_done_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['author_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'communications_author', unique: false, origin: 'index', columns: ['author_id'], partial: false, sql: 'CREATE INDEX communications_author ON communications(author_id)' },
      { name: 'communications_client_time', unique: false, origin: 'index', columns: ['client_id', 'happened_at'], partial: false, sql: 'CREATE INDEX communications_client_time ON communications(client_id, happened_at)' },
      { name: 'communications_follow_up', unique: false, origin: 'index', columns: ['follow_up_on'], partial: true, sql: 'CREATE INDEX communications_follow_up ON communications(follow_up_on) WHERE follow_up_on IS NOT NULL AND follow_up_done_at IS NULL' },
      { name: 'communications_message', unique: false, origin: 'index', columns: ['message_id'], partial: true, sql: 'CREATE INDEX communications_message ON communications(message_id) WHERE message_id IS NOT NULL' },
      { name: 'communications_time', unique: false, origin: 'index', columns: ['happened_at'], partial: false, sql: 'CREATE INDEX communications_time ON communications(happened_at)' }
    ]
  },
  {
    name: 'credential_consents',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'given_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'method', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'evidence', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'scope', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'recorded_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'recorded_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'withdrawn_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'withdrawn_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['recorded_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['withdrawn_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' }
    ],
    indexes: [
      { name: 'credential_consents_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX credential_consents_client ON credential_consents(client_id)' },
      { name: 'credential_consents_one_active', unique: true, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE UNIQUE INDEX credential_consents_one_active ON credential_consents(client_id) WHERE withdrawn_on IS NULL' }
    ]
  },
  {
    name: 'credential_secrets',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'credential_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'field', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'label', type: 'TEXT', notNull: true, default: "''", primaryKey: 0 },
      { name: 'secret_enc', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'key_version', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'reveal_count', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'last_revealed_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_revealed_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['credential_id'], table: 'credential_vault', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['key_version'], table: 'vault_keys', references: ['version'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['last_revealed_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'credential_secrets_credential', unique: false, origin: 'index', columns: ['credential_id'], partial: false, sql: 'CREATE INDEX credential_secrets_credential ON credential_secrets(credential_id)' },
      { name: 'sqlite_autoindex_credential_secrets_1', unique: true, origin: 'unique', columns: ['credential_id', 'field', 'label'], partial: false, sql: null }
    ]
  },
  {
    name: 'credential_vault',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'owner', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: "'other'", primaryKey: 0 },
      { name: 'platform', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'login_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'url', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'credential_vault_client', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX credential_vault_client ON credential_vault(client_id) WHERE client_id IS NOT NULL' },
      { name: 'credential_vault_kind', unique: false, origin: 'index', columns: ['kind'], partial: false, sql: 'CREATE INDEX credential_vault_kind ON credential_vault(kind)' }
    ]
  },
  {
    name: 'data_issues',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'dedupe_key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'source', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'severity', type: 'TEXT', notNull: true, default: "'warning'", primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'open'", primaryKey: 0 },
      { name: 'title', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'detail', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'entity', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'entity_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'field', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'resolved_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'resolved_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'waived_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'status_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'params_json', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['resolved_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['status_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'data_issues_client', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX data_issues_client ON data_issues(client_id) WHERE client_id IS NOT NULL' },
      { name: 'data_issues_entity', unique: false, origin: 'index', columns: ['entity', 'entity_id'], partial: false, sql: 'CREATE INDEX data_issues_entity ON data_issues(entity, entity_id)' },
      { name: 'data_issues_severity_open', unique: false, origin: 'index', columns: ['severity'], partial: true, sql: "CREATE INDEX data_issues_severity_open ON data_issues(severity) WHERE status IN ('open', 'in_progress')" },
      { name: 'data_issues_status', unique: false, origin: 'index', columns: ['status'], partial: false, sql: 'CREATE INDEX data_issues_status ON data_issues(status)' },
      { name: 'sqlite_autoindex_data_issues_1', unique: true, origin: 'unique', columns: ['dedupe_key'], partial: false, sql: null }
    ]
  },
  {
    name: 'deadlines',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'period_end', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'period_start', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'tax_year', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'source', type: 'TEXT', notNull: true, default: "''", primaryKey: 0 },
      { name: 'title', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'due_date', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'basis', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'rule', type: 'TEXT', notNull: true, default: "''", primaryKey: 0 },
      { name: 'origin', type: 'TEXT', notNull: true, default: "'generated'", primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'open'", primaryKey: 0 },
      { name: 'assignee_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'done_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'reference', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'not_needed_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'done_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'done_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'historic', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['assignee_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['done_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'deadlines_assignee', unique: false, origin: 'index', columns: ['assignee_id'], partial: false, sql: 'CREATE INDEX deadlines_assignee ON deadlines(assignee_id)' },
      { name: 'deadlines_client', unique: false, origin: 'index', columns: ['client_id', 'due_date'], partial: false, sql: 'CREATE INDEX deadlines_client ON deadlines(client_id, due_date)' },
      { name: 'deadlines_done_by', unique: false, origin: 'index', columns: ['done_by'], partial: true, sql: 'CREATE INDEX deadlines_done_by ON deadlines(done_by) WHERE done_by IS NOT NULL' },
      { name: 'deadlines_historic', unique: false, origin: 'index', columns: ['client_id', 'period_end'], partial: true, sql: 'CREATE INDEX deadlines_historic ON deadlines(client_id, period_end) WHERE historic = 1' },
      { name: 'deadlines_open_due', unique: false, origin: 'index', columns: ['due_date'], partial: true, sql: "CREATE INDEX deadlines_open_due ON deadlines(due_date) WHERE status = 'open'" },
      { name: 'sqlite_autoindex_deadlines_1', unique: true, origin: 'unique', columns: ['client_id', 'kind', 'period_end', 'source'], partial: false, sql: null }
    ]
  },
  {
    name: 'documents',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'file_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'rel_path', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'category', type: 'TEXT', notNull: true, default: "'general'", primaryKey: 0 },
      { name: 'size_bytes', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'added_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['added_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'documents_added_by', unique: false, origin: 'index', columns: ['added_by'], partial: false, sql: 'CREATE INDEX documents_added_by ON documents(added_by)' },
      { name: 'documents_client', unique: false, origin: 'index', columns: ['client_id', 'created_at'], partial: false, sql: 'CREATE INDEX documents_client ON documents(client_id, created_at)' },
      { name: 'sqlite_autoindex_documents_1', unique: true, origin: 'unique', columns: ['rel_path'], partial: false, sql: null }
    ]
  },
  {
    name: 'email_templates',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'channel', type: 'TEXT', notNull: true, default: "'both'", primaryKey: 0 },
      { name: 'subject', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'built_in', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_email_templates_1', unique: true, origin: 'unique', columns: ['key'], partial: false, sql: null }
    ]
  },
  {
    name: 'enquiries',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'type', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'contact_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'email', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'phone', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'company_number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'source', type: 'TEXT', notNull: true, default: "'other'", primaryKey: 0 },
      { name: 'source_detail', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'wants', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'new'", primaryKey: 0 },
      { name: 'lost_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'lost_note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'lost_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'erase_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'owner_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'folder_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'won_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['owner_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['folder_id'], table: 'file_folders', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'enquiries_client', unique: true, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE UNIQUE INDEX enquiries_client ON enquiries(client_id) WHERE client_id IS NOT NULL' },
      { name: 'enquiries_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX enquiries_created_by ON enquiries(created_by) WHERE created_by IS NOT NULL' },
      { name: 'enquiries_erase', unique: false, origin: 'index', columns: ['erase_on'], partial: true, sql: 'CREATE INDEX enquiries_erase ON enquiries(erase_on) WHERE erase_on IS NOT NULL' },
      { name: 'enquiries_folder', unique: true, origin: 'index', columns: ['folder_id'], partial: true, sql: 'CREATE UNIQUE INDEX enquiries_folder ON enquiries(folder_id) WHERE folder_id IS NOT NULL' },
      { name: 'enquiries_open', unique: false, origin: 'index', columns: ['status', 'updated_at'], partial: false, sql: 'CREATE INDEX enquiries_open ON enquiries(status, updated_at)' },
      { name: 'enquiries_owner', unique: false, origin: 'index', columns: ['owner_id'], partial: true, sql: 'CREATE INDEX enquiries_owner ON enquiries(owner_id) WHERE owner_id IS NOT NULL' },
      { name: 'enquiries_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX enquiries_updated_by ON enquiries(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'enquiry_entries',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'enquiry_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'direction', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'subject', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: true, default: "''", primaryKey: 0 },
      { name: 'moved_to', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'happened_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'duration_minutes', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'author_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['enquiry_id'], table: 'enquiries', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['author_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'enquiry_entries_author', unique: false, origin: 'index', columns: ['author_id'], partial: true, sql: 'CREATE INDEX enquiry_entries_author ON enquiry_entries(author_id) WHERE author_id IS NOT NULL' },
      { name: 'enquiry_entries_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX enquiry_entries_created_by ON enquiry_entries(created_by) WHERE created_by IS NOT NULL' },
      { name: 'enquiry_entries_time', unique: false, origin: 'index', columns: ['enquiry_id', 'happened_at'], partial: false, sql: 'CREATE INDEX enquiry_entries_time ON enquiry_entries(enquiry_id, happened_at)' },
      { name: 'enquiry_entries_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX enquiry_entries_updated_by ON enquiry_entries(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'file_folders',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'kind', type: 'TEXT', notNull: true, default: "'client'", primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'folder_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'made_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'seen_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'missing_since', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'file_folders_client', unique: true, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE UNIQUE INDEX file_folders_client ON file_folders(client_id) WHERE client_id IS NOT NULL' },
      { name: 'file_folders_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX file_folders_created_by ON file_folders(created_by) WHERE created_by IS NOT NULL' },
      { name: 'file_folders_name', unique: true, origin: 'index', columns: ['kind', 'folder_name'], partial: false, sql: 'CREATE UNIQUE INDEX file_folders_name ON file_folders(kind, folder_name COLLATE NOCASE)' },
      { name: 'file_folders_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX file_folders_updated_by ON file_folders(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'file_scans',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'cause', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'started_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'finished_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'complete', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'folders', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'files', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'added', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'changed', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'moved', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'missing', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'back', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'left_over', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'problem', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'pc_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'started_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['started_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'file_scans_started', unique: false, origin: 'index', columns: ['started_at'], partial: false, sql: 'CREATE INDEX file_scans_started ON file_scans(started_at)' },
      { name: 'file_scans_started_by', unique: false, origin: 'index', columns: ['started_by'], partial: true, sql: 'CREATE INDEX file_scans_started_by ON file_scans(started_by) WHERE started_by IS NOT NULL' }
    ]
  },
  {
    name: 'file_tags',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'colour', type: 'TEXT', notNull: true, default: "'neutral'", primaryKey: 0 },
      { name: 'parent_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: "'custom'", primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['parent_id'], table: 'file_tags', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'file_tags_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX file_tags_created_by ON file_tags(created_by) WHERE created_by IS NOT NULL' },
      { name: 'file_tags_name', unique: true, origin: 'index', columns: [null, null], partial: false, sql: 'CREATE UNIQUE INDEX file_tags_name ON file_tags(coalesce(parent_id, 0), lower(name))' },
      { name: 'file_tags_parent', unique: false, origin: 'index', columns: ['parent_id'], partial: true, sql: 'CREATE INDEX file_tags_parent ON file_tags(parent_id) WHERE parent_id IS NOT NULL' },
      { name: 'file_tags_ready_made', unique: true, origin: 'index', columns: ['kind'], partial: true, sql: "CREATE UNIQUE INDEX file_tags_ready_made ON file_tags(kind) WHERE parent_id IS NULL AND kind <> 'custom'" },
      { name: 'file_tags_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX file_tags_updated_by ON file_tags(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'firm',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'trading_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'address_line1', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'address_line2', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'town', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'county', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'postcode', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'country', type: 'TEXT', notNull: true, default: "'United Kingdom'", primaryKey: 0 },
      { name: 'email', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'phone', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'website', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'company_number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'vat_number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'utr', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'paye_ref', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: []
  },
  {
    name: 'group_message_clients',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'group_message_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'address', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'subject', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'waiting'", primaryKey: 0 },
      { name: 'left_out_for', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'problem', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'tried_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'communication_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['group_message_id'], table: 'group_messages', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['communication_id'], table: 'communications', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'group_message_clients_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX group_message_clients_client ON group_message_clients(client_id)' },
      { name: 'group_message_clients_communication', unique: false, origin: 'index', columns: ['communication_id'], partial: true, sql: 'CREATE INDEX group_message_clients_communication ON group_message_clients(communication_id) WHERE communication_id IS NOT NULL' },
      { name: 'group_message_clients_once', unique: true, origin: 'index', columns: ['group_message_id', 'client_id'], partial: false, sql: 'CREATE UNIQUE INDEX group_message_clients_once ON group_message_clients(group_message_id, client_id)' }
    ]
  },
  {
    name: 'group_messages',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'channel', type: 'TEXT', notNull: true, default: "'email'", primaryKey: 0 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'template_key', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'subject', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'chosen', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'sending'", primaryKey: 0 },
      { name: 'paused_for', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'started_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'finished_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'group_messages_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX group_messages_created_by ON group_messages(created_by) WHERE created_by IS NOT NULL' },
      { name: 'group_messages_open', unique: false, origin: 'index', columns: ['started_at'], partial: true, sql: "CREATE INDEX group_messages_open ON group_messages(started_at) WHERE state IN ('sending', 'paused')" },
      { name: 'group_messages_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX group_messages_updated_by ON group_messages(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'group_opt_outs',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'group_opt_outs_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX group_opt_outs_created_by ON group_opt_outs(created_by) WHERE created_by IS NOT NULL' },
      { name: 'group_opt_outs_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX group_opt_outs_updated_by ON group_opt_outs(updated_by) WHERE updated_by IS NOT NULL' },
      { name: 'sqlite_autoindex_group_opt_outs_1', unique: true, origin: 'unique', columns: ['client_id'], partial: false, sql: null }
    ]
  },
  {
    name: 'hmrc_api_log',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'requested_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'run_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'connection_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'user_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'api', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'api_version', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'method', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'path_template', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'error_code', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'correlation_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'duration_ms', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'attempt', type: 'INTEGER', notNull: true, default: '1', primaryKey: 0 },
      { name: 'connection_method', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'omitted_headers', type: 'TEXT', notNull: true, default: "'[]'", primaryKey: 0 },
      { name: 'deprecation', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sunset', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'test_scenario', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['connection_id'], table: 'hmrc_connections', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['user_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'hmrc_api_log_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX hmrc_api_log_client ON hmrc_api_log(client_id)' },
      { name: 'hmrc_api_log_connection', unique: false, origin: 'index', columns: ['connection_id'], partial: false, sql: 'CREATE INDEX hmrc_api_log_connection ON hmrc_api_log(connection_id)' },
      { name: 'hmrc_api_log_requested', unique: false, origin: 'index', columns: ['environment', 'requested_at'], partial: false, sql: 'CREATE INDEX hmrc_api_log_requested ON hmrc_api_log(environment, requested_at)' },
      { name: 'hmrc_api_log_run', unique: false, origin: 'index', columns: ['run_id'], partial: true, sql: 'CREATE INDEX hmrc_api_log_run ON hmrc_api_log(run_id) WHERE run_id IS NOT NULL' },
      { name: 'hmrc_api_log_user', unique: false, origin: 'index', columns: ['user_id'], partial: false, sql: 'CREATE INDEX hmrc_api_log_user ON hmrc_api_log(user_id)' }
    ]
  },
  {
    name: 'hmrc_connections',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'arn', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'scopes', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'refresh_token_enc', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'granted_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'grant_expires_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'last_refreshed_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'connected'", primaryKey: 0 },
      { name: 'connected_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'refresh_lease_owner', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'refresh_lease_started_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['connected_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'hmrc_connections_connected_by', unique: false, origin: 'index', columns: ['connected_by'], partial: false, sql: 'CREATE INDEX hmrc_connections_connected_by ON hmrc_connections(connected_by)' },
      { name: 'hmrc_connections_status', unique: false, origin: 'index', columns: ['environment', 'status'], partial: false, sql: 'CREATE INDEX hmrc_connections_status ON hmrc_connections(environment, status)' },
      { name: 'sqlite_autoindex_hmrc_connections_1', unique: true, origin: 'unique', columns: ['environment', 'arn'], partial: false, sql: null }
    ]
  },
  {
    name: 'hmrc_invitations',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'invitation_id', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'agent_type', type: 'TEXT', notNull: true, default: "'main'", primaryKey: 0 },
      { name: 'connection_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'pending'", primaryKey: 0 },
      { name: 'client_link', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'expires_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['connection_id'], table: 'hmrc_connections', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'hmrc_invitations_client', unique: false, origin: 'index', columns: ['client_id', 'created_at'], partial: false, sql: 'CREATE INDEX hmrc_invitations_client ON hmrc_invitations(client_id, created_at)' },
      { name: 'hmrc_invitations_connection', unique: false, origin: 'index', columns: ['connection_id'], partial: false, sql: 'CREATE INDEX hmrc_invitations_connection ON hmrc_invitations(connection_id)' },
      { name: 'hmrc_invitations_status', unique: false, origin: 'index', columns: ['environment', 'status', 'expires_on'], partial: false, sql: 'CREATE INDEX hmrc_invitations_status ON hmrc_invitations(environment, status, expires_on)' },
      { name: 'sqlite_autoindex_hmrc_invitations_1', unique: true, origin: 'unique', columns: ['environment', 'invitation_id'], partial: false, sql: null }
    ]
  },
  {
    name: 'hmrc_payment_journeys',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'regime', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'reference_kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'amount_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'journey_id', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'InProgress'", primaryKey: 0 },
      { name: 'started_by', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'started_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'status_checked_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['started_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' }
    ],
    indexes: [
      { name: 'hmrc_payment_journeys_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'started_at'], partial: false, sql: 'CREATE INDEX hmrc_payment_journeys_client ON hmrc_payment_journeys(client_id, environment, started_at)' },
      { name: 'hmrc_payment_journeys_in_progress', unique: false, origin: 'index', columns: ['environment', 'status_checked_at'], partial: true, sql: "CREATE INDEX hmrc_payment_journeys_in_progress ON hmrc_payment_journeys(environment, status_checked_at) WHERE status = 'InProgress'" },
      { name: 'hmrc_payment_journeys_journey', unique: true, origin: 'index', columns: ['environment', 'journey_id'], partial: false, sql: 'CREATE UNIQUE INDEX hmrc_payment_journeys_journey ON hmrc_payment_journeys(environment, journey_id)' },
      { name: 'hmrc_payment_journeys_started_by', unique: false, origin: 'index', columns: ['started_by'], partial: false, sql: 'CREATE INDEX hmrc_payment_journeys_started_by ON hmrc_payment_journeys(started_by)' }
    ]
  },
  {
    name: 'hmrc_relationships',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'connection_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'identifier_fp', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'agent_type', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'unknown'", primaryKey: 0 },
      { name: 'state_since', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'last_attempt_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_good_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'next_check_after', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'failures_in_a_row', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'last_error_code', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'identity_confirmed_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'identity_confirmed_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'feeds_deadlines', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'identity_confirmed_fp', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['connection_id'], table: 'hmrc_connections', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['identity_confirmed_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'hmrc_relationships_confirmed_by', unique: false, origin: 'index', columns: ['identity_confirmed_by'], partial: true, sql: 'CREATE INDEX hmrc_relationships_confirmed_by ON hmrc_relationships(identity_confirmed_by) WHERE identity_confirmed_by IS NOT NULL' },
      { name: 'hmrc_relationships_connection', unique: false, origin: 'index', columns: ['connection_id'], partial: false, sql: 'CREATE INDEX hmrc_relationships_connection ON hmrc_relationships(connection_id)' },
      { name: 'hmrc_relationships_due', unique: false, origin: 'index', columns: ['environment', 'service', 'next_check_after'], partial: false, sql: 'CREATE INDEX hmrc_relationships_due ON hmrc_relationships(environment, service, next_check_after)' },
      { name: 'sqlite_autoindex_hmrc_relationships_1', unique: true, origin: 'unique', columns: ['client_id', 'service', 'connection_id'], partial: false, sql: null }
    ]
  },
  {
    name: 'hmrc_snapshots',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'run_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'endpoint', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'request_key', type: 'TEXT', notNull: true, default: "''", primaryKey: 0 },
      { name: 'window_from', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'window_to', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'content_hash', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'parser_version', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'pending'", primaryKey: 0 },
      { name: 'reject_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'fetched_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'decided_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['run_id'], table: 'hmrc_sync_runs', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'hmrc_snapshots_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'endpoint', 'request_key', 'state'], partial: false, sql: 'CREATE INDEX hmrc_snapshots_client ON hmrc_snapshots(client_id, environment, endpoint, request_key, state)' },
      { name: 'hmrc_snapshots_one_accepted', unique: true, origin: 'index', columns: ['client_id', 'environment', 'endpoint', 'request_key'], partial: true, sql: "CREATE UNIQUE INDEX hmrc_snapshots_one_accepted ON hmrc_snapshots(client_id, environment, endpoint, request_key) WHERE state = 'accepted'" },
      { name: 'hmrc_snapshots_run', unique: false, origin: 'index', columns: ['run_id'], partial: false, sql: 'CREATE INDEX hmrc_snapshots_run ON hmrc_snapshots(run_id)' }
    ]
  },
  {
    name: 'hmrc_submission_log',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'period_end', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'tax_year', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'submitted_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'reference', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'outcome', type: 'TEXT', notNull: true, default: "'accepted'", primaryKey: 0 },
      { name: 'amount_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'deadline_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'submitted_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['deadline_id'], table: 'deadlines', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['submitted_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'hmrc_submission_log_by', unique: false, origin: 'index', columns: ['submitted_by'], partial: false, sql: 'CREATE INDEX hmrc_submission_log_by ON hmrc_submission_log(submitted_by)' },
      { name: 'hmrc_submission_log_client', unique: false, origin: 'index', columns: ['client_id', 'submitted_on'], partial: false, sql: 'CREATE INDEX hmrc_submission_log_client ON hmrc_submission_log(client_id, submitted_on)' },
      { name: 'hmrc_submission_log_one_per_deadline', unique: true, origin: 'index', columns: ['deadline_id'], partial: true, sql: 'CREATE UNIQUE INDEX hmrc_submission_log_one_per_deadline ON hmrc_submission_log(deadline_id) WHERE deadline_id IS NOT NULL' },
      { name: 'hmrc_submission_log_submitted', unique: false, origin: 'index', columns: ['submitted_on'], partial: false, sql: 'CREATE INDEX hmrc_submission_log_submitted ON hmrc_submission_log(submitted_on)' }
    ]
  },
  {
    name: 'hmrc_sync_client_results',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'run_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'outcome', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'error_code', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'calls', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'obligations_seen', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'added', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'closed', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'moved', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'reversioned', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'superseded', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'removed', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'flagged', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'held', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'diff', type: 'TEXT', notNull: true, default: "'[]'", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['run_id'], table: 'hmrc_sync_runs', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'hmrc_sync_client_results_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'run_id'], partial: false, sql: 'CREATE INDEX hmrc_sync_client_results_client ON hmrc_sync_client_results(client_id, environment, run_id)' },
      { name: 'sqlite_autoindex_hmrc_sync_client_results_1', unique: true, origin: 'unique', columns: ['run_id', 'client_id', 'service'], partial: false, sql: null }
    ]
  },
  {
    name: 'hmrc_sync_runs',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'trigger_kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'pc_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'started_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'heartbeat_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'finished_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'outcome', type: 'TEXT', notNull: true, default: "'running'", primaryKey: 0 },
      { name: 'stop_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'clients_due', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'clients_done', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'calls', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'throttled', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'server_errors', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'added', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'closed', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'moved', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'reversioned', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'superseded', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'removed', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'flagged', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'held', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'rules_version', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'parser_version', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'app_version', type: 'TEXT', notNull: true, default: null, primaryKey: 0 }
    ],
    foreignKeys: [],
    indexes: [
      { name: 'hmrc_sync_runs_running', unique: false, origin: 'index', columns: ['environment', 'heartbeat_at'], partial: true, sql: "CREATE INDEX hmrc_sync_runs_running ON hmrc_sync_runs(environment, heartbeat_at) WHERE outcome = 'running'" },
      { name: 'hmrc_sync_runs_started', unique: false, origin: 'index', columns: ['environment', 'started_at'], partial: false, sql: 'CREATE INDEX hmrc_sync_runs_started ON hmrc_sync_runs(environment, started_at)' }
    ]
  },
  {
    name: 'import_batches',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'batch_uid', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'adapter_id', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'adapter_version', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'source_system', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'file_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'file_sha256', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'file_size', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'plan_date', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'plan_fingerprint', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'stats_json', type: 'TEXT', notNull: true, default: "'{}'", primaryKey: 0 },
      { name: 'committed_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'committed_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'undone_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'undone_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['committed_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['undone_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' }
    ],
    indexes: [
      { name: 'import_batches_committed_by', unique: false, origin: 'index', columns: ['committed_by'], partial: true, sql: 'CREATE INDEX import_batches_committed_by ON import_batches(committed_by) WHERE committed_by IS NOT NULL' },
      { name: 'import_batches_status', unique: false, origin: 'index', columns: ['status', 'id'], partial: false, sql: 'CREATE INDEX import_batches_status ON import_batches(status, id)' },
      { name: 'import_batches_undone_by', unique: false, origin: 'index', columns: ['undone_by'], partial: true, sql: 'CREATE INDEX import_batches_undone_by ON import_batches(undone_by) WHERE undone_by IS NOT NULL' },
      { name: 'sqlite_autoindex_import_batches_1', unique: true, origin: 'unique', columns: ['batch_uid'], partial: false, sql: null }
    ]
  },
  {
    name: 'import_changes',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'batch_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'entity_table', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'entity_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'external_key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'action', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'before_json', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'after_json', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'link_created', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'prev_link_json', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['batch_id'], table: 'import_batches', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' }
    ],
    indexes: [
      { name: 'import_changes_batch', unique: false, origin: 'index', columns: ['batch_id', 'id'], partial: false, sql: 'CREATE INDEX import_changes_batch ON import_changes(batch_id, id)' },
      { name: 'import_changes_entity', unique: false, origin: 'index', columns: ['entity_table', 'entity_id'], partial: false, sql: 'CREATE INDEX import_changes_entity ON import_changes(entity_table, entity_id)' }
    ]
  },
  {
    name: 'import_held_rows',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'source_system', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'external_key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'source_sheet', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'source_row', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'source_id', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_ref', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'match_words', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'payload_enc', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'held'", primaryKey: 0 },
      { name: 'expires_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'contact_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'resolved_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'resolved_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['contact_id'], table: 'client_contacts', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['resolved_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'import_held_rows_client', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX import_held_rows_client ON import_held_rows(client_id) WHERE client_id IS NOT NULL' },
      { name: 'import_held_rows_contact', unique: false, origin: 'index', columns: ['contact_id'], partial: true, sql: 'CREATE INDEX import_held_rows_contact ON import_held_rows(contact_id) WHERE contact_id IS NOT NULL' },
      { name: 'import_held_rows_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX import_held_rows_created_by ON import_held_rows(created_by) WHERE created_by IS NOT NULL' },
      { name: 'import_held_rows_expiry', unique: false, origin: 'index', columns: ['status', 'expires_on'], partial: false, sql: 'CREATE INDEX import_held_rows_expiry ON import_held_rows(status, expires_on)' },
      { name: 'import_held_rows_resolved_by', unique: false, origin: 'index', columns: ['resolved_by'], partial: true, sql: 'CREATE INDEX import_held_rows_resolved_by ON import_held_rows(resolved_by) WHERE resolved_by IS NOT NULL' },
      { name: 'import_held_rows_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX import_held_rows_updated_by ON import_held_rows(updated_by) WHERE updated_by IS NOT NULL' },
      { name: 'sqlite_autoindex_import_held_rows_1', unique: true, origin: 'unique', columns: ['source_system', 'external_key'], partial: false, sql: null }
    ]
  },
  {
    name: 'import_links',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'source_system', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'entity_table', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'external_key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'entity_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'snapshot_json', type: 'TEXT', notNull: true, default: "'{}'", primaryKey: 0 },
      { name: 'first_batch_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_batch_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['first_batch_id'], table: 'import_batches', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['last_batch_id'], table: 'import_batches', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' }
    ],
    indexes: [
      { name: 'import_links_entity', unique: false, origin: 'index', columns: ['entity_table', 'entity_id'], partial: false, sql: 'CREATE INDEX import_links_entity ON import_links(entity_table, entity_id)' },
      { name: 'sqlite_autoindex_import_links_1', unique: true, origin: 'unique', columns: ['source_system', 'entity_table', 'external_key'], partial: false, sql: null }
    ]
  },
  {
    name: 'invites',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'token_hash', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'email', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'username', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'role', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'invited_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'expires_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'accepted_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'accepted_user_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'cancelled_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'cancelled_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['invited_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['accepted_user_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['cancelled_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'invites_open', unique: false, origin: 'index', columns: ['expires_at'], partial: true, sql: 'CREATE INDEX invites_open ON invites(expires_at) WHERE accepted_at IS NULL AND cancelled_at IS NULL' },
      { name: 'sqlite_autoindex_invites_1', unique: true, origin: 'unique', columns: ['token_hash'], partial: false, sql: null }
    ]
  },
  {
    name: 'invoice_lines',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'invoice_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'position', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'description', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'net_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'vat_rate', type: 'TEXT', notNull: true, default: "'standard'", primaryKey: 0 },
      { name: 'vat_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['invoice_id'], table: 'invoices', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_invoice_lines_1', unique: true, origin: 'unique', columns: ['invoice_id', 'position'], partial: false, sql: null }
    ]
  },
  {
    name: 'invoices',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: "'invoice'", primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'draft'", primaryKey: 0 },
      { name: 'number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'prefix', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sequence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'credits_invoice_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'invoice_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'due_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'reference', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'net_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'vat_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'gross_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'paid_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'cancelled_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'cancelled_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'issued_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'issued_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['credits_invoice_id'], table: 'invoices', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['issued_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'invoices_client', unique: false, origin: 'index', columns: ['client_id', 'invoice_date'], partial: false, sql: 'CREATE INDEX invoices_client ON invoices(client_id, invoice_date)' },
      { name: 'invoices_credits', unique: false, origin: 'index', columns: ['credits_invoice_id'], partial: true, sql: 'CREATE INDEX invoices_credits ON invoices(credits_invoice_id) WHERE credits_invoice_id IS NOT NULL' },
      { name: 'invoices_issued_by', unique: false, origin: 'index', columns: ['issued_by'], partial: true, sql: 'CREATE INDEX invoices_issued_by ON invoices(issued_by) WHERE issued_by IS NOT NULL' },
      { name: 'invoices_open_due', unique: false, origin: 'index', columns: ['due_date'], partial: true, sql: "CREATE INDEX invoices_open_due ON invoices(due_date) WHERE status = 'open'" },
      { name: 'invoices_sequence', unique: false, origin: 'index', columns: ['kind', 'sequence'], partial: true, sql: 'CREATE INDEX invoices_sequence ON invoices(kind, sequence) WHERE sequence IS NOT NULL' },
      { name: 'invoices_status', unique: false, origin: 'index', columns: ['status'], partial: false, sql: 'CREATE INDEX invoices_status ON invoices(status)' },
      { name: 'sqlite_autoindex_invoices_1', unique: true, origin: 'unique', columns: ['number'], partial: false, sql: null }
    ]
  },
  {
    name: 'itsa_biss',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'business_id', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'type_of_business', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'tax_year', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'income_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'expenses_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'additions_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'deductions_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'net_profit_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'taxable_profit_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'net_loss_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'taxable_loss_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_itsa_biss_1', unique: true, origin: 'unique', columns: ['client_id', 'environment', 'business_id', 'tax_year'], partial: false, sql: null }
    ]
  },
  {
    name: 'itsa_businesses',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'business_id', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'type_of_business', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'trading_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'commencement_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'cessation_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'accounting_type', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'quarterly_period_type', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'quarterly_type_tax_year', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'latency_end_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'latency_tax_year_1', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'latency_indicator_1', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'latency_tax_year_2', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'latency_indicator_2', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_itsa_businesses_1', unique: true, origin: 'unique', columns: ['client_id', 'environment', 'business_id'], partial: false, sql: null }
    ]
  },
  {
    name: 'itsa_calculations',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'calculation_id', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'calculation_type', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'tax_year', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'requested_by', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'triggered_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'calculated_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'outcome', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'summary', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'retrieved_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['triggered_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'itsa_calculations_calculation', unique: true, origin: 'index', columns: ['environment', 'calculation_id'], partial: false, sql: 'CREATE UNIQUE INDEX itsa_calculations_calculation ON itsa_calculations(environment, calculation_id)' },
      { name: 'itsa_calculations_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'tax_year', 'calculated_at'], partial: false, sql: 'CREATE INDEX itsa_calculations_client ON itsa_calculations(client_id, environment, tax_year, calculated_at)' },
      { name: 'itsa_calculations_triggered_by', unique: false, origin: 'index', columns: ['triggered_by'], partial: true, sql: 'CREATE INDEX itsa_calculations_triggered_by ON itsa_calculations(triggered_by) WHERE triggered_by IS NOT NULL' }
    ]
  },
  {
    name: 'itsa_obligations',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'tax_year', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'business_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'type_of_business', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'period_start', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'period_end', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'due_date', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'received_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'gone_since', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'itsa_obligations_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'period_end'], partial: false, sql: 'CREATE INDEX itsa_obligations_client ON itsa_obligations(client_id, environment, period_end)' },
      { name: 'itsa_obligations_open', unique: false, origin: 'index', columns: ['environment', 'due_date'], partial: true, sql: "CREATE INDEX itsa_obligations_open ON itsa_obligations(environment, due_date) WHERE status = 'open'" },
      { name: 'itsa_obligations_quarter', unique: true, origin: 'index', columns: ['client_id', 'environment', 'business_id', 'period_end'], partial: true, sql: "CREATE UNIQUE INDEX itsa_obligations_quarter ON itsa_obligations(client_id, environment, business_id, period_end) WHERE kind = 'quarterly'" },
      { name: 'itsa_obligations_tax_return', unique: true, origin: 'index', columns: ['client_id', 'environment', 'tax_year'], partial: true, sql: "CREATE UNIQUE INDEX itsa_obligations_tax_return ON itsa_obligations(client_id, environment, tax_year) WHERE kind = 'tax_return'" }
    ]
  },
  {
    name: 'itsa_status',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'tax_year', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'submitted_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'qualifying_income_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_itsa_status_1', unique: true, origin: 'unique', columns: ['client_id', 'environment', 'tax_year'], partial: false, sql: null }
    ]
  },
  {
    name: 'letter_lines',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'letter_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'position', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'label', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'about', type: 'TEXT', notNull: true, default: "''", primaryKey: 0 },
      { name: 'frequency', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'fee_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['letter_id'], table: 'letters', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'letter_lines_order', unique: true, origin: 'index', columns: ['letter_id', 'position'], partial: false, sql: 'CREATE UNIQUE INDEX letter_lines_order ON letter_lines(letter_id, position)' }
    ]
  },
  {
    name: 'letters',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'enquiry_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'title', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'plus_vat', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'draft'", primaryKey: 0 },
      { name: 'valid_until', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'to_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'to_email', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'to_address', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'made_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_file_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'file_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sent_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'message_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'closed_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'answer_file_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'answer_file_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'answer_note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['enquiry_id'], table: 'enquiries', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_file_id'], table: 'client_files', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['answer_file_id'], table: 'client_files', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'letters_answer_file', unique: false, origin: 'index', columns: ['answer_file_id'], partial: true, sql: 'CREATE INDEX letters_answer_file ON letters(answer_file_id) WHERE answer_file_id IS NOT NULL' },
      { name: 'letters_client', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX letters_client ON letters(client_id) WHERE client_id IS NOT NULL' },
      { name: 'letters_client_file', unique: false, origin: 'index', columns: ['client_file_id'], partial: true, sql: 'CREATE INDEX letters_client_file ON letters(client_file_id) WHERE client_file_id IS NOT NULL' },
      { name: 'letters_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX letters_created_by ON letters(created_by) WHERE created_by IS NOT NULL' },
      { name: 'letters_enquiry', unique: false, origin: 'index', columns: ['enquiry_id'], partial: true, sql: 'CREATE INDEX letters_enquiry ON letters(enquiry_id) WHERE enquiry_id IS NOT NULL' },
      { name: 'letters_message', unique: false, origin: 'index', columns: ['message_id'], partial: true, sql: 'CREATE INDEX letters_message ON letters(message_id) WHERE message_id IS NOT NULL' },
      { name: 'letters_open', unique: false, origin: 'index', columns: ['state'], partial: true, sql: "CREATE INDEX letters_open ON letters(state) WHERE state IN ('draft', 'ready', 'sent')" },
      { name: 'letters_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX letters_updated_by ON letters(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'licence_keys',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'key_id', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'serial', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'firm', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'term', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'issued_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'starts_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'valid_until', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'machine_bound', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'entered_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'entered_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'entered_by_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['entered_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'licence_keys_entered', unique: false, origin: 'index', columns: ['entered_at'], partial: false, sql: 'CREATE INDEX licence_keys_entered ON licence_keys(entered_at)' },
      { name: 'sqlite_autoindex_licence_keys_1', unique: true, origin: 'unique', columns: ['key_id'], partial: false, sql: null }
    ]
  },
  {
    name: 'licence_state',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'sealed', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [],
    indexes: []
  },
  {
    name: 'mailbox_folders',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'mailbox_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'role', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'path', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'uid_validity', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'last_uid', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'mark', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['mailbox_id'], table: 'mailboxes', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'mailbox_folders_role', unique: true, origin: 'index', columns: ['mailbox_id', 'role'], partial: false, sql: 'CREATE UNIQUE INDEX mailbox_folders_role ON mailbox_folders(mailbox_id, role)' }
    ]
  },
  {
    name: 'mailboxes',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'address', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'host', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'port', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'security', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'username', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'password_enc', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'reads_sent', type: 'INTEGER', notNull: true, default: '1', primaryKey: 0 },
      { name: 'read_from', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'paused', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'last_checked_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_read_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'problem', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: true, default: "'imap'", primaryKey: 0 },
      { name: 'account', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'mailboxes_account', unique: true, origin: 'index', columns: [null, null], partial: false, sql: 'CREATE UNIQUE INDEX mailboxes_account ON mailboxes(lower(host), lower(username))' },
      { name: 'mailboxes_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX mailboxes_created_by ON mailboxes(created_by) WHERE created_by IS NOT NULL' },
      { name: 'mailboxes_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX mailboxes_updated_by ON mailboxes(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'message_files',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'message_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'file_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'size_bytes', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'sha256', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'held'", primaryKey: 0 },
      { name: 'category', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_file_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'part', type: 'TEXT', notNull: true, default: "'file'", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['message_id'], table: 'messages', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_file_id'], table: 'client_files', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'message_files_client_file', unique: false, origin: 'index', columns: ['client_file_id'], partial: true, sql: 'CREATE INDEX message_files_client_file ON message_files(client_file_id) WHERE client_file_id IS NOT NULL' },
      { name: 'message_files_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX message_files_created_by ON message_files(created_by) WHERE created_by IS NOT NULL' },
      { name: 'message_files_message', unique: false, origin: 'index', columns: ['message_id'], partial: false, sql: 'CREATE INDEX message_files_message ON message_files(message_id)' },
      { name: 'message_files_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX message_files_updated_by ON message_files(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'message_senders',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'channel', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'sender_key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'shown_as', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'rule', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'turned_away', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'message_senders_client', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX message_senders_client ON message_senders(client_id) WHERE client_id IS NOT NULL' },
      { name: 'message_senders_created_by', unique: false, origin: 'index', columns: ['created_by'], partial: true, sql: 'CREATE INDEX message_senders_created_by ON message_senders(created_by) WHERE created_by IS NOT NULL' },
      { name: 'message_senders_key', unique: true, origin: 'index', columns: ['channel', 'sender_key'], partial: false, sql: 'CREATE UNIQUE INDEX message_senders_key ON message_senders(channel, sender_key)' },
      { name: 'message_senders_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX message_senders_updated_by ON message_senders(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'messages',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'channel', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'direction', type: 'TEXT', notNull: true, default: "'incoming'", primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'held'", primaryKey: 0 },
      { name: 'source', type: 'TEXT', notNull: true, default: "'hand'", primaryKey: 0 },
      { name: 'outside_id', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sender_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sender_address', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sender_key', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'subject', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'sent_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'delete_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'enquiry_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'communication_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'enquiry_entry_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'decided_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'decided_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'mailbox_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'answers_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'waits_for', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['enquiry_id'], table: 'enquiries', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['communication_id'], table: 'communications', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['enquiry_entry_id'], table: 'enquiry_entries', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['decided_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['mailbox_id'], table: 'mailboxes', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['answers_id'], table: 'communications', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'messages_answers', unique: false, origin: 'index', columns: ['answers_id'], partial: true, sql: 'CREATE INDEX messages_answers ON messages(answers_id) WHERE answers_id IS NOT NULL' },
      { name: 'messages_client', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX messages_client ON messages(client_id) WHERE client_id IS NOT NULL' },
      { name: 'messages_communication', unique: false, origin: 'index', columns: ['communication_id'], partial: true, sql: 'CREATE INDEX messages_communication ON messages(communication_id) WHERE communication_id IS NOT NULL' },
      { name: 'messages_decided_by', unique: false, origin: 'index', columns: ['decided_by'], partial: true, sql: 'CREATE INDEX messages_decided_by ON messages(decided_by) WHERE decided_by IS NOT NULL' },
      { name: 'messages_delete', unique: false, origin: 'index', columns: ['delete_on'], partial: true, sql: 'CREATE INDEX messages_delete ON messages(delete_on) WHERE delete_on IS NOT NULL' },
      { name: 'messages_enquiry', unique: false, origin: 'index', columns: ['enquiry_id'], partial: true, sql: 'CREATE INDEX messages_enquiry ON messages(enquiry_id) WHERE enquiry_id IS NOT NULL' },
      { name: 'messages_enquiry_entry', unique: false, origin: 'index', columns: ['enquiry_entry_id'], partial: true, sql: 'CREATE INDEX messages_enquiry_entry ON messages(enquiry_entry_id) WHERE enquiry_entry_id IS NOT NULL' },
      { name: 'messages_held', unique: false, origin: 'index', columns: ['sent_at'], partial: true, sql: "CREATE INDEX messages_held ON messages(sent_at) WHERE state = 'held'" },
      { name: 'messages_mailbox', unique: false, origin: 'index', columns: ['mailbox_id'], partial: true, sql: 'CREATE INDEX messages_mailbox ON messages(mailbox_id) WHERE mailbox_id IS NOT NULL' },
      { name: 'messages_outside', unique: true, origin: 'index', columns: ['channel', 'outside_id'], partial: true, sql: 'CREATE UNIQUE INDEX messages_outside ON messages(channel, outside_id) WHERE outside_id IS NOT NULL' },
      { name: 'messages_sender', unique: false, origin: 'index', columns: ['channel', 'sender_key'], partial: true, sql: "CREATE INDEX messages_sender ON messages(channel, sender_key) WHERE state = 'held'" }
    ]
  },
  {
    name: 'notification_seen',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'recipient', type: 'TEXT', notNull: true, default: null, primaryKey: 1 },
      { name: 'seen_key', type: 'TEXT', notNull: true, default: null, primaryKey: 2 },
      { name: 'seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [],
    indexes: [
      { name: 'notification_seen_time', unique: false, origin: 'index', columns: ['seen_at'], partial: false, sql: 'CREATE INDEX notification_seen_time ON notification_seen(seen_at)' },
      { name: 'sqlite_autoindex_notification_seen_1', unique: true, origin: 'primary key', columns: ['recipient', 'seen_key'], partial: false, sql: null }
    ]
  },
  {
    name: 'notifications',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'recipient_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'audience', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'severity', type: 'TEXT', notNull: true, default: "'info'", primaryKey: 0 },
      { name: 'title', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'body', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'subject_key', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'dedupe_key', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'route', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'route_params', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'read_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'done_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'done_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['recipient_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'notifications_audience', unique: false, origin: 'index', columns: ['audience', 'done_at'], partial: true, sql: 'CREATE INDEX notifications_audience ON notifications(audience, done_at) WHERE audience IS NOT NULL' },
      { name: 'notifications_client', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX notifications_client ON notifications(client_id) WHERE client_id IS NOT NULL' },
      { name: 'notifications_kind', unique: false, origin: 'index', columns: ['kind', 'done_at'], partial: false, sql: 'CREATE INDEX notifications_kind ON notifications(kind, done_at)' },
      { name: 'notifications_open_subject', unique: false, origin: 'index', columns: ['subject_key'], partial: true, sql: 'CREATE INDEX notifications_open_subject ON notifications(subject_key) WHERE done_at IS NULL' },
      { name: 'notifications_recipient', unique: false, origin: 'index', columns: ['recipient_id', 'done_at'], partial: false, sql: 'CREATE INDEX notifications_recipient ON notifications(recipient_id, done_at)' },
      { name: 'sqlite_autoindex_notifications_1', unique: true, origin: 'unique', columns: ['dedupe_key'], partial: false, sql: null }
    ]
  },
  {
    name: 'onboarding_marks',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'requirement', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'marked_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['marked_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_onboarding_marks_1', unique: true, origin: 'unique', columns: ['client_id', 'requirement'], partial: false, sql: null }
    ]
  },
  {
    name: 'payroll_scheme_years',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'scheme_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'tax_year', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'employees', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'cis_subcontractors', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'rti_status', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'payroll_file', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['scheme_id'], table: 'payroll_schemes', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_payroll_scheme_years_1', unique: true, origin: 'unique', columns: ['scheme_id', 'tax_year'], partial: false, sql: null }
    ]
  },
  {
    name: 'payroll_schemes',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'paye_reference', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'accounts_office_ref', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'frequency', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'running'", primaryKey: 0 },
      { name: 'payroll_contact_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'cis_contractor', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['payroll_contact_id'], table: 'client_contacts', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'payroll_schemes_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX payroll_schemes_client ON payroll_schemes(client_id)' },
      { name: 'payroll_schemes_contact', unique: false, origin: 'index', columns: ['payroll_contact_id'], partial: true, sql: 'CREATE INDEX payroll_schemes_contact ON payroll_schemes(payroll_contact_id) WHERE payroll_contact_id IS NOT NULL' },
      { name: 'payroll_schemes_one_reference', unique: true, origin: 'index', columns: ['client_id', null], partial: false, sql: 'CREATE UNIQUE INDEX payroll_schemes_one_reference ON payroll_schemes(client_id, upper(paye_reference))' }
    ]
  },
  {
    name: 'pension_schemes',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'provider', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'letter_code', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'duties_start_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'declaration_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'declaration_status', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_payment_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'pension_schemes_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX pension_schemes_client ON pension_schemes(client_id)' },
      { name: 'pension_schemes_letter_code', unique: true, origin: 'index', columns: ['letter_code'], partial: true, sql: 'CREATE UNIQUE INDEX pension_schemes_letter_code ON pension_schemes(letter_code) WHERE letter_code IS NOT NULL' }
    ]
  },
  {
    name: 'practice_identifiers',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'kind', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'value', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'issuer', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'context', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'issued_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'renewal_due', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'valid_to', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'note_verdict', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'note', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'practice_identifiers_renewal', unique: false, origin: 'index', columns: ['renewal_due'], partial: true, sql: 'CREATE INDEX practice_identifiers_renewal ON practice_identifiers(renewal_due) WHERE renewal_due IS NOT NULL' },
      { name: 'sqlite_autoindex_practice_identifiers_1', unique: true, origin: 'unique', columns: ['kind', 'value'], partial: false, sql: null }
    ]
  },
  {
    name: 'receipts',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'invoice_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'received_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'amount_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'method', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'reference', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'recorded_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['invoice_id'], table: 'invoices', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['recorded_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'receipts_client', unique: false, origin: 'index', columns: ['client_id', 'received_on'], partial: false, sql: 'CREATE INDEX receipts_client ON receipts(client_id, received_on)' },
      { name: 'receipts_invoice', unique: false, origin: 'index', columns: ['invoice_id'], partial: true, sql: 'CREATE INDEX receipts_invoice ON receipts(invoice_id) WHERE invoice_id IS NOT NULL' },
      { name: 'receipts_received', unique: false, origin: 'index', columns: ['received_on'], partial: false, sql: 'CREATE INDEX receipts_received ON receipts(received_on)' },
      { name: 'receipts_recorded_by', unique: false, origin: 'index', columns: ['recorded_by'], partial: true, sql: 'CREATE INDEX receipts_recorded_by ON receipts(recorded_by) WHERE recorded_by IS NOT NULL' }
    ]
  },
  {
    name: 'recovery_sheets',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'key_fingerprint', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'method', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'user_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'user_name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['user_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'recovery_sheets_key', unique: false, origin: 'index', columns: ['key_fingerprint', 'created_at'], partial: false, sql: 'CREATE INDEX recovery_sheets_key ON recovery_sheets(key_fingerprint, created_at)' }
    ]
  },
  {
    name: 'sa_account_snapshots',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'part', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'from_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'to_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'summary', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'details', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'retrieved_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'changed_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sa_account_snapshots_client', unique: true, origin: 'index', columns: ['client_id', 'environment', 'part'], partial: false, sql: 'CREATE UNIQUE INDEX sa_account_snapshots_client ON sa_account_snapshots(client_id, environment, part)' }
    ]
  },
  {
    name: 'sa_penalties',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'active_points', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'inactive_points', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'threshold', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'charges_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'lpp_posted_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'lpp_estimated_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'details', type: 'TEXT', notNull: true, default: "'{}'", primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sa_penalties_at_stake', unique: false, origin: 'index', columns: ['environment', 'client_id'], partial: true, sql: 'CREATE INDEX sa_penalties_at_stake ON sa_penalties(environment, client_id) WHERE active_points > 0 OR lpp_estimated_pence > 0' },
      { name: 'sqlite_autoindex_sa_penalties_1', unique: true, origin: 'unique', columns: ['client_id', 'environment'], partial: false, sql: null }
    ]
  },
  {
    name: 'sa_registrations',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'utr', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'registered'", primaryKey: 0 },
      { name: 'registered_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'business_description', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'filing_routes', type: 'TEXT', notNull: true, default: "'[]'", primaryKey: 0 },
      { name: 'first_year_on_file', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_year_on_file', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_sa_registrations_1', unique: true, origin: 'unique', columns: ['client_id'], partial: false, sql: null }
    ]
  },
  {
    name: 'schema_migrations',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'TEXT', notNull: true, default: null, primaryKey: 1 },
      { name: 'applied_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [],
    indexes: [
      { name: 'sqlite_autoindex_schema_migrations_1', unique: true, origin: 'primary key', columns: ['id'], partial: false, sql: null }
    ]
  },
  {
    name: 'sessions',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'TEXT', notNull: true, default: null, primaryKey: 1 },
      { name: 'user_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'started_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'ended_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'end_reason', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'second_factor_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['user_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sessions_open', unique: false, origin: 'index', columns: ['user_id'], partial: true, sql: 'CREATE INDEX sessions_open ON sessions(user_id) WHERE ended_at IS NULL' },
      { name: 'sessions_user', unique: false, origin: 'index', columns: ['user_id'], partial: false, sql: 'CREATE INDEX sessions_user ON sessions(user_id)' },
      { name: 'sqlite_autoindex_sessions_1', unique: true, origin: 'primary key', columns: ['id'], partial: false, sql: null }
    ]
  },
  {
    name: 'settings',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'group', type: 'TEXT', notNull: true, default: null, primaryKey: 1 },
      { name: 'key', type: 'TEXT', notNull: true, default: null, primaryKey: 2 },
      { name: 'value', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_settings_1', unique: true, origin: 'primary key', columns: ['group', 'key'], partial: false, sql: null }
    ]
  },
  {
    name: 'sign_in_events',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'username', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'user_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'outcome', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'detail', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['user_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'sign_in_events_time', unique: false, origin: 'index', columns: ['created_at'], partial: false, sql: 'CREATE INDEX sign_in_events_time ON sign_in_events(created_at)' },
      { name: 'sign_in_events_user', unique: false, origin: 'index', columns: ['user_id', 'created_at'], partial: false, sql: 'CREATE INDEX sign_in_events_user ON sign_in_events(user_id, created_at)' },
      { name: 'sign_in_events_username', unique: false, origin: 'index', columns: ['username', 'created_at'], partial: false, sql: 'CREATE INDEX sign_in_events_username ON sign_in_events(username COLLATE NOCASE, created_at)' }
    ]
  },
  {
    name: 'tasks',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'deadline_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'title', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'notes', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'assignee_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'due_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'priority', type: 'TEXT', notNull: true, default: "'normal'", primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: "'open'", primaryKey: 0 },
      { name: 'done_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'done_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['deadline_id'], table: 'deadlines', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['assignee_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['done_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'tasks_assignee', unique: false, origin: 'index', columns: ['assignee_id'], partial: false, sql: 'CREATE INDEX tasks_assignee ON tasks(assignee_id)' },
      { name: 'tasks_client', unique: false, origin: 'index', columns: ['client_id'], partial: false, sql: 'CREATE INDEX tasks_client ON tasks(client_id)' },
      { name: 'tasks_deadline', unique: false, origin: 'index', columns: ['deadline_id'], partial: true, sql: 'CREATE INDEX tasks_deadline ON tasks(deadline_id) WHERE deadline_id IS NOT NULL' },
      { name: 'tasks_done', unique: false, origin: 'index', columns: ['done_at'], partial: true, sql: 'CREATE INDEX tasks_done ON tasks(done_at) WHERE done_at IS NOT NULL' },
      { name: 'tasks_open_due', unique: false, origin: 'index', columns: ['due_date'], partial: true, sql: "CREATE INDEX tasks_open_due ON tasks(due_date) WHERE status IN ('open', 'in_progress')" }
    ]
  },
  {
    name: 'user_totp',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'user_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'secret_enc', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'confirmed_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_used_step', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'reference', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['user_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_user_totp_1', unique: true, origin: 'unique', columns: ['reference'], partial: false, sql: null }
    ]
  },
  {
    name: 'users',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'username', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'name', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'email', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'role', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'password_hash', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'active', type: 'INTEGER', notNull: true, default: '1', primaryKey: 0 },
      { name: 'must_change_password', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'failed_sign_ins', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'locked_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'last_sign_in_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'password_changed_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'idle_minutes', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_users_1', unique: true, origin: 'unique', columns: ['username'], partial: false, sql: null },
      { name: 'users_role', unique: false, origin: 'index', columns: ['role'], partial: true, sql: 'CREATE INDEX users_role ON users(role) WHERE active = 1' }
    ]
  },
  {
    name: 'vat_customer_info',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'effective_registration_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'frs_category', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'frs_start_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'business_name', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_vat_customer_info_1', unique: true, origin: 'unique', columns: ['client_id', 'environment'], partial: false, sql: null }
    ]
  },
  {
    name: 'vat_liabilities',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'period_start', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'period_end', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'charge_type', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'original_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'outstanding_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'due_date', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'vat_liabilities_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'period_end'], partial: false, sql: 'CREATE INDEX vat_liabilities_client ON vat_liabilities(client_id, environment, period_end)' },
      { name: 'vat_liabilities_outstanding', unique: false, origin: 'index', columns: ['environment', 'due_date'], partial: true, sql: 'CREATE INDEX vat_liabilities_outstanding ON vat_liabilities(environment, due_date) WHERE outstanding_pence > 0' }
    ]
  },
  {
    name: 'vat_obligations',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'period_start', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'period_end', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'due_date', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'status', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'received_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'period_key', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'gone_since', type: 'TEXT', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_vat_obligations_1', unique: true, origin: 'unique', columns: ['client_id', 'environment', 'period_key'], partial: false, sql: null },
      { name: 'vat_obligations_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'period_end'], partial: false, sql: 'CREATE INDEX vat_obligations_client ON vat_obligations(client_id, environment, period_end)' },
      { name: 'vat_obligations_open', unique: false, origin: 'index', columns: ['environment', 'due_date'], partial: true, sql: "CREATE INDEX vat_obligations_open ON vat_obligations(environment, due_date) WHERE status = 'open'" }
    ]
  },
  {
    name: 'vat_payments',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'amount_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'received_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'vat_payments_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'received_on'], partial: false, sql: 'CREATE INDEX vat_payments_client ON vat_payments(client_id, environment, received_on)' }
    ]
  },
  {
    name: 'vat_penalties',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'active_points', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'inactive_points', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'threshold', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'charges_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'lpp_posted_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'lpp_estimated_pence', type: 'INTEGER', notNull: true, default: '0', primaryKey: 0 },
      { name: 'details', type: 'TEXT', notNull: true, default: "'{}'", primaryKey: 0 },
      { name: 'first_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'last_seen_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }
    ],
    indexes: [
      { name: 'sqlite_autoindex_vat_penalties_1', unique: true, origin: 'unique', columns: ['client_id', 'environment'], partial: false, sql: null },
      { name: 'vat_penalties_at_stake', unique: false, origin: 'index', columns: ['environment', 'client_id'], partial: true, sql: 'CREATE INDEX vat_penalties_at_stake ON vat_penalties(environment, client_id) WHERE active_points > 0 OR lpp_estimated_pence > 0' }
    ]
  },
  {
    name: 'vat_return_drafts',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'obligation_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box1_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box2_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box3_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box4_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box5_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box6_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box7_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box8_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box9_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_approved_on', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_approval_method', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'client_approval_document_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'prepared_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['obligation_id'], table: 'vat_obligations', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
      { columns: ['client_approval_document_id'], table: 'documents', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['prepared_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'vat_return_drafts_approval_document', unique: false, origin: 'index', columns: ['client_approval_document_id'], partial: true, sql: 'CREATE INDEX vat_return_drafts_approval_document ON vat_return_drafts(client_approval_document_id) WHERE client_approval_document_id IS NOT NULL' },
      { name: 'vat_return_drafts_obligation', unique: false, origin: 'index', columns: ['obligation_id'], partial: false, sql: 'CREATE INDEX vat_return_drafts_obligation ON vat_return_drafts(obligation_id)' },
      { name: 'vat_return_drafts_one', unique: true, origin: 'index', columns: ['client_id', 'environment', 'obligation_id'], partial: false, sql: 'CREATE UNIQUE INDEX vat_return_drafts_one ON vat_return_drafts(client_id, environment, obligation_id)' },
      { name: 'vat_return_drafts_prepared_by', unique: false, origin: 'index', columns: ['prepared_by'], partial: true, sql: 'CREATE INDEX vat_return_drafts_prepared_by ON vat_return_drafts(prepared_by) WHERE prepared_by IS NOT NULL' },
      { name: 'vat_return_drafts_updated_by', unique: false, origin: 'index', columns: ['updated_by'], partial: true, sql: 'CREATE INDEX vat_return_drafts_updated_by ON vat_return_drafts(updated_by) WHERE updated_by IS NOT NULL' }
    ]
  },
  {
    name: 'vat_returns',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'environment', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'obligation_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'deadline_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'box1_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box2_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box3_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box4_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box5_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box6_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box7_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box8_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'box9_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'payload_sha256', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'declaration_version', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'confirmed_by', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'confirmed_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_approved_on', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_approval_method', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'client_approval_document_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'state', type: 'TEXT', notNull: true, default: "'sending'", primaryKey: 0 },
      { name: 'processed_at', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'form_bundle_number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'payment_indicator', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'charge_ref_number', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'refusal_code', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['obligation_id'], table: 'vat_obligations', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['deadline_id'], table: 'deadlines', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['confirmed_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['client_approval_document_id'], table: 'documents', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'vat_returns_approval_document', unique: false, origin: 'index', columns: ['client_approval_document_id'], partial: true, sql: 'CREATE INDEX vat_returns_approval_document ON vat_returns(client_approval_document_id) WHERE client_approval_document_id IS NOT NULL' },
      { name: 'vat_returns_client', unique: false, origin: 'index', columns: ['client_id', 'environment', 'confirmed_at'], partial: false, sql: 'CREATE INDEX vat_returns_client ON vat_returns(client_id, environment, confirmed_at)' },
      { name: 'vat_returns_confirmed_by', unique: false, origin: 'index', columns: ['confirmed_by'], partial: false, sql: 'CREATE INDEX vat_returns_confirmed_by ON vat_returns(confirmed_by)' },
      { name: 'vat_returns_deadline', unique: false, origin: 'index', columns: ['deadline_id'], partial: true, sql: 'CREATE INDEX vat_returns_deadline ON vat_returns(deadline_id) WHERE deadline_id IS NOT NULL' },
      { name: 'vat_returns_obligation', unique: false, origin: 'index', columns: ['obligation_id', 'state'], partial: false, sql: 'CREATE INDEX vat_returns_obligation ON vat_returns(obligation_id, state)' },
      { name: 'vat_returns_one_accepted', unique: true, origin: 'index', columns: ['obligation_id'], partial: true, sql: "CREATE UNIQUE INDEX vat_returns_one_accepted ON vat_returns(obligation_id) WHERE state = 'accepted'" },
      { name: 'vat_returns_unsettled', unique: false, origin: 'index', columns: ['environment', 'state'], partial: true, sql: "CREATE INDEX vat_returns_unsettled ON vat_returns(environment, state) WHERE state IN ('sending', 'unknown')" }
    ]
  },
  {
    name: 'vault_keys',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'version', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'kdf', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'salt', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'n', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'r', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'p', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'verifier', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: []
  },
  {
    name: 'wip_entries',
    strict: true,
    withoutRowid: false,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
      { name: 'client_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'entry_date', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'kind', type: 'TEXT', notNull: true, default: "'time'", primaryKey: 0 },
      { name: 'description', type: 'TEXT', notNull: true, default: null, primaryKey: 0 },
      { name: 'service', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
      { name: 'minutes', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'rate_pence', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'value_pence', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
      { name: 'billable', type: 'INTEGER', notNull: true, default: '1', primaryKey: 0 },
      { name: 'person_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'invoice_id', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'created_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'updated_at', type: 'TEXT', notNull: true, default: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", primaryKey: 0 },
      { name: 'created_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 },
      { name: 'updated_by', type: 'INTEGER', notNull: false, default: null, primaryKey: 0 }
    ],
    foreignKeys: [
      { columns: ['client_id'], table: 'clients', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['person_id'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' },
      { columns: ['invoice_id'], table: 'invoices', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['created_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' },
      { columns: ['updated_by'], table: 'users', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'SET NULL' }
    ],
    indexes: [
      { name: 'wip_entries_client', unique: false, origin: 'index', columns: ['client_id', 'entry_date'], partial: false, sql: 'CREATE INDEX wip_entries_client ON wip_entries(client_id, entry_date)' },
      { name: 'wip_entries_invoice', unique: false, origin: 'index', columns: ['invoice_id'], partial: true, sql: 'CREATE INDEX wip_entries_invoice ON wip_entries(invoice_id) WHERE invoice_id IS NOT NULL' },
      { name: 'wip_entries_person', unique: false, origin: 'index', columns: ['person_id'], partial: true, sql: 'CREATE INDEX wip_entries_person ON wip_entries(person_id) WHERE person_id IS NOT NULL' },
      { name: 'wip_entries_unbilled', unique: false, origin: 'index', columns: ['client_id'], partial: true, sql: 'CREATE INDEX wip_entries_unbilled ON wip_entries(client_id) WHERE invoice_id IS NULL AND billable = 1' }
    ]
  }
]

/** A row of `accounting_periods`. */
export interface AccountingPeriodsRow {
  id: number
  client_id: number
  scope: string
  starts_on: string
  ends_on: string
  change: string
  reference_date: string | null
  notice_on: string | null
  reason: string
  evidence: string | null
  origin: string
  limit_exception: string | null
  limit_exception_reason: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
  ct_notice_served_on: string | null
}

/** A row of `agent_authorisations`. */
export interface AgentAuthorisationsRow {
  id: number
  client_id: number
  service: string
  method: string | null
  status: string
  requested_on: string | null
  code_posted_on: string | null
  code_received_on: string | null
  authorised_on: string | null
  expires_on: string | null
  removed_on: string | null
  code_enc: string | null
  code_key_version: number | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `aml_checks`. */
export interface AmlChecksRow {
  id: number
  client_id: number
  kind: string
  checked_on: string
  risk_level: string
  risk_reasons: string | null
  edd_done: number
  edd_notes: string | null
  source_of_funds: string | null
  source_of_wealth: string | null
  id_type: string | null
  id_number_enc: string | null
  id_expires_on: string | null
  verification_method: string | null
  electronic_check_ref: string | null
  pep_outcome: string
  sanctions_outcome: string
  outcome: string
  review_due_on: string
  notes: string | null
  checked_by: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `app_meta`. */
export interface AppMetaRow {
  key: string
  value: string
  created_at: string
  updated_at: string
}

/** A row of `assistant_conversations`. */
export interface AssistantConversationsRow {
  id: number
  user_id: number
  client_id: number | null
  title: string
  created_at: string
  updated_at: string
}

/** A row of `assistant_messages`. */
export interface AssistantMessagesRow {
  id: number
  conversation_id: number
  role: string
  content: string
  tool_calls_json: string | null
  model: string | null
  created_at: string
}

/** A row of `audit_log`. */
export interface AuditLogRow {
  id: number
  actor_kind: string
  actor_id: number | null
  actor_name: string
  action: string
  entity: string
  entity_id: string | null
  client_id: number | null
  summary: string | null
  before_json: string | null
  after_json: string | null
  prev_hash: string
  hash: string
  created_at: string
}

/** A row of `backup_document_hashes`. */
export interface BackupDocumentHashesRow {
  rel: string
  size: number
  mtime_ms: number
  ctime_ms: number
  sha256: string
  created_at: string
}

/** A row of `backups`. */
export interface BackupsRow {
  id: number
  file_name: string
  file_path: string
  folder: string
  kind: string
  bytes: number
  key_fingerprint: string
  app_version: string
  schema_version: string | null
  clients: number
  documents: number
  documents_bytes: number
  documents_missing: number
  new_documents: number
  note: string | null
  made_by: number | null
  tested_at: string | null
  test_ok: number | null
  test_summary: string | null
  test_problems: string | null
  tested_by: number | null
  created_at: string
  updated_at: string
  client_folders: string
  client_files: number
  client_files_bytes: number
  client_files_missing: number
}

/** A row of `ch_changes`. */
export interface ChChangesRow {
  id: number
  company_number: string
  client_id: number | null
  source: string
  category: string
  red_flag: number
  summary: string
  detail: string | null
  change_key: string
  published_at: string | null
  found_at: string
  created_at: string
}

/** A row of `ch_company_state`. */
export interface ChCompanyStateRow {
  company_number: string
  company_name: string | null
  status: string | null
  status_detail: string | null
  accounts_next_due: string | null
  accounts_overdue: number | null
  last_accounts_made_up_to: string | null
  cs_next_due: string | null
  cs_overdue: number | null
  cs_last_made_up_to: string | null
  registered_office: string | null
  has_insolvency_history: number | null
  has_charges: number | null
  profile_json: string | null
  checked_at: string
  problem: string | null
  created_at: string
  updated_at: string
}

/** A row of `client_contacts`. */
export interface ClientContactsRow {
  id: number
  client_id: number
  name: string
  role: string
  email: string | null
  phone: string | null
  mobile: string | null
  is_primary: number
  ch_personal_code: string | null
  date_of_birth: string | null
  address_line1: string | null
  address_line2: string | null
  town: string | null
  county: string | null
  postcode: string | null
  country: string | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
  position: string | null
  idv_status: string
}

/** A row of `client_file_tags`. */
export interface ClientFileTagsRow {
  file_id: number
  tag_id: number
  created_at: string
  created_by: number | null
}

/** A row of `client_files`. */
export interface ClientFilesRow {
  id: number
  folder_id: number
  rel_path: string
  file_name: string
  size_bytes: number
  modified_at: string | null
  os_file_id: string | null
  sha256: string | null
  state: string
  missing_since: string | null
  source: string
  document_id: number | null
  note: string | null
  added_by: number | null
  last_seen_at: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `client_identifiers`. */
export interface ClientIdentifiersRow {
  id: number
  client_id: number
  kind: string
  value: string
  issuer: string | null
  context: string | null
  issued_on: string | null
  valid_to: string | null
  status: string
  note_verdict: string | null
  note: string | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `client_income_sources`. */
export interface ClientIncomeSourcesRow {
  id: number
  client_id: number
  kind: string
  detail: string
  active: number
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `client_links`. */
export interface ClientLinksRow {
  id: number
  from_client_id: number
  to_client_id: number
  kind: string
  basis: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `client_members`. */
export interface ClientMembersRow {
  id: number
  client_id: number
  kind: string
  name: string
  utr: string | null
  nino_enc: string | null
  date_of_birth: string | null
  share_basis_points: number | null
  capital_pence: number | null
  appointed_on: string | null
  resigned_on: string | null
  email: string | null
  phone: string | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `client_onboarding_files`. */
export interface ClientOnboardingFilesRow {
  id: number
  step_id: number
  client_file_id: number | null
  file_name: string
  created_at: string
  created_by: number | null
}

/** A row of `client_onboarding_steps`. */
export interface ClientOnboardingStepsRow {
  id: number
  onboarding_id: number
  position: number
  key: string
  label: string
  about: string | null
  kind: string
  asked: string
  required: number
  expected_days: number
  waits_for: string | null
  state: string
  open_since: string | null
  reason: string | null
  settled_at: string | null
  settled_by: number | null
  last_asked_on: string | null
  times_asked: number
  stalled_told_at: string | null
  created_at: string
  updated_at: string
}

/** A row of `client_onboardings`. */
export interface ClientOnboardingsRow {
  id: number
  client_id: number
  state: string
  started_on: string
  ended_at: string | null
  override_reason: string | null
  steps_left: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `client_other_names`. */
export interface ClientOtherNamesRow {
  id: number
  client_id: number
  name: string
  name_key: string
  kind: string
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `client_services`. */
export interface ClientServicesRow {
  id: number
  client_id: number
  service: string
  frequency: string
  fee_pence: number | null
  starts_on: string | null
  ends_on: string | null
  active: number
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `clients`. */
export interface ClientsRow {
  id: number
  code: string
  name: string
  trading_name: string | null
  type: string
  status: string
  company_number: string | null
  company_status: string | null
  incorporation_date: string | null
  year_end_month: number | null
  year_end_day: number | null
  utr: string | null
  ct_utr: string | null
  nino_enc: string | null
  vat_number: string | null
  vat_stagger: string | null
  vat_scheme: string | null
  mtd_vat: number
  paye_ref: string | null
  accounts_office_ref: string | null
  ch_auth_code_enc: string | null
  email: string | null
  phone: string | null
  address_line1: string | null
  address_line2: string | null
  town: string | null
  county: string | null
  postcode: string | null
  country: string | null
  assigned_to: number | null
  partner_id: number | null
  engagement_letter_on: string | null
  relationship_ended_on: string | null
  fee_pence: number | null
  notes: string | null
  legacy_ref: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
  date_of_birth: string | null
  charity_number: string | null
  website: string | null
  vat_registered_on: string | null
  ceased_on: string | null
  trading_ceased_on: string | null
}

/** A row of `communication_files`. */
export interface CommunicationFilesRow {
  id: number
  communication_id: number
  client_file_id: number | null
  file_name: string
  size_bytes: number
  part: string
  created_at: string
}

/** A row of `communication_returns`. */
export interface CommunicationReturnsRow {
  id: number
  communication_id: number
  returned_at: string
  address: string | null
  reason: string | null
  created_at: string
}

/** A row of `communications`. */
export interface CommunicationsRow {
  id: number
  client_id: number
  channel: string
  direction: string | null
  subject: string | null
  body: string
  status: string
  recipients: string | null
  sent_via: string | null
  message_id: string | null
  error: string | null
  template_key: string | null
  happened_at: string
  duration_minutes: number | null
  with_whom: string | null
  follow_up_on: string | null
  follow_up_done_at: string | null
  follow_up_done_by: number | null
  author_id: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `credential_consents`. */
export interface CredentialConsentsRow {
  id: number
  client_id: number
  given_on: string
  method: string
  evidence: string | null
  scope: string | null
  notes: string | null
  recorded_by: number | null
  recorded_at: string
  withdrawn_on: string | null
  withdrawn_by: number | null
  created_at: string
}

/** A row of `credential_secrets`. */
export interface CredentialSecretsRow {
  id: number
  credential_id: number
  field: string
  label: string
  secret_enc: string
  key_version: number
  reveal_count: number
  last_revealed_at: string | null
  last_revealed_by: number | null
  created_at: string
  updated_at: string
}

/** A row of `credential_vault`. */
export interface CredentialVaultRow {
  id: number
  owner: string
  client_id: number | null
  kind: string
  platform: string
  login_id: string | null
  url: string | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `data_issues`. */
export interface DataIssuesRow {
  id: number
  dedupe_key: string
  source: string
  kind: string
  severity: string
  status: string
  title: string
  detail: string | null
  client_id: number | null
  entity: string | null
  entity_id: string | null
  field: string | null
  first_seen_at: string
  last_seen_at: string
  resolved_at: string | null
  resolved_by: number | null
  waived_reason: string | null
  created_at: string
  updated_at: string
  note: string | null
  status_by: number | null
  status_at: string | null
  params_json: string | null
}

/** A row of `deadlines`. */
export interface DeadlinesRow {
  id: number
  client_id: number
  kind: string
  period_end: string
  period_start: string | null
  tax_year: string | null
  source: string
  title: string | null
  due_date: string
  basis: string
  rule: string
  origin: string
  status: string
  assignee_id: number | null
  done_on: string | null
  reference: string | null
  not_needed_reason: string | null
  done_by: number | null
  done_at: string | null
  note: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
  historic: number
}

/** A row of `documents`. */
export interface DocumentsRow {
  id: number
  client_id: number
  file_name: string
  rel_path: string
  category: string
  size_bytes: number
  note: string | null
  added_by: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `email_templates`. */
export interface EmailTemplatesRow {
  id: number
  key: string
  name: string
  channel: string
  subject: string
  body: string
  built_in: number
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `enquiries`. */
export interface EnquiriesRow {
  id: number
  name: string
  type: string | null
  contact_name: string | null
  email: string | null
  phone: string | null
  company_number: string | null
  source: string
  source_detail: string | null
  wants: string | null
  status: string
  lost_reason: string | null
  lost_note: string | null
  lost_on: string | null
  erase_on: string | null
  owner_id: number | null
  folder_id: number | null
  client_id: number | null
  won_at: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `enquiry_entries`. */
export interface EnquiryEntriesRow {
  id: number
  enquiry_id: number
  kind: string
  direction: string | null
  subject: string | null
  body: string
  moved_to: string | null
  happened_at: string
  duration_minutes: number | null
  author_id: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `file_folders`. */
export interface FileFoldersRow {
  id: number
  kind: string
  client_id: number | null
  folder_name: string
  made_at: string | null
  seen_at: string | null
  missing_since: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `file_scans`. */
export interface FileScansRow {
  id: number
  cause: string
  started_at: string
  finished_at: string | null
  complete: number
  folders: number
  files: number
  added: number
  changed: number
  moved: number
  missing: number
  back: number
  left_over: number
  problem: string | null
  pc_name: string | null
  started_by: number | null
  created_at: string
  updated_at: string
}

/** A row of `file_tags`. */
export interface FileTagsRow {
  id: number
  name: string
  colour: string
  parent_id: number | null
  kind: string
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `firm`. */
export interface FirmRow {
  id: number
  name: string
  trading_name: string | null
  address_line1: string | null
  address_line2: string | null
  town: string | null
  county: string | null
  postcode: string | null
  country: string
  email: string | null
  phone: string | null
  website: string | null
  company_number: string | null
  vat_number: string | null
  utr: string | null
  paye_ref: string | null
  created_at: string
  updated_at: string
  updated_by: number | null
}

/** A row of `group_message_clients`. */
export interface GroupMessageClientsRow {
  id: number
  group_message_id: number
  client_id: number
  address: string | null
  subject: string | null
  body: string | null
  state: string
  left_out_for: string | null
  problem: string | null
  tried_at: string | null
  communication_id: number | null
  created_at: string
  updated_at: string
}

/** A row of `group_messages`. */
export interface GroupMessagesRow {
  id: number
  channel: string
  name: string
  template_key: string | null
  subject: string | null
  body: string
  chosen: string
  state: string
  paused_for: string | null
  started_at: string
  finished_at: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `group_opt_outs`. */
export interface GroupOptOutsRow {
  id: number
  client_id: number
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `hmrc_api_log`. */
export interface HmrcApiLogRow {
  id: number
  environment: string
  requested_at: string
  run_id: number | null
  connection_id: number | null
  user_id: number | null
  client_id: number | null
  api: string
  api_version: string
  method: string
  path_template: string
  status: number | null
  error_code: string | null
  correlation_id: string | null
  duration_ms: number
  attempt: number
  connection_method: string
  omitted_headers: string
  deprecation: string | null
  sunset: string | null
  test_scenario: string | null
  created_at: string
}

/** A row of `hmrc_connections`. */
export interface HmrcConnectionsRow {
  id: number
  environment: string
  arn: string
  scopes: string
  refresh_token_enc: string | null
  granted_at: string
  grant_expires_at: string
  last_refreshed_at: string | null
  status: string
  connected_by: number | null
  refresh_lease_owner: string | null
  refresh_lease_started_at: string | null
  created_at: string
  updated_at: string
}

/** A row of `hmrc_invitations`. */
export interface HmrcInvitationsRow {
  id: number
  environment: string
  invitation_id: string
  client_id: number
  service: string
  agent_type: string
  connection_id: number | null
  status: string
  client_link: string | null
  expires_on: string
  created_at: string
  updated_at: string
}

/** A row of `hmrc_payment_journeys`. */
export interface HmrcPaymentJourneysRow {
  id: number
  environment: string
  client_id: number
  regime: string
  reference_kind: string
  amount_pence: number
  journey_id: string
  status: string
  started_by: number
  started_at: string
  status_checked_at: string | null
  updated_at: string
}

/** A row of `hmrc_relationships`. */
export interface HmrcRelationshipsRow {
  id: number
  environment: string
  client_id: number
  service: string
  connection_id: number | null
  identifier_fp: string | null
  agent_type: string | null
  state: string
  state_since: string
  last_attempt_at: string | null
  last_good_at: string | null
  next_check_after: string | null
  failures_in_a_row: number
  last_error_code: string | null
  identity_confirmed_by: number | null
  identity_confirmed_at: string | null
  feeds_deadlines: number
  created_at: string
  updated_at: string
  identity_confirmed_fp: string | null
}

/** A row of `hmrc_snapshots`. */
export interface HmrcSnapshotsRow {
  id: number
  environment: string
  client_id: number
  service: string
  run_id: number | null
  endpoint: string
  request_key: string
  window_from: string | null
  window_to: string | null
  body: string
  content_hash: string
  parser_version: string
  state: string
  reject_reason: string | null
  fetched_at: string
  decided_at: string | null
}

/** A row of `hmrc_submission_log`. */
export interface HmrcSubmissionLogRow {
  id: number
  client_id: number
  kind: string
  period_end: string | null
  tax_year: string | null
  submitted_on: string
  reference: string | null
  outcome: string
  amount_pence: number | null
  notes: string | null
  deadline_id: number | null
  submitted_by: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `hmrc_sync_client_results`. */
export interface HmrcSyncClientResultsRow {
  id: number
  run_id: number
  environment: string
  client_id: number
  service: string
  outcome: string
  error_code: string | null
  calls: number
  obligations_seen: number
  added: number
  closed: number
  moved: number
  reversioned: number
  superseded: number
  removed: number
  flagged: number
  held: number
  diff: string
}

/** A row of `hmrc_sync_runs`. */
export interface HmrcSyncRunsRow {
  id: number
  environment: string
  trigger_kind: string
  pc_name: string
  started_at: string
  heartbeat_at: string
  finished_at: string | null
  outcome: string
  stop_reason: string | null
  clients_due: number
  clients_done: number
  calls: number
  throttled: number
  server_errors: number
  added: number
  closed: number
  moved: number
  reversioned: number
  superseded: number
  removed: number
  flagged: number
  held: number
  rules_version: string
  parser_version: string
  app_version: string
}

/** A row of `import_batches`. */
export interface ImportBatchesRow {
  id: number
  batch_uid: string
  adapter_id: string
  adapter_version: string
  source_system: string
  file_name: string
  file_sha256: string
  file_size: number
  plan_date: string
  plan_fingerprint: string
  status: string
  stats_json: string
  committed_at: string
  committed_by: number | null
  undone_at: string | null
  undone_by: number | null
  created_at: string
}

/** A row of `import_changes`. */
export interface ImportChangesRow {
  id: number
  batch_id: number
  entity_table: string
  entity_id: number
  external_key: string
  action: string
  before_json: string | null
  after_json: string | null
  link_created: number
  prev_link_json: string | null
  created_at: string
}

/** A row of `import_held_rows`. */
export interface ImportHeldRowsRow {
  id: number
  source_system: string
  external_key: string
  kind: string
  source_sheet: string
  source_row: number
  source_id: string
  client_ref: string | null
  match_words: string | null
  payload_enc: string | null
  status: string
  expires_on: string
  client_id: number | null
  contact_id: number | null
  resolved_at: string | null
  resolved_by: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `import_links`. */
export interface ImportLinksRow {
  id: number
  source_system: string
  entity_table: string
  external_key: string
  entity_id: number
  snapshot_json: string
  first_batch_id: number | null
  last_batch_id: number | null
  created_at: string
  updated_at: string
}

/** A row of `invites`. */
export interface InvitesRow {
  id: number
  token_hash: string
  name: string
  email: string | null
  username: string | null
  role: string
  invited_by: number | null
  expires_at: string
  accepted_at: string | null
  accepted_user_id: number | null
  cancelled_at: string | null
  cancelled_by: number | null
  created_at: string
  updated_at: string
}

/** A row of `invoice_lines`. */
export interface InvoiceLinesRow {
  id: number
  invoice_id: number
  position: number
  description: string
  service: string | null
  net_pence: number
  vat_rate: string
  vat_pence: number
  created_at: string
}

/** A row of `invoices`. */
export interface InvoicesRow {
  id: number
  client_id: number
  kind: string
  status: string
  number: string | null
  prefix: string | null
  sequence: number | null
  credits_invoice_id: number | null
  invoice_date: string | null
  due_date: string | null
  reference: string | null
  notes: string | null
  net_pence: number
  vat_pence: number
  gross_pence: number
  paid_on: string | null
  cancelled_reason: string | null
  cancelled_at: string | null
  issued_at: string | null
  issued_by: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `itsa_biss`. */
export interface ItsaBissRow {
  id: number
  environment: string
  client_id: number
  business_id: string
  type_of_business: string
  tax_year: string
  income_pence: number | null
  expenses_pence: number | null
  additions_pence: number | null
  deductions_pence: number | null
  net_profit_pence: number
  taxable_profit_pence: number
  net_loss_pence: number
  taxable_loss_pence: number
  first_seen_at: string
  last_seen_at: string
}

/** A row of `itsa_businesses`. */
export interface ItsaBusinessesRow {
  id: number
  environment: string
  client_id: number
  business_id: string
  type_of_business: string
  trading_name: string | null
  commencement_date: string | null
  cessation_date: string | null
  accounting_type: string | null
  quarterly_period_type: string | null
  quarterly_type_tax_year: string | null
  latency_end_date: string | null
  latency_tax_year_1: string | null
  latency_indicator_1: string | null
  latency_tax_year_2: string | null
  latency_indicator_2: string | null
  first_seen_at: string
  last_seen_at: string
}

/** A row of `itsa_calculations`. */
export interface ItsaCalculationsRow {
  id: number
  environment: string
  client_id: number
  calculation_id: string
  calculation_type: string
  tax_year: string
  requested_by: string
  triggered_by: number | null
  calculated_at: string
  outcome: string | null
  summary: string | null
  retrieved_at: string | null
  first_seen_at: string
  last_seen_at: string
}

/** A row of `itsa_obligations`. */
export interface ItsaObligationsRow {
  id: number
  environment: string
  client_id: number
  kind: string
  tax_year: string
  business_id: string | null
  type_of_business: string | null
  period_start: string
  period_end: string
  due_date: string
  status: string
  received_on: string | null
  first_seen_at: string
  last_seen_at: string
  gone_since: string | null
}

/** A row of `itsa_status`. */
export interface ItsaStatusRow {
  id: number
  environment: string
  client_id: number
  tax_year: string
  status: string
  status_reason: string | null
  submitted_on: string | null
  qualifying_income_pence: number | null
  first_seen_at: string
  last_seen_at: string
}

/** A row of `letter_lines`. */
export interface LetterLinesRow {
  id: number
  letter_id: number
  position: number
  service: string
  label: string
  about: string
  frequency: string
  fee_pence: number | null
}

/** A row of `letters`. */
export interface LettersRow {
  id: number
  kind: string
  client_id: number | null
  enquiry_id: number | null
  title: string
  body: string
  plus_vat: number
  state: string
  valid_until: string | null
  to_name: string | null
  to_email: string | null
  to_address: string | null
  made_at: string | null
  client_file_id: number | null
  file_name: string | null
  sent_on: string | null
  message_id: string | null
  closed_on: string | null
  answer_file_id: number | null
  answer_file_name: string | null
  answer_note: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `licence_keys`. */
export interface LicenceKeysRow {
  id: number
  key_id: string
  serial: string
  kind: string
  firm: string
  term: string
  issued_on: string
  starts_on: string
  valid_until: string
  machine_bound: number
  entered_at: string
  entered_by: number | null
  entered_by_name: string | null
  created_at: string
}

/** A row of `licence_state`. */
export interface LicenceStateRow {
  id: number
  sealed: string
  created_at: string
  updated_at: string
}

/** A row of `mailbox_folders`. */
export interface MailboxFoldersRow {
  id: number
  mailbox_id: number
  role: string
  path: string
  uid_validity: string
  last_uid: number
  created_at: string
  updated_at: string
  mark: string | null
}

/** A row of `mailboxes`. */
export interface MailboxesRow {
  id: number
  name: string
  address: string
  host: string
  port: number
  security: string
  username: string
  password_enc: string
  reads_sent: number
  read_from: string
  paused: number
  last_checked_at: string | null
  last_read_at: string | null
  problem: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
  service: string
  account: string | null
}

/** A row of `message_files`. */
export interface MessageFilesRow {
  id: number
  message_id: number
  file_name: string
  size_bytes: number
  sha256: string
  state: string
  category: string | null
  client_file_id: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
  part: string
}

/** A row of `message_senders`. */
export interface MessageSendersRow {
  id: number
  channel: string
  sender_key: string
  shown_as: string
  rule: string
  client_id: number | null
  turned_away: number
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `messages`. */
export interface MessagesRow {
  id: number
  channel: string
  direction: string
  state: string
  source: string
  outside_id: string | null
  sender_name: string | null
  sender_address: string | null
  sender_key: string | null
  subject: string | null
  body: string | null
  sent_at: string | null
  delete_on: string | null
  client_id: number | null
  enquiry_id: number | null
  communication_id: number | null
  enquiry_entry_id: number | null
  decided_at: string | null
  decided_by: number | null
  created_at: string
  updated_at: string
  mailbox_id: number | null
  answers_id: number | null
  waits_for: string | null
}

/** A row of `notification_seen`. */
export interface NotificationSeenRow {
  recipient: string
  seen_key: string
  seen_at: string
}

/** A row of `notifications`. */
export interface NotificationsRow {
  id: number
  recipient_id: number | null
  audience: string | null
  kind: string
  severity: string
  title: string
  body: string | null
  subject_key: string | null
  dedupe_key: string | null
  client_id: number | null
  route: string | null
  route_params: string | null
  read_at: string | null
  done_at: string | null
  done_reason: string | null
  created_at: string
  updated_at: string
}

/** A row of `onboarding_marks`. */
export interface OnboardingMarksRow {
  id: number
  client_id: number
  requirement: string
  status: string
  reason: string | null
  marked_by: number | null
  created_at: string
  updated_at: string
}

/** A row of `payroll_scheme_years`. */
export interface PayrollSchemeYearsRow {
  id: number
  scheme_id: number
  tax_year: string
  employees: number | null
  cis_subcontractors: number | null
  rti_status: string | null
  payroll_file: string | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `payroll_schemes`. */
export interface PayrollSchemesRow {
  id: number
  client_id: number
  paye_reference: string
  accounts_office_ref: string | null
  frequency: string | null
  status: string
  payroll_contact_id: number | null
  cis_contractor: number
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `pension_schemes`. */
export interface PensionSchemesRow {
  id: number
  client_id: number
  provider: string | null
  letter_code: string | null
  duties_start_date: string | null
  declaration_date: string | null
  declaration_status: string | null
  last_payment_date: string | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `practice_identifiers`. */
export interface PracticeIdentifiersRow {
  id: number
  kind: string
  value: string
  issuer: string | null
  context: string | null
  issued_on: string | null
  renewal_due: string | null
  valid_to: string | null
  note_verdict: string | null
  note: string | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `receipts`. */
export interface ReceiptsRow {
  id: number
  client_id: number
  invoice_id: number | null
  received_on: string
  amount_pence: number
  method: string | null
  reference: string | null
  notes: string | null
  recorded_by: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `recovery_sheets`. */
export interface RecoverySheetsRow {
  id: number
  key_fingerprint: string
  method: string
  user_id: number | null
  user_name: string
  created_at: string
}

/** A row of `sa_account_snapshots`. */
export interface SaAccountSnapshotsRow {
  id: number
  environment: string
  client_id: number
  part: string
  from_date: string | null
  to_date: string | null
  summary: string
  details: string
  retrieved_at: string
  changed_at: string
}

/** A row of `sa_penalties`. */
export interface SaPenaltiesRow {
  id: number
  environment: string
  client_id: number
  active_points: number
  inactive_points: number
  threshold: number | null
  charges_pence: number
  lpp_posted_pence: number
  lpp_estimated_pence: number
  details: string
  first_seen_at: string
  last_seen_at: string
}

/** A row of `sa_registrations`. */
export interface SaRegistrationsRow {
  id: number
  client_id: number
  utr: string | null
  status: string
  registered_on: string | null
  business_description: string | null
  filing_routes: string
  first_year_on_file: string | null
  last_year_on_file: string | null
  notes: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `schema_migrations`. */
export interface SchemaMigrationsRow {
  id: string
  applied_at: string
}

/** A row of `sessions`. */
export interface SessionsRow {
  id: string
  user_id: number
  started_at: string
  last_seen_at: string
  ended_at: string | null
  end_reason: string | null
  created_at: string
  second_factor_at: string | null
}

/** A row of `settings`. */
export interface SettingsRow {
  group: string
  key: string
  value: string
  created_at: string
  updated_at: string
  updated_by: number | null
}

/** A row of `sign_in_events`. */
export interface SignInEventsRow {
  id: number
  username: string
  user_id: number | null
  outcome: string
  detail: string | null
  created_at: string
}

/** A row of `tasks`. */
export interface TasksRow {
  id: number
  client_id: number | null
  deadline_id: number | null
  title: string
  notes: string | null
  assignee_id: number | null
  due_date: string | null
  priority: string
  status: string
  done_at: string | null
  done_by: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** A row of `user_totp`. */
export interface UserTotpRow {
  user_id: number
  secret_enc: string
  confirmed_at: string | null
  last_used_step: number | null
  reference: string
  created_at: string
  updated_at: string
}

/** A row of `users`. */
export interface UsersRow {
  id: number
  username: string
  name: string
  email: string | null
  role: string
  password_hash: string | null
  active: number
  must_change_password: number
  failed_sign_ins: number
  locked_at: string | null
  last_sign_in_at: string | null
  password_changed_at: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
  idle_minutes: number | null
}

/** A row of `vat_customer_info`. */
export interface VatCustomerInfoRow {
  id: number
  environment: string
  client_id: number
  effective_registration_date: string | null
  frs_category: string | null
  frs_start_date: string | null
  business_name: string | null
  first_seen_at: string
  last_seen_at: string
}

/** A row of `vat_liabilities`. */
export interface VatLiabilitiesRow {
  id: number
  environment: string
  client_id: number
  period_start: string | null
  period_end: string | null
  charge_type: string
  original_pence: number
  outstanding_pence: number | null
  due_date: string | null
  first_seen_at: string
  last_seen_at: string
}

/** A row of `vat_obligations`. */
export interface VatObligationsRow {
  id: number
  environment: string
  client_id: number
  period_start: string
  period_end: string
  due_date: string
  status: string
  received_on: string | null
  period_key: string
  first_seen_at: string
  last_seen_at: string
  gone_since: string | null
}

/** A row of `vat_payments`. */
export interface VatPaymentsRow {
  id: number
  environment: string
  client_id: number
  amount_pence: number
  received_on: string | null
  first_seen_at: string
  last_seen_at: string
}

/** A row of `vat_penalties`. */
export interface VatPenaltiesRow {
  id: number
  environment: string
  client_id: number
  active_points: number
  inactive_points: number
  threshold: number | null
  charges_pence: number
  lpp_posted_pence: number
  lpp_estimated_pence: number
  details: string
  first_seen_at: string
  last_seen_at: string
}

/** A row of `vat_return_drafts`. */
export interface VatReturnDraftsRow {
  id: number
  environment: string
  client_id: number
  obligation_id: number
  box1_pence: number | null
  box2_pence: number | null
  box3_pence: number | null
  box4_pence: number | null
  box5_pence: number | null
  box6_pence: number | null
  box7_pence: number | null
  box8_pence: number | null
  box9_pence: number | null
  client_approved_on: string | null
  client_approval_method: string | null
  client_approval_document_id: number | null
  prepared_by: number | null
  updated_by: number | null
  created_at: string
  updated_at: string
}

/** A row of `vat_returns`. */
export interface VatReturnsRow {
  id: number
  environment: string
  client_id: number
  obligation_id: number
  deadline_id: number | null
  box1_pence: number
  box2_pence: number
  box3_pence: number
  box4_pence: number
  box5_pence: number
  box6_pence: number
  box7_pence: number
  box8_pence: number
  box9_pence: number
  payload_sha256: string
  declaration_version: string
  confirmed_by: number
  confirmed_at: string
  client_approved_on: string
  client_approval_method: string
  client_approval_document_id: number | null
  state: string
  processed_at: string | null
  form_bundle_number: string | null
  payment_indicator: string | null
  charge_ref_number: string | null
  refusal_code: string | null
  created_at: string
  updated_at: string
}

/** A row of `vault_keys`. */
export interface VaultKeysRow {
  version: number
  kdf: string
  salt: string
  n: number
  r: number
  p: number
  verifier: string
  created_by: number | null
  created_at: string
}

/** A row of `wip_entries`. */
export interface WipEntriesRow {
  id: number
  client_id: number
  entry_date: string
  kind: string
  description: string
  service: string | null
  minutes: number | null
  rate_pence: number | null
  value_pence: number
  billable: number
  person_id: number | null
  invoice_id: number | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

/** Each table’s row type, by the table’s name. */
export interface Tables {
  accounting_periods: AccountingPeriodsRow
  agent_authorisations: AgentAuthorisationsRow
  aml_checks: AmlChecksRow
  app_meta: AppMetaRow
  assistant_conversations: AssistantConversationsRow
  assistant_messages: AssistantMessagesRow
  audit_log: AuditLogRow
  backup_document_hashes: BackupDocumentHashesRow
  backups: BackupsRow
  ch_changes: ChChangesRow
  ch_company_state: ChCompanyStateRow
  client_contacts: ClientContactsRow
  client_file_tags: ClientFileTagsRow
  client_files: ClientFilesRow
  client_identifiers: ClientIdentifiersRow
  client_income_sources: ClientIncomeSourcesRow
  client_links: ClientLinksRow
  client_members: ClientMembersRow
  client_onboarding_files: ClientOnboardingFilesRow
  client_onboarding_steps: ClientOnboardingStepsRow
  client_onboardings: ClientOnboardingsRow
  client_other_names: ClientOtherNamesRow
  client_services: ClientServicesRow
  clients: ClientsRow
  communication_files: CommunicationFilesRow
  communication_returns: CommunicationReturnsRow
  communications: CommunicationsRow
  credential_consents: CredentialConsentsRow
  credential_secrets: CredentialSecretsRow
  credential_vault: CredentialVaultRow
  data_issues: DataIssuesRow
  deadlines: DeadlinesRow
  documents: DocumentsRow
  email_templates: EmailTemplatesRow
  enquiries: EnquiriesRow
  enquiry_entries: EnquiryEntriesRow
  file_folders: FileFoldersRow
  file_scans: FileScansRow
  file_tags: FileTagsRow
  firm: FirmRow
  group_message_clients: GroupMessageClientsRow
  group_messages: GroupMessagesRow
  group_opt_outs: GroupOptOutsRow
  hmrc_api_log: HmrcApiLogRow
  hmrc_connections: HmrcConnectionsRow
  hmrc_invitations: HmrcInvitationsRow
  hmrc_payment_journeys: HmrcPaymentJourneysRow
  hmrc_relationships: HmrcRelationshipsRow
  hmrc_snapshots: HmrcSnapshotsRow
  hmrc_submission_log: HmrcSubmissionLogRow
  hmrc_sync_client_results: HmrcSyncClientResultsRow
  hmrc_sync_runs: HmrcSyncRunsRow
  import_batches: ImportBatchesRow
  import_changes: ImportChangesRow
  import_held_rows: ImportHeldRowsRow
  import_links: ImportLinksRow
  invites: InvitesRow
  invoice_lines: InvoiceLinesRow
  invoices: InvoicesRow
  itsa_biss: ItsaBissRow
  itsa_businesses: ItsaBusinessesRow
  itsa_calculations: ItsaCalculationsRow
  itsa_obligations: ItsaObligationsRow
  itsa_status: ItsaStatusRow
  letter_lines: LetterLinesRow
  letters: LettersRow
  licence_keys: LicenceKeysRow
  licence_state: LicenceStateRow
  mailbox_folders: MailboxFoldersRow
  mailboxes: MailboxesRow
  message_files: MessageFilesRow
  message_senders: MessageSendersRow
  messages: MessagesRow
  notification_seen: NotificationSeenRow
  notifications: NotificationsRow
  onboarding_marks: OnboardingMarksRow
  payroll_scheme_years: PayrollSchemeYearsRow
  payroll_schemes: PayrollSchemesRow
  pension_schemes: PensionSchemesRow
  practice_identifiers: PracticeIdentifiersRow
  receipts: ReceiptsRow
  recovery_sheets: RecoverySheetsRow
  sa_account_snapshots: SaAccountSnapshotsRow
  sa_penalties: SaPenaltiesRow
  sa_registrations: SaRegistrationsRow
  schema_migrations: SchemaMigrationsRow
  sessions: SessionsRow
  settings: SettingsRow
  sign_in_events: SignInEventsRow
  tasks: TasksRow
  user_totp: UserTotpRow
  users: UsersRow
  vat_customer_info: VatCustomerInfoRow
  vat_liabilities: VatLiabilitiesRow
  vat_obligations: VatObligationsRow
  vat_payments: VatPaymentsRow
  vat_penalties: VatPenaltiesRow
  vat_return_drafts: VatReturnDraftsRow
  vat_returns: VatReturnsRow
  vault_keys: VaultKeysRow
  wip_entries: WipEntriesRow
}

export type TableName = keyof Tables
