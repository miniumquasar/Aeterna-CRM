/**
 * The data dictionary: every table in the database, grouped by what it is
 * for, with its grain (one row per what), how it links to a client, who may
 * browse it, and how each column is shown. The Data explorer is driven from
 * this list and the main process enforces it: hidden columns never leave
 * the main process, sealed values are shown only as held or not, masked
 * values as their last two characters. A test fails if a table exists that
 * is not described here, so the dictionary stays complete.
 *
 * Pure TypeScript: no Node or browser APIs. Owned by the import domain.
 */

export type DictionaryDomainKey = 'clients' | 'people' | 'compliance' | 'payroll_pensions' | 'aml_quality' | 'work_billing' | 'communications' | 'references_access' | 'practice' | 'imports' | 'system'

export interface DictionaryDomain {
  key: DictionaryDomainKey
  label: string
  description: string
}

export const DICTIONARY_DOMAINS: readonly DictionaryDomain[] = [
  { key: 'clients', label: 'Clients', description: 'Who the practice acts for: the client record, its services, sources of income, other names and links between clients.' },
  { key: 'people', label: 'People', description: 'The people behind each client: contacts, directors, partners, members and trustees.' },
  { key: 'compliance', label: 'Tax and compliance', description: 'What is due when, Self Assessment registrations, submissions to HMRC and onboarding marks.' },
  { key: 'payroll_pensions', label: 'Payroll and pensions', description: 'PAYE schemes by tax year, and workplace pension duties.' },
  { key: 'aml_quality', label: 'AML and data quality', description: 'Due diligence checks and the issues found in the data.' },
  { key: 'work_billing', label: 'Work and billing', description: 'Tasks, work in progress, invoices and receipts.' },
  { key: 'communications', label: 'Communications and documents', description: 'Emails, calls, meetings and notes, templates, stored documents, and the client folders with the index of their files.' },
  { key: 'references_access', label: 'References and access', description: 'Every other reference a client is known by, agent authorisations, permissions and stored logins.' },
  { key: 'practice', label: 'The practice', description: 'The firm itself, its references, the people who sign in and the licence.' },
  { key: 'imports', label: 'Imports', description: 'Each workbook import, where every imported row came from, and every change an import made.' },
  { key: 'system', label: 'System', description: 'The audit log, backups, notifications, sessions and settings.' }
]

/** How a table's rows belong to a client. */
export type ClientLink =
  /** A column holding the client's id. */
  | { kind: 'column'; column: string }
  /**
   * A column pointing at a parent table. The parent's `clientColumn` holds the
   * client's id; or, with `through`, it names the row of a third table that
   * holds it (a tag on a file: the file's record names its folder, and the
   * folder its client).
   */
  | { kind: 'via'; column: string; table: string; key: string; clientColumn: string; through?: { table: string; key: string; clientColumn: string } }

/**
 * Who sees a table on the Data explorer: 'everyone' (staff limited to their
 * own clients' rows), 'managers' (partners and managers), or 'never'
 * (secrets and internals: described, never browsed).
 */
export type Browse = 'everyone' | 'managers' | 'never'

export type RegisterTreatment = 'shown' | 'masked' | 'money' | 'date' | 'instant' | 'bool' | 'sealed' | 'hidden'

export interface TableSpec {
  table: string
  label: string
  domain: DictionaryDomainKey
  /** One row per … */
  grain: string
  description: string
  client?: ClientLink
  /** A second column naming a client (a link's other side). */
  alsoClient?: string
  browse: Browse
  /** Never returned to the screen. */
  hidden?: readonly string[]
  /** Returned as •••• plus the last two characters. */
  masked?: readonly string[]
  /** Whole pence, shown as pounds (every `*_pence` column is money without being listed). */
  money?: readonly string[]
  /** Yes/no columns (0/1). */
  bools?: readonly string[]
  /** Default sort column. */
  orderBy?: string
  labels?: Readonly<Record<string, string>>
}

const CLIENT: ClientLink = { kind: 'column', column: 'client_id' }
const BY = { created_by: 'Added by', updated_by: 'Last changed by' }

