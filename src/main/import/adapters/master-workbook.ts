/**
 * Adapter: the practice's master client workbook (v2), 14 data sheets keyed
 * by CLIENT_ID plus Data_Dictionary and Lists.
 *
 * Reads every data sheet, normalises and checks values, and emits the
 * canonical bundle. It never writes. Calculated columns are identified from
 * the workbook's own Data_Dictionary and skipped: the app works them out.
 * Any column that is neither mapped nor calculated is reported, so a future
 * workbook version cannot silently lose data.
 *
 * Passwords never leave the Credentials sheet except as WorkbookLoginRow[]
 * for the references domain's vault loader; the report only counts them.
 */
import type ExcelJS from 'exceljs'
import { isCurrentClient } from '@shared/domain/client-status'
import type { VatStagger } from '@shared/domain/clients'
import { addDays, addMonths, daysBetween, daysInMonth, endOfMonth, civilDate, formatCivilDate, isLastDayOfMonth, startOfMonth, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KIND_INFO, taxYearEnd, taxYearEndingIn, taxYearOf, vatAnnualReturnDue, vatReturnDue, type DeadlineKind } from '@shared/domain/deadlines'
import { parseVatStagger, type VatStaggerReading } from '@shared/domain/vat-stagger'
import { compactReference } from '@shared/domain/references'
import { nameKey } from '../../records/clients'
import type { AdapterContext, CanonicalBundle, CanonicalChoice, CanonicalClient, CanonicalContact, CanonicalIssue, CanonicalPayrollScheme, CanonicalPeriod, ImportAdapter, SourceFile, SourceRef } from '../core/canonical'
import { accountsOfficeRef, authCode, companyNumber, email, int, isoDate, letterCode, nino, payeRef, personalCode, phoneUk, taxYear, text, utr, vatNumber, yearEnd, yesNo, type CellValue, type Checked } from '../core/normalise'
import { rulesWontMake } from '../core/project'
import { readSheet, readWorkbook, WorkbookChangedError, type SheetData, type SheetRecord } from '../core/xlsx'
import * as V from './master-workbook.vocab'

/** Columns read or deliberately ignored per sheet (calculated ones come from Data_Dictionary). */
export const HANDLED: Record<string, string[]> = {
  Clients: ['CLIENT_ID', 'REF_CODE', 'CLIENT_NAME', 'CLIENT_TYPE', 'CRN', 'INCORPORATION_DATE', 'YEAR_END', 'COMPANY_STATUS', 'CLIENT_STATUS', ...V.SERVICE_COLUMNS.map(([c]) => c), 'ALSO_KNOWN_AS', 'POSSIBLE_DUPLICATE_OF', 'SOURCE_SYSTEMS', 'HISTORIC_MODULES', 'NOTES', 'LAST_UPDATED'],
  Contacts: ['CONTACT_ID', 'CLIENT_ID', 'CONTACT_TYPE', 'TITLE', 'CONTACT_NAME', 'ROLE', 'PHONE', 'EMAIL', 'IS_PRIMARY', 'SOURCE', 'NOTES'],
  Confirmation_Statement: ['CS_ID', 'CLIENT_ID', 'LAST_STATEMENT_DATE', 'NEXT_STATEMENT_DUE', 'LAST_FILED_DATE', 'FILING_STATUS', 'PERSONAL_CODE', 'DIRECTOR_NAME', 'SOURCE', 'NOTES'],
  Accounts: ['AC_ID', 'CLIENT_ID', 'YEAR_END', 'LAST_ACCOUNTS_MADE_UP_TO', 'NEXT_ACCOUNTS_DUE', 'FILED_DATE', 'STATUS', 'SOURCE', 'NOTES'],
  Corporation_Tax: ['CT_ID', 'CLIENT_ID', 'CT_UTR', 'PERIOD_END', 'FILED_DATE', 'STATUS', 'SOURCE', 'NOTES'],
  VAT: ['VAT_ID', 'CLIENT_ID', 'VAT_REG_NO', 'SCHEME', 'STAGGER', 'MTD_SIGNED_UP', 'PERIOD_END', 'DUE_DATE', 'SUBMITTED_DATE', 'SOURCE', 'NOTES'],
  Payroll_PAYE: ['PAY_ID', 'CLIENT_ID', 'TAX_YEAR', 'PAYE_REFERENCE', 'ACCOUNTS_OFFICE_REF', 'EMPLOYEES', 'CIS_SUBCONTRACTORS', 'PAYROLL_EMAIL', 'PAYROLL_FILE', 'PAY_FREQUENCY', 'RTI_STATUS', 'SOURCE', 'NOTES'],
  Pension_AE: ['PEN_ID', 'CLIENT_ID', 'LETTER_CODE', 'DUTIES_START_DATE', 'PROVIDER', 'DECLARATION_DATE', 'DECLARATION_STATUS', 'LAST_PAYMENT_MADE', 'SOURCE', 'NOTES'],
  Self_Assessment: ['SA_ID', 'CLIENT_ID', 'UTR', 'NINO', 'SA_CLIENT_TYPE', 'BUSINESS_DESCRIPTION', 'FILING_ROUTE', 'FIRST_YEAR_ON_FILE', 'LAST_YEAR_ON_FILE', 'REGISTER_STATUS', 'RELATED_CLIENT', 'RELATION_BASIS', 'ALSO_KNOWN_AS', 'SOURCE', 'NOTES'],
  SA_Returns: ['RETURN_ID', 'CLIENT_ID', 'TAX_YEAR', 'FILING_DEADLINE', 'ACCOUNTS_PREPARED', 'SUBMISSION_STATUS', 'SUBMITTED_DATE', 'FILING_ROUTE', 'SOURCE_STATUS_TEXT', 'REMARK', 'SOURCE_FILE', 'CONFLICT_NOTE'],
  Credentials: ['CRED_ID', 'CLIENT_ID', 'SYSTEM', 'USER_ID', 'PASSWORD', 'AUTH_CODE', 'LAST_VERIFIED', 'SOURCE', 'NOTES'],
  Deadline_Calendar: ['DEADLINE_ID', 'CLIENT_ID', 'OBLIGATION', 'PERIOD', 'DUE_DATE', 'ASSIGNED_TO', 'COMPLETED_DATE', 'SOURCE', 'NOTES'],
  Data_Issues: ['ISSUE_ID', 'SEVERITY', 'TABLE_NAME', 'CLIENT_ID', 'CLIENT_NAME', 'FIELD', 'ISSUE_DESCRIPTION', 'SOURCE_FILE', 'SUGGESTED_ACTION', 'STATUS', 'RESOLVED_DATE', 'RESOLVED_BY'],
  Email_Directory: ['EMAIL_ID', 'EMAIL_ADDRESS', 'NAME_ON_RECORD', 'MATCH_STATUS', 'CLIENT_ID', 'MATCHED_TO', 'ALREADY_IN_MASTER', 'ACTION', 'SOURCE', 'NOTES']
}

/** The sheets a master workbook must have to be recognised. */
export const REQUIRED_SHEETS = ['Clients', 'Contacts', 'Deadline_Calendar', 'Self_Assessment']

/** What an extraction of the master workbook is asked for: the adapter's context, and the sheets left out on purpose (07 §5, OD-22). */
export interface ExtractOptions extends AdapterContext {
  /**
   * Optional sheets to leave unread: none of their rows, findings or held
   * rows exist, as if the workbook had no such sheet, and nothing is said
   * about what they hold. Never one of REQUIRED_SHEETS.
   */
  skipSheets?: readonly string[]
  /**
   * The vault loader's read (workbookLogins): a Credentials row whose
   * CLIENT_ID joins no client is carried in `logins` too, password and all,
   * with the CLIENT_ID as written, so the pipeline can match it by its
   * CRED_ID once a partner has attached its held login to a client (07 §8
   * (2)). An import never sets it: its rows, findings, held rows and counts
   * are the same either way.
   */
  withOrphanLogins?: boolean
}

/** The register each sheet's findings concern, in the issue register's words. */
const SHEET_ENTITY: Record<string, string> = {
  Clients: 'client',
  Contacts: 'client_contact',
  Confirmation_Statement: 'deadline',
  Accounts: 'deadline',
  Corporation_Tax: 'deadline',
  VAT: 'deadline',
  Payroll_PAYE: 'payroll_scheme',
  Pension_AE: 'pension_scheme',
  Self_Assessment: 'sa_registration',
  SA_Returns: 'deadline',
  Credentials: 'reference',
  Deadline_Calendar: 'deadline',
  Data_Issues: 'import',
  Email_Directory: 'client_contact'
}

/**
 * The last workbook parsed, under the SHA-256 of the very bytes it was parsed
 * from (readWorkbook refuses bytes that don't give the file's hash), so a file
 * saved between its description and its read is never found under the old
 * hash. Forgotten when a file is chosen, when a preview or commit finds the
 * file changed, and by tests; otherwise it is replaced by the next file read.
 */
let cache: { sha: string; wb: ExcelJS.Workbook } | null = null
async function load(file: SourceFile): Promise<ExcelJS.Workbook> {
  if (cache?.sha === file.sha256) return cache.wb
  cache = null
  const wb = await readWorkbook(file)
  cache = { sha: file.sha256, wb }
  return wb
}

/** Forgets the cached workbook (when a file is chosen, when it is found changed, and in tests). */
export function forgetWorkbook(): void {
  cache = null
}

const lc = (v: CellValue): string => text(v)?.toLowerCase() ?? ''
const splitList = (v: CellValue): string[] =>
  (text(v) ?? '')
    .split(';')
    .map((t) => t.trim())
    .filter(Boolean)
const cleanNote = (v: CellValue): string | null => {
  const t = text(v)
  return t && !V.BOILERPLATE_NOTES.has(t.toLowerCase()) ? t : null
}
const joinNotes = (...parts: Array<string | null | undefined>): string | null => parts.filter((p): p is string => !!p).join(' · ') || null

