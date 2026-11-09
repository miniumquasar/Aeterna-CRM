/**
 * The Self Assessment account HMRC holds for each client, as the CRM last
 * read it (07 §27.2 row 1228, §25.1 Self Assessment Accounts 4.0, R2, reads,
 * main agent only; C11.5):
 *
 *  - sa_account_snapshots: one row per client, environment and part of the
 *    account, refreshed by each read:
 *     - `balance_and_transactions`: the summary is the balance (overdue,
 *       payable now and pending, the next payments on account, each with its
 *       due date; the total; the coding-out amounts), the details are the
 *       transactions (charges and credits) HMRC lists with it;
 *     - `payments_and_allocations`: the summary is the payments' totals, the
 *       details are the payments and how HMRC used each one (its
 *       allocations to charges).
 *    Each holds the window it was read for (from and to, civil dates; none
 *    when HMRC's default was used), the summary (a JSON object) and the
 *    details (a JSON array), amounts in whole pence, when the CRM last read
 *    it and when its content last changed.
 *
 * Main agent only: Self Assessment Accounts is never called for a client
 * whose agent type is supporting (07 §27.3, `hmrc_relationships.agent_type`),
 * so the sync writes rows only for main agents; the gate is in the sync
 * (P8.81), since a key to the relationship would not survive its
 * replacement. HMRC holds data only since the client's MTD sign-up. Income
 * Tax penalties are `sa_penalties` (1229). The raw response, with its content
 * hash, is `hmrc_snapshots` (1223); these rows are the parsed view, and never
 * hold a NINO, a token or HMRC's whole response body.
 *
 * Nothing here changes a deadline. A client deleted takes its rows with it
 * (§26.6: HMRC data is deleted with the client). The table never references
 * `deadlines`. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
// The two reads of Self Assessment Accounts 4.0 the table holds.
const PARTS = ['balance_and_transactions', 'payments_and_allocations'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1228SaAccountSnapshots: Migration = {
  id: '1228_sa_account_snapshots',
  up(db) {
    db.exec(`
CREATE TABLE sa_account_snapshots (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- Which read: the balance and transactions, or the payments and allocations.
  part TEXT NOT NULL CHECK (part IN (${list(PARTS)})),
  -- The window asked for (civil dates as sent, never through Date); both null when HMRC's default was used.
  from_date TEXT ${dateCheck('from_date')},
  to_date TEXT ${dateCheck('to_date')},
  -- The summary (a JSON object, amounts in whole pence, due dates as civil dates).
  summary TEXT NOT NULL CHECK (json_valid(summary) AND json_type(summary) = 'object'),
  -- The details: the transactions, or the payments with their allocations (a JSON array, amounts in whole pence).
  details TEXT NOT NULL CHECK (json_valid(details) AND json_type(details) = 'array'),
  -- When the CRM last read it, and when its summary or details last changed (instants, ISO 8601 UTC).
  retrieved_at TEXT NOT NULL DEFAULT ${NOW},
  changed_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((from_date IS NULL) = (to_date IS NULL)),
  CHECK (to_date IS NULL OR to_date >= from_date),
  CHECK (retrieved_at >= changed_at)
) STRICT;
-- One row per client, environment and part; also walked when a client is deleted.
CREATE UNIQUE INDEX sa_account_snapshots_client ON sa_account_snapshots(client_id, environment, part);
`)
  }
}
