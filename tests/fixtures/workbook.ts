/**
 * A FABRICATED master client workbook with the same sheets and columns as
 * the practice's (14 data sheets keyed by CLIENT_ID, plus Data_Dictionary
 * and Lists), written with exceljs for the import tests and screenshots.
 * Every name, number and date here is made up; the references pass or fail
 * their checks on purpose, and a few rows carry the problems the importer
 * must find (an orphan row, a duplicate id, a bad date, a mistyped UTR).
 *
 *   const path = await writeFixtureWorkbook(join(tmpdir, 'master.xlsx'))
 */
import ExcelJS from 'exceljs'

/** The practice's calendar day the fixture is written for (deadlines ahead and behind it). */
export const FIXTURE_TODAY = '2026-10-20'

/** A UTR whose first digit is the HMRC check digit over the other nine. */
export function makeUtr(body: string): string {
  const weights = [6, 7, 8, 9, 10, 5, 4, 3, 2]
  const sum = weights.reduce((acc, w, i) => acc + w * Number(body[i]), 0)
  return `${[2, 1, 9, 8, 7, 6, 5, 4, 3, 2, 1][sum % 11]}${body}`
}

/** A 9-digit VAT number that passes the mod-97 check. */
export function makeVat(first7: string): string {
  const t = [8, 7, 6, 5, 4, 3, 2].reduce((s, w, i) => s + w * Number(first7[i]), 0)
  return `${first7}${String((97 - (t % 97)) % 97).padStart(2, '0')}`
}

export const UTR_ALDER = makeUtr('234567891')
export const UTR_ANN = makeUtr('987654321')
export const UTR_CEDAR = makeUtr('555666777')
export const UTR_BAD = '1234567890'
export const VAT_ALDER = makeVat('1234567')
export const VAT_BAD = '123456789'