/** A VAT period end worked back from a due date (1 month and 7 days after a month end): a month late when the due date is after the 7th (DC-14). */
const vatPeriodEndFromDue = (due: CivilDate): CivilDate => endOfMonth(addMonths(addDays(due, -7), -1))

/** The months (1 to 12) a quarterly stagger's periods end in. */
const STAGGER_MONTHS: Record<'1' | '2' | '3', readonly number[]> = { '1': [3, 6, 9, 12], '2': [1, 4, 7, 10], '3': [2, 5, 8, 11] }

/**
 * A VAT period end worked back from a due date and snapped to the client's
 * stagger (07 §24 item 9, C6.9; DC-14): of the month ends a month either side
 * of the rough one, the one in the stagger's months whose usual due date
 * (1 month and 7 days; 2 months for annual accounting) is nearest the given
 * one, within a month. A due date after the 7th, a Direct Debit date or a
 * typo, so lands on the period it is for (stagger 1, due 10 Nov: 30 Sep, not
 * 31 Oct). An annual return follows the year end's month. Null, and nothing
 * guessed, when no period end of the stagger fits, or annual has no year end.
 */
function vatPeriodEndOnStagger(due: CivilDate, stagger: VatStagger, yearEnd: CivilDate | null): CivilDate | null {
  if (stagger === 'annual' && !yearEnd) return null
  const months = stagger === 'monthly' ? null : stagger === 'annual' ? [Number(yearEnd!.slice(5, 7))] : STAGGER_MONTHS[stagger]
  const usualDue = stagger === 'annual' ? vatAnnualReturnDue : vatReturnDue
  const rough = startOfMonth(vatPeriodEndFromDue(due))
  let best: CivilDate | null = null
  let bestGap = 32
  for (const shift of [-1, 0, 1]) {
    const end = endOfMonth(addMonths(rough, shift))
    if (months && !months.includes(Number(end.slice(5, 7)))) continue
    const gap = Math.abs(daysBetween(usualDue(end), due))
    if (gap < bestGap) {
      best = end
      bestGap = gap
    }
  }
  return best
}

/**
 * An accounts period end worked back from a due date (9 months after it),
 * keeping the month end (due 30 Sep: 31 Dec, not 30 Dec) and snapped to the
 * client's year end when one falls within a month of it (07 §24 item 9, C6.9;
 * DC-14). A year end on the last day of its month stays on the last day (28
 * Feb gives 29 Feb in a leap year).
 */
function accountsPeriodEndFromDue(due: CivilDate, yearEnd: CivilDate | null): CivilDate {
  const rough = addMonths(due, -9, { monthEnd: 'keep' })
  if (!yearEnd) return rough
  const month = Number(yearEnd.slice(5, 7))
  const day = Number(yearEnd.slice(8, 10))
  const year = Number(rough.slice(0, 4))
  let best = rough
  let bestGap = 32
  for (const y of [year - 1, year, year + 1]) {
    const end = isLastDayOfMonth(yearEnd) ? civilDate(y, month, daysInMonth(y, month)) : civilDate(y, month, Math.min(day, daysInMonth(y, month)))
    const gap = Math.abs(daysBetween(end, rough))
    if (gap < bestGap) {
      best = end
      bestGap = gap
    }
  }
  return best
}

/**
 * The period a calendar row is for, worked back from its due date when the
 * PERIOD cell is blank. A VAT return's needs the client's stagger, and an
 * accounts period's takes the year end (C6.9): both are given here.
 */
function periodEndFromDue(kind: DeadlineKind, due: CivilDate, client: Pick<CanonicalClient, 'vatStagger' | 'yearEnd'>): CivilDate | null {
  const year = Number(due.slice(0, 4))
  switch (kind) {
    case 'confirmation_statement':
      return addDays(due, -14)
    case 'vat_return':
      return staggerOf(client) ? vatPeriodEndOnStagger(due, staggerOf(client)!, client.yearEnd) : null
    case 'p11d':
    case 'payroll_year_end':
      return civilDate(year, 4, 5) // due in the July or April after the tax year
    case 'self_assessment':
    case 'partnership_return':
    case 'trust_return':
      return civilDate(year - 1, 4, 5) // due the 31 January after the tax year
    case 'accounts':
      return accountsPeriodEndFromDue(due, client.yearEnd)
    case 'ct600':
      return addMonths(due, -12)
    case 'ct_payment':
      return addMonths(addDays(due, -1), -9) // 9 months and a day after the period end
    case 'pension_redeclaration':
      return addMonths(addDays(due, 1), -5) // the last day of the five months starting with the re-enrolment date
    default:
      return null
  }
}

