/**
 * The data issue register gains what working through it needs: a note a
 * person leaves on an issue, and who last changed its status and when.
 * Columns are added to the core table (src/main/db/migrations/0001_core.ts)
 * in this domain's range, as DOMAINS.md allows; nothing existing is changed.
 */
import type { Migration } from '../../migrate'

export const migration0702IssueNotes: Migration = {
  id: '0702_issue_notes',
  up(db) {
    db.exec(`
ALTER TABLE data_issues ADD COLUMN note TEXT;
ALTER TABLE data_issues ADD COLUMN status_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE data_issues ADD COLUMN status_at TEXT;
CREATE INDEX data_issues_severity_open ON data_issues(severity) WHERE status IN ('open', 'in_progress');
`)
  }
}
