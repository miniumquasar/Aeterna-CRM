/**
 * The client file's registers, and a little more on the client and its
 * contacts:
 *
 *  - clients: date_of_birth (an individual or sole trader), charity_number,
 *    website; indexes for the list's filters and sorts;
 *  - client_contacts: position (their job title at the client) and their
 *    Companies House identity verification (idv_status);
 *  - client_other_names: trading, former and other names a client goes by,
 *    with a normalised key so search and duplicate checks agree;
 *  - client_links: one client linked to another (director of, shareholder
 *    of, spouse or civil partner…), read from both clients' files;
 *  - payroll_schemes with payroll_scheme_years: employer PAYE and Accounts
 *    Office references, and a line for each tax year;
 *  - pension_schemes: workplace pensions with the duties start date that
 *    the re-declaration deadlines come from (the compliance domain reads it);
 *  - sa_registrations (one per client) and client_income_sources;
 *  - client_members: partners, LLP members, trustees, settlors and
 *    beneficiaries, with their UTR and sealed NI number.
 *
 * Every row belongs to a client and goes with it (ON DELETE CASCADE): a
 * client is only ever deleted when nothing the practice must keep is held
 * for it. No existing data is changed.
 */
import type { Db } from '../../connection'
import type { Migration } from '../../migrate'
import { NOW, TIMESTAMPS, boolCheck, dateCheck, encryptedCheck } from '../../sql'

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

const BY = `created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL`

const TAX_YEAR = (column: string): string => `CHECK (${column} IS NULL OR (${column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'))`