/** A stagger in a finding's words. */
const STAGGER_WORDS: Record<VatStagger, string> = {
  '1': 'stagger 1 (Mar, Jun, Sep, Dec)',
  '2': 'stagger 2 (Apr, Jul, Oct, Jan)',
  '3': 'stagger 3 (May, Aug, Nov, Feb)',
  monthly: 'monthly',
  annual: 'annual'
}
/** A client's settled stagger (the canonical record holds it as text). */
const staggerOf = (c: Pick<CanonicalClient, 'vatStagger'>): VatStagger | null => (c.vatStagger && c.vatStagger in STAGGER_WORDS ? (c.vatStagger as VatStagger) : null)
const eitherOf = (list: readonly VatStagger[]): string => {
  const words = list.map((s) => STAGGER_WORDS[s])
  return words.length < 3 ? words.join(' or ') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`
}
const allOf = (words: readonly string[]): string => (words.length < 3 ? words.join(' and ') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)
/** Why a VAT due date with no period end can't be placed: no stagger, or none of the stagger's period ends fits it (C6.9). */
const vatDueUnplaced = (c: Pick<CanonicalClient, 'vatStagger' | 'yearEnd'>): string => {
  const stagger = staggerOf(c)
  return !stagger ? 'and no VAT stagger to work it out from' : stagger === 'annual' && !c.yearEnd ? 'and no year end for its annual VAT period' : `and no ${STAGGER_WORDS[stagger]} period end fits it`
}

/** A VAT_REG_NO cell that is a VAT number, its check digits right or not, rather than a word in its place ("Not registered", "Applied"). */
const looksLikeVatNumber = (c: NonNullable<Checked>): boolean => c.verdict === 'valid' || /^(GB|XI)?\d{9}(\d{3})?$/.test(compactReference(c.value))

/** The stagger whose quarters end in this calendar month (1 to 12). */
const staggerOfMonth = (month: number): VatStagger => (['1', '2', '3'] as const)[month % 3]!

/** What a client's own VAT period ends say: the one stagger they give, or the staggers they leave open. */
type StaggerEvidence = { settles: VatStagger } | { narrows: readonly VatStagger[] }

/**
 * The stagger a client's VAT period ends show (07 §24 item 2, C6.2; DC-4),
 * read from the latest period back, as HMRC's periods are (§27.3), so an
 * older stagger the client has since left doesn't cloud it:
 *   - the latest two one month apart: monthly;
 *   - the latest with those before it that end in a month of the same
 *     quarter cycle (month mod 3), two or more of them: that stagger, unless
 *     they all fall in one month of the year; then, each 12 months after the
 *     one before, annual, and further apart (a year missing), the stagger or
 *     annual;
 *   - the latest alone (a single period end, or the one before it in another
 *     cycle): its stagger, monthly or annual, left for the text to choose.
 * Null when there are none.
 */
function staggerFromPeriodEnds(ends: Iterable<CivilDate>): StaggerEvidence | null {
  const months = [...new Set([...ends].map((e) => Number(e.slice(0, 4)) * 12 + Number(e.slice(5, 7)) - 1))].sort((a, b) => a - b)
  const latest = months[months.length - 1]
  if (latest === undefined) return null
  const before = months[months.length - 2]
  if (before !== undefined && latest - before === 1) return { settles: 'monthly' }
  const own = staggerOfMonth((latest % 12) + 1)
  const run = [latest]
  for (let i = months.length - 2; i >= 0 && (latest - months[i]!) % 3 === 0; i -= 1) run.push(months[i]!)
  if (run.length === 1) return { narrows: [own, 'monthly', 'annual'] }
  if (run.some((m) => (latest - m) % 12 !== 0)) return { settles: own }
  return run.every((m, i) => i === 0 || run[i - 1]! - m === 12) ? { settles: 'annual' } : { narrows: [own, 'annual'] }
}

/** A VAT row's STAGGER cell, read. */
interface StaggerText {
  text: string
  source: SourceRef
  reading: VatStaggerReading | null
}
const staggerRank = (t: StaggerText): number => (t.reading?.kind === 'stagger' ? 2 : t.reading?.kind === 'ambiguous' ? 1 : 0)

export const masterWorkbook: ImportAdapter = {
  id: 'master-workbook-v2',
  label: 'Master client workbook (v2)',
  version: '2.1.0',
  extensions: ['.xlsx'],

  async detect(file) {
    if (!file.name.toLowerCase().endsWith('.xlsx')) return 0
    try {
      const wb = await load(file)
      const names = wb.worksheets.map((w) => w.name)
      if (!REQUIRED_SHEETS.every((s) => names.includes(s))) return 0
      return readSheet(wb, 'Clients', 'CLIENT_ID') ? 1 : 0
    } catch (err) {
      // A file saved since it was described is the conflict it is, not an unrecognised file.
      if (err instanceof WorkbookChangedError) throw err
      return 0
    }
  },

  async sheets(file) {
    try {
      return (await load(file)).worksheets.map((w) => w.name)
    } catch (err) {
      if (err instanceof WorkbookChangedError) throw err
      return []
    }
  },

  async extract(file: SourceFile, ctx: ExtractOptions): Promise<CanonicalBundle> {
    const skipped = new Set(ctx.skipSheets ?? [])
    const needed = REQUIRED_SHEETS.find((s) => skipped.has(s))
    if (needed) throw new Error(`The ${needed} sheet can’t be left out: the import needs it`)
    const wb = await load(file)
    const bundle: CanonicalBundle = {
      adapter: { id: this.id, label: this.label, version: this.version },
      sourceSystem: V.SOURCE_SYSTEM,
      file: { name: file.name, sha256: file.sha256, size: file.size },
      clients: [],
      contacts: [],
      periods: [],
      payrollSchemes: [],
      pensionSchemes: [],
      saRegistrations: [],
      links: [],
      logins: [],
      heldEmails: [],
      heldLogins: [],
      issues: [],
      findings: [],
      excluded: [],
      unmappedColumns: [],
      warnings: []
    }

    // ── Helpers bound to this extraction ────────────────────────────────────
    /** Reads an agent field: the practice's own name or trading name (Settings → Firm details) says "own agent" (C6.10a, P7.10g). */
    const ownAgent = V.filingRouteFor(ctx.firmName, ctx.firmTradingName)
    const findings = new Map<string, CanonicalIssue>()
    /** `choice`: the two values a choose-a-value finding offers (07 §9 row 5). */
    const finding = (kind: string, severity: CanonicalIssue['severity'], source: SourceRef, clientKey: string | null, title: string, detail: string | null = null, field: string | null = null, entity = SHEET_ENTITY[source.sheet] ?? 'import', choice?: CanonicalChoice): void => {
      const key = `${kind}:${source.sheet}:${source.id}${field ? `:${field}` : ''}`
      if (findings.has(key)) return
      findings.set(key, { key, source, clientKey, severity, kind, entity, field, title, detail, status: 'open', resolvedAt: null, waivedReason: null, ...(choice ? { choice } : {}) })
    }
    const ref = (s: SheetData, r: SheetRecord, idCol: string): SourceRef => ({ sheet: s.name, row: r.row, id: text(r.values[idCol]) ?? `row-${r.row}` })
    const date = (raw: CellValue, source: SourceRef, clientKey: string | null, field: string): CivilDate | null => {
      const d = isoDate(raw)
      if (d.problem) finding('invalid_date', 'warning', source, clientKey, `${field}: ${d.problem}`, 'Correct the date in the workbook and import again.', field)
      return d.value
    }
    /** A year end, which may be written without a year ("31 March", "31/03"; DC-13). */
    const yearEndOf = (raw: CellValue, source: SourceRef, clientKey: string | null, field: string): CivilDate | null => {
      const d = yearEnd(raw, ctx.today)
      if (d.problem) finding('invalid_date', 'warning', source, clientKey, `${field}: ${d.problem}`, 'Correct the year end in the workbook and import again.', field)
      return d.value
    }
    /** A failing reference is kept as entered and flagged by the projection; here only the note is counted. */
    const checkedRef = (c: Checked, source: SourceRef, clientKey: string | null, field: string, what: string): string | null => {
      if (c && c.verdict === 'invalid') finding('invalid_identifier', 'error', source, clientKey, `${what} doesn’t pass its check`, c.note, field)
      return c?.value ?? null
    }

    const calculated = new Set<string>()
    readSheet(wb, 'Data_Dictionary', 'TABLE_NAME')?.records.forEach((r) => {
      if (lc(r.values.REQUIRED) === 'calculated') calculated.add(`${text(r.values.TABLE_NAME)}.${text(r.values.FIELD)}`)
    })
    const sheet = (name: string, keyCol: string): SheetData | null => {
      // Left out on purpose (07 §5): not read, so it gives no rows, no findings and no held rows.
      if (skipped.has(name)) return null
      const s = readSheet(wb, name, keyCol)
      if (!s) {
        bundle.warnings.push(`Sheet “${name}” not found, so it was skipped`)
        return null
      }
      for (const h of s.headers) {
        if (!(HANDLED[name] ?? []).includes(h) && !calculated.has(`${name}.${h}`)) bundle.unmappedColumns.push({ sheet: name, column: h })
      }
      return s
    }

    // ── Clients (parent) ────────────────────────────────────────────────────
    const clientsSheet = sheet('Clients', 'CLIENT_ID')
    if (!clientsSheet) throw new Error('Not a master client workbook: the Clients sheet is missing')
    const clients = new Map<string, CanonicalClient>()
    /** What each client's SVC_* cells say, per service: Y (true), N (false), or nothing (blank or not understood). */
    const serviceTicks = new Map<string, Map<string, boolean>>()
    for (const rec of clientsSheet.records) {
      const v = rec.values
      const source = ref(clientsSheet, rec, 'CLIENT_ID')
      const key = text(v.CLIENT_ID)
      if (!key) continue
      if (clients.has(key)) {
        finding('duplicate_id', 'error', source, key, `CLIENT_ID ${key} appears more than once; the first row was kept`, 'Give each client one row.')
        continue
      }
      const crn = companyNumber(v.CRN)
      let type = V.CLIENT_TYPE[lc(v.CLIENT_TYPE)]
      if (!type) {
        type = crn?.value ? 'company' : 'individual'
        finding('unknown_value', 'info', source, key, `Unrecognised client type “${text(v.CLIENT_TYPE) ?? ''}”, imported as ${type === 'company' ? 'a company' : 'an individual'}`, null, 'CLIENT_TYPE')
      }
      const status = V.CLIENT_STATUS[lc(v.CLIENT_STATUS)]
      if (!status) finding('unknown_value', 'warning', source, key, `Unrecognised client status “${text(v.CLIENT_STATUS) ?? ''}”, imported as Review required`, null, 'CLIENT_STATUS')
      const companyStatusRaw = lc(v.COMPANY_STATUS)
      const companyStatus = companyStatusRaw in V.COMPANY_STATUS ? V.COMPANY_STATUS[companyStatusRaw] : companyStatusRaw || null

      const services = new Map<string, boolean>()
      const said = new Map<string, boolean>()
      for (const [col, service] of V.SERVICE_COLUMNS) {
        const raw = text(v[col])
        const tick = yesNo(v[col]) ?? (raw ? V.serviceTick(raw) : undefined)
        if (tick === undefined) {
          if (raw) finding('unknown_value', 'warning', source, key, `Unrecognised ${col} value “${raw}”, so the service wasn’t set from it`, 'Write Y or N in the workbook and import again.', col)
          continue
        }
        said.set(service, tick)
        if (tick) services.set(service, true)
      }
      serviceTicks.set(key, said)
      for (const token of (text(v.HISTORIC_MODULES) ?? '')
        .split(/[;,]/)
        .map((t) => t.trim().toUpperCase())
        .filter(Boolean)) {
        const service = V.HISTORIC_MODULE[token]
        if (!service) finding('unknown_value', 'info', source, key, `Unrecognised historic module “${token}”`, null, 'HISTORIC_MODULES')
        else if (!services.has(service)) services.set(service, false)
      }

      clients.set(key, {
        key,
        source,
        name: text(v.CLIENT_NAME) ?? `(unnamed ${key})`,
        type,
        code: text(v.REF_CODE),
        companyNumber: checkedRef(crn, source, key, 'CRN', 'The company number'),
        incorporated: date(v.INCORPORATION_DATE, source, key, 'INCORPORATION_DATE'),
        yearEnd: yearEndOf(v.YEAR_END, source, key, 'YEAR_END'),
        companyStatus,
        status: status ?? 'review_required',
        utr: null,
        nino: null,
        authCode: null,
        vatNumber: null,
        vatScheme: null,
        vatStagger: null,
        mtdVat: null,
        ctUtr: null,
        payeRef: null,
        accountsOfficeRef: null,
        notes: joinNotes(cleanNote(v.NOTES), text(v.SOURCE_SYSTEMS) ? `Source systems: ${text(v.SOURCE_SYSTEMS)}` : null),
        services: [...services].map(([service, active]) => ({ service, active })),
        otherNames: splitList(v.ALSO_KNOWN_AS)
      })
    }

    const clientOf = (rec: SheetRecord, source: SourceRef): string | null => {
      const key = text(rec.values.CLIENT_ID)
      if (key && clients.has(key)) return key
      finding('orphan_row', 'error', source, null, `Row refers to unknown CLIENT_ID “${key ?? ''}”, so it was not imported`, 'Fix the CLIENT_ID so the row joins to a client.')
      return null
    }
    const setOnClient = <K extends 'utr' | 'nino' | 'authCode' | 'vatNumber' | 'ctUtr' | 'payeRef' | 'accountsOfficeRef'>(clientKey: string, field: K, value: string, source: SourceRef, column: string): void => {
      const c = clients.get(clientKey)!
      const kept = c[field]
      if (kept && kept !== value) finding('conflicting_value', 'warning', source, clientKey, `Two different values for ${column} on one client; the first was kept`, 'Confirm which is right.', column, undefined, { of: 'value', record: 'client', field, kept, other: value })
      else c[field] = value
    }

    // ── Contacts ────────────────────────────────────────────────────────────
    const byClient = new Map<string, CanonicalContact[]>()
    const addContact = (c: CanonicalContact): CanonicalContact => {
      bundle.contacts.push(c)
      byClient.set(c.clientKey, [...(byClient.get(c.clientKey) ?? []), c])
      return c
    }
    let repairedPhones = 0
    const contactsSheet = sheet('Contacts', 'CONTACT_ID')
    for (const rec of contactsSheet?.records ?? []) {
      const v = rec.values
      const source = ref(contactsSheet!, rec, 'CONTACT_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const ph = phoneUk(v.PHONE)
      if (ph.problem) finding('invalid_contact', 'info', source, clientKey, ph.problem, null, 'PHONE')
      if (ph.repaired) repairedPhones += 1
      const em = email(v.EMAIL)
      if (em.problem) finding('invalid_contact', 'info', source, clientKey, em.problem, null, 'EMAIL')
      const name = text(v.CONTACT_NAME)
      if (!name) finding('missing_name', 'info', source, clientKey, 'Contact with no name', 'Add the person’s name.', 'CONTACT_NAME')
      addContact({
        key: source.id,
        source,
        clientKey,
        role: V.CONTACT_TYPE[lc(v.CONTACT_TYPE)] ?? 'other',
        name: name ?? (em.value ? em.value : 'Contact (name not recorded)'),
        position: text(v.ROLE),
        phone: ph.value,
        email: em.value,
        isPrimary: yesNo(v.IS_PRIMARY) === true || lc(v.CONTACT_TYPE) === 'primary',
        personalCode: null,
        notes: joinNotes(text(v.TITLE) ? `Title: ${text(v.TITLE)}` : null, cleanNote(v.NOTES), ph.extra.length ? `Other phone: ${ph.extra.join(', ')}` : null)
      })
    }
    for (const [clientKey, list] of byClient) {
      list
        .filter((c) => c.isPrimary)
        .slice(1)
        .forEach((c) => {
          c.isPrimary = false
          finding('multiple_primary', 'info', c.source, clientKey, 'More than one primary contact; the first was kept as primary')
        })
    }

    const director = (clientKey: string, name: string | null, code: string | null, source: SourceRef): void => {
      const nk = name ? nameKey(name) : ''
      let contact = nk ? (byClient.get(clientKey) ?? []).find((c) => nameKey(c.name) === nk) : undefined
      contact ??= addContact({
        key: `${source.id}:director`,
        source,
        clientKey,
        role: 'director',
        name: name ?? 'Director (name not recorded)',
        position: name ? 'Director (confirmation statement register)' : null,
        phone: null,
        email: null,
        isPrimary: false,
        personalCode: null,
        notes: null
      })
      if (!code) return
      if (contact.personalCode && contact.personalCode !== code)
        finding('conflicting_value', 'warning', source, clientKey, 'Two different personal codes for the same director', 'Confirm the code with the director.', 'PERSONAL_CODE', undefined, { of: 'value', record: 'contact', field: 'personalCode', kept: contact.personalCode, other: code })
      else contact.personalCode = code
      if (!name) finding('code_without_director', 'warning', source, clientKey, 'Personal code recorded with no director name', 'Add the director’s name so the code is held against the right person.', 'DIRECTOR_NAME')
    }

    // ── Compliance periods (the registers) ──────────────────────────────────
    const periods = new Map<string, CanonicalPeriod>()
    const byKind = new Map<string, CanonicalPeriod[]>()
    const addPeriod = (p: CanonicalPeriod): CanonicalPeriod | null => {
      const nk = `${p.clientKey}|${p.kind}|${p.periodEnd}`
      if (periods.has(nk)) {
        finding('duplicate_period', 'warning', p.source, p.clientKey, `Duplicate ${p.kind.replace(/_/g, ' ')} for the period ending ${p.periodEnd}; the first row was kept`)
        return null
      }
      periods.set(nk, p)
      const ok = `${p.clientKey}|${p.kind}`
      byKind.set(ok, [...(byKind.get(ok) ?? []), p])
      return p
    }
    const period = (p: Partial<CanonicalPeriod> & Pick<CanonicalPeriod, 'key' | 'source' | 'clientKey' | 'kind' | 'periodEnd'>): CanonicalPeriod => ({
      periodStart: null,
      taxYear: null,
      sourceDueDate: null,
      ruleInputs: {},
      filedDate: null,
      status: 'open',
      statusText: null,
      assignedTo: null,
      archived: false,
      reference: null,
      notes: null,
      ...p
    })

    const csSheet = sheet('Confirmation_Statement', 'CS_ID')
    for (const rec of csSheet?.records ?? []) {
      const v = rec.values
      const source = ref(csSheet!, rec, 'CS_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const due = date(v.NEXT_STATEMENT_DUE, source, clientKey, 'NEXT_STATEMENT_DUE')
      const last = date(v.LAST_STATEMENT_DATE, source, clientKey, 'LAST_STATEMENT_DATE')
      const filedOn = date(v.LAST_FILED_DATE, source, clientKey, 'LAST_FILED_DATE')
      const statusRaw = lc(v.FILING_STATUS)
      const status = V.FILING_STATUS[statusRaw] ?? 'open'
      const pc = personalCode(v.PERSONAL_CODE)
      const notes: Array<string | null> = [cleanNote(v.NOTES)]
      if (pc.statusText) {
        notes.push(`PERSONAL_CODE column held “${pc.statusText}”`)
        finding('status_in_code_column', 'info', source, clientKey, `PERSONAL_CODE holds “${pc.statusText}”, not a personal code`, 'Keep statuses in notes; enter the 11-character code once the director has verified.', 'PERSONAL_CODE')
      }
      const directorName = text(v.DIRECTOR_NAME)
      if (directorName || pc.code) director(clientKey, directorName, pc.code, source)
      if (!due) continue
      const confirmationDate = addDays(due, -14)
      addPeriod(
        period({
          key: source.id,
          source,
          clientKey,
          kind: 'confirmation_statement',
          periodEnd: confirmationDate,
          sourceDueDate: due,
          ruleInputs: { lastMadeUpTo: last },
          filedDate: status === 'filed' ? filedOn : null,
          status,
          statusText: statusRaw && !V.FILING_STATUS[statusRaw] ? text(v.FILING_STATUS) : null,
          notes: joinNotes(...notes)
        })
      )
    }

    const accSheet = sheet('Accounts', 'AC_ID')
    for (const rec of accSheet?.records ?? []) {
      const v = rec.values
      const source = ref(accSheet!, rec, 'AC_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const client = clients.get(clientKey)!
      // A year end without a year still tells the client's year end, but an accounts period needs its year.
      const ye = isoDate(v.YEAR_END).problem ? null : date(v.YEAR_END, source, clientKey, 'YEAR_END')
      const dayAndMonth = ye ? null : yearEndOf(v.YEAR_END, source, clientKey, 'YEAR_END')
      const due = date(v.NEXT_ACCOUNTS_DUE, source, clientKey, 'NEXT_ACCOUNTS_DUE')
      const last = date(v.LAST_ACCOUNTS_MADE_UP_TO, source, clientKey, 'LAST_ACCOUNTS_MADE_UP_TO')
      const filed = date(v.FILED_DATE, source, clientKey, 'FILED_DATE')
      const statusRaw = lc(v.STATUS)
      const notes = cleanNote(v.NOTES)
      if (!ye) {
        if (dayAndMonth) {
          if (!client.yearEnd) client.yearEnd = dayAndMonth
          if (due) finding('missing_input', 'warning', source, clientKey, 'Accounts row with a year end but no year, so the period was not imported', 'Add the year to the year end the accounts are for.', 'YEAR_END')
        } else if (due) finding('missing_input', 'warning', source, clientKey, 'Accounts row with a due date but no year end, so it was not imported', 'Add the year end the accounts are for.', 'YEAR_END')
        continue
      }
      if (!client.yearEnd || ye > client.yearEnd) client.yearEnd = ye
      addPeriod(
        period({
          key: source.id,
          source,
          clientKey,
          kind: 'accounts',
          periodEnd: ye,
          sourceDueDate: due,
          ruleInputs: { incorporated: client.incorporated, lastMadeUpTo: last },
          filedDate: filed,
          status: filed ? 'filed' : (V.FILING_STATUS[statusRaw] ?? 'open'),
          statusText: statusRaw && !V.FILING_STATUS[statusRaw] ? text(v.STATUS) : statusRaw === 'dormant accounts' ? 'Dormant accounts' : null,
          notes
        })
      )
    }

    const ctSheet = sheet('Corporation_Tax', 'CT_ID')
    for (const rec of ctSheet?.records ?? []) {
      const v = rec.values
      const source = ref(ctSheet!, rec, 'CT_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const u = checkedRef(utr(v.CT_UTR), source, clientKey, 'CT_UTR', 'The Corporation Tax UTR')
      if (u) setOnClient(clientKey, 'ctUtr', u, source, 'CT_UTR')
      const pe = date(v.PERIOD_END, source, clientKey, 'PERIOD_END')
      if (!pe) continue
      const filed = date(v.FILED_DATE, source, clientKey, 'FILED_DATE')
      const statusRaw = lc(v.STATUS)
      addPeriod(
        period({
          key: source.id,
          source,
          clientKey,
          kind: 'ct600',
          periodEnd: pe,
          periodStart: addDays(addMonths(pe, -12), 1),
          filedDate: filed,
          status: filed ? 'filed' : (V.FILING_STATUS[statusRaw] ?? 'open'),
          statusText: statusRaw && !V.FILING_STATUS[statusRaw] ? text(v.STATUS) : null,
          notes: cleanNote(v.NOTES)
        })
      )
    }

    // The STAGGER cells and the period ends the workbook states (not those worked back from a due date), per client, for the stagger (C6.2).
    const staggerTexts = new Map<string, StaggerText[]>()
    const vatEnds = new Map<string, Set<CivilDate>>()
    const statedVatEnd = (clientKey: string, end: CivilDate): void => {
      vatEnds.set(clientKey, (vatEnds.get(clientKey) ?? new Set()).add(end))
    }
    // The VAT service's evidence (C6.3): a VAT number, and the latest period end, on the VAT sheet.
    const vatNumberOnSheet = new Set<string>()
    const latestVatSheetEnd = new Map<string, CivilDate>()
    const addVatRow = (source: SourceRef, clientKey: string, pe: CivilDate, due: CivilDate | null, submitted: CivilDate | null, notes: string | null): void => {
      const latest = latestVatSheetEnd.get(clientKey)
      if (!latest || pe > latest) latestVatSheetEnd.set(clientKey, pe)
      addPeriod(period({ key: source.id, source, clientKey, kind: 'vat_return', periodEnd: pe, sourceDueDate: due, filedDate: submitted, status: submitted ? 'filed' : 'open', notes }))
    }
    /** VAT rows with a due date and no period end, worked back once the stagger is settled (C6.9). */
    const fromDue: Array<{ source: SourceRef; clientKey: string; due: CivilDate; submitted: CivilDate | null; note: string | null }> = []
    const vatSheet = sheet('VAT', 'VAT_ID')
    for (const rec of vatSheet?.records ?? []) {
      const v = rec.values
      const source = ref(vatSheet!, rec, 'VAT_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const client = clients.get(clientKey)!
      const vnChecked = vatNumber(v.VAT_REG_NO)
      const vn = checkedRef(vnChecked, source, clientKey, 'VAT_REG_NO', 'The VAT number')
      if (vn) setOnClient(clientKey, 'vatNumber', vn, source, 'VAT_REG_NO')
      if (vnChecked && looksLikeVatNumber(vnChecked)) vatNumberOnSheet.add(clientKey)
      const mtd = yesNo(v.MTD_SIGNED_UP)
      if (mtd !== null) client.mtdVat = (client.mtdVat ?? false) || mtd
      client.vatScheme ??= text(v.SCHEME)
      const staggerText = text(v.STAGGER)
      if (staggerText) staggerTexts.set(clientKey, [...(staggerTexts.get(clientKey) ?? []), { text: staggerText, source, reading: parseVatStagger(staggerText) }])
      const pe = date(v.PERIOD_END, source, clientKey, 'PERIOD_END')
      if (pe) statedVatEnd(clientKey, pe)
      const due = date(v.DUE_DATE, source, clientKey, 'DUE_DATE')
      const submitted = date(v.SUBMITTED_DATE, source, clientKey, 'SUBMITTED_DATE')
      const note = cleanNote(v.NOTES)
      if (pe) addVatRow(source, clientKey, pe, due, submitted, note)
      else if (due) fromDue.push({ source, clientKey, due, submitted, note })
    }

    // The calendar's VAT periods are evidence of the stagger too (C6.2); read before the stagger is settled.
    const dlSheet = sheet('Deadline_Calendar', 'DEADLINE_ID')
    for (const rec of dlSheet?.records ?? []) {
      const clientKey = text(rec.values.CLIENT_ID)
      if (!clientKey || !clients.has(clientKey) || V.OBLIGATION[lc(rec.values.OBLIGATION)] !== 'vat_return') continue
      const per = date(rec.values.PERIOD, ref(dlSheet!, rec, 'DEADLINE_ID'), clientKey, 'PERIOD')
      if (per) statedVatEnd(clientKey, per)
    }

    // ── VAT stagger: the client's own period ends, then the STAGGER text (07 §24 item 2, C6.2) ──
    // HMRC's obligations rank above both once the client is connected; that is
    // compliance's to apply (§27.3), not the import's. The stagger is emitted
    // settled, or null with the text kept in the notes. A text the parser can't
    // read, or that its period ends don't settle, raises vat_stagger_unreadable;
    // one the period ends contradict raises vat_stagger_conflict. Both concern
    // the client's record, and are raised only for a current client.
    for (const c of clients.values()) {
      // The first cell that names a stagger, else the first that narrows it down, else the first: a "TBC" on the first row no longer wins.
      const said = (staggerTexts.get(c.key) ?? []).reduce<StaggerText | null>((best, t) => (!best || staggerRank(t) > staggerRank(best) ? t : best), null)
      const ends = [...(vatEnds.get(c.key) ?? [])].sort()
      const evidence = staggerFromPeriodEnds(ends)
      const reading = said?.reading
      // The staggers the text names; then those of them the period ends leave open.
      const named: readonly VatStagger[] | null = reading?.kind === 'stagger' ? [reading.stagger] : reading?.kind === 'ambiguous' ? reading.candidates : null
      let left: readonly VatStagger[] = named ?? []
      let stagger: VatStagger | null = null
      if (evidence && 'settles' in evidence) stagger = evidence.settles
      else {
        if (evidence) left = left.filter((s) => evidence.narrows.includes(s))
        if (left.length === 1) stagger = left[0]!
      }
      c.vatStagger = stagger
      if (!said) continue
      if (!stagger) c.notes = joinNotes(c.notes, `VAT periods in the workbook: ${said.text}`)
      if (!isCurrentClient(c)) continue
      const quoted = `The VAT periods “${said.text}”`
      const one = ends.length === 1
      const shown = `the ${ends.length > 4 ? 'latest ' : ''}VAT period end${one ? '' : 's'} (${ends.slice(-4).map((e) => formatCivilDate(e)).join(', ')})`
      const detail = stagger ? 'Check the VAT stagger on the client record.' : 'Set the VAT stagger on the client record.'
      if (named && (stagger ? !named.includes(stagger) : !left.length)) {
        const title = stagger ? `${quoted} read as ${eitherOf(named)}, but ${shown} show ${STAGGER_WORDS[stagger]}; the period ends were used` : `${quoted} read as ${eitherOf(named)}, but ${shown} ${one ? 'doesn’t' : 'don’t'} fit it, so no stagger was set`
        finding('vat_stagger_conflict', 'warning', said.source, c.key, title, detail, 'STAGGER', 'client')
      } else if (named && !stagger) {
        const title = `${quoted} could mean ${eitherOf(left)}, and ${ends.length ? `${shown} ${one ? 'doesn’t' : 'don’t'} settle it` : 'no VAT period end settles it'}, so no stagger was set`
        finding('vat_stagger_unreadable', 'warning', said.source, c.key, title, detail, 'STAGGER', 'client')
      } else if (!named) {
        const title = stagger ? `${quoted} can’t be read as a stagger; ${shown} show ${STAGGER_WORDS[stagger]}, which was used` : `${quoted} can’t be read as a stagger, so no stagger was set`
        finding('vat_stagger_unreadable', 'warning', said.source, c.key, title, detail, 'STAGGER', 'client')
      }
    }

    // ── VAT rows with a due date and no period end: worked back to the stagger (07 §24 item 9, C6.9; DC-14) ──
    // With no stagger, or a stagger none of whose period ends fits the due date, nothing is guessed: the row is raised, not imported.
    for (const r of fromDue) {
      const client = clients.get(r.clientKey)!
      const stagger = staggerOf(client)
      const pe = stagger ? vatPeriodEndOnStagger(r.due, stagger, client.yearEnd) : null
      if (!pe) {
        finding('missing_input', 'warning', r.source, r.clientKey, `VAT row with a due date (${formatCivilDate(r.due)}) but no period end, ${vatDueUnplaced(client)}, so it was not imported`, 'Add the period end the return is for, or set the VAT stagger on the client record.', 'PERIOD_END')
        continue
      }
      addVatRow(r.source, r.clientKey, pe, r.due, r.submitted, joinNotes(r.note, `Period end worked back from the due date ${r.due} (${STAGGER_WORDS[stagger!]})`))
    }

    // ── Payroll ─────────────────────────────────────────────────────────────
    const schemes = new Map<string, CanonicalPayrollScheme>()
    const payrollContact = (clientKey: string, address: string, source: SourceRef): CanonicalContact =>
      (byClient.get(clientKey) ?? []).find((c) => c.email === address) ??
      addContact({ key: `${source.id}:payroll-contact`, source, clientKey, role: 'payroll', name: 'Payroll contact', position: 'Payroll email', phone: null, email: address, isPrimary: false, personalCode: null, notes: null })
    const paySheet = sheet('Payroll_PAYE', 'PAY_ID')
    for (const rec of paySheet?.records ?? []) {
      const v = rec.values
      const source = ref(paySheet!, rec, 'PAY_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const pr = payeRef(v.PAYE_REFERENCE)
      if (pr.placeholder) {
        const c = clients.get(clientKey)!
        c.notes = joinNotes(c.notes, `PAYE registration: ${pr.placeholder}`)
        continue
      }
      if (!pr.ref) continue
      const payeValue = checkedRef(pr.ref, source, clientKey, 'PAYE_REFERENCE', 'The PAYE reference') as string
      const ao = accountsOfficeRef(v.ACCOUNTS_OFFICE_REF)
      const aoValue = checkedRef(ao, source, clientKey, 'ACCOUNTS_OFFICE_REF', 'The Accounts Office reference')
      const sk = `${clientKey}|${payeValue.toUpperCase()}`
      let scheme = schemes.get(sk)
      const freqRaw = text(v.PAY_FREQUENCY)
      if (!scheme) {
        scheme = {
          key: `${clientKey}:paye:${payeValue.toUpperCase()}`,
          source,
          clientKey,
          payeRef: payeValue,
          accountsOfficeRef: aoValue,
          frequency: freqRaw ? (V.PAY_FREQUENCY[freqRaw.toLowerCase()] ?? null) : null,
          frequencyText: freqRaw && !V.PAY_FREQUENCY[freqRaw.toLowerCase()] ? freqRaw : null,
          status: 'unknown',
          payrollContactKey: null,
          years: [],
          notes: cleanNote(v.NOTES)
        }
        schemes.set(sk, scheme)
      } else if (aoValue && scheme.accountsOfficeRef && aoValue !== scheme.accountsOfficeRef) {
        finding('conflicting_value', 'warning', source, clientKey, 'Two Accounts Office references for one PAYE scheme', null, 'ACCOUNTS_OFFICE_REF', undefined, { of: 'value', record: 'payroll_scheme', field: 'accountsOfficeRef', kept: scheme.accountsOfficeRef, other: aoValue })
      } else scheme.accountsOfficeRef ??= aoValue
      const ty = taxYear(v.TAX_YEAR)
      const rti = lc(v.RTI_STATUS)
      const mapped = rti ? V.RTI_STATUS[rti] : undefined
      if (rti && !mapped) finding('unknown_value', 'info', source, clientKey, `Unrecognised RTI status “${text(v.RTI_STATUS)}”`, null, 'RTI_STATUS')
      const employees = int(v.EMPLOYEES)
      if (ty.value) {
        if (!scheme.years.some((y) => y.taxYear === ty.value)) scheme.years.push({ key: source.id, taxYear: ty.value, employees, cisSubcontractors: int(v.CIS_SUBCONTRACTORS), rtiStatus: mapped?.year ?? null, payrollFile: text(v.PAYROLL_FILE) })
        if (mapped) scheme.status = mapped.scheme
      } else if (text(v.TAX_YEAR)) {
        scheme.notes = joinNotes(scheme.notes, `Row ${source.id} (${text(v.TAX_YEAR)}): ${[employees !== null ? `${employees} employees` : null, text(v.RTI_STATUS)].filter(Boolean).join(', ')}`)
        if (mapped && scheme.status === 'unknown') scheme.status = mapped.scheme
      } else if (mapped) scheme.status = mapped.scheme
      if (mapped?.scheme === 'running' && employees === 0) finding('scheme_without_employees', 'warning', source, clientKey, 'PAYE scheme is open with no employees', 'Close the scheme or file nil EPS returns to avoid RTI penalties.', 'EMPLOYEES')
      const em = email(v.PAYROLL_EMAIL)
      if (em.problem) finding('invalid_contact', 'info', source, clientKey, em.problem, null, 'PAYROLL_EMAIL')
      if (em.value) scheme.payrollContactKey ??= payrollContact(clientKey, em.value, source).key
      const c = clients.get(clientKey)!
      c.payeRef ??= payeValue
      if (aoValue) c.accountsOfficeRef ??= aoValue
    }
    // A scheme with employees in its latest year is running, whatever its RTI
    // status says (C6.11, DC-16): a blank status would otherwise leave it
    // unknown, which gives no payroll year end or CIS.
    for (const scheme of schemes.values()) {
      const latest = scheme.years.reduce<CanonicalPayrollScheme['years'][number] | null>((a, y) => (!a || y.taxYear > a.taxYear ? y : a), null)
      if (!latest || !latest.employees || latest.employees <= 0 || scheme.status === 'running') continue
      const was = scheme.status
      scheme.status = 'running'
      finding(
        'scheme_running_from_employees',
        'info',
        scheme.source,
        scheme.clientKey,
        `PAYE scheme ${scheme.payeRef} counted as running: ${latest.employees} employees in ${latest.taxYear}`,
        was === 'unknown' ? 'The RTI status was blank or not recognised.' : `The RTI status said ${was.replace(/_/g, ' ')}; check it with the client.`,
        'EMPLOYEES'
      )
    }
    bundle.payrollSchemes = [...schemes.values()]

    // ── Auto-enrolment ──────────────────────────────────────────────────────
    const letterSeen = new Map<string, string>()
    const penSheet = sheet('Pension_AE', 'PEN_ID')
    for (const rec of penSheet?.records ?? []) {
      const v = rec.values
      const source = ref(penSheet!, rec, 'PEN_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const lcode = checkedRef(letterCode(v.LETTER_CODE), source, clientKey, 'LETTER_CODE', 'The letter code')
      if (lcode) {
        const seen = letterSeen.get(lcode)
        if (seen) finding('duplicate_identifier', 'warning', source, clientKey, `Letter code also used on ${seen}`, 'Each employer has its own letter code; confirm which row is right.', 'LETTER_CODE')
        else letterSeen.set(lcode, source.id)
      }
      const duties = date(v.DUTIES_START_DATE, source, clientKey, 'DUTIES_START_DATE')
      const providerRaw = text(v.PROVIDER)
      const provider = providerRaw && !V.PROVIDER_STATUS_WORDS.has(providerRaw.toUpperCase()) ? providerRaw : null
      const declRaw = text(v.DECLARATION_STATUS)
      const declaration = declRaw ? (V.DECLARATION_STATUS[declRaw.toLowerCase()] ?? null) : null
      bundle.pensionSchemes.push({
        key: source.id,
        source,
        clientKey,
        // A letter code used twice can't both be stored (one employer each): the second row keeps it in its notes.
        letterCode: lcode && letterSeen.get(lcode) === source.id ? lcode : null,
        dutiesStart: duties,
        provider,
        declarationDate: date(v.DECLARATION_DATE, source, clientKey, 'DECLARATION_DATE'),
        declarationStatus: declaration,
        lastPaymentDate: date(v.LAST_PAYMENT_MADE, source, clientKey, 'LAST_PAYMENT_MADE'),
        notes: joinNotes(
          cleanNote(v.NOTES),
          providerRaw && !provider ? `Provider column held “${providerRaw}”` : null,
          declRaw && !declaration ? `Declaration status in the workbook: ${declRaw}` : null,
          lcode && letterSeen.get(lcode) !== source.id ? `Letter code ${lcode} (also on ${letterSeen.get(lcode)})` : null
        )
      })
      if (!duties) finding('missing_input', 'warning', source, clientKey, 'No duties start date, so the re-declaration deadline can’t be worked out', 'Add the duties start date from the Pensions Regulator’s letter.', 'DUTIES_START_DATE')
    }

    // ── Self Assessment ─────────────────────────────────────────────────────
    const saSheet = sheet('Self_Assessment', 'SA_ID')
    const saSeen = new Set<string>()
    for (const rec of saSheet?.records ?? []) {
      const v = rec.values
      const source = ref(saSheet!, rec, 'SA_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const u = checkedRef(utr(v.UTR), source, clientKey, 'UTR', 'The UTR')
      if (u) setOnClient(clientKey, 'utr', u, source, 'UTR')
      const n = checkedRef(nino(v.NINO), source, clientKey, 'NINO', 'The National Insurance number')
      if (n) setOnClient(clientKey, 'nino', n, source, 'NINO')
      const basis = text(v.RELATION_BASIS)
      for (const target of splitList(v.RELATED_CLIENT)) {
        if (!clients.has(target)) {
          finding('orphan_link', 'info', source, clientKey, `RELATED_CLIENT “${target}” is not a known client`, null, 'RELATED_CLIENT')
          continue
        }
        if (target === clientKey) continue
        bundle.links.push({ key: `${source.id}:rel:${target}`, source, fromClientKey: clientKey, toClientKey: target, kind: /director/i.test(basis ?? '') ? 'director_of' : /partner/i.test(basis ?? '') ? 'partner_in' : 'connected_to', basis })
      }
      clients.get(clientKey)!.otherNames.push(...splitList(v.ALSO_KNOWN_AS))
      if (saSeen.has(clientKey)) {
        finding('duplicate_id', 'warning', source, clientKey, 'A second Self Assessment row for the same client; the first was kept', null)
        continue
      }
      saSeen.add(clientKey)
      const raw = text(v.SA_CLIENT_TYPE)
      const regRaw = text(v.REGISTER_STATUS)
      const regStatus = regRaw ? (V.SA_REGISTER_STATUS[regRaw.toLowerCase()] ?? null) : null
      bundle.saRegistrations.push({
        key: source.id,
        source,
        clientKey,
        utr: u,
        status: regStatus ?? 'registered',
        businessDescription: text(v.BUSINESS_DESCRIPTION),
        filingRoutes: [...new Set(splitList(v.FILING_ROUTE).map(ownAgent))],
        firstYearOnFile: taxYear(v.FIRST_YEAR_ON_FILE).value,
        lastYearOnFile: taxYear(v.LAST_YEAR_ON_FILE).value,
        notes: joinNotes(cleanNote(v.NOTES), raw ? `Income in the workbook: ${raw}` : null, regRaw && !regStatus ? `Register status in the workbook: ${regRaw}` : null),
        incomeSources: raw ? V.classifyIncome(raw) : []
      })
    }

    /** Each client's latest tax year on the SA_Returns sheet: evidence for the Self Assessment service (C6.10a). */
    const latestSaReturn = new Map<string, string>()
    /** The SA_Returns row of each client's latest tax year: where a derived partnership or trust return points (C6.3b). */
    const latestSaReturnRow = new Map<string, SourceRef>()
    const sarSheet = sheet('SA_Returns', 'RETURN_ID')
    for (const rec of sarSheet?.records ?? []) {
      const v = rec.values
      const source = ref(sarSheet!, rec, 'RETURN_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const ty = taxYear(v.TAX_YEAR)
      const end = ty.value ? taxYearEnd(ty.value) : null
      if (!ty.value || !end) {
        finding('invalid_value', 'warning', source, clientKey, `Unrecognised tax year “${text(v.TAX_YEAR) ?? ''}”`, null, 'TAX_YEAR')
        continue
      }
      if ((latestSaReturn.get(clientKey) ?? '') < ty.value) {
        latestSaReturn.set(clientKey, ty.value)
        latestSaReturnRow.set(clientKey, source)
      }
      const deadline = date(v.FILING_DEADLINE, source, clientKey, 'FILING_DEADLINE')
      const statusRaw = lc(v.SUBMISSION_STATUS)
      const mapped = V.SA_RETURN_STATUS[statusRaw]
      const extras = [text(v.ACCOUNTS_PREPARED) ? `Accounts prepared: ${text(v.ACCOUNTS_PREPARED)}` : null, text(v.SOURCE_STATUS_TEXT), text(v.CONFLICT_NOTE), text(v.FILING_ROUTE) ? `Filing route: ${text(v.FILING_ROUTE)}` : null]
      const submitted = date(v.SUBMITTED_DATE, source, clientKey, 'SUBMITTED_DATE')
      addPeriod(
        period({
          key: source.id,
          source,
          clientKey,
          kind: 'self_assessment',
          periodEnd: end,
          periodStart: civilDate(Number(end.slice(0, 4)) - 1, 4, 6),
          taxYear: ty.value,
          sourceDueDate: deadline,
          filedDate: submitted,
          status: submitted ? 'filed' : mapped === 'unknown' || !mapped ? 'open' : mapped,
          statusText: !mapped || mapped === 'unknown' ? text(v.SUBMISSION_STATUS) : null,
          // A historic register: expired deadlines must not flood the live worklist.
          archived: deadline ? daysBetween(deadline, ctx.today) > 365 : true,
          notes: joinNotes(text(v.REMARK), ...extras)
        })
      )
    }

    // ── Deadline calendar: merge assignees and completion into the registers ─
    const onWorklist = new Set<CanonicalPeriod>()
    let calendarLeftToRules = 0
    /** Clients with an open VAT return on the calendar: the workbook's own judgement that VAT is live (C6.3). */
    const openVatOnCalendar = new Set<string>()
    /** Each client's first calendar row of each kind (`client|kind`): evidence for the P11D, partnership and trust services (C6.3b). */
    const calendarRowOf = new Map<string, SourceRef>()
    for (const rec of dlSheet?.records ?? []) {
      const v = rec.values
      const source = ref(dlSheet!, rec, 'DEADLINE_ID')
      const clientKey = clientOf(rec, source)
      if (!clientKey) continue
      const kind = V.OBLIGATION[lc(v.OBLIGATION)]
      if (!kind) {
        finding('unknown_value', 'warning', source, clientKey, `Unrecognised obligation “${text(v.OBLIGATION) ?? ''}”`, null, 'OBLIGATION')
        continue
      }
      const per = date(v.PERIOD, source, clientKey, 'PERIOD')
      const due = date(v.DUE_DATE, source, clientKey, 'DUE_DATE')
      const completed = date(v.COMPLETED_DATE, source, clientKey, 'COMPLETED_DATE')
      if (kind === 'vat_return' && !completed) openVatOnCalendar.add(clientKey)
      if (!calendarRowOf.has(`${clientKey}|${kind}`)) calendarRowOf.set(`${clientKey}|${kind}`, source)
      const assigned = text(v.ASSIGNED_TO)
      const assignedTo = assigned && assigned.toLowerCase() !== 'unassigned' ? assigned : null
      const note = cleanNote(v.NOTES)
      const candidates = byKind.get(`${clientKey}|${kind}`) ?? []
      const match =
        kind === 'confirmation_statement'
          ? (candidates.find((p) => p.sourceDueDate === due) ?? candidates.find((p) => per !== null && p.periodEnd === per))
          : (candidates.find((p) => per !== null && p.periodEnd === per) ?? candidates.find((p) => due !== null && p.sourceDueDate === due))
      if (match) {
        onWorklist.add(match)
        match.assignedTo ??= assignedTo
        match.sourceDueDate ??= due
        if (completed && !match.filedDate) {
          match.filedDate = completed
          match.status = 'filed'
        }
        if (note && !(match.notes ?? '').includes(note)) match.notes = joinNotes(match.notes, note)
        continue
      }
      const periodEnd = per ?? (due ? periodEndFromDue(kind, due, clients.get(clientKey)!) : null)
      if (!periodEnd && due && kind === 'vat_return') {
        finding('missing_input', 'warning', source, clientKey, `Calendar VAT return due ${formatCivilDate(due)} with no period, ${vatDueUnplaced(clients.get(clientKey)!)}, so it was not imported`, 'Add the period the return is for, or set the VAT stagger on the client record.', 'PERIOD')
        continue
      }
      // The payment and re-declaration deadlines are worked out by the app from the registers. An open one is left
      // to its rules only when they make the same key; otherwise it is imported, saying what to add (07 §24 item 5, C6.5).
      if ((kind === 'ct_payment' || kind === 'pension_redeclaration') && !completed && periodEnd) {
        const missing = rulesWontMake(kind, periodEnd, clients.get(clientKey)!, bundle.pensionSchemes.filter((p) => p.clientKey === clientKey), ctx.today)
        if (!missing) {
          calendarLeftToRules += 1
          continue
        }
        finding('missing_input', 'warning', source, clientKey, `${DEADLINE_KIND_INFO[kind].label} for the period ending ${formatCivilDate(periodEnd)} was imported from the calendar, as the app’s rules can’t work it out yet`, missing, 'OBLIGATION')
      }
      if (!periodEnd) {
        finding('missing_input', 'warning', source, clientKey, 'Calendar row with no period, so it was not imported', 'Add the period the deadline is for.', 'PERIOD')
        continue
      }
      const p = addPeriod(
        period({
          key: source.id,
          source,
          clientKey,
          kind,
          periodEnd,
          taxYear: kind === 'self_assessment' || kind === 'p11d' || kind === 'payroll_year_end' ? `${Number(periodEnd.slice(0, 4)) - 1}-${periodEnd.slice(2, 4)}` : null,
          sourceDueDate: due,
          filedDate: completed,
          status: completed ? 'filed' : 'open',
          assignedTo,
          notes: note
        })
      )
      if (p) onWorklist.add(p)
    }

    // The calendar is the workbook's own judgement of what is live. Register rows it
    // left off (older periods, dissolved and former clients) are history, not overdue work.
    const CALENDAR_DRIVEN = new Set(['confirmation_statement', 'accounts', 'ct600', 'vat_return'])
    for (const p of periods.values()) if (CALENDAR_DRIVEN.has(p.kind) && !onWorklist.has(p)) p.archived = true
    bundle.periods = [...periods.values()]

    // ── Services from the workbook's evidence, not only from ticks (07 §24 item 3, C6.3; DC-3) ──
    // The VAT service runs when the VAT sheet has a VAT number or a period ending
    // in the last 15 months, or the calendar an open VAT return, unless SVC_VAT
    // says N, HISTORIC_MODULES lists VAT (recorded as no longer running), or the
    // client is no longer a client. A VAT number with VAT listed as historic is
    // raised instead (H2b), to check by hand. Each service switched on is an info
    // finding, so the partner sees it in the preview. MTD for Income Tax is never
    // derived: only HMRC knows who has signed up (§25.2).
    const recentFrom = addMonths(ctx.today, -15)
    for (const c of clients.values()) {
      if (!isCurrentClient(c)) continue
      const vat = c.services.find((s) => s.service === 'vat')
      if (vat?.active) continue
      if (vat) {
        if (vatNumberOnSheet.has(c.key)) finding('vat_number_historic', 'warning', c.source, c.key, 'The VAT sheet has a VAT number, but HISTORIC_MODULES lists VAT as no longer running, so the VAT service was left off', 'If the client is still VAT registered, turn the VAT service on for the client.', 'HISTORIC_MODULES')
        continue
      }
      if (serviceTicks.get(c.key)?.get('vat') === false) continue
      const latest = latestVatSheetEnd.get(c.key)
      const evidence = [vatNumberOnSheet.has(c.key) ? 'a VAT number on the VAT sheet' : null, latest && latest >= recentFrom ? `a VAT period ending ${formatCivilDate(latest)}` : null, openVatOnCalendar.has(c.key) ? 'an open VAT return on the calendar' : null].filter((e): e is string => e !== null)
      if (!evidence.length) continue
      c.services.push({ service: 'vat', active: true })
      finding('service_from_evidence', 'info', c.source, c.key, `The VAT service was switched on from ${allOf(evidence)}`, 'SVC_VAT doesn’t say Y. Check the client’s services, and turn VAT off on the client record if the client is no longer VAT registered.', 'SVC_VAT')
    }

    // The Self Assessment service runs when SA_Returns has a return for one of
    // the last two tax years (or the current one), for an individual or a sole
    // trader still acted for, unless SVC_SELF_ASSESSMENT says N or
    // HISTORIC_MODULES lists SA (07 §24 item 10, C6.10a; DC-15). An older
    // return is history, not evidence.
    const saFrom = taxYearEndingIn(Number(taxYearOf(ctx.today).slice(0, 4)) - 1)
    for (const c of clients.values()) {
      if (!isCurrentClient(c) || (c.type !== 'individual' && c.type !== 'sole_trader')) continue
      if (c.services.some((s) => s.service === 'self_assessment')) continue
      if (serviceTicks.get(c.key)?.get('self_assessment') === false) continue
      const latest = latestSaReturn.get(c.key)
      if (!latest || latest < saFrom) continue
      c.services.push({ service: 'self_assessment', active: true })
      finding('service_from_evidence', 'info', c.source, c.key, `The Self Assessment service was switched on from a Self Assessment return for ${latest} on the SA_Returns sheet`, 'SVC_SELF_ASSESSMENT doesn’t say Y. Check the client’s services, and turn Self Assessment off on the client record if the practice no longer files the client’s return.', 'SVC_SELF_ASSESSMENT')
    }

    // ── P11D, partnership and trust returns, and CIS from the workbook's evidence (07 §24 item 3, C6.3b; DC-10) ──
    // The workbook has no SVC_* column for these, so their calendar rows came in
    // once and never recurred. A calendar P11D row gives p11d; a partnership or
    // LLP with a partnership-return or SA row (the calendar's, a return on
    // SA_Returns for one of the last two tax years, or a registration on the
    // Self_Assessment sheet) gives partnership_return, and a trust likewise
    // trust_return; a running PAYE scheme with CIS subcontractors in its latest
    // year gives cis. Never for a client no longer acted for, or one whose
    // service is already recorded (HISTORIC_MODULES lists it as stopped). Each is
    // an info finding on the row that is its evidence, so the partner sees it in
    // the preview.
    const saRegistered = new Map<string, SourceRef>()
    for (const r of bundle.saRegistrations) if (r.status === 'registered' && (!r.lastYearOnFile || r.lastYearOnFile >= saFrom)) saRegistered.set(r.clientKey, r.source)
    const runningCis = new Map<string, { source: SourceRef; payeRef: string; subcontractors: number; taxYear: string }>()
    for (const scheme of bundle.payrollSchemes) {
      if (scheme.status !== 'running' || runningCis.has(scheme.clientKey)) continue
      const latest = scheme.years.reduce<CanonicalPayrollScheme['years'][number] | null>((a, y) => (!a || y.taxYear > a.taxYear ? y : a), null)
      if (latest?.cisSubcontractors && latest.cisSubcontractors > 0) runningCis.set(scheme.clientKey, { source: scheme.source, payeRef: scheme.payeRef, subcontractors: latest.cisSubcontractors, taxYear: latest.taxYear })
    }
    interface ServiceEvidence {
      source: SourceRef
      field: string
      words: string
    }
    const returnEvidence = (c: CanonicalClient, kind: 'partnership_return' | 'trust_return', name: string): ServiceEvidence | null => {
      const own = calendarRowOf.get(`${c.key}|${kind}`)
      if (own) return { source: own, field: 'OBLIGATION', words: `a ${name} on the calendar` }
      const year = latestSaReturn.get(c.key)
      const ret = latestSaReturnRow.get(c.key)
      if (year && ret && year >= saFrom) return { source: ret, field: 'TAX_YEAR', words: `a return for ${year} on the SA_Returns sheet` }
      const sa = calendarRowOf.get(`${c.key}|self_assessment`)
      if (sa) return { source: sa, field: 'OBLIGATION', words: 'a Self Assessment row on the calendar' }
      const reg = saRegistered.get(c.key)
      return reg ? { source: reg, field: 'REGISTER_STATUS', words: 'a registration on the Self_Assessment sheet' } : null
    }
    for (const c of clients.values()) {
      if (!isCurrentClient(c)) continue
      const derived: Array<[service: string, label: string, evidence: ServiceEvidence | null]> = []
      const p11d = calendarRowOf.get(`${c.key}|p11d`)
      derived.push(['p11d', 'P11D', p11d ? { source: p11d, field: 'OBLIGATION', words: 'a P11D row on the calendar' } : null])
      if (c.type === 'partnership' || c.type === 'llp') derived.push(['partnership_return', 'partnership return', returnEvidence(c, 'partnership_return', 'partnership return')])
      if (c.type === 'trust') derived.push(['trust_return', 'trust return', returnEvidence(c, 'trust_return', 'trust return')])
      const cis = runningCis.get(c.key)
      derived.push(['cis', 'CIS', cis ? { source: cis.source, field: 'CIS_SUBCONTRACTORS', words: `PAYE scheme ${cis.payeRef}, running with ${cis.subcontractors} CIS subcontractor${cis.subcontractors === 1 ? '' : 's'} in ${cis.taxYear}` } : null])
      for (const [service, label, evidence] of derived) {
        if (!evidence || c.services.some((s) => s.service === service)) continue
        c.services.push({ service, active: true })
        finding('service_from_evidence', 'info', evidence.source, c.key, `The ${label} service was switched on from ${evidence.words}`, `The workbook has no column for the ${label} service, so its deadlines would not recur. Check the client’s services, and turn ${label} off on the client record if the practice no longer does this work.`, evidence.field, 'client')
      }
    }

    // ── Credentials: auth codes to the client record; logins (with passwords) only to the vault's loader ──
    let passwords = 0
    let loginRows = 0
    const credSheet = sheet('Credentials', 'CRED_ID')
    for (const rec of credSheet?.records ?? []) {
      const v = rec.values
      const source = ref(credSheet!, rec, 'CRED_ID')
      const password = typeof v.PASSWORD === 'number' ? String(v.PASSWORD) : text(v.PASSWORD)
      if (password) passwords += 1
      const user = text(v.USER_ID)
      /** The row as the vault's loader takes it; the pipeline matches it to a client. */
      const login = (clientRef: string | null): CanonicalBundle['logins'][number] => ({
        credId: source.id,
        clientId: null,
        clientRef,
        platform: text(v.SYSTEM) ?? 'Unknown system',
        loginId: user,
        password,
        lastVerified: isoDate(v.LAST_VERIFIED).value,
        notes: cleanNote(v.NOTES)
      })
      const clientKey = clientOf(rec, source)
      if (!clientKey) {
        // Held for triage (07 §7.2), without the password: the orphan_row finding stands.
        bundle.heldLogins.push({
          key: `login:${source.id}`,
          source,
          clientRef: text(v.CLIENT_ID),
          payload: { platform: text(v.SYSTEM), loginId: typeof v.USER_ID === 'number' ? String(v.USER_ID) : text(v.USER_ID), lastVerified: isoDate(v.LAST_VERIFIED).value, notes: cleanNote(v.NOTES) }
        })
        // Only the loader's read carries the whole row, for a held login attached to a client since (07 §8 (2)).
        if (ctx.withOrphanLogins && (user || password)) bundle.logins.push(login(text(v.CLIENT_ID)))
        continue
      }
      const auth = authCode(v.AUTH_CODE)
      if (auth.problem) finding('invalid_identifier', 'info', source, clientKey, 'Companies House authentication code is not 6 characters', 'Request a new code if needed.', 'AUTH_CODE')
      if (auth.value) setOnClient(clientKey, 'authCode', auth.value, source, 'AUTH_CODE')
      if (user || password) {
        bundle.logins.push(login(clientKey))
        loginRows += 1
      }
    }
    // A sheet left out on purpose was not read, so nothing is counted for it.
    if (!skipped.has('Credentials')) {
      const loadedLater = 'Import → The workbook’s passwords (Settings → Import → Import again, or load the passwords)'
      bundle.excluded.push({ what: 'Passwords', count: passwords, reason: 'Not written by the import. Loaded into the vault afterwards, from the workbook, once each client’s permission is on record.', later: loadedLater })
      bundle.excluded.push({ what: 'Login IDs', count: loginRows, reason: 'Loaded into the vault with the passwords, not into the client record.', later: loadedLater })
    }

    // ── The workbook's own issue log ────────────────────────────────────────
    const issuesSheet = sheet('Data_Issues', 'ISSUE_ID')
    for (const rec of issuesSheet?.records ?? []) {
      const v = rec.values
      const key = text(v.ISSUE_ID)
      if (!key) continue
      const ck = text(v.CLIENT_ID)
      const tableName = text(v.TABLE_NAME)
      const field = text(v.FIELD)
      const status = V.ISSUE_STATUS[lc(v.STATUS)] ?? 'open'
      bundle.issues.push({
        key: `workbook:${key}`,
        source: ref(issuesSheet!, rec, 'ISSUE_ID'),
        clientKey: ck && clients.has(ck) ? ck : null,
        severity: V.SEVERITY[lc(v.SEVERITY)] ?? 'warning',
        kind: `workbook_${(tableName ?? 'practice').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        entity: tableName && SHEET_ENTITY[tableName] ? SHEET_ENTITY[tableName] : 'import',
        field,
        title: text(v.ISSUE_DESCRIPTION) ?? '(no description)',
        detail: joinNotes(text(v.SUGGESTED_ACTION), text(v.RESOLVED_BY) ? `Resolved by ${text(v.RESOLVED_BY)} (workbook)` : null),
        status,
        resolvedAt: status === 'resolved' ? (isoDate(v.RESOLVED_DATE).value ?? ctx.today) : null,
        waivedReason: status === 'waived' ? 'Accepted as a risk in the master workbook' : null
      })
    }

    // ── Email directory: addresses attributed to a client; the rest held for triage ──
    let unattributed = 0
    const mailSheet = sheet('Email_Directory', 'EMAIL_ID')
    for (const rec of mailSheet?.records ?? []) {
      const v = rec.values
      const ck = text(v.CLIENT_ID)
      const source = ref(mailSheet!, rec, 'EMAIL_ID')
      if (!lc(v.MATCH_STATUS).startsWith('matched') || !ck || !clients.has(ck)) {
        unattributed += 1
        bundle.heldEmails.push({
          key: `email:${source.id}`,
          source,
          clientRef: ck,
          matchWords: text(v.MATCH_STATUS),
          payload: { address: text(v.EMAIL_ADDRESS), nameOnRecord: text(v.NAME_ON_RECORD), matchedTo: text(v.MATCHED_TO), action: text(v.ACTION), source: text(v.SOURCE), notes: cleanNote(v.NOTES) }
        })
        continue
      }
      const em = email(v.EMAIL_ADDRESS).value
      if (!em || yesNo(v.ALREADY_IN_MASTER) === true || (byClient.get(ck) ?? []).some((c) => c.email === em)) continue
      addContact({ key: source.id, source, clientKey: ck, role: 'contact', name: text(v.NAME_ON_RECORD) ?? em, position: 'From the email directory', phone: null, email: em, isPrimary: false, personalCode: null, notes: null })
    }
    if (!skipped.has('Email_Directory')) bundle.excluded.push({ what: 'Unattributed email addresses', count: unattributed, reason: 'A triage list, not client data: holding them would keep personal data with no purpose.' })

    // Other names: deduplicated after the SA merge, dropping those equal to the client's own name.
    for (const c of clients.values()) {
      const own = nameKey(c.name)
      c.otherNames = [...new Map(c.otherNames.map((a) => [nameKey(a), a])).entries()].filter(([k]) => k && k !== own).map(([, a]) => a)
    }
    bundle.clients = [...clients.values()]
    bundle.findings = [...findings.values()]
    if (repairedPhones) bundle.warnings.push(`Restored the leading 0 on ${repairedPhones} UK phone number${repairedPhones === 1 ? '' : 's'} that the spreadsheet stored as a number`)
    if (calendarLeftToRules) bundle.warnings.push(`${calendarLeftToRules} open Corporation Tax payment and re-declaration deadline${calendarLeftToRules === 1 ? '' : 's'} on the calendar ${calendarLeftToRules === 1 ? 'is' : 'are'} left to the app’s own rules, which make the same deadline${calendarLeftToRules === 1 ? '' : 's'} from the registers`)
    if (bundle.unmappedColumns.length) bundle.warnings.push(`${bundle.unmappedColumns.length} source column${bundle.unmappedColumns.length === 1 ? ' is' : 's are'} not mapped and will not be imported: ${bundle.unmappedColumns.map((u) => `${u.sheet}.${u.column}`).join(', ')}`)
    return bundle
  }
}
