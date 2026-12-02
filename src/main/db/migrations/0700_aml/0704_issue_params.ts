/**
 * 07 §9 row 5: two kinds of data issue ask a person to choose between two
 * values ("Two different values for one field", and a deadline whose due date
 * differs from the statutory rule), but the other value lives only in the
 * issue's text, so nothing can apply it in one step. `params_json` carries
 * the values an issue offers as JSON, NULL for every other issue.
 *
 * The column is added to the core table (src/main/db/migrations/0001_core.ts)
 * in this domain's range, as DOMAINS.md allows and as 0702 did; nothing
 * existing is changed and every row already there takes NULL. It is not an
 * instant, so 0703's trigger pair on data_issues is left as it is.
 */
import type { Migration } from '../../migrate'

export const migration0704IssueParams: Migration = {
  id: '0704_issue_params',
  up(db) {
    db.exec(`
ALTER TABLE data_issues ADD COLUMN params_json TEXT CHECK (params_json IS NULL OR json_valid(params_json));
`)
  }
}