export const migration0410ClientRegisters: Migration = {
  id: '0410_client_registers',
  up(db) {
    db.exec(`
ALTER TABLE clients ADD COLUMN date_of_birth TEXT ${dateCheck('date_of_birth')};
ALTER TABLE clients ADD COLUMN charity_number TEXT;
ALTER TABLE clients ADD COLUMN website TEXT;
CREATE INDEX clients_type ON clients(type);
CREATE INDEX clients_updated ON clients(updated_at);

ALTER TABLE client_contacts ADD COLUMN position TEXT;
ALTER TABLE client_contacts ADD COLUMN idv_status TEXT NOT NULL DEFAULT 'unknown' CHECK (idv_status IN (${list(['unknown', 'code_held', 'verified', 'not_required'])}));

CREATE TABLE client_other_names (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- nameKey() of the name (src/main/records/clients/search.ts), for search and duplicates.
  name_key TEXT NOT NULL CHECK (length(name_key) > 0),
  kind TEXT NOT NULL DEFAULT 'also_known_as' CHECK (kind IN (${list(['trading_as', 'former_name', 'also_known_as'])})),
  ${TIMESTAMPS},
  ${BY},
  UNIQUE (client_id, name_key)
) STRICT;
CREATE INDEX client_other_names_key ON client_other_names(name_key);

CREATE TABLE client_links (
  id INTEGER PRIMARY KEY,
  from_client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  to_client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (${list([
    'director_of',
    'shareholder_of',
    'psc_of',
    'partner_in',
    'member_of',
    'trustee_of',
    'beneficiary_of',
    'parent_company_of',
    'spouse_or_partner',
    'group_member',
    'connected_to'
  ])})),
  basis TEXT,
  ${TIMESTAMPS},
  ${BY},
  CHECK (from_client_id <> to_client_id),
  UNIQUE (from_client_id, to_client_id, kind)
) STRICT;
CREATE INDEX client_links_to ON client_links(to_client_id);

CREATE TABLE payroll_schemes (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  paye_reference TEXT NOT NULL CHECK (length(trim(paye_reference)) > 0),
  accounts_office_ref TEXT,
  frequency TEXT CHECK (frequency IN (${list(['weekly', 'fortnightly', 'four_weekly', 'monthly', 'quarterly', 'annually'])})),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN (${list(['running', 'not_started', 'dormant', 'closed', 'unknown'])})),
  payroll_contact_id INTEGER REFERENCES client_contacts(id) ON DELETE SET NULL,
  cis_contractor INTEGER NOT NULL DEFAULT 0 ${boolCheck('cis_contractor')},
  notes TEXT,
  ${TIMESTAMPS},
  ${BY}
) STRICT;
CREATE INDEX payroll_schemes_client ON payroll_schemes(client_id);
CREATE UNIQUE INDEX payroll_schemes_one_reference ON payroll_schemes(client_id, upper(paye_reference));

CREATE TABLE payroll_scheme_years (
  id INTEGER PRIMARY KEY,
  scheme_id INTEGER NOT NULL REFERENCES payroll_schemes(id) ON DELETE CASCADE,
  tax_year TEXT NOT NULL ${TAX_YEAR('tax_year')},
  employees INTEGER CHECK (employees IS NULL OR employees >= 0),
  cis_subcontractors INTEGER CHECK (cis_subcontractors IS NULL OR cis_subcontractors >= 0),
  rti_status TEXT CHECK (rti_status IN (${list(['submitting', 'nil_eps', 'not_started', 'dormant', 'ceased'])})),
  payroll_file TEXT,
  notes TEXT,
  ${TIMESTAMPS},
  ${BY},
  UNIQUE (scheme_id, tax_year)
) STRICT;

CREATE TABLE pension_schemes (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  provider TEXT,
  -- The Pensions Regulator's letter code: one employer each.
  letter_code TEXT,
  duties_start_date TEXT ${dateCheck('duties_start_date')},
  declaration_date TEXT ${dateCheck('declaration_date')},
  declaration_status TEXT CHECK (declaration_status IN (${list(['not_yet_due', 'due', 'made'])})),
  last_payment_date TEXT ${dateCheck('last_payment_date')},
  notes TEXT,
  ${TIMESTAMPS},
  ${BY}
) STRICT;
CREATE INDEX pension_schemes_client ON pension_schemes(client_id);
CREATE UNIQUE INDEX pension_schemes_letter_code ON pension_schemes(letter_code) WHERE letter_code IS NOT NULL;

CREATE TABLE sa_registrations (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
  utr TEXT,
  status TEXT NOT NULL DEFAULT 'registered' CHECK (status IN (${list(['registered', 'to_register', 'dormant', 'ceased'])})),
  registered_on TEXT ${dateCheck('registered_on')},
  business_description TEXT,
  -- A JSON list of filing routes: ["own_agent", "client_account"].
  filing_routes TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(filing_routes) AND json_type(filing_routes) = 'array'),
  first_year_on_file TEXT ${TAX_YEAR('first_year_on_file')},
  last_year_on_file TEXT ${TAX_YEAR('last_year_on_file')},
  notes TEXT,
  ${TIMESTAMPS},
  ${BY},
  CHECK (first_year_on_file IS NULL OR last_year_on_file IS NULL OR last_year_on_file >= first_year_on_file)
) STRICT;

CREATE TABLE client_income_sources (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (${list([
    'self_employment',
    'property',
    'partnership',
    'employment',
    'company_director',
    'cis_subcontractor',
    'pension',
    'savings_investments',
    'foreign',
    'capital_gains',
    'other'
  ])})),
  detail TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 ${boolCheck('active')},
  notes TEXT,
  ${TIMESTAMPS},
  ${BY},
  UNIQUE (client_id, kind, detail)
) STRICT;
CREATE INDEX client_income_sources_client ON client_income_sources(client_id);

CREATE TABLE client_members (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (${list(['partner', 'general_partner', 'limited_partner', 'designated_member', 'member', 'trustee', 'settlor', 'beneficiary', 'protector'])})),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  utr TEXT,
  nino_enc TEXT ${encryptedCheck('nino_enc')},
  date_of_birth TEXT ${dateCheck('date_of_birth')},
  -- A share as hundredths of a per cent: 3333 is 33.33%.
  share_basis_points INTEGER CHECK (share_basis_points IS NULL OR share_basis_points BETWEEN 0 AND 10000),
  capital_pence INTEGER,
  appointed_on TEXT ${dateCheck('appointed_on')},
  resigned_on TEXT ${dateCheck('resigned_on')},
  email TEXT,
  phone TEXT,
  notes TEXT,
  ${TIMESTAMPS},
  ${BY},
  CHECK (resigned_on IS NULL OR appointed_on IS NULL OR resigned_on >= appointed_on)
) STRICT;
CREATE INDEX client_members_client ON client_members(client_id);
`)
    // The highest client code number given so far, so a deleted client's code is never handed out again.
    db.prepare(`INSERT INTO app_meta (key, value, created_at, updated_at) VALUES ('clients_last_code_number', ?, ${NOW}, ${NOW}) ON CONFLICT (key) DO NOTHING`).run(
      String(highestCodeNumber(db))
    )
  }
}

function highestCodeNumber(db: Db): number {
  const rows = db.prepare("SELECT code FROM clients WHERE code GLOB 'CL[0-9]*'").all() as Array<{ code: string }>
  let max = 0
  for (const { code } of rows) {
    const m = /^CL(\d+)$/i.exec(code)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return max
}