export const DICTIONARY_TABLES: readonly TableSpec[] = [
  // ── Clients ──────────────────────────────────────────────────────────────
  {
    table: 'clients', label: 'Clients', domain: 'clients', grain: 'client', browse: 'everyone',
    description: 'The client record: identity, status, core tax references, address and the people who look after it. Two stop dates are kept apart from the end of the relationship and the Companies House status: the day the business ceased to exist (struck off or dissolved, or for an unincorporated business its final cessation, with no further returns expected), and the day trading stopped while the company is still on the register.',
    client: { kind: 'column', column: 'id' }, orderBy: 'name', bools: ['mtd_vat'],
    labels: { ...BY, code: 'Client code', ct_utr: 'Corporation Tax UTR', utr: 'Self Assessment UTR', nino_enc: 'NI number', ch_auth_code_enc: 'Authentication code', mtd_vat: 'MTD for VAT', paye_ref: 'PAYE reference', accounts_office_ref: 'Accounts Office reference', assigned_to: 'Looked after by', partner_id: 'Responsible partner', legacy_ref: 'Workbook id', fee_pence: 'Fee', vat_registered_on: 'VAT registration date', ceased_on: 'Business ceased on', trading_ceased_on: 'Trading stopped on' }
  },
  { table: 'client_services', label: 'Services', domain: 'clients', grain: 'service a client takes', browse: 'everyone', client: CLIENT, orderBy: 'service', bools: ['active'], labels: { ...BY, fee_pence: 'Fee' }, description: 'Each service the practice provides to a client, with its fee, how often it is charged and when it runs.' },
  { table: 'client_income_sources', label: 'Sources of income', domain: 'clients', grain: 'source of income', browse: 'everyone', client: CLIENT, orderBy: 'kind', bools: ['active'], labels: BY, description: 'What a Self Assessment client earns from: employment, property, self-employment and so on.' },
  { table: 'client_other_names', label: 'Other names', domain: 'clients', grain: 'other name for a client', browse: 'everyone', client: CLIENT, orderBy: 'name', labels: { ...BY, name_key: 'Matching key' }, description: 'Trading names, former names and other names a client is known by, found by search and Go to….' },
  { table: 'client_links', label: 'Links between clients', domain: 'clients', grain: 'link from one client to another', browse: 'everyone', client: { kind: 'column', column: 'from_client_id' }, alsoClient: 'to_client_id', orderBy: 'kind', labels: { ...BY, from_client_id: 'Client', to_client_id: 'Linked client' }, description: 'Directors of companies, spouses and partners, group companies and connected businesses, read from both sides.' },

  // ── People ───────────────────────────────────────────────────────────────
  { table: 'client_contacts', label: 'Contacts and directors', domain: 'people', grain: 'person connected to a client', browse: 'everyone', client: CLIENT, orderBy: 'name', bools: ['is_primary'], labels: { ...BY, ch_personal_code: 'Companies House personal code', idv_status: 'Identity verification' }, description: 'Primary contacts, directors, PSCs, payroll and bookkeeping contacts, with Companies House identity verification.' },
  { table: 'client_members', label: 'Partners, members and trustees', domain: 'people', grain: 'person on a client’s own register', browse: 'everyone', client: CLIENT, orderBy: 'name', labels: { ...BY, nino_enc: 'NI number', share_basis_points: 'Share (basis points)', capital_pence: 'Capital' }, description: 'Partners, LLP members, trustees, settlors and beneficiaries, their shares and capital. NI numbers are held sealed.' },

  // ── Tax and compliance ───────────────────────────────────────────────────
  { table: 'deadlines', label: 'Deadlines', domain: 'compliance', grain: 'deadline for one period', browse: 'everyone', client: CLIENT, orderBy: 'due_date', bools: ['historic'], labels: { ...BY, assignee_id: 'Looked after by', done_by: 'Done by', rule: 'Rule version', historic: 'Historic (no known outcome)' }, description: 'Every statutory deadline worked out for a client, added by hand or brought in by an import: the period, the due date, why it is due then, and whether it is filed or not needed.' },
  { table: 'sa_registrations', label: 'Self Assessment registrations', domain: 'compliance', grain: 'Self Assessment registration', browse: 'everyone', client: CLIENT, orderBy: 'utr', labels: BY, description: 'Who files Self Assessment, how, and for which years.' },
  { table: 'hmrc_submission_log', label: 'HMRC submissions', domain: 'compliance', grain: 'submission to HMRC', browse: 'everyone', client: CLIENT, orderBy: 'submitted_on', labels: { ...BY, amount_pence: 'Tax due', submitted_by: 'Submitted by' }, description: 'Returns sent to HMRC, with references and outcomes. A record the practice must keep.' },
  { table: 'vat_obligations', label: 'VAT obligations from HMRC', domain: 'compliance', grain: 'VAT obligation HMRC returned for a client, per environment', browse: 'managers', client: CLIENT, orderBy: 'period_end', hidden: ['period_key'], labels: { period_start: 'Period start', period_end: 'Period end', due_date: 'Due date', received_on: 'Received by HMRC', first_seen_at: 'First seen', last_seen_at: 'Last seen', gone_since: 'No longer returned by HMRC since' }, description: 'Every VAT return period HMRC has returned for a client through Making Tax Digital: its start, end and due dates, whether it is open or fulfilled, the date HMRC received the return, and when the CRM first and last saw it. Kept for good, even after HMRC stops returning it. HMRC’s period key is never shown.' },
  { table: 'vat_liabilities', label: 'VAT liabilities from HMRC', domain: 'compliance', grain: 'VAT liability HMRC returned for a client, per environment', browse: 'managers', client: CLIENT, orderBy: 'period_end', labels: { period_start: 'Period from', period_end: 'Period to', charge_type: 'Charge type', original_pence: 'Original amount', outstanding_pence: 'Outstanding', due_date: 'Due date', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'The VAT charges HMRC has returned for a client through Making Tax Digital: the period, the type of charge, the original and outstanding amounts and the due date, and when the CRM first and last saw it. It never changes a deadline; it shows what is still owed.' },
  { table: 'vat_payments', label: 'VAT payments from HMRC', domain: 'compliance', grain: 'VAT payment HMRC returned for a client, per environment', browse: 'managers', client: CLIENT, orderBy: 'received_on', labels: { amount_pence: 'Amount', received_on: 'Received by HMRC', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'The VAT payments HMRC has returned for a client through Making Tax Digital: the amount and the date HMRC received it, and when the CRM first and last saw it. HMRC does not say which charge a payment paid, so payments are not linked to liabilities, and a payment never changes a deadline.' },
  { table: 'vat_penalties', label: 'VAT penalties from HMRC', domain: 'compliance', grain: 'VAT penalty position HMRC returned for a client, per environment', browse: 'managers', client: CLIENT, orderBy: 'last_seen_at', labels: { active_points: 'Active penalty points', inactive_points: 'Inactive penalty points', threshold: 'Penalty threshold (points)', charges_pence: 'Late-submission penalties', lpp_posted_pence: 'Late-payment penalties charged', lpp_estimated_pence: 'Late-payment penalties accruing', details: 'Details from HMRC', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'What HMRC last returned through Making Tax Digital about a client’s VAT penalties: the late-submission penalty points, active and inactive, and the threshold at which a penalty is charged, the late-submission penalty charges, the late-payment penalties charged and still accruing, and HMRC’s details. It shows the points at stake on open VAT returns and feeds the risk reasons; it never changes a deadline.' },
  { table: 'vat_customer_info', label: 'VAT customer information from HMRC', domain: 'compliance', grain: 'VAT customer information HMRC returned for a client, per environment', browse: 'managers', client: CLIENT, orderBy: 'last_seen_at', labels: { effective_registration_date: 'Effective registration date (HMRC)', frs_category: 'Flat Rate Scheme category (HMRC)', frs_start_date: 'Flat Rate Scheme start (HMRC)', business_name: 'Business name (HMRC)', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'What HMRC last returned through Making Tax Digital about a client’s VAT registration: the effective registration date, the Flat Rate Scheme category and start date, and the business name HMRC holds. The dates and the scheme reach the client record only as suggestions a person previews and applies; the business name is shown to confirm the client’s identity and is never written to the record.' },
  { table: 'vat_returns', label: 'VAT returns filed through the CRM', domain: 'compliance', grain: 'attempt to file a VAT return through the CRM, per environment', browse: 'managers', client: CLIENT, orderBy: 'confirmed_at', hidden: ['payload_sha256'], labels: { obligation_id: 'VAT obligation', deadline_id: 'Deadline', box1_pence: 'Box 1: VAT due on sales', box2_pence: 'Box 2: VAT due on acquisitions', box3_pence: 'Box 3: total VAT due', box4_pence: 'Box 4: VAT reclaimed', box5_pence: 'Box 5: net VAT', box6_pence: 'Box 6: total sales', box7_pence: 'Box 7: total purchases', box8_pence: 'Box 8: goods supplied', box9_pence: 'Box 9: goods acquired', declaration_version: 'Declaration version', confirmed_by: 'Confirmed by', confirmed_at: 'Confirmed at', client_approved_on: 'Client approved on', client_approval_method: 'How the client approved', client_approval_document_id: 'Client approval document', state: 'State', processed_at: 'Processed by HMRC', form_bundle_number: 'Form bundle number', payment_indicator: 'How to pay', charge_ref_number: 'Charge reference', refusal_code: 'HMRC refusal code', created_at: 'Saved', updated_at: 'Last updated' }, description: 'Each VAT return a person has filed through Making Tax Digital from the CRM: the VAT obligation it is for, the nine boxes, who confirmed it and when, when and how the client approved the figures, and its state. The row is saved as sending before the return goes to HMRC, so a return whose outcome is unknown is never lost or sent again automatically; an accepted row keeps HMRC’s receipt. A record the practice must keep: a client with a return cannot be deleted.' },
  { table: 'vat_return_drafts', label: 'VAT return drafts', domain: 'compliance', grain: 'VAT return being prepared for a client’s VAT obligation, per environment', browse: 'managers', client: CLIENT, orderBy: 'updated_at', labels: { obligation_id: 'VAT obligation', box1_pence: 'Box 1: VAT due on sales', box2_pence: 'Box 2: VAT due on acquisitions', box3_pence: 'Box 3: total VAT due', box4_pence: 'Box 4: VAT reclaimed', box5_pence: 'Box 5: net VAT', box6_pence: 'Box 6: total sales', box7_pence: 'Box 7: total purchases', box8_pence: 'Box 8: goods supplied', box9_pence: 'Box 9: goods acquired', client_approved_on: 'Client approved on', client_approval_method: 'How the client approved', client_approval_document_id: 'Client approval document', prepared_by: 'Prepared by', updated_by: 'Last changed by', created_at: 'Saved', updated_at: 'Last updated' }, description: 'A VAT return someone has started to prepare but not filed: the VAT obligation it is for, the nine boxes as far as they have been entered, when and how the client approved the figures if that is recorded, and who prepared it. It is kept so that a restart loses nothing and a manager or partner can open what a member of staff prepared. A draft is never sent to HMRC, is removed once HMRC accepts the return, and is deleted with its client.' },
  { table: 'hmrc_payment_journeys', label: 'HMRC payment journeys', domain: 'compliance', grain: 'payment journey started on HMRC’s payment page from the CRM, per environment', browse: 'managers', client: CLIENT, orderBy: 'started_at', labels: { regime: 'Tax', reference_kind: 'Reference type', amount_pence: 'Amount asked for', journey_id: 'HMRC journey id', status: 'Status (HMRC)', started_by: 'Started by', started_at: 'Started at', status_checked_at: 'Status last checked' }, description: 'Each time a person pressed Pay now for a client’s VAT or Self Assessment: the tax, the kind of reference the payment was placed against, the amount asked for, HMRC’s journey id, and HMRC’s status (in progress, completed or failed) until HMRC’s ledger catches up. The payer pays on HMRC’s own page in their browser: no card or bank details are ever held, and the CRM never moves money.' },
  { table: 'itsa_status', label: 'Income Tax status from HMRC', domain: 'compliance', grain: 'Making Tax Digital for Income Tax status HMRC returned for a client and tax year, per environment', browse: 'managers', client: CLIENT, orderBy: 'tax_year', labels: { tax_year: 'Tax year', status: 'Status (HMRC)', status_reason: 'Reason (HMRC)', submitted_on: 'Status set on', qualifying_income_pence: 'Qualifying income', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'The Making Tax Digital for Income Tax status HMRC holds for a client in each tax year: MTD Mandated, MTD Voluntary, Annual, MTD Exempt, Digitally Exempt, Dormant or No Status, with HMRC’s reason, when it was set and the qualifying income. Next year appears only once HMRC has set it. MTD Mandated or MTD Voluntary means quarterly updates are expected that year; the status reaches the client record only as a suggestion for the Income Tax service that a person previews and applies.' },
  { table: 'itsa_businesses', label: 'Income Tax businesses from HMRC', domain: 'compliance', grain: 'self-employment or property business HMRC holds for a client under Making Tax Digital for Income Tax, per environment', browse: 'managers', client: CLIENT, orderBy: 'commencement_date', labels: { business_id: 'HMRC business id', type_of_business: 'Type of business (HMRC)', trading_name: 'Trading name (HMRC)', commencement_date: 'Started on (HMRC)', cessation_date: 'Ceased on (HMRC)', accounting_type: 'Cash or accruals (HMRC)', quarterly_period_type: 'Quarterly periods (HMRC)', quarterly_type_tax_year: 'Quarterly periods chosen for', latency_end_date: 'Reporting annually until', latency_tax_year_1: 'First year of the new-business period', latency_indicator_1: 'First year: annual or quarterly', latency_tax_year_2: 'Second year of the new-business period', latency_indicator_2: 'Second year: annual or quarterly', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'Each self-employment and property business HMRC holds for a client under Making Tax Digital for Income Tax: HMRC’s business id, the type of business, the trading name, when it started and ceased, cash or accruals, whether its quarterly updates run on standard or calendar quarters, and, for a new business, until when it may report annually instead of quarterly. HMRC’s quarterly updates and their due dates are kept per business in the Income Tax obligations.' },
  { table: 'itsa_obligations', label: 'Income Tax obligations from HMRC', domain: 'compliance', grain: 'Making Tax Digital for Income Tax obligation HMRC returned for a client, a quarterly update for one business or the tax return for the year, per environment', browse: 'managers', client: CLIENT, orderBy: 'period_end', labels: { kind: 'Quarterly update or tax return', tax_year: 'Tax year', business_id: 'HMRC business id', type_of_business: 'Type of business (HMRC)', period_start: 'Period start', period_end: 'Period end', due_date: 'Due date', received_on: 'Received by HMRC', first_seen_at: 'First seen', last_seen_at: 'Last seen', gone_since: 'No longer returned by HMRC since' }, description: 'Every Making Tax Digital for Income Tax obligation HMRC has returned for a client: each business’s quarterly updates and the tax return for the year, with the tax year, the start, end and due dates HMRC gives, whether it is open or fulfilled, the date HMRC received it, and when the CRM first and last saw it. Kept for good, even after HMRC stops returning it.' },
  { table: 'itsa_calculations', label: 'Income Tax calculations from HMRC', domain: 'compliance', grain: 'Making Tax Digital for Income Tax calculation HMRC listed for a client, per environment', browse: 'managers', client: CLIENT, orderBy: 'calculated_at', labels: { calculation_id: 'HMRC calculation id', calculation_type: 'Type of calculation (HMRC)', tax_year: 'Tax year', requested_by: 'Asked for by (HMRC)', triggered_by: 'Triggered from the CRM by', calculated_at: 'Calculated at', outcome: 'Outcome (HMRC)', summary: 'Summary from HMRC', retrieved_at: 'Summary retrieved at', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'The Income Tax calculations HMRC holds for a client whose main agent the practice is: each in-year estimate, intent to finalise or amend, final declaration and confirmed amendment, with the tax year, who asked for it, the person who triggered it from the CRM, when HMRC calculated it, its outcome, and the summary last retrieved for the calculation viewer. An in-year estimate is based only on what HMRC has received so far and may change. Never called for a supporting agent; nothing here files anything.' },
  { table: 'itsa_biss', label: 'Income Tax year-to-date summaries from HMRC', domain: 'compliance', grain: 'year-to-date summary HMRC returned for one business of a client in a tax year under Making Tax Digital for Income Tax, per environment', browse: 'managers', client: CLIENT, orderBy: 'tax_year', labels: { business_id: 'HMRC business id', type_of_business: 'Type of business (HMRC)', tax_year: 'Tax year', income_pence: 'Income so far', expenses_pence: 'Expenses so far', additions_pence: 'Additions so far', deductions_pence: 'Deductions so far', net_profit_pence: 'Net profit so far', taxable_profit_pence: 'Taxable profit so far', net_loss_pence: 'Net loss so far', taxable_loss_pence: 'Taxable loss so far', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'HMRC’s Business Income Source Summary for each self-employment and property business of a client in a tax year: the income, expenses, additions and deductions from the quarterly updates HMRC has received so far, and the net and taxable profit or loss. It is based only on what HMRC has received and may change. Read for main and supporting agents alike; nothing here files anything.' },
  { table: 'sa_account_snapshots', label: 'Self Assessment account from HMRC', domain: 'compliance', grain: 'Part of a client’s Self Assessment account as HMRC last returned it, the balance and transactions or the payments and allocations, per environment', browse: 'managers', client: CLIENT, orderBy: 'retrieved_at', labels: { part: 'Balance and transactions, or payments and allocations', from_date: 'Window from', to_date: 'Window to', summary: 'Summary from HMRC', details: 'Details from HMRC', retrieved_at: 'Last read at', changed_at: 'Last changed at' }, description: 'The Self Assessment account HMRC holds for a client whose main agent the practice is, as the CRM last read it: the balance (overdue, payable now and pending, the next payments on account, with their due dates) with the transactions behind it, and the payments with how HMRC used each one, in whole pence, with the window read and when it was read and last changed. HMRC holds data only since the client signed up for Making Tax Digital. Never called for a supporting agent; nothing here changes a deadline.' },
  { table: 'sa_penalties', label: 'Income Tax penalties from HMRC', domain: 'compliance', grain: 'Income Tax penalty position HMRC returned for a client under Making Tax Digital, per environment', browse: 'managers', client: CLIENT, orderBy: 'last_seen_at', labels: { active_points: 'Active penalty points', inactive_points: 'Inactive penalty points', threshold: 'Penalty threshold (points)', charges_pence: 'Late-submission penalties', lpp_posted_pence: 'Late-payment penalties charged', lpp_estimated_pence: 'Late-payment penalties accruing', details: 'Details from HMRC', first_seen_at: 'First seen', last_seen_at: 'Last seen' }, description: 'What HMRC last returned about the Income Tax penalties of a client whose main agent the practice is, under Making Tax Digital: the late-submission penalty points, active and inactive, and the threshold at which a penalty is charged, the late-submission penalty charges, the late-payment penalties charged and still accruing, and HMRC’s details. HMRC holds data only since the client signed up for Making Tax Digital. Never called for a supporting agent; it feeds the risk reasons and never changes a deadline.' },
  { table: 'accounting_periods', label: 'Accounting periods', domain: 'compliance', grain: 'recorded period of account or Corporation Tax period', browse: 'everyone', client: CLIENT, orderBy: 'starts_on', labels: { ...BY, scope: 'Scope (accounts or Corporation Tax)', starts_on: 'Starts on', ends_on: 'Ends on', change: 'Change', reference_date: 'Accounting reference date (7-day rule)', notice_on: 'AA01 notice date', reason: 'Reason', evidence: 'Evidence', origin: 'Recorded from', limit_exception: 'Limit exception', limit_exception_reason: 'Why the exception applies', ct_notice_served_on: 'HMRC’s notice to file served on' }, description: 'The periods of account and Corporation Tax periods a person, Companies House or a stop fixed for a client: shortened, extended, one-off, first, final or a correction, with the reason, the evidence, the AA01 notice date and the day HMRC’s notice to file was served. The deadlines keep these periods exactly; the year end gives the rest.' },
  { table: 'onboarding_marks', label: 'Onboarding marks', domain: 'compliance', grain: 'requirement marked by hand', browse: 'everyone', client: CLIENT, orderBy: 'requirement', labels: { marked_by: 'Marked by' }, description: 'Onboarding requirements a person marked provided or waived (with a reason). The gaps themselves are worked out from the record each time.' },

  // ── Payroll and pensions ─────────────────────────────────────────────────
  { table: 'payroll_schemes', label: 'PAYE schemes', domain: 'payroll_pensions', grain: 'PAYE scheme', browse: 'everyone', client: CLIENT, orderBy: 'paye_reference', bools: ['cis_contractor'], labels: { ...BY, paye_reference: 'PAYE reference', accounts_office_ref: 'Accounts Office reference', payroll_contact_id: 'Payroll contact', cis_contractor: 'CIS contractor' }, description: 'Employer PAYE and Accounts Office references, pay frequency and whether the scheme is running.' },
  { table: 'payroll_scheme_years', label: 'Payroll years', domain: 'payroll_pensions', grain: 'PAYE scheme per tax year', browse: 'everyone', client: { kind: 'via', column: 'scheme_id', table: 'payroll_schemes', key: 'id', clientColumn: 'client_id' }, orderBy: 'tax_year', labels: { ...BY, scheme_id: 'Scheme', rti_status: 'RTI status', cis_subcontractors: 'CIS subcontractors' }, description: 'Employees, CIS subcontractors and the RTI position for each scheme and tax year.' },
  { table: 'pension_schemes', label: 'Workplace pensions', domain: 'payroll_pensions', grain: 'pension scheme', browse: 'everyone', client: CLIENT, orderBy: 'provider', labels: { ...BY, letter_code: 'Pensions Regulator letter code' }, description: 'Auto-enrolment duties, the provider and the declaration of compliance. The duties start date drives the re-declaration deadlines.' },

  // ── AML and data quality ─────────────────────────────────────────────────
  { table: 'aml_checks', label: 'AML checks', domain: 'aml_quality', grain: 'due diligence check', browse: 'everyone', client: CLIENT, orderBy: 'checked_on', bools: ['edd_done'], labels: { ...BY, edd_done: 'Enhanced due diligence done', edd_notes: 'Enhanced due diligence notes', id_type: 'ID evidence', id_number_enc: 'ID number', id_expires_on: 'ID expires on', pep_outcome: 'PEP screening', checked_by: 'Checked by' }, description: 'Risk rating, customer due diligence, identity evidence (its number sealed), PEP and sanctions screening and the review date. Kept five years after the relationship ends.' },
  { table: 'data_issues', label: 'Data issues', domain: 'aml_quality', grain: 'issue found in the data', browse: 'everyone', client: CLIENT, orderBy: 'severity', hidden: ['params_json'], labels: { resolved_by: 'Resolved by', status_by: 'Status changed by', dedupe_key: 'Key' }, description: 'Problems found in the data — references that fail their check, import findings, rows that did not join — with what to do and whether it is resolved or waived. The two values a choose-a-value issue offers are kept for the register’s one-click fix and are not shown here.' },

  // ── Work and billing ─────────────────────────────────────────────────────
  { table: 'tasks', label: 'Tasks', domain: 'work_billing', grain: 'task', browse: 'everyone', client: CLIENT, orderBy: 'due_date', labels: { ...BY, assignee_id: 'Assigned to', deadline_id: 'Deadline', done_by: 'Done by' }, description: 'Work to do, who does it and by when, linked to a client and a deadline.' },
  { table: 'wip_entries', label: 'Work in progress', domain: 'work_billing', grain: 'time or work entry', browse: 'everyone', client: CLIENT, orderBy: 'entry_date', bools: ['billable'], labels: { ...BY, rate_pence: 'Rate (per hour)', value_pence: 'Value', person_id: 'Person', invoice_id: 'Invoice' }, description: 'Time and work recorded against clients, with rate and value, and the invoice it was billed on.' },
  { table: 'invoices', label: 'Invoices', domain: 'work_billing', grain: 'invoice or credit note', browse: 'everyone', client: CLIENT, orderBy: 'invoice_date', labels: { ...BY, net_pence: 'Net', vat_pence: 'VAT', gross_pence: 'Total', credits_invoice_id: 'Credits invoice', issued_by: 'Issued by' }, description: 'Invoices raised and credit notes, their amounts and VAT, and whether they are paid or cancelled. A record the practice must keep.' },
  { table: 'invoice_lines', label: 'Invoice lines', domain: 'work_billing', grain: 'line on an invoice', browse: 'everyone', client: { kind: 'via', column: 'invoice_id', table: 'invoices', key: 'id', clientColumn: 'client_id' }, orderBy: 'invoice_id', labels: { net_pence: 'Net', vat_pence: 'VAT', invoice_id: 'Invoice' }, description: 'Each line of an invoice: the description, service, net amount and VAT.' },
  { table: 'receipts', label: 'Receipts', domain: 'work_billing', grain: 'payment received', browse: 'everyone', client: CLIENT, orderBy: 'received_on', labels: { ...BY, amount_pence: 'Amount', invoice_id: 'Invoice', recorded_by: 'Recorded by' }, description: 'Money received, optionally against a particular invoice. A record the practice must keep.' },

  // ── Communications and documents ─────────────────────────────────────────
  { table: 'communications', label: 'Communications', domain: 'communications', grain: 'email, message, call, meeting or note', browse: 'everyone', client: CLIENT, orderBy: 'happened_at', labels: { ...BY, author_id: 'By', follow_up_done_by: 'Follow-up done by', message_id: 'Message id', template_key: 'Template' }, description: 'Every email, WhatsApp message, call, meeting and note with a client, with follow-ups.' },
  { table: 'email_templates', label: 'Email templates', domain: 'communications', grain: 'template', browse: 'everyone', orderBy: 'name', bools: ['built_in'], labels: { ...BY, built_in: 'Built in' }, description: 'Practice templates with merge fields, including the built-in ones.' },
  { table: 'documents', label: 'Documents', domain: 'communications', grain: 'stored document', browse: 'everyone', client: CLIENT, orderBy: 'created_at', labels: { ...BY, rel_path: 'Path in the documents folder', size_bytes: 'Size (bytes)', added_by: 'Added by' }, description: 'Files stored for each client in the documents folder, included in backups. A record the practice must keep.' },
  {
    table: 'file_folders', label: 'Client folders', domain: 'communications', grain: 'client’s folder in the client-folders place', browse: 'everyone', client: CLIENT, orderBy: 'folder_name',
    labels: { ...BY, kind: 'Whose folder', folder_name: 'Folder name', made_at: 'Made or adopted', seen_at: 'Last seen by a scan', missing_since: 'Missing since' },
    description: 'Each client’s folder in the place the practice chose for client folders: its name there, and when it was made, last seen and found missing. It holds no path. Kept while it has files.'
  },
  {
    table: 'client_files', label: 'Client files', domain: 'communications', grain: 'file the app has seen in a client’s folder', browse: 'everyone', orderBy: 'rel_path',
    client: { kind: 'via', column: 'folder_id', table: 'file_folders', key: 'id', clientColumn: 'client_id' },
    labels: {
      ...BY, folder_id: 'Client folder', rel_path: 'Path in the client’s folder', file_name: 'File name', size_bytes: 'Size (bytes)', modified_at: 'File last changed',
      os_file_id: 'File ID (operating system)', sha256: 'Fingerprint (SHA-256)', missing_since: 'Missing since', source: 'Came from',
      document_id: 'Stored document (when sealed)', added_by: 'Added by', last_seen_at: 'Last seen by a scan'
    },
    description: 'The index of each client’s folder: where every file is, its size and date, and what finds it again after a rename or a move. No content. A sealed file keeps its row, with its stored document.'
  },
  {
    table: 'file_scans', label: 'Scans of the client folders', domain: 'communications', grain: 'scan of the client folders', browse: 'managers', orderBy: 'started_at', bools: ['complete'],
    labels: {
      cause: 'Why it ran', started_at: 'Started', finished_at: 'Finished', complete: 'Finished everything', folders: 'Folders walked', files: 'Files found', added: 'New files',
      changed: 'Changed files', moved: 'Renamed or moved', missing: 'Gone missing', back: 'Found again', left_over: 'Left for the next scan', problem: 'Why it stopped',
      pc_name: 'Computer', started_by: 'Started by'
    },
    description: 'Each scan of the client folders: why it ran, when, what it found, whether it finished, and why it stopped if it did not. It names no client, file or path.'
  },
  {
    table: 'file_tags', label: 'File tags', domain: 'communications', grain: 'tag', browse: 'everyone', orderBy: 'name',
    labels: { ...BY, name: 'Tag', colour: 'Colour', parent_id: 'Under (tag)', kind: 'Kind' },
    description: 'The practice’s tags for files, one list for every client: a name, a colour and the tag it sits under. Category, Tax year and Source, with the tags under them, are ready-made.'
  },
  {
    table: 'client_file_tags', label: 'Tags on files', domain: 'communications', grain: 'tag on a file', browse: 'everyone', orderBy: 'file_id',
    client: { kind: 'via', column: 'file_id', table: 'client_files', key: 'id', clientColumn: 'folder_id', through: { table: 'file_folders', key: 'id', clientColumn: 'client_id' } },
    labels: { file_id: 'File', tag_id: 'Tag', created_at: 'Tagged', created_by: 'Tagged by' },
    description: 'Which file carries which tag. Removing a tag removes its rows here and never a file, and a file’s rows go with its record.'
  },
  {
    table: 'enquiries', label: 'Enquiries', domain: 'communications', grain: 'enquiry', browse: 'managers', orderBy: 'updated_at',
    client: CLIENT,
    labels: {
      ...BY, contact_name: 'Contact', company_number: 'Company number', source: 'Came from', source_detail: 'Referred by, or more on where', wants: 'What they want',
      lost_reason: 'Why it was lost', lost_note: 'Note on why', lost_on: 'Lost', erase_on: 'Erased on', owner_id: 'Owner', folder_id: 'Folder', client_id: 'Client it became', won_at: 'Became a client'
    },
    description: 'People and businesses who have asked about the practice’s services and are not clients: what they want, how far it has got and who owns it. A lost one is erased on its day.'
  },
  {
    table: 'enquiry_entries', label: 'Enquiry timelines', domain: 'communications', grain: 'entry on an enquiry’s timeline', browse: 'managers', orderBy: 'happened_at',
    client: { kind: 'via', column: 'enquiry_id', table: 'enquiries', key: 'id', clientColumn: 'client_id' },
    labels: { ...BY, enquiry_id: 'Enquiry', moved_to: 'Moved to', happened_at: 'When', duration_minutes: 'Length (minutes)', author_id: 'Logged by' },
    description: 'What has passed with each enquiry: messages, calls, meetings, notes and its steps. They become the client’s communications when it is converted.'
  },
  {
    table: 'client_onboardings', label: 'Onboarding checklists', domain: 'clients', grain: 'client’s onboarding', browse: 'everyone', client: CLIENT, orderBy: 'started_on',
    labels: { ...BY, started_on: 'Started', ended_at: 'Ended', override_reason: 'Why they were made active early', steps_left: 'What was left then' },
    description: 'The checklist of each client who is or was in Onboarding, how it ended, and why one was ended early.'
  },
  {
    table: 'client_onboarding_steps', label: 'Onboarding steps', domain: 'clients', grain: 'step of a client’s onboarding', browse: 'everyone', orderBy: 'onboarding_id',
    client: { kind: 'via', column: 'onboarding_id', table: 'client_onboardings', key: 'id', clientColumn: 'client_id' }, bools: ['required'],
    labels: {
      onboarding_id: 'Onboarding', key: 'Step', about: 'What it asks for', kind: 'How it is settled', asked: 'Whom it waits for', expected_days: 'Days it usually takes', waits_for: 'Comes after', state: 'Where it stands',
      open_since: 'Its turn came', reason: 'Why it isn’t needed', settled_at: 'Settled', settled_by: 'Settled by', last_asked_on: 'Client last asked', times_asked: 'Times asked', stalled_told_at: 'Told that it stalled'
    },
    description: 'Each step of a client’s onboarding checklist: what it asks for, how long it usually takes, and what became of it.'
  },
  {
    table: 'client_onboarding_files', label: 'Files on onboarding steps', domain: 'clients', grain: 'file on a step', browse: 'everyone', orderBy: 'step_id',
    client: { kind: 'via', column: 'step_id', table: 'client_onboarding_steps', key: 'id', clientColumn: 'onboarding_id', through: { table: 'client_onboardings', key: 'id', clientColumn: 'client_id' } },
    labels: { step_id: 'Step', client_file_id: 'File', file_name: 'File name', created_at: 'Put on it', created_by: 'Put on it by' },
    description: 'The client’s files that were put on a step of their onboarding checklist.'
  },
  {
    table: 'letters', label: 'Proposals and letters', domain: 'clients', grain: 'proposal or letter', browse: 'managers', client: CLIENT, orderBy: 'updated_at', bools: ['plus_vat'],
    labels: {
      ...BY, enquiry_id: 'Enquiry', body: 'Text', plus_vat: 'Fees are before VAT', state: 'How far it has got', valid_until: 'Open until', to_name: 'Previous accountant', to_email: 'Their email address', to_address: 'Their address',
      made_at: 'Made into a PDF', client_file_id: 'The PDF', file_name: 'The PDF’s name', sent_on: 'Sent', message_id: 'Its email’s Message-ID',
      closed_on: 'Answered or withdrawn', answer_file_id: 'Signed copy or answer', answer_file_name: 'Its name', answer_note: 'Where it is kept'
    },
    description: 'Each proposal, engagement letter and clearance letter the app has written: its text, whom it is for, when it went and what came of it.'
  },
  {
    table: 'letter_lines', label: 'Services and fees in letters', domain: 'clients', grain: 'service in a letter', browse: 'managers', orderBy: 'letter_id',
    client: { kind: 'via', column: 'letter_id', table: 'letters', key: 'id', clientColumn: 'client_id' },
    labels: { letter_id: 'Letter', about: 'What is included', fee_pence: 'Fee' },
    description: 'The services a proposal or an engagement letter lists, with the fee for each and how often it is charged.'
  },
  {
    table: 'messages', label: 'Messages held for review', domain: 'communications', grain: 'message', browse: 'managers', client: CLIENT, orderBy: 'sent_at',
    labels: {
      state: 'What became of it', source: 'How it came', outside_id: 'Message ID', sender_name: 'Sender', sender_address: 'Address or number', sender_key: 'Matched by', sent_at: 'Sent', delete_on: 'Deleted on',
      enquiry_id: 'Enquiry', communication_id: 'On the client’s record', enquiry_entry_id: 'On the enquiry’s timeline', decided_at: 'Decided', decided_by: 'Decided by',
      mailbox_id: 'Mailbox', answers_id: 'Answers', waits_for: 'Why it waited'
    },
    description: 'Messages from senders the app could not place, until a person attaches one, blocks its sender or dismisses it. A dismissed one keeps nothing of its sender or text.'
  },
  {
    table: 'message_files', label: 'Files of held messages', domain: 'communications', grain: 'file of a message', browse: 'managers', orderBy: 'message_id',
    client: { kind: 'via', column: 'message_id', table: 'messages', key: 'id', clientColumn: 'client_id' },
    labels: { ...BY, message_id: 'Message', file_name: 'File name', size_bytes: 'Size (bytes)', sha256: 'Fingerprint (SHA-256)', state: 'What became of it', client_file_id: 'Client file', part: 'What it is' },
    description: 'The files that came with held messages, and what became of each. No content.'
  },
  {
    table: 'message_senders', label: 'Senders remembered or blocked', domain: 'communications', grain: 'sender', browse: 'managers', client: CLIENT, orderBy: 'shown_as',
    labels: { ...BY, sender_key: 'Matched by', shown_as: 'Address or number', rule: 'What happens', turned_away: 'Messages not stored' },
    description: 'Which client a sender’s next message is offered to, and whose messages aren’t stored at all, with how many have been turned away.'
  },
  {
    table: 'mailboxes', label: 'Mailboxes', domain: 'communications', grain: 'mailbox', browse: 'managers', orderBy: 'name',
    labels: {
      ...BY, service: 'Read by', account: 'Signed in as', security: 'Connection', username: 'User name', password_enc: 'Password', reads_sent: 'Reads what was sent', read_from: 'Reads from',
      last_checked_at: 'Last checked', last_read_at: 'Last read to the end'
    },
    description: 'The mailboxes the app reads, and what each is signed in to with. The password, or what Microsoft 365 gave for staying signed in, is sealed.'
  },
  {
    table: 'mailbox_folders', label: 'How far each mailbox is read', domain: 'communications', grain: 'folder of a mailbox', browse: 'managers', orderBy: 'mailbox_id',
    labels: { mailbox_id: 'Mailbox', role: 'Folder', path: 'Name on the server', uid_validity: 'Numbering', last_uid: 'Read up to number', mark: 'Read up to mark' },
    description: 'The Inbox and the Sent folder of each mailbox, and how far each has been read: the number of its last message, or for one at Microsoft 365 the mark to go on from.'
  },
  {
    table: 'communication_files', label: 'Files sent with messages', domain: 'communications', grain: 'file of a message', browse: 'everyone', orderBy: 'communication_id',
    client: { kind: 'via', column: 'communication_id', table: 'communications', key: 'id', clientColumn: 'client_id' },
    labels: { communication_id: 'Message', client_file_id: 'Client file', file_name: 'File name', size_bytes: 'Size (bytes)', part: 'What it is' },
    description: 'What went out with each message that was sent from the app: the files attached, and the message itself as it was sent. No content.'
  },
  {
    table: 'communication_returns', label: 'Emails that came back', domain: 'communications', grain: 'email', browse: 'everyone', orderBy: 'returned_at',
    client: { kind: 'via', column: 'communication_id', table: 'communications', key: 'id', clientColumn: 'client_id' },
    labels: { communication_id: 'Message', returned_at: 'Came back', address: 'Didn’t reach', reason: 'Why' },
    description: 'The emails a mail server said didn’t arrive, with its own words for why.'
  },
  {
    table: 'group_messages', label: 'Group reminders', domain: 'communications', grain: 'group reminder', browse: 'managers', orderBy: 'started_at',
    labels: { ...BY, name: 'Name', template_key: 'Template', chosen: 'The group chosen', paused_for: 'Why it is paused', started_at: 'Started', finished_at: 'Ended' },
    description: 'Each message sent to a group of clients: its text with its merge fields, the group it was for, and where it stands.'
  },
  {
    table: 'group_message_clients', label: 'Who a group reminder is for', domain: 'communications', grain: 'client of a group reminder', browse: 'managers', orderBy: 'group_message_id',
    client: CLIENT,
    labels: { group_message_id: 'Group reminder', address: 'Sent to', state: 'What became of it', left_out_for: 'Why they were left out', problem: 'Why it wasn’t sent', tried_at: 'Tried', communication_id: 'On the client’s record' },
    description: 'Each client a group reminder was for: where it went and what became of it, or why they got none.'
  },
  {
    table: 'group_opt_outs', label: 'Clients who take no group reminders', domain: 'communications', grain: 'client', browse: 'everyone', orderBy: 'created_at',
    client: CLIENT,
    labels: { ...BY },
    description: 'The clients who are left out of every group reminder.'
  },

  // ── References and access ────────────────────────────────────────────────
  { table: 'client_identifiers', label: 'Further references', domain: 'references_access', grain: 'reference', browse: 'everyone', client: CLIENT, orderBy: 'kind', labels: { ...BY, note_verdict: 'Check' }, description: 'CIS, EORI, TRS, CGT property account, SDLT, charity and every other reference beyond the client record, each checked by its own rule.' },
  { table: 'agent_authorisations', label: 'Agent authorisations', domain: 'references_access', grain: 'tax service per client', browse: 'everyone', client: CLIENT, orderBy: 'service', hidden: ['code_enc', 'code_key_version'], labels: BY, description: 'Whether the practice is authorised for each tax, how, the dates, and whether a posted code is waiting. The code itself is sealed in the vault and never shown here.' },
  { table: 'credential_consents', label: 'Permission to hold sign-ins', domain: 'references_access', grain: 'permission given (history kept)', browse: 'everyone', client: CLIENT, orderBy: 'given_on', labels: { recorded_by: 'Recorded by', withdrawn_by: 'Withdrawn by' }, description: 'Each client’s permission for the practice to hold their government sign-in, and when it was withdrawn.' },
  { table: 'credential_vault', label: 'Stored logins', domain: 'references_access', grain: 'login', browse: 'everyone', client: CLIENT, orderBy: 'platform', labels: { ...BY, login_id: 'User id', url: 'Web address' }, description: 'Portal logins for clients and the practice. Their secrets are sealed in a separate table that is never shown here.' },
  { table: 'credential_secrets', label: 'Stored secrets', domain: 'references_access', grain: 'secret of a login', browse: 'never', description: 'The sealed secrets of stored logins (passwords, recovery words, backup codes). Never shown; opened one at a time from Stored logins, with every reveal recorded.' },
  { table: 'vault_keys', label: 'Vault key settings', domain: 'references_access', grain: 'vault key version', browse: 'never', description: 'How the vault key is derived from the passphrase, and a check value. Never the key or the passphrase.' },
  { table: 'hmrc_relationships', label: 'HMRC relationships', domain: 'references_access', grain: 'tax service per client and HMRC connection, per environment', browse: 'managers', client: CLIENT, orderBy: 'service', hidden: ['identifier_fp', 'identity_confirmed_fp'], bools: ['feeds_deadlines'], labels: { connection_id: 'Connection', agent_type: 'Agent type', state_since: 'State since', last_attempt_at: 'Last checked', last_good_at: 'Last good answer', next_check_after: 'Next check after', failures_in_a_row: 'Failures in a row', last_error_code: 'Last error code', identity_confirmed_by: 'Identity confirmed by', identity_confirmed_at: 'Identity confirmed', feeds_deadlines: 'Feeds deadlines (pilot)' }, description: 'What HMRC last said about the practice’s authorisation for each client and tax service (MTD VAT, MTD Income Tax), through which agent services account: the state, when it was last checked, who confirmed the business is this client, and whether it feeds the deadlines. The identifier’s fingerprint, and the fingerprint of the number the confirmation was given for, are keyed fingerprints and are never shown.' },
  { table: 'hmrc_invitations', label: 'HMRC authorisation requests', domain: 'references_access', grain: 'authorisation request sent through HMRC, per environment', browse: 'managers', client: CLIENT, orderBy: 'created_at', labels: { invitation_id: 'HMRC reference', connection_id: 'Connection', agent_type: 'Agent type', client_link: 'Client’s link', expires_on: 'Expires on', created_at: 'Requested', updated_at: 'Last updated' }, description: 'Every authorisation request the practice has sent a client through HMRC (MTD VAT, MTD Income Tax): HMRC’s reference, the agent type, the agent services account, its status, the link the client opens to accept and when it expires. Kept for good, although HMRC lists requests for 30 days only.' },

  // ── The practice ─────────────────────────────────────────────────────────
  { table: 'firm', label: 'The firm', domain: 'practice', grain: 'firm', browse: 'managers', orderBy: 'name', labels: { updated_by: 'Last changed by', paye_ref: 'PAYE reference' }, description: 'The firm’s name, address, contact details and its own tax references.' },
  { table: 'practice_identifiers', label: 'Practice references', domain: 'practice', grain: 'reference', browse: 'managers', orderBy: 'kind', labels: { ...BY, note_verdict: 'Check' }, description: 'Agent codes, the agent reference number, AML supervision, ICO, professional body, insurance, ACSP and the firm’s other references, with renewal dates.' },
  {
    table: 'users', label: 'People who sign in', domain: 'practice', grain: 'person with a sign-in', browse: 'managers', orderBy: 'name',
    hidden: ['password_hash'], bools: ['active', 'must_change_password'], labels: { ...BY, must_change_password: 'Must change password', failed_sign_ins: 'Failed sign-ins', idle_minutes: 'Signed out after (minutes)' },
    description: 'Everyone who can sign in, with their role, last sign-in and sign-out time. Passwords are stored only as scrypt hashes and never shown.'
  },
  {
    table: 'user_totp', label: 'Second factors', domain: 'practice', grain: 'person with a second factor', browse: 'managers', orderBy: 'confirmed_at',
    hidden: ['secret_enc', 'reference', 'last_used_step'], labels: { user_id: 'Person', confirmed_at: 'Turned on' },
    description: 'Each person who has set up, or is setting up, the optional second factor at sign-in (a code from an authenticator app), and when it was turned on. The shared secret is sealed and never shown, nor the reference HMRC is sent a hash of.'
  },
  { table: 'invites', label: 'Invitations', domain: 'practice', grain: 'invitation', browse: 'never', description: 'Single-use, expiring invitations to join the practice, stored only as hashes.' },
  { table: 'licence_keys', label: 'Licence keys', domain: 'practice', grain: 'key entered on this PC', browse: 'managers', orderBy: 'entered_at', bools: ['machine_bound'], labels: { key_id: 'Key id', entered_by: 'Entered by', entered_by_name: 'Entered by (name)' }, description: 'Every licence key entered on this PC: the firm it names, the term it covers and when it was entered.' },
  { table: 'licence_state', label: 'Licence state', domain: 'practice', grain: 'sealed licence record', browse: 'never', description: 'The sealed trial and licence state, so winding the clock back adds nothing.' },
  { table: 'hmrc_connections', label: 'HMRC connections', domain: 'practice', grain: 'agent services account connected, per environment', browse: 'managers', orderBy: 'arn', hidden: ['refresh_token_enc'], labels: { arn: 'Agent reference number (ARN)', scopes: 'Granted scopes', granted_at: 'Connected', grant_expires_at: 'Grant ends', last_refreshed_at: 'Last refreshed', connected_by: 'Connected by', refresh_lease_owner: 'Refreshing on', refresh_lease_started_at: 'Refreshing since' }, description: 'Each HMRC agent services account the practice has connected, in the sandbox or production: the scopes granted, when the 18-month grant ends and its status. The refresh token is sealed and never shown; the access token is never stored.' },
  { table: 'hmrc_api_log', label: 'HMRC API log', domain: 'practice', grain: 'HTTP attempt to HMRC', browse: 'managers', client: CLIENT, orderBy: 'requested_at', labels: { requested_at: 'Sent', run_id: 'Sync run', connection_id: 'Connection', user_id: 'Person', api: 'API', api_version: 'API version', path_template: 'Path (template)', status: 'HTTP status', error_code: 'Error code', correlation_id: 'Correlation id', duration_ms: 'Duration (ms)', connection_method: 'Connection method', omitted_headers: 'Headers omitted', test_scenario: 'Test scenario' }, description: 'Every call made to HMRC, one row per attempt: the API, the path with its identifiers left out, the status, the error code, HMRC’s correlation id and how long it took. Never a token, a body, a period key, a VRN or a NINO. Kept 24 months.' },
  { table: 'hmrc_sync_runs', label: 'HMRC sync runs', domain: 'practice', grain: 'sync run', browse: 'managers', orderBy: 'started_at', labels: { trigger_kind: 'Started by', pc_name: 'Computer', started_at: 'Started', heartbeat_at: 'Last heartbeat', finished_at: 'Finished', stop_reason: 'Why it stopped', clients_due: 'Clients due', clients_done: 'Clients done', calls: 'Calls to HMRC', throttled: 'Calls throttled', server_errors: 'HMRC server errors', reversioned: 'Re-versioned', held: 'Held for a partner', rules_version: 'Rules version', parser_version: 'Parser version', app_version: 'App version' }, description: 'Each look the HMRC sync took, and each plan the safety check held for a partner: what started it, on which computer, when it started and finished, how it ended (completed, stopped and why, interrupted, held or shadow), the clients due and done, the calls made, and how many deadlines it added, closed, moved, re-versioned, superseded, removed, flagged and held. No client, identifier, period key or token. Kept 400 days.' },
  { table: 'hmrc_sync_client_results', label: 'HMRC sync results by client', domain: 'practice', grain: 'client result of a sync run', browse: 'managers', client: CLIENT, orderBy: 'run_id', labels: { run_id: 'Sync run', error_code: 'Error code', calls: 'Calls to HMRC', obligations_seen: 'Obligations seen', reversioned: 'Re-versioned', held: 'Held for a partner', diff: 'Changes (diff)' }, description: 'What each look of the HMRC sync did for each client and tax service: how it ended (unchanged, applied, held, shadow, failed or stopped), the error code, the calls made, the obligations HMRC returned, how many deadlines it added, closed, moved, re-versioned, superseded, removed, flagged and held, and each change with the due date and status before and after. Never a period key, identifier or token. Kept with its sync run, 400 days.' },
  { table: 'hmrc_snapshots', label: 'HMRC responses (raw)', domain: 'practice', grain: 'response stored by the HMRC sync', browse: 'never', description: 'Exactly what HMRC returned to the sync for each client, service, endpoint and window, with its fingerprint, the parser version and whether it was accepted, held, rejected or superseded. Never shown here: the responses hold period keys and identifiers. Kept: the latest accepted, the latest held and the two before.' },

  // ── Imports ──────────────────────────────────────────────────────────────
  { table: 'import_batches', label: 'Imports', domain: 'imports', grain: 'import run', browse: 'managers', orderBy: 'committed_at', labels: { batch_uid: 'Batch id', file_sha256: 'File SHA-256', plan_fingerprint: 'Plan fingerprint', committed_by: 'Imported by', undone_by: 'Undone by', stats_json: 'Totals' }, description: 'Each import of the master workbook: the file and its SHA-256, the plan fingerprint, who imported it and whether it was undone.' },
  { table: 'import_links', label: 'Imported rows', domain: 'imports', grain: 'imported row', browse: 'managers', orderBy: 'entity_table', hidden: ['snapshot_json'], labels: { entity_table: 'Register', external_key: 'Source row', entity_id: 'Record id', first_batch_id: 'First import', last_batch_id: 'Last import' }, description: 'Which source row each record came from, so a re-import updates it rather than adding it again. The merge base is not shown.' },
  { table: 'import_changes', label: 'Import changes', domain: 'imports', grain: 'row changed by an import', browse: 'managers', orderBy: 'id', hidden: ['before_json', 'after_json', 'prev_link_json'], bools: ['link_created'], labels: { batch_id: 'Import', entity_table: 'Register', external_key: 'Source row', entity_id: 'Record id', link_created: 'Link made' }, description: 'Every row an import added, changed or linked, in order, so the latest import can be undone. The row snapshots are not shown.' },
  { table: 'import_held_rows', label: 'Held rows', domain: 'imports', grain: 'row the import held back', browse: 'managers', orderBy: 'expires_on', labels: { ...BY, payload_enc: 'Held value (sealed)', external_key: 'Source row', client_ref: 'Workbook client id', match_words: 'Workbook match status', source_sheet: 'Sheet', source_row: 'Sheet row', source_id: 'Workbook id', expires_on: 'Held until', contact_id: 'Contact', resolved_at: 'Resolved', resolved_by: 'Resolved by' }, description: 'Email addresses and logins the import held back because the workbook did not match them to a client: where each came from, its state and the day it is deleted. The value is kept sealed, only while held, and is never shown here.' },

  // ── System ───────────────────────────────────────────────────────────────
  { table: 'audit_log', label: 'Audit log', domain: 'system', grain: 'recorded action', browse: 'managers', orderBy: 'id', hidden: ['prev_hash', 'hash'], labels: { actor_kind: 'Who (kind)', actor_id: 'Who (id)', actor_name: 'Who', before_json: 'Before', after_json: 'After' }, description: 'Who changed or looked at what, and when, hash-chained so changes made outside the app show. Secret values are never written here. Security → Audit log reads it in words.' },
  { table: 'backups', label: 'Backups', domain: 'system', grain: 'backup', browse: 'managers', orderBy: 'created_at', bools: ['test_ok'], labels: { made_by: 'Made by', tested_by: 'Tested by', bytes: 'Size (bytes)', documents_bytes: 'Documents (bytes)', client_folders: 'Client folders', client_files: 'Client files', client_files_bytes: 'Client files (bytes)', client_files_missing: 'Client files not read', key_fingerprint: 'Key fingerprint', test_ok: 'Test passed' }, description: 'Backups taken: where they are, who made them, what they hold and when each was last tested.' },
  { table: 'backup_document_hashes', label: 'Backup fingerprints', domain: 'system', grain: 'document or client file', browse: 'never', description: 'Fingerprints of documents and client files: a backup reads one again only when it changed.' },
  { table: 'recovery_sheets', label: 'Recovery sheets', domain: 'system', grain: 'sheet saved or printed', browse: 'managers', orderBy: 'created_at', labels: { key_fingerprint: 'Key fingerprint', user_id: 'By (id)', user_name: 'By' }, description: 'Each time the recovery sheet was saved or printed, by whom, and for which key.' },
  { table: 'notifications', label: 'Notifications', domain: 'system', grain: 'notification to a person or audience', browse: 'managers', orderBy: 'created_at', labels: { recipient_id: 'To', subject_key: 'Subject', dedupe_key: 'Key', route_params: 'Opens with' }, description: 'What each person has been told about — deadlines, follow-ups, renewals, backups, the licence — and when it was marked done.' },
  { table: 'notification_seen', label: 'Notifications announced', domain: 'system', grain: 'deadline or task announced to a person', browse: 'never', description: 'Which deadlines and tasks each person has already been told about, so the bell and desktop announce each one once (and again when it falls overdue).' },
  { table: 'ch_company_state', label: 'Companies House as last seen', domain: 'clients', grain: 'client company number', browse: 'managers', orderBy: 'company_number', bools: ['accounts_overdue', 'cs_overdue', 'has_insolvency_history', 'has_charges'], hidden: ['profile_json'], labels: { company_number: 'Company number', status_detail: 'Status detail', accounts_next_due: 'Accounts next due', last_accounts_made_up_to: 'Last accounts made up to', cs_next_due: 'Confirmation statement next due', cs_overdue: 'Confirmation statement overdue', cs_last_made_up_to: 'Last confirmation statement made up to', checked_at: 'Last checked' }, description: 'Each client company as the daily Companies House check last saw it: status, filing dates and red flags, kept for the client file when the network is away.' },
  { table: 'ch_changes', label: 'Companies House changes', domain: 'clients', grain: 'change noticed at Companies House', browse: 'everyone', client: CLIENT, orderBy: 'found_at', bools: ['red_flag'], hidden: ['change_key', 'detail'], labels: { company_number: 'Company number', red_flag: 'Red flag', published_at: 'Published', found_at: 'Noticed' }, description: 'Every change the Companies House check or stream noticed for a client company, recorded once, with red flags marked.' },
  { table: 'assistant_conversations', label: 'Assistant conversations', domain: 'system', grain: 'conversation with the assistant', browse: 'never', description: 'Each person’s own conversations with the local assistant. Kept private to that person (managers can read them on the Assistant screen); never browsed here.' },
  { table: 'assistant_messages', label: 'Assistant messages', domain: 'system', grain: 'message in an assistant conversation', browse: 'never', description: 'The messages of each assistant conversation and the look-ups the assistant made. Never browsed here.' },
  { table: 'sessions', label: 'Sessions', domain: 'system', grain: 'signed-in window', browse: 'never', description: 'Each signed-in window, how it ended, and when its second-factor code was checked (if it was). The session id never leaves the main process.' },
  { table: 'sign_in_events', label: 'Sign-in history', domain: 'system', grain: 'attempt to sign in', browse: 'managers', orderBy: 'created_at', labels: { user_id: 'Person' }, description: 'Every attempt to sign in and its outcome. Security → Sign-in history shows it.' },
  { table: 'settings', label: 'Settings', domain: 'system', grain: 'setting', browse: 'never', description: 'Application settings as JSON values by group and key. Changed on the screens that own them.' },
  { table: 'app_meta', label: 'Installation facts', domain: 'system', grain: 'fact', browse: 'never', description: 'Facts about this installation: its id, when it was created, the audit chain’s head, the last client code given.' },
  { table: 'schema_migrations', label: 'Schema versions', domain: 'system', grain: 'database change applied', browse: 'never', description: 'The database changes applied, in order.' }
]

const BY_TABLE = new Map(DICTIONARY_TABLES.map((t) => [t.table, t]))

export const tableSpec = (table: string): TableSpec | undefined => BY_TABLE.get(table)

export const tablesIn = (domain: DictionaryDomainKey): TableSpec[] => DICTIONARY_TABLES.filter((t) => t.domain === domain)

/** 'client contacts' for client_contacts: the dictionary's label in lower case, else the table's own name in words. */
export function tableWords(table: string): string {
  const spec = tableSpec(table)
  return (spec?.label ?? table.replace(/_/g, ' ')).toLowerCase()
}

// ── Column labels ───────────────────────────────────────────────────────────

const WORDS: Readonly<Record<string, string>> = {
  utr: 'UTR', vat: 'VAT', paye: 'PAYE', nino: 'NI number', ct: 'CT', sa: 'SA', aml: 'AML', edd: 'EDD', pep: 'PEP', id: 'id', idv: 'IDV',
  mtd: 'MTD', rti: 'RTI', cis: 'CIS', url: 'web address', json: 'JSON', sha256: 'SHA-256', uid: 'uid', ch: 'Companies House', ref: 'reference',
  enc: '(sealed)', dob: 'date of birth', kdf: 'key derivation', eps: 'EPS', ico: 'ICO', hmrc: 'HMRC', ms: '(ms)', rel: 'relative path'
}

/** "accounts_office_ref" → "Accounts office reference"; a table's own labels win; money columns lose their "_pence". */
export function columnLabel(table: string, column: string): string {
  const own = tableSpec(table)?.labels?.[column]
  if (own) return own
  if (column === 'id') return 'Id'
  if (column === 'client_id') return 'Client'
  if (column === 'created_at') return 'Created'
  if (column === 'updated_at') return 'Last changed'
  const words = column.replace(/_pence$/, '').split('_').filter(Boolean).map((w) => WORDS[w] ?? w)
  const text = words.join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** How a column is treated: hidden, sealed, masked, money, a date, an instant, yes/no, or shown as is. */
export function columnTreatment(table: string, column: string): RegisterTreatment {
  const spec = tableSpec(table)
  if (!spec) return 'hidden'
  if (spec.hidden?.includes(column)) return 'hidden'
  if (column.endsWith('_enc')) return 'sealed'
  if (spec.masked?.includes(column)) return 'masked'
  if (column.endsWith('_pence') || spec.money?.includes(column)) return 'money'
  if (spec.bools?.includes(column)) return 'bool'
  if (column.endsWith('_at') || column === 'last_seen_at' || column === 'gone_since' || column === 'missing_since') return 'instant'
  if (column.endsWith('_on') || column.endsWith('_date') || column === 'period_end' || column === 'period_start' || column === 'due_date') return 'date'
  return 'shown'
}

/** "AB123456C" → "•••••••6C". */
export function maskValue(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const s = String(value)
  return s.length <= 2 ? '••' : '•'.repeat(Math.min(8, s.length - 2)) + s.slice(-2)
}