const d = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`)

type Cell = string | number | boolean | Date | null

export interface Sheet {
  name: string
  columns: string[]
  rows: Cell[][]
  /** Rows above the header (a banner), as on the Credentials sheet. */
  banner?: string[]
}

/** The fixture's sheets, as rows of cells. Exported so tests can reason about expected counts. */
export function fixtureSheets(): Sheet[] {
  return [
    {
      name: 'Clients',
      columns: ['CLIENT_ID', 'REF_CODE', 'CLIENT_NAME', 'CLIENT_TYPE', 'CRN', 'INCORPORATION_DATE', 'YEAR_END', 'COMPANY_STATUS', 'CLIENT_STATUS', 'SVC_ACCOUNTS', 'SVC_CORP_TAX', 'SVC_CONF_STMT', 'SVC_VAT', 'SVC_PAYROLL', 'SVC_PENSION', 'SVC_SELF_ASSESSMENT', 'ALSO_KNOWN_AS', 'POSSIBLE_DUPLICATE_OF', 'SOURCE_SYSTEMS', 'HISTORIC_MODULES', 'NOTES', 'LAST_UPDATED', 'COMPLETENESS_PCT'],
      rows: [
        ['C0001', 'ALD01', 'Alder Bakeries Ltd', 'Limited company', '01234567', d('2015-03-12'), d('2026-03-31'), 'Active', 'Active', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'N', 'Alder Bakery; The Bakery', null, 'IRIS; Excel', '', 'Long-standing client.', d('2026-09-30'), 92],
        ['C0002', 'ANN01', 'Ann Alder', 'Individual (SA only)', null, null, null, 'Not applicable (individual)', 'Active', 'N', 'N', 'N', 'N', 'N', 'N', 'Y', null, null, 'Excel', 'VAT', '(not populated by the merge)', d('2026-09-30'), 70],
        ['C0003', 'CED01', 'Cedar Holdings LLP', 'LLP', 'OC123456', '04/01/2017', '31/12/2025', 'Active', 'Active', 'Y', 'N', 'Y', 'N', 'N', 'N', 'N', null, null, 'IRIS', '', null, d('2026-09-30'), 80],
        ['C0004', null, 'Birch & Willow Charity', 'Charity / CIC', '09876543', d('2012-07-01'), d('2026-03-31'), 'Active', 'Dormant', 'Y', 'N', 'Y', 'N', 'N', 'N', 'N', null, null, 'Excel', '', null, d('2026-09-30'), 40],
        ['C0005', 'OLD01', 'Old Oak Trading Ltd', 'Limited company', '11112222', d('2010-01-15'), d('2024-06-30'), 'Dissolved', 'Former client', 'N', 'N', 'N', 'N', 'N', 'N', 'N', null, null, 'IRIS', 'ACCOUNTS; CORP_TAX', 'Dissolved 2025.', d('2025-02-01'), 30],
        ['C0006', null, 'Rowan Fields', 'Sole trader / other', null, null, null, 'Unknown', 'Review required', 'N', 'N', 'N', 'Y', 'N', 'N', 'Y', 'Rowan Fields Gardening', null, 'Excel', '', null, d('2026-09-30'), 55],
        ['C0001', 'ALD01', 'Alder Bakeries Ltd (duplicate row)', 'Limited company', '01234567', null, null, 'Active', 'Active', 'Y', 'N', 'N', 'N', 'N', 'N', 'N', null, null, 'Excel', '', null, null, 0],
        ['C0007', null, 'Hazel & Sons', 'Partnership', null, null, null, 'Not applicable', 'Prospect', 'N', 'N', 'N', 'N', 'N', 'N', 'N', null, null, 'Excel', '', null, null, 10]
      ]
    },
    {
      name: 'Contacts',
      columns: ['CONTACT_ID', 'CLIENT_ID', 'CONTACT_TYPE', 'TITLE', 'CONTACT_NAME', 'ROLE', 'PHONE', 'EMAIL', 'IS_PRIMARY', 'SOURCE', 'NOTES'],
      rows: [
        ['CT-0001', 'C0001', 'Primary', 'Mr', 'Tom Alder', 'Managing director', 7700900123, 'tom@alderbakeries.example', 'Y', 'Excel', null],
        ['CT-0002', 'C0001', 'Director', 'Mrs', 'Ann Alder', 'Director', '020 7946 0000 / 07700 900124', 'ann@alderbakeries.example', 'Y', 'Excel', 'Second primary on purpose'],
        ['CT-0003', 'C0001', 'Payroll', null, 'Pat Payroll', 'Payroll clerk', '0113 496 0000', 'payroll@alderbakeries.example', 'N', 'Excel', null],
        ['CT-0004', 'C0002', 'Primary', 'Mrs', 'Ann Alder', null, '07700 900124', 'ann.alder@example.com', 'Y', 'Excel', null],
        ['CT-0005', 'C0003', 'Director', null, 'Chris Cedar', 'Designated member', '07700 900125', 'chris@cedar.example', 'Y', 'IRIS', null],
        ['CT-0006', 'C0004', 'Other', null, null, 'Treasurer', 'not a number', 'nope', 'N', 'Excel', null],
        ['CT-0007', 'C0099', 'Primary', null, 'Nobody Known', null, null, null, 'Y', 'Excel', 'Orphan row']
      ]
    },
    {
      name: 'Confirmation_Statement',
      columns: ['CS_ID', 'CLIENT_ID', 'LAST_STATEMENT_DATE', 'NEXT_STATEMENT_DUE', 'LAST_FILED_DATE', 'FILING_STATUS', 'PERSONAL_CODE', 'DIRECTOR_NAME', 'SOURCE', 'NOTES'],
      rows: [
        ['CS-0001', 'C0001', d('2025-11-05'), d('2026-11-19'), d('2025-11-10'), 'Not started', 'Q7R-K2LM-9XZ4', 'Tom Alder', 'CH', null],
        ['CS-0002', 'C0003', d('2025-09-30'), d('2026-10-14'), null, 'In progress', 'DISSOLVED', null, 'CH', null],
        ['CS-0003', 'C0004', d('2025-02-01'), d('2026-02-15'), d('2026-02-10'), 'Filed', null, null, 'CH', null],
        ['CS-0004', 'C0005', d('2023-12-01'), d('2024-12-15'), null, 'Not started', null, null, 'CH', 'Dissolved company']
      ]
    },
    {
      name: 'Accounts',
      columns: ['AC_ID', 'CLIENT_ID', 'YEAR_END', 'LAST_ACCOUNTS_MADE_UP_TO', 'NEXT_ACCOUNTS_DUE', 'FILED_DATE', 'STATUS', 'SOURCE', 'NOTES'],
      rows: [
        ['AC-0001', 'C0001', d('2026-03-31'), d('2025-03-31'), d('2026-12-31'), null, 'Records received', 'CH', null],
        ['AC-0002', 'C0003', d('2025-12-31'), d('2024-12-31'), d('2026-09-30'), null, 'Awaiting approval', 'CH', 'Confirm period end before relying on this date.'],
        ['AC-0003', 'C0004', d('2026-03-31'), d('2025-03-31'), d('2027-01-31'), null, 'Dormant accounts', 'CH', null],
        ['AC-0004', 'C0001', d('2025-03-31'), d('2024-03-31'), d('2025-12-31'), d('2025-11-20'), 'Filed', 'CH', null],
        ['AC-0005', 'C0001', '31/02/2026', null, null, null, 'Not started', 'CH', 'Bad date on purpose']
      ]
    },
    {
      name: 'Corporation_Tax',
      columns: ['CT_ID', 'CLIENT_ID', 'CT_UTR', 'PERIOD_END', 'FILED_DATE', 'STATUS', 'SOURCE', 'NOTES'],
      rows: [
        ['CT-0001', 'C0001', UTR_ALDER, d('2026-03-31'), null, 'Not started', 'HMRC', null],
        ['CT-0002', 'C0001', UTR_ALDER, d('2025-03-31'), d('2026-01-15'), 'Filed', 'HMRC', null],
        ['CT-0003', 'C0005', UTR_BAD, d('2024-06-30'), null, 'Not started', 'HMRC', 'UTR fails its check on purpose']
      ]
    },
    {
      name: 'VAT',
      columns: ['VAT_ID', 'CLIENT_ID', 'VAT_REG_NO', 'SCHEME', 'STAGGER', 'MTD_SIGNED_UP', 'PERIOD_END', 'DUE_DATE', 'SUBMITTED_DATE', 'SOURCE', 'NOTES'],
      rows: [
        ['VAT-0001', 'C0001', `GB ${VAT_ALDER}`, 'Standard', 'Stagger 1 (Mar/Jun/Sep/Dec)', 'Y', d('2026-09-30'), d('2026-11-07'), null, 'HMRC', null],
        ['VAT-0002', 'C0001', VAT_ALDER, 'Standard', 'Stagger 1 (Mar/Jun/Sep/Dec)', 'Y', d('2026-06-30'), d('2026-08-07'), d('2026-08-01'), 'HMRC', null],
        ['VAT-0003', 'C0006', VAT_BAD, 'Flat rate', 'Monthly', 'N', null, d('2026-11-07'), null, 'HMRC', 'VAT number fails its check on purpose']
      ]
    },
    {
      name: 'Payroll_PAYE',
      columns: ['PAY_ID', 'CLIENT_ID', 'TAX_YEAR', 'PAYE_REFERENCE', 'ACCOUNTS_OFFICE_REF', 'EMPLOYEES', 'CIS_SUBCONTRACTORS', 'PAYROLL_EMAIL', 'PAYROLL_FILE', 'PAY_FREQUENCY', 'RTI_STATUS', 'SOURCE', 'NOTES'],
      rows: [
        ['PAY-0001', 'C0001', '2025-26', '123/AB45678', '123PA00123456', 12, 0, 'payroll@alderbakeries.example', 'alder-2025-26.xlsx', 'Monthly', 'Active', 'HMRC', null],
        ['PAY-0002', 'C0001', '2026/27', '123/AB45678', '123PA00123456', 14, 2, 'payroll@alderbakeries.example', 'alder-2026-27.xlsx', 'Monthly', 'Active', 'HMRC', null],
        ['PAY-0003', 'C0003', '2026-27', '475/ZZ12345', null, 0, 0, null, null, 'Quarterly', 'Active', 'HMRC', 'Open with no employees on purpose'],
        ['PAY-0004', 'C0004', null, 'NOT REG', null, null, null, null, null, null, null, 'Excel', null]
      ]
    },
    {
      name: 'Pension_AE',
      columns: ['PEN_ID', 'CLIENT_ID', 'LETTER_CODE', 'DUTIES_START_DATE', 'PROVIDER', 'DECLARATION_DATE', 'DECLARATION_STATUS', 'LAST_PAYMENT_MADE', 'SOURCE', 'NOTES'],
      rows: [
        ['PEN-0001', 'C0001', '1234567890', d('2017-04-01'), 'NEST', d('2023-08-15'), 'Done', d('2026-09-28'), 'TPR', null],
        ['PEN-0002', 'C0003', '2345678901', null, 'NO NEED YET', null, null, null, 'TPR', 'No duties start date on purpose']
      ]
    },
    {
      // An own-agent FILING_ROUTE names the practice as a workbook would: the test database's firm (Test Practice LLP) without its LLP (P7.10b).
      name: 'Self_Assessment',
      columns: ['SA_ID', 'CLIENT_ID', 'UTR', 'NINO', 'SA_CLIENT_TYPE', 'BUSINESS_DESCRIPTION', 'FILING_ROUTE', 'FIRST_YEAR_ON_FILE', 'LAST_YEAR_ON_FILE', 'REGISTER_STATUS', 'RELATED_CLIENT', 'RELATION_BASIS', 'ALSO_KNOWN_AS', 'SOURCE', 'NOTES'],
      rows: [
        ['SA-0001', 'C0002', UTR_ANN, 'ab 12 34 56 c', 'Rental+Director', 'Property and directorship', 'Test Practice; Software filing', '2019-20', '2025-26', 'Registered', 'C0001', 'Director of', 'A. Alder', 'HMRC', null],
        ['SA-0002', 'C0006', UTR_CEDAR, 'QQ123456C', 'Self Employed+Paye; Minicab', 'Gardening', 'Client own gateway', '2022-23', '2025-26', 'Registered', null, null, null, 'HMRC', null]
      ]
    },
    {
      name: 'SA_Returns',
      columns: ['RETURN_ID', 'CLIENT_ID', 'TAX_YEAR', 'FILING_DEADLINE', 'ACCOUNTS_PREPARED', 'SUBMISSION_STATUS', 'SUBMITTED_DATE', 'FILING_ROUTE', 'SOURCE_STATUS_TEXT', 'REMARK', 'SOURCE_FILE', 'CONFLICT_NOTE'],
      rows: [
        ['RET-0001', 'C0002', '2025-26', d('2027-01-31'), 'Y', 'Not submitted', null, 'Test Practice', null, null, 'sa-2026.xlsx', null],
        ['RET-0002', 'C0002', '2024-25', d('2026-01-31'), 'Y', 'Submitted', d('2026-01-20'), 'Test Practice', null, 'Filed early', 'sa-2025.xlsx', null],
        ['RET-0003', 'C0006', '2023-24', d('2025-01-31'), 'N', 'Not submitted', null, 'Client own gateway', 'Chased twice', null, 'sa-2024.xlsx', null],
        ['RET-0004', 'C0006', '20XX', null, null, 'Unknown', null, null, null, 'Bad tax year on purpose', null, null]
      ]
    },
    {
      name: 'Credentials',
      banner: ['SECURITY WARNING: this sheet holds plain-text passwords. Move them to a password manager and delete the PASSWORD column.'],
      columns: ['CRED_ID', 'CLIENT_ID', 'SYSTEM', 'USER_ID', 'PASSWORD', 'AUTH_CODE', 'LAST_VERIFIED', 'SOURCE', 'NOTES'],
      rows: [
        ['CRED-0001', 'C0001', 'HMRC Government Gateway', '998877665544', 'made-up-gateway-password', 'A1B2C3', d('2026-09-01'), 'Excel', null],
        ['CRED-0002', 'C0001', 'Companies House WebFiling', 'tom@alderbakeries.example', 'made-up-webfiling-password', null, null, 'Excel', null],
        ['CRED-0003', 'C0002', 'HMRC Government Gateway', '112233445566', null, null, null, 'Excel', 'User ID only'],
        ['CRED-0004', 'C0003', 'Companies House WebFiling', null, 'made-up-password-no-user', 'ZZ', null, 'Excel', 'Auth code too short on purpose'],
        ['CRED-0005', 'C0099', 'HMRC Government Gateway', 'orphan', 'made-up-orphan-password', null, null, 'Excel', 'Orphan row']
      ]
    },
    {
      name: 'Deadline_Calendar',
      columns: ['DEADLINE_ID', 'CLIENT_ID', 'OBLIGATION', 'PERIOD', 'DUE_DATE', 'ASSIGNED_TO', 'COMPLETED_DATE', 'SOURCE', 'NOTES'],
      rows: [
        ['DL-0001', 'C0001', 'Confirmation statement', d('2026-11-05'), d('2026-11-19'), 'Pat Partner', null, 'CH', 'Chase Tom for the register'],
        ['DL-0002', 'C0001', 'Annual accounts', d('2026-03-31'), d('2026-12-31'), 'Sam Staff', null, 'CH', null],
        ['DL-0003', 'C0001', 'Corporation tax (CT600)', d('2026-03-31'), d('2027-03-31'), 'Sam Staff', null, 'HMRC', null],
        ['DL-0004', 'C0001', 'VAT return', d('2026-09-30'), d('2026-11-07'), 'Unassigned', null, 'HMRC', null],
        ['DL-0005', 'C0003', 'Annual accounts', d('2025-12-31'), d('2026-09-30'), 'Nobody Here', null, 'CH', 'Assignee not set up on purpose'],
        ['DL-0006', 'C0003', 'Confirmation statement', d('2026-09-30'), d('2026-10-14'), 'Pat Partner', null, 'CH', null],
        ['DL-0007', 'C0001', 'P11D', null, d('2026-07-06'), 'Sam Staff', d('2026-07-01'), 'HMRC', 'Calendar-only row, completed'],
        ['DL-0008', 'C0001', 'Corporation tax payment', d('2026-03-31'), d('2027-01-01'), 'Sam Staff', null, 'HMRC', 'Left to the app’s rules'],
        ['DL-0009', 'C0006', 'Self assessment', d('2026-04-05'), d('2027-01-31'), 'Morgan Manager', null, 'HMRC', 'Calendar-only, no register row'],
        ['DL-0010', 'C0004', 'Annual accounts', d('2026-03-31'), d('2027-01-31'), 'Pat Partner', null, 'CH', null]
      ]
    },
    {
      name: 'Data_Issues',
      columns: ['ISSUE_ID', 'SEVERITY', 'TABLE_NAME', 'CLIENT_ID', 'CLIENT_NAME', 'FIELD', 'ISSUE_DESCRIPTION', 'SOURCE_FILE', 'SUGGESTED_ACTION', 'STATUS', 'RESOLVED_DATE', 'RESOLVED_BY'],
      rows: [
        ['ISS-0001', 'High', 'Clients', 'C0006', 'Rowan Fields', 'CRN', 'Sole trader recorded with a company number in an old sheet', 'old.xlsx', 'Confirm with the client', 'Open', null, null],
        ['ISS-0002', 'Low', 'Contacts', 'C0001', 'Alder Bakeries Ltd', 'PHONE', 'Two phone numbers in one cell', 'old.xlsx', null, 'Accepted risk', null, null],
        ['ISS-0003', 'Medium', 'Practice', null, null, null, 'Lists sheet has a blank entry', 'master.xlsx', 'Tidy the list', 'Resolved', d('2026-09-01'), 'Pat']
      ]
    },
    {
      name: 'Email_Directory',
      columns: ['EMAIL_ID', 'EMAIL_ADDRESS', 'NAME_ON_RECORD', 'MATCH_STATUS', 'CLIENT_ID', 'MATCHED_TO', 'ALREADY_IN_MASTER', 'ACTION', 'SOURCE', 'NOTES'],
      rows: [
        ['EM-0001', 'accounts@cedar.example', 'Cedar accounts', 'Matched', 'C0003', 'Cedar Holdings LLP', 'N', 'Add', 'Outlook', null],
        ['EM-0002', 'tom@alderbakeries.example', 'Tom Alder', 'Matched', 'C0001', 'Alder Bakeries Ltd', 'Y', 'Keep', 'Outlook', null],
        ['EM-0003', 'someone@nowhere.example', 'Unknown person', 'Unmatched', null, null, 'N', 'Review', 'Outlook', null],
        ['EM-0004', 'another@nowhere.example', null, 'Unmatched', null, null, 'N', 'Review', 'Outlook', null]
      ]
    },
    {
      name: 'Data_Dictionary',
      columns: ['TABLE_NAME', 'FIELD', 'TYPE', 'REQUIRED', 'DESCRIPTION'],
      rows: [
        ['Clients', 'CLIENT_ID', 'Text', 'Required', 'Stable id'],
        ['Clients', 'COMPLETENESS_PCT', 'Number', 'Calculated', 'How complete the record is'],
        ['Deadline_Calendar', 'DUE_DATE', 'Date', 'Required', 'When it is due']
      ]
    },
    {
      name: 'Lists',
      columns: ['ClientType', 'ClientStatus', 'Staff', 'CredentialSystem'],
      rows: [
        ['Limited company', 'Active', 'Pat Partner', 'HMRC Government Gateway'],
        ['Individual (SA only)', 'Prospect', 'Sam Staff', 'Companies House WebFiling'],
        ['Sole trader / other', 'Dormant', 'Unassigned', null],
        ['Partnership', 'Former client', null, null],
        ['LLP', 'Review required', null, null],
        ['Charity / CIC', null, null, null]
      ]
    }
  ]
}

/**
 * The practice's calendar day the stale workbook is imported on: well after
 * it was last kept up (June 2025), so none of its VAT period ends falls in
 * the last 15 months and every current period is one the workbook never had.
 */
export const STALE_TODAY = '2026-12-10'

export const VAT_SPRUCE = makeVat('3456789')
export const VAT_LARCH = makeVat('4567890')

/**
 * A FABRICATED workbook last kept up in June 2025 (C6.19; 07 §23.2, §24):
 * the same sheets as the master workbook, with three made-up VAT clients
 * whose VAT evidence is the kind a workbook left alone for a year carries.
 *
 * - S0001 Spruce Joinery Ltd: SVC_VAT Y, a blank STAGGER, and period ends
 *   31 Mar and 30 Jun 2025 (stagger 1 from the period ends, P7.2).
 * - S0002 Larch Lettings Ltd: SVC_VAT blank, a VAT number (the service from
 *   evidence, P7.3), and "Jan/Apr/Jul/Oct" in calendar order (stagger 2, P7.1).
 * - S0003 Willow Cafe: a sole trader with SVC_VAT blank, no VAT number, "TBC"
 *   for the stagger, a filed period to 28 Feb 2025 and an open calendar VAT
 *   return to 31 May 2025 (the service from the open return however old,
 *   P7.3; stagger 3 from the two period ends, P7.2).
 */
export function staleFixtureSheets(): Sheet[] {
  const clients: Cell[][] = [
    ['S0001', 'SPR01', 'Spruce Joinery Ltd', 'Limited company', '07654321', d('2016-05-03'), d('2025-03-31'), 'Active', 'Active', 'N', 'N', 'N', 'Y', 'N', 'N', 'N', null, null, 'Excel', '', null, d('2025-06-30'), 60],
    ['S0002', 'LAR01', 'Larch Lettings Ltd', 'Limited company', '08765432', d('2018-09-14'), d('2025-04-30'), 'Active', 'Active', 'N', 'N', 'N', null, 'N', 'N', 'N', null, null, 'Excel', '', null, d('2025-06-30'), 55],
    ['S0003', 'WIL01', 'Willow Cafe', 'Sole trader / other', null, null, null, 'Not applicable', 'Active', 'N', 'N', 'N', null, 'N', 'N', 'N', null, null, 'Excel', '', null, d('2025-06-30'), 45]
  ]
  const vat: Cell[][] = [
    ['VAT-S001', 'S0001', VAT_SPRUCE, 'Standard', null, 'Y', d('2025-03-31'), d('2025-05-07'), d('2025-05-02'), 'HMRC', null],
    ['VAT-S002', 'S0001', VAT_SPRUCE, 'Standard', null, 'Y', d('2025-06-30'), d('2025-08-07'), d('2025-08-04'), 'HMRC', null],
    ['VAT-S003', 'S0002', `GB ${VAT_LARCH}`, 'Standard', 'Jan/Apr/Jul/Oct', 'Y', null, null, null, 'HMRC', null],
    ['VAT-S004', 'S0003', null, 'Flat rate', 'TBC', 'N', d('2025-02-28'), d('2025-04-07'), d('2025-04-01'), 'HMRC', null]
  ]
  const calendar: Cell[][] = [['DL-S001', 'S0003', 'VAT return', d('2025-05-31'), d('2025-07-07'), 'Sam Staff', null, 'HMRC', 'Not yet filed when the workbook was last kept up']]
  const keep = new Set(['Data_Dictionary', 'Lists'])
  return fixtureSheets().map((s) =>
    s.name === 'Clients' ? { ...s, rows: clients } : s.name === 'VAT' ? { ...s, rows: vat } : s.name === 'Deadline_Calendar' ? { ...s, rows: calendar } : keep.has(s.name) ? s : { ...s, rows: [] }
  )
}

/** Writes the fixture workbook to `path` and returns the path. */
export async function writeFixtureWorkbook(path: string, options: { sheets?: Sheet[] } = {}): Promise<string> {
  const wb = new ExcelJS.Workbook()
  for (const s of options.sheets ?? fixtureSheets()) {
    const ws = wb.addWorksheet(s.name)
    for (const line of s.banner ?? []) ws.addRow([line])
    ws.addRow(s.columns)
    for (const r of s.rows) ws.addRow(r)
  }
  await wb.xlsx.writeFile(path)
  return path
}

/** The fixture with one sheet's rows changed (for re-import and conflict tests). */
export function withRows(name: string, change: (rows: Cell[][]) => Cell[][]): Sheet[] {
  return fixtureSheets().map((s) => (s.name === name ? { ...s, rows: change(s.rows) } : s))
}
