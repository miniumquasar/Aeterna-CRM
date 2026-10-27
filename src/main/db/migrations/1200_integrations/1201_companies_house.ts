/**
 * The Companies House watch's tables:
 *
 *  - ch_company_state: each watched company as last seen by the daily check
 *    or the stream (status, the strike-off detail, accounts and confirmation
 *    statement dates and whether they are overdue at Companies House, the
 *    registered office, charges and insolvency history), when it was checked,
 *    and the last check's problem ('Not found at Companies House'). The whole
 *    profile is kept as JSON, so the client file can show it without the
 *    network. Keyed by company number; a client is joined on its own number.
 *  - ch_changes: every change noticed, each once (change_key), with whether
 *    it is a red flag. They go with the client they are about.
 *
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, boolCheck, dateCheck } from '../../sql'

const CATEGORIES = ['status', 'strike_off', 'accounts_overdue', 'confirmation_overdue', 'accounts', 'confirmation', 'officers', 'psc', 'charges', 'insolvency', 'address', 'name', 'filing', 'other'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1201CompaniesHouse: Migration = {
  id: '1201_companies_house',
  up(db) {
    db.exec(`
CREATE TABLE ch_company_state (
  company_number TEXT PRIMARY KEY CHECK (length(company_number) = 8),
  company_name TEXT,
  status TEXT,
  status_detail TEXT,
  accounts_next_due TEXT ${dateCheck('accounts_next_due')},
  accounts_overdue INTEGER CHECK (accounts_overdue IS NULL OR accounts_overdue IN (0, 1)),
  last_accounts_made_up_to TEXT ${dateCheck('last_accounts_made_up_to')},
  cs_next_due TEXT ${dateCheck('cs_next_due')},
  cs_overdue INTEGER CHECK (cs_overdue IS NULL OR cs_overdue IN (0, 1)),
  cs_last_made_up_to TEXT ${dateCheck('cs_last_made_up_to')},
  registered_office TEXT,
  has_insolvency_history INTEGER CHECK (has_insolvency_history IS NULL OR has_insolvency_history IN (0, 1)),
  has_charges INTEGER CHECK (has_charges IS NULL OR has_charges IN (0, 1)),
  -- The profile as Companies House sent it, for the client file when the network is away.
  profile_json TEXT CHECK (profile_json IS NULL OR json_valid(profile_json)),
  checked_at TEXT NOT NULL,
  problem TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE ch_changes (
  id INTEGER PRIMARY KEY,
  company_number TEXT NOT NULL CHECK (length(company_number) = 8),
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('check', 'stream')),
  category TEXT NOT NULL CHECK (category IN (${list(CATEGORIES)})),
  red_flag INTEGER NOT NULL DEFAULT 0 ${boolCheck('red_flag')},
  summary TEXT NOT NULL CHECK (length(trim(summary)) > 0),
  detail TEXT CHECK (detail IS NULL OR json_valid(detail)),
  -- One change is recorded once, however often the stream repeats it.
  change_key TEXT NOT NULL UNIQUE,
  published_at TEXT,
  found_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX ch_changes_found ON ch_changes(found_at);
CREATE INDEX ch_changes_client ON ch_changes(client_id, found_at);
CREATE INDEX ch_changes_company ON ch_changes(company_number, found_at);
`)
  }
}
