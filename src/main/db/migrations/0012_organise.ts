import type { Migration } from '../migrate'

/**
 * 0012 — organise.
 *
 *   indexes             the five foreign keys that had none (a client code rename, or
 *                       deleting an import batch, no longer scans those tables)
 *   v_client_overview   one row per client summarising every register: services,
 *                       contacts, open and overdue deadlines (counted exactly as the
 *                       deadline worklist counts them), next due date, open data
 *                       issues, authorisations, stored logins and other references
 *
 * Adds only; changes no table and no data.
 */
export const migration0012: Migration = {
  id: '0012_organise',
  description: 'Indexes for unindexed foreign keys; client overview view',
  up: `
CREATE INDEX IF NOT EXISTS idx_data_issues_related     ON data_issues(related_client_ref);
CREATE INDEX IF NOT EXISTS idx_external_ids_first_batch ON external_ids(first_batch_id);
CREATE INDEX IF NOT EXISTS idx_external_ids_last_batch  ON external_ids(last_batch_id);
CREATE INDEX IF NOT EXISTS idx_payroll_schemes_contact  ON payroll_schemes(payroll_contact_id);
CREATE INDEX IF NOT EXISTS idx_credential_secrets_key   ON credential_secrets(key_version);

CREATE VIEW IF NOT EXISTS v_client_overview AS
SELECT c.ref, c.client_name, c.client_category, c.status, c.company_status, c.assigned_to,
  (SELECT COUNT(*) FROM client_services s WHERE s.client_ref = c.ref AND s.active = 1) AS active_services,
  (SELECT COUNT(*) FROM client_contacts p WHERE p.client_ref = c.ref) AS contacts,
  (SELECT COUNT(*) FROM compliance_periods cp
     WHERE cp.client_ref = c.ref AND cp.archived = 0 AND cp.filed_date IS NULL AND cp.due_date IS NOT NULL
       AND cp.status NOT IN ('filed', 'not_applicable')) AS open_deadlines,
  (SELECT COUNT(*) FROM compliance_periods cp
     WHERE cp.client_ref = c.ref AND cp.archived = 0 AND cp.filed_date IS NULL AND cp.due_date IS NOT NULL
       AND cp.status NOT IN ('filed', 'not_applicable') AND cp.due_date < date('now', 'localtime')) AS overdue_deadlines,
  (SELECT MIN(cp.due_date) FROM compliance_periods cp
     WHERE cp.client_ref = c.ref AND cp.archived = 0 AND cp.filed_date IS NULL AND cp.due_date IS NOT NULL
       AND cp.status NOT IN ('filed', 'not_applicable') AND cp.due_date >= date('now', 'localtime')) AS next_due_date,
  (SELECT COUNT(*) FROM data_issues d
     WHERE (d.client_ref = c.ref OR d.related_client_ref = c.ref) AND d.status IN ('open', 'in_progress')) AS open_issues,
  (SELECT COUNT(*) FROM agent_authorisations a WHERE a.client_ref = c.ref AND a.status = 'active') AS active_authorisations,
  (SELECT COUNT(*) FROM credential_vault v WHERE v.client_ref = c.ref) AS stored_logins,
  (SELECT COUNT(*) FROM client_identifiers i WHERE i.client_ref = c.ref AND i.status = 'active') AS other_references
FROM clients c;
`
}
