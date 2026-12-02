/**
 * Changing a client's accounting period (07 §36.7, C15.28): the periods the
 * Accounting periods card lists, and the Change dialog's preview, save and
 * remove. Owned by the compliance domain. Listing is for everyone who can
 * see the client; the rest is for managers and partners, and an exception to
 * a limit of CA 2006 s392 (more than 18 months; a second extension within 5
 * years) for a partner, with its reason.
 *
 *   listPeriods    each period of account the generator gives from two years
 *                  ago to 18 months ahead (wider to take in every recorded
 *                  one), and each recorded Corporation Tax period, with its
 *                  source: *Recorded* (an accounting_periods row, with its
 *                  change, notices, reason, evidence and exception), *From a
 *                  filing* (it ends on an accounts row on file), *Worked out*
 *                  (from the year end), or *Assumed shortened* (a bare
 *                  year-end edit, the plan problem `period_change_assumed`).
 *   previewPeriod  what saving would do, without writing anything: the check
 *                  of checkAccountingPeriod() (errors and warnings), and,
 *                  when it has no errors, the save itself run and rolled
 *                  back, so the rows it shows moved in place, given a new due
 *                  date, added, brought back, retired and removed, and the
 *                  imported and manual rows it notes, are what the save does.
 *                  Its breaker count is 0 until Part C's circuit breaker
 *                  counts a person's previewed change (§36.8, C10).
 *   savePeriod     refused with the check's errors; otherwise in one
 *                  transaction: the period recorded (or a recorded one
 *                  changed), with the day HMRC's notice to file was served
 *                  (`ctNoticeServedOn`, P7.46b), and for a change of the
 *                  accounting reference date (`yearEnd`) the new year end
 *                  through the clients domain's update, the transitional
 *                  period being the one recorded; then the rules work the
 *                  deadlines out again as a whole plan (`whole`, never split
 *                  by the breaker): open generated accounts, CT600, CT
 *                  payment and confirmation statement rows move in place (one
 *                  to one by the largest overlap, never onto a key already
 *                  used; id, assignee, note, task link and HMRC link kept),
 *                  untouched rows of periods that are gone are deleted and
 *                  touched or overdue ones retired, filed and not-needed rows
 *                  are left as they are, and the open imported and manual
 *                  rows of the periods changed get a plan note (listed, never
 *                  changed: the rules never change them). One audit entry,
 *                  `accountingPeriods.save`, records the period and the year
 *                  end before and after.
 *   removePeriod   reverses a recorded period: the row goes, the year end its
 *                  saves changed is put back (when nothing has changed it
 *                  since), and the rules work the deadlines out again, so
 *                  moved rows move back and retired rows come back on the
 *                  same id. Refused, naming the row, when a filed accounts or
 *                  CT600, or a paid CT payment, is in a period it would change
 *                  ("Reopen it first").
 *
 * Companies House's cross-check (07 §36.7, C15.32b): the list, the preview
 * and the save carry crossCheckCompaniesHouse()'s notes (`companiesHouse`),
 * from what Companies House's fact source supplies with the facts (C15.32a:
 * only while its data is under 30 days old). `ch_period_differs` comes with
 * *Record Companies House's period* prefilled for the Change dialog (origin
 * `companies_house`, the recorded period it changes, the year end from now
 * on when Companies House's next period ends on its accounting reference
 * date), and `ch_due_differs` with *Use Companies House's date*:
 * `deadlines.edit`'s input making it an override of the period's open
 * accounts row. Neither is applied here: a person previews and saves the
 * one, or changes the date with the other (OD-27 (a)). The preview's notes
 * are the periods as they would stand after the change, and its actions
 * name only what outlasts the rollback. The check is also given Companies
 * House's made-up-to dates, for its warning on a period that differs.
 *
 * The channels that call these, `accountingPeriods.list`, `.preview`,
 * `.save` and `.remove`, and their inputs and results, are declared in
 * src/shared/contracts/compliance.ts (P7.49).
 */
import {
  ACCOUNTING_PERIOD_CHANGES,
  ACCOUNTING_PERIOD_LIMIT_EXCEPTIONS,
  ACCOUNTING_PERIOD_SCOPES,
  LISTED_PERIOD_SOURCE_LABELS,
  PERIOD_INPUT_ORIGINS,
  PERIOD_LIMITS,
  type AccountingPeriodChange,
  type AccountingPeriodLimitException,
  type AccountingPeriodOrigin,
  type AccountingPeriodScope,
  type DeadlineStatus,
  type ListedPeriod,
  type ListedPeriodSource,
  type PeriodChNote,
  type PeriodDeadline,
  type PeriodEffect,
  type PeriodList,
  type PeriodPreview,
  type PeriodPreviewInput,
  type PeriodRemoveResult,
  type PeriodSaveInput,
  type PeriodSaveResult,
  type PeriodValues
} from '@shared/contracts/compliance'
import {
  CH_PERIOD_DIFFERS,
  PERIOD_EXCEPTION_REASON_MISSING,
  PERIOD_REASON_MISSING,
  checkAccountingPeriod,
  corporationTaxPeriods,
  crossCheckCompaniesHouse,
  onYearEnd,
  periodsOfAccount,
  type CompaniesHouseAccountsFacts,
  type PeriodCheck,
  type PeriodInputs,
  type RecordedPeriod
} from '@shared/domain/accounting-periods'
import { formatYearEnd, maxYearEndDay, type YearEnd } from '@shared/domain/clients'
import { addMonths, addYears, compareDates, formatCivilDate, parseCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { isRetired } from '@shared/domain/deadline-plan'
import { DEADLINE_KIND_INFO, deadlinePeriod, yearEndInUse, type DeadlineFacts, type DeadlineKind } from '@shared/domain/deadlines'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { AccountingPeriodsRow, DeadlinesRow } from '../../db/schema.generated'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalDate, optionalOneOf, optionalText, record, requiredDate, requiredId } from '../../ipc/input'
import { updateClient } from '../clients/clients'
import { regenerateDeadlines } from './deadlines'
import { clientFactsRow, deadlineFacts, loadFacts } from './facts'

/** The type tests/main/compliance/periods.test.ts imports from here; the channel contract declares it (P7.49). */
export type { PeriodEffect } from '@shared/contracts/compliance'

/** The plan's note on an open imported or manual row of a period the change touches. */
export const periodNote = (origin: 'imported' | 'manual'): string =>
  `${origin === 'imported' ? 'From the workbook' : 'Added by hand'}: the accounting period changed, and the rules never change this row. Check its period and due date.`

// ── Reading ─────────────────────────────────────────────────────────────────

type StoredRow = Pick<DeadlinesRow, 'id' | 'period_start' | 'tax_year' | 'source' | 'basis' | 'rule' | 'origin' | 'status' | 'title'> & {
  kind: DeadlineKind
  period_end: CivilDate
  due_date: CivilDate
}

const rowsOf = (db: Db, clientId: number): StoredRow[] =>
  db
    .prepare('SELECT id, kind, period_end, period_start, tax_year, source, due_date, basis, rule, origin, status, title FROM deadlines WHERE client_id = ? ORDER BY due_date, kind, id')
    .all(clientId) as StoredRow[]

function deadlineRow(r: StoredRow, today: CivilDate): PeriodDeadline {
  const what = r.kind === 'other' && r.title ? r.title : DEADLINE_KIND_INFO[r.kind].label
  const period = deadlinePeriod({ kind: r.kind, periodEnd: r.period_end, periodStart: r.period_start, taxYear: r.tax_year, title: r.title })
  return {
    id: r.id,
    kind: r.kind,
    label: `${what} · ${period}`,
    periodEnd: r.period_end,
    dueDate: r.due_date,
    origin: r.origin,
    status: r.status,
    overdue: r.status === 'open' && compareDates(r.due_date, today) < 0
  }
}

type ClientBits = { id: number; name: string; year_end_month: number | null; year_end_day: number | null }

function clientOf(db: Db, id: number): ClientBits {
  const c = db.prepare('SELECT id, name, year_end_month, year_end_day FROM clients WHERE id = ?').get(id) as ClientBits | undefined
  if (!c) throw notFound('That client no longer exists. Refresh the list and try again.')
  return c
}

const recordYearEnd = (c: ClientBits): YearEnd | null => (c.year_end_month !== null && c.year_end_day !== null ? { month: c.year_end_month, day: c.year_end_day } : null)

const sameYearEnd = (a: YearEnd | null, b: YearEnd | null): boolean => !!a && !!b && a.month === b.month && a.day === b.day

/** The client's facts as they are now in the transaction. */
function factsOf(db: Db, clientId: number, now: Date): DeadlineFacts | null {
  const row = clientFactsRow(db, clientId)
  const f = row ? loadFacts(db, [row], now).get(clientId) : undefined
  return f ? deadlineFacts(f) : null
}

/** What the period generator is given for these facts, with the year end in use; null when there is none. */
function periodInputsOf(f: DeadlineFacts | null): PeriodInputs | null {
  const inUse = f ? yearEndInUse(f) : null
  return f && inUse ? { yearEnd: inUse.yearEnd, incorporated: f.incorporationDate, recorded: f.accountingPeriods ?? [], anchors: f.accountsOnFile ?? [] } : null
}

const valuesOf = (r: AccountingPeriodsRow): PeriodValues => ({
  id: r.id,
  scope: r.scope as AccountingPeriodScope,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  change: r.change as AccountingPeriodChange,
  origin: r.origin as AccountingPeriodOrigin,
  referenceDate: r.reference_date,
  noticeOn: r.notice_on,
  ctNoticeServedOn: r.ct_notice_served_on,
  reason: r.reason,
  evidence: r.evidence,
  limitException: r.limit_exception as AccountingPeriodLimitException | null,
  limitExceptionReason: r.limit_exception_reason
})

const storedPeriods = (db: Db, clientId: number): AccountingPeriodsRow[] =>
  db.prepare('SELECT * FROM accounting_periods WHERE client_id = ? ORDER BY scope, ends_on, starts_on').all(clientId) as AccountingPeriodsRow[]

// ── Companies House's cross-check (07 §36.7; C15.32b) ───────────────────────

/** A date as a fact source supplied it, or null when it isn't one. */
const suppliedDate = (value: unknown): CivilDate | null => (typeof value === 'string' && parseCivilDate(value) ? value : null)

/**
 * Companies House's accounts dates among the facts, as its fact source
 * supplies them (chLastAccountsPeriod, chAccountsNextMadeUpTo and
 * chAccountsNextDue, C15.32a), or null when it supplies none. The source
 * supplies them only while its data is under 30 days old, so they are taken
 * as fresh.
 */
function companiesHouseOf(f: DeadlineFacts | null): CompaniesHouseAccountsFacts | null {
  if (!f) return null
  const supplied = f as DeadlineFacts & { chLastAccountsPeriod?: unknown; chAccountsNextMadeUpTo?: unknown }
  const l = supplied.chLastAccountsPeriod
  const last = l !== null && typeof l === 'object' ? (l as { startsOn?: unknown; endsOn?: unknown }) : null
  const startsOn = suppliedDate(last?.startsOn)
  const endsOn = suppliedDate(last?.endsOn)
  const ch: CompaniesHouseAccountsFacts = {
    chLastAccountsPeriod: startsOn && endsOn ? { startsOn, endsOn } : null,
    chAccountsNextMadeUpTo: suppliedDate(supplied.chAccountsNextMadeUpTo),
    chAccountsNextDue: suppliedDate(f.chAccountsNextDue)
  }
  return ch.chLastAccountsPeriod || ch.chAccountsNextMadeUpTo || ch.chAccountsNextDue ? ch : null
}

/** Companies House's accounting reference date among the facts, or null. */
function referenceDateOf(f: DeadlineFacts): YearEnd | null {
  const ard = f.chAccountingReferenceDate
  return ard && Number.isInteger(ard.month) && Number.isInteger(ard.day) && ard.month >= 1 && ard.month <= 12 && ard.day >= 1 && ard.day <= maxYearEndDay(ard.month)
    ? { month: ard.month, day: ard.day }
    : null
}

/** What recording Companies House's period is, against the period on file it differs from. */
function changeTo(ch: { startsOn: CivilDate; endsOn: CivilDate }, ours: Span | null, incorporated: CivilDate | null): AccountingPeriodChange {
  const by = ours ? compareDates(ch.endsOn, ours.end) : 0
  if (by > 0) return 'extended'
  if (by < 0) return 'shortened'
  if (incorporated && ch.startsOn === incorporated) return 'first'
  return ours ? 'correction' : 'one_off'
}

/** What a rolled-back preview's notes may name: only what outlasts it. */
interface Outlasting {
  /** The period the preview wrote, and the id the dialog's own period has (null for a new one). */
  written: { id: number; as: number | null }
  /** The client's deadlines from before the preview ran. */
  rows: ReadonlySet<number>
}

/**
 * Companies House's notes on the client's periods and accounts due date as
 * they stand in the transaction, each with its action prefilled (see the
 * top of this file); empty when Companies House supplies nothing, or the
 * client has no year end to work its periods out from.
 */
function companiesHouseNotes(db: Db, clientId: number, facts: DeadlineFacts | null, today: CivilDate, outlasting: Outlasting | null = null): PeriodChNote[] {
  const inputs = periodInputsOf(facts)
  const ch = companiesHouseOf(facts)
  if (!facts || !inputs || !ch) return []
  // The accounts rows on file, open ones first, so a period's open row gives its date (an override among them, so using Companies House's date ends the note).
  const accounts = db
    .prepare(
      "SELECT id, period_end AS periodEnd, due_date AS dueDate, status FROM deadlines WHERE client_id = ? AND kind = 'accounts' AND status != 'not_needed' ORDER BY status = 'open' DESC, id"
    )
    .all(clientId) as Array<{ id: number; periodEnd: CivilDate; dueDate: CivilDate; status: DeadlineStatus }>
  const recorded = storedPeriods(db, clientId).filter((r) => r.scope === 'accounts')
  const yearEnd = recordYearEnd(clientOf(db, clientId))
  const ard = referenceDateOf(facts)
  const recordedId = (span: Span | null): number | null => {
    const r = span ? recorded.find((x) => x.starts_on === span.start && x.ends_on === span.end) : undefined
    if (!r) return null
    return outlasting && r.id === outlasting.written.id ? outlasting.written.as : r.id
  }
  return crossCheckCompaniesHouse(inputs, ch, today, accounts).map((n): PeriodChNote => {
    if (n.code === CH_PERIOD_DIFFERS) {
      const { startsOn, endsOn } = n.companiesHouse
      const fromNowOn = n.which === 'next' && ard && yearEnd && !sameYearEnd(ard, yearEnd) && onYearEnd(endsOn, ard) ? ard : null
      const reason =
        n.which === 'last'
          ? `Companies House has the last accounts filed for ${formatCivilDate(startsOn)} to ${formatCivilDate(endsOn)}.`
          : `Companies House has the next accounts made up to ${formatCivilDate(endsOn)}, for the period from ${formatCivilDate(startsOn)}.`
      return {
        ...n,
        record: {
          clientId,
          id: recordedId(n.ours),
          scope: 'accounts',
          startsOn,
          endsOn,
          change: changeTo(n.companiesHouse, n.ours, inputs.incorporated),
          origin: 'companies_house',
          reason,
          yearEnd: fromNowOn
        }
      }
    }
    const row = accounts.find((r) => r.status === 'open' && r.periodEnd === n.period.end && (!outlasting || outlasting.rows.has(r.id)))
    const why = `Companies House has the accounts for the period ending ${formatCivilDate(n.period.end)} due on ${formatCivilDate(n.companiesHouse)}.`
    return { ...n, use: row ? { id: row.id, dueDate: n.companiesHouse, why } : null }
  })
}

// ── Listing ─────────────────────────────────────────────────────────────────

function listed(source: ListedPeriodSource, scope: AccountingPeriodScope, startsOn: CivilDate, endsOn: CivilDate, first: boolean, row: AccountingPeriodsRow | null): ListedPeriod {
  const v = row ? valuesOf(row) : null
  return {
    id: v?.id ?? null,
    scope,
    startsOn,
    endsOn,
    source,
    sourceLabel: LISTED_PERIOD_SOURCE_LABELS[source],
    first,
    change: v?.change ?? null,
    origin: v?.origin ?? null,
    referenceDate: v?.referenceDate ?? null,
    noticeOn: v?.noticeOn ?? null,
    ctNoticeServedOn: v?.ctNoticeServedOn ?? null,
    reason: v?.reason ?? null,
    evidence: v?.evidence ?? null,
    limitException: v?.limitException ?? null,
    limitExceptionReason: v?.limitExceptionReason ?? null
  }
}

/** The client's periods with their sources, for the Accounting periods card (see the top of this file). Everyone who can see the client. */
export function listPeriods(db: Db, actor: Actor, req: { clientId: number } | undefined, now: Date): PeriodList {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const client = clientOf(db, clientId)
  const today = todayInLondon(now)
  const facts = factsOf(db, clientId, now)
  const inputs = periodInputsOf(facts)
  const stored = storedPeriods(db, clientId)
  const periods: ListedPeriod[] = []
  if (inputs) {
    let from = addYears(today, -2)
    let to = addMonths(today, 18)
    for (const r of stored) {
      if (compareDates(r.starts_on, from) < 0) from = r.starts_on
      if (compareDates(r.ends_on, to) > 0) to = r.ends_on
    }
    const recorded = new Map(stored.filter((r) => r.scope === 'accounts').map((r) => [`${r.starts_on}|${r.ends_on}`, r]))
    for (const p of periodsOfAccount(inputs, { from, to })) {
      const row = p.source === 'recorded' ? (recorded.get(`${p.start}|${p.end}`) ?? null) : null
      const source: ListedPeriodSource = p.source === 'recorded' ? 'recorded' : p.problem ? 'assumed_shortened' : p.source
      periods.push(listed(source, 'accounts', p.start, p.end, p.first, row))
    }
  } else {
    // With no year end, the generator gives nothing: the recorded periods of account are listed as they are.
    for (const r of stored.filter((s) => s.scope === 'accounts')) periods.push(listed('recorded', 'accounts', r.starts_on, r.ends_on, r.change === 'first', r))
  }
  for (const r of stored.filter((s) => s.scope === 'ct')) periods.push(listed('recorded', 'ct', r.starts_on, r.ends_on, r.change === 'first', r))
  periods.sort((a, b) => compareDates(a.endsOn, b.endsOn) || (a.scope === b.scope ? 0 : a.scope === 'accounts' ? -1 : 1))
  return { clientId, client: client.name, yearEnd: inputs?.yearEnd ?? null, periods, companiesHouse: companiesHouseNotes(db, clientId, facts, today) }
}

// ── What a change touches ───────────────────────────────────────────────────

type Span = { start: CivilDate; end: CivilDate }

/** The spans the periods of account and the Corporation Tax periods changed over (null: none changed). */
type Windows = { accounts: Span | null; ct: Span | null }

/** The kinds whose periods are the periods of account (accounts) or the Corporation Tax periods (the rest). */
const PERIOD_KINDS: Readonly<Partial<Record<DeadlineKind, keyof Windows>>> = { accounts: 'accounts', ct600: 'ct', ct_payment: 'ct' }

const earliest = (dates: readonly CivilDate[]): CivilDate => dates.reduce((a, b) => (compareDates(b, a) < 0 ? b : a))
const latest = (dates: readonly CivilDate[]): CivilDate => dates.reduce((a, b) => (compareDates(b, a) > 0 ? b : a))

/** From the first day to the last of the periods in one list and not the other; null when the lists are the same. */
function changedSpan(before: readonly Span[], after: readonly Span[]): Span | null {
  const key = (s: Span): string => `${s.start}|${s.end}`
  const was = new Set(before.map(key))
  const is = new Set(after.map(key))
  const changed = [...before.filter((s) => !is.has(key(s))), ...after.filter((s) => !was.has(key(s)))]
  return changed.length ? { start: earliest(changed.map((s) => s.start)), end: latest(changed.map((s) => s.end)) } : null
}

/**
 * Where the periods changed between the facts before and after, worked out
 * over every stored accounts and Corporation Tax row's period and every
 * recorded period, a year before to 42 months after.
 */
function windowsOf(before: DeadlineFacts | null, after: DeadlineFacts | null, rows: readonly StoredRow[], today: CivilDate): Windows {
  const a = periodInputsOf(before)
  const b = periodInputsOf(after)
  const dates = [
    today,
    ...rows.filter((r) => PERIOD_KINDS[r.kind]).map((r) => r.period_end),
    ...[a, b].flatMap((i) => (i?.recorded ?? []).flatMap((r) => [r.startsOn, r.endsOn]))
  ]
  const range = { from: addYears(earliest(dates), -1), to: addMonths(latest(dates), 42) }
  const spans = (i: PeriodInputs | null, of: (i: PeriodInputs, r: typeof range) => readonly Span[]): Span[] => (i ? of(i, range).map((p) => ({ start: p.start, end: p.end })) : [])
  return {
    accounts: changedSpan(spans(a, periodsOfAccount), spans(b, periodsOfAccount)),
    ct: changedSpan(spans(a, corporationTaxPeriods), spans(b, corporationTaxPeriods))
  }
}

/** Whether a row is of a period the change touches. */
function inWindow(r: StoredRow, windows: Windows): boolean {
  const which = PERIOD_KINDS[r.kind]
  const span = which ? windows[which] : null
  return !!span && compareDates(r.period_end, span.start) >= 0 && compareDates(r.period_end, span.end) <= 0
}

const NO_EFFECT = (): PeriodEffect => ({ moved: [], redated: [], added: [], revived: [], retired: [], removed: [], noted: [] })

/** What the change did to the rows that were there before (`before`), read in the same transaction. */
function effectOf(before: readonly StoredRow[], after: readonly StoredRow[], windows: Windows, today: CivilDate): PeriodEffect {
  const row = (r: StoredRow): PeriodDeadline => deadlineRow(r, today)
  const afterById = new Map(after.map((r) => [r.id, r]))
  const beforeById = new Map(before.map((r) => [r.id, r]))
  const e = NO_EFFECT()
  for (const b of before) {
    if (b.origin !== 'generated' || b.status !== 'open') continue
    const a = afterById.get(b.id)
    if (!a) e.removed.push(row(b))
    else if (isRetired(a)) e.retired.push(row(a))
    else if (a.status !== 'open') continue
    else if (a.period_end !== b.period_end) e.moved.push({ ...row(a), fromPeriodEnd: b.period_end, fromDueDate: b.due_date, fromLabel: row(b).label })
    else if (a.due_date !== b.due_date) e.redated.push({ ...row(a), fromDueDate: b.due_date })
  }
  for (const a of after) {
    const b = beforeById.get(a.id)
    if (!b) e.added.push(row(a))
    else if (isRetired(b) && a.status === 'open') e.revived.push(row(a))
  }
  for (const a of after) {
    if (a.status !== 'open' || (a.origin !== 'imported' && a.origin !== 'manual') || !inWindow(a, windows)) continue
    e.noted.push({ ...row(a), note: periodNote(a.origin) })
  }
  return e
}

/** Refuses a change that would touch a filed accounts or CT600, or a paid CT payment, naming it. */
function refuseFiledTouched(rows: readonly StoredRow[], windows: Windows, doing: string): void {
  const done: Record<string, (end: string) => string> = {
    accounts: (end) => `the accounts for the period ending ${end} are filed`,
    ct600: (end) => `the Corporation Tax return for the period ending ${end} is filed`,
    ct_payment: (end) => `the Corporation Tax payment for the period ending ${end} is marked paid`
  }
  const filed = rows.find((r) => r.status === 'filed' && inWindow(r, windows))
  if (filed) throw conflict(`Reopen it first: ${done[filed.kind](formatCivilDate(filed.period_end))}, and ${doing} touches that period.`)
}

// ── Checking what was sent ──────────────────────────────────────────────────

interface Parsed {
  clientId: number
  values: PeriodValues
  /** The new year end sent; whether it changes anything is decided against the record. */
  yearEnd: YearEnd | null
}

function yearEndIn(value: unknown): YearEnd | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'object') throw invalid('Choose the new year end’s day and month.', 'yearEnd')
  const { month, day } = value as { month?: unknown; day?: unknown }
  if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) throw invalid('Choose the month of the new year end.', 'yearEnd')
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > maxYearEndDay(month)) throw invalid('That day isn’t in the month chosen for the new year end.', 'yearEnd')
  return { month, day }
}

function parsePeriod(req: unknown, forSave: boolean): Parsed {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The accounting period')
  const scope = optionalOneOf(body.scope, ACCOUNTING_PERIOD_SCOPES, 'scope', 'The kind of period') ?? 'accounts'
  const startsOn = requiredDate(body.startsOn, 'startsOn', 'The first day of the period')
  const endsOn = requiredDate(body.endsOn, 'endsOn', 'The last day of the period')
  const change = oneOf(body.change, ACCOUNTING_PERIOD_CHANGES, 'change', 'How the period changed')
  const origin = optionalOneOf(body.origin, PERIOD_INPUT_ORIGINS, 'origin', 'Who fixed the period') ?? 'person'
  const referenceDate = optionalDate(body.referenceDate, 'referenceDate', 'The accounting reference date')
  const noticeOn = optionalDate(body.noticeOn, 'noticeOn', 'The day the AA01 notice was given')
  const ctNoticeServedOn = optionalDate(body.ctNoticeServedOn, 'ctNoticeServedOn', 'The day HMRC’s notice to file was served')
  const reason = optionalText(body.reason, 'reason', 'The reason for the change', { max: PERIOD_LIMITS.reason })
  if (forSave && !reason) throw invalid(PERIOD_REASON_MISSING, 'reason')
  const evidence = optionalText(body.evidence, 'evidence', 'The evidence', { max: PERIOD_LIMITS.evidence })
  const limitException = optionalOneOf(body.limitException, ACCOUNTING_PERIOD_LIMIT_EXCEPTIONS, 'limitException', 'The exception')
  const limitExceptionReason = limitException
    ? optionalText(body.limitExceptionReason, 'limitExceptionReason', 'Why the exception applies', { max: PERIOD_LIMITS.exceptionReason })
    : null
  if (forSave && limitException && !limitExceptionReason) throw invalid(PERIOD_EXCEPTION_REASON_MISSING, 'limitExceptionReason')
  const yearEnd = yearEndIn(body.yearEnd)
  if (yearEnd && scope !== 'accounts') throw invalid('Only a period of account changes the year end: record a period of account, or leave the year end as it is.', 'yearEnd')
  return {
    clientId,
    values: { id, scope, startsOn, endsOn, change, origin, referenceDate, noticeOn, ctNoticeServedOn, reason, evidence, limitException, limitExceptionReason },
    yearEnd
  }
}

/** The recorded period being changed, which must be this client's. */
function existingPeriod(db: Db, p: Parsed): AccountingPeriodsRow | null {
  if (p.values.id === null) return null
  const row = db.prepare('SELECT * FROM accounting_periods WHERE id = ? AND client_id = ?').get(p.values.id, p.clientId) as AccountingPeriodsRow | undefined
  if (!row) throw notFound('That accounting period is no longer recorded. Refresh the list and try again.')
  return row
}

const asRecorded = (v: PeriodValues): RecordedPeriod => ({
  id: v.id,
  scope: v.scope,
  startsOn: v.startsOn,
  endsOn: v.endsOn,
  change: v.change,
  origin: v.origin,
  referenceDate: v.referenceDate,
  noticeOn: v.noticeOn,
  ctNoticeServedOn: v.ctNoticeServedOn,
  limitException: v.limitException,
  evidence: v.evidence
})

interface Ready {
  /** The year end on the record, and the new one the change sets (null: it stays). */
  yearEndBefore: YearEnd | null
  yearEndAfter: YearEnd | null
  check: PeriodCheck
}

/** The year end the change sets, and checkAccountingPeriod()'s errors and warnings for the period as things stand. */
function ready(db: Db, p: Parsed, client: ClientBits, now: Date): Ready {
  const facts = factsOf(db, p.clientId, now)
  const yearEndBefore = recordYearEnd(client)
  const yearEndAfter = p.yearEnd && !sameYearEnd(p.yearEnd, yearEndBefore) ? p.yearEnd : null
  const pattern = (facts ? yearEndInUse(facts)?.yearEnd : null) ?? yearEndAfter
  if (!facts || !pattern) throw invalid('Add the client’s year end first: its periods are worked out from it.', 'yearEnd')
  if (yearEndAfter && !onYearEnd(p.values.referenceDate ?? p.values.endsOn, yearEndAfter)) {
    throw invalid(`The period has to end on the new year end, ${formatYearEnd(yearEndAfter, true)}: a change of the year end runs the period up to it.`, 'endsOn')
  }
  const rows = db
    .prepare("SELECT id, kind, period_end AS periodEnd, status FROM deadlines WHERE client_id = ? AND kind IN ('accounts', 'ct600', 'ct_payment')")
    .all(p.clientId) as Array<{ id: number; kind: string; periodEnd: CivilDate; status: DeadlineStatus }>
  const ch = companiesHouseOf(facts)
  const check = checkAccountingPeriod(asRecorded(p.values), {
    yearEnd: pattern,
    incorporated: facts.incorporationDate,
    recorded: facts.accountingPeriods ?? [],
    anchors: facts.accountsOnFile ?? [],
    rows,
    annualVat: facts.vatStagger === 'annual',
    companiesHouse: ch ? { lastMadeUpTo: ch.chLastAccountsPeriod?.endsOn ?? null, nextMadeUpTo: ch.chAccountsNextMadeUpTo ?? null } : null
  })
  return { yearEndBefore, yearEndAfter, check }
}

/** What a preview writes for a text it was not given: rolled back, never kept. */
const NOT_GIVEN = 'Not given yet (preview)'

/** Records the period, or changes the recorded one, and gives its id. */
function writePeriod(db: Db, actor: Actor, clientId: number, v: PeriodValues, now: Date): number {
  const params = {
    client_id: clientId,
    scope: v.scope,
    starts_on: v.startsOn,
    ends_on: v.endsOn,
    change: v.change,
    reference_date: v.referenceDate,
    notice_on: v.noticeOn,
    ct_notice_served_on: v.ctNoticeServedOn,
    reason: v.reason ?? NOT_GIVEN,
    evidence: v.evidence,
    origin: v.origin,
    limit_exception: v.limitException,
    limit_exception_reason: v.limitException ? (v.limitExceptionReason ?? NOT_GIVEN) : null,
    at: now.toISOString(),
    by: actor.id
  }
  if (v.id === null) {
    const r = db
      .prepare(
        `INSERT INTO accounting_periods (client_id, scope, starts_on, ends_on, change, reference_date, notice_on, ct_notice_served_on, reason, evidence, origin,
           limit_exception, limit_exception_reason, created_at, updated_at, created_by, updated_by)
         VALUES (@client_id, @scope, @starts_on, @ends_on, @change, @reference_date, @notice_on, @ct_notice_served_on, @reason, @evidence, @origin,
           @limit_exception, @limit_exception_reason, @at, @at, @by, @by)`
      )
      .run(params)
    return Number(r.lastInsertRowid)
  }
  db.prepare(
    `UPDATE accounting_periods SET scope = @scope, starts_on = @starts_on, ends_on = @ends_on, change = @change, reference_date = @reference_date, notice_on = @notice_on,
       ct_notice_served_on = @ct_notice_served_on, reason = @reason, evidence = @evidence, origin = @origin, limit_exception = @limit_exception,
       limit_exception_reason = @limit_exception_reason, updated_at = @at, updated_by = @by
     WHERE id = @id AND client_id = @client_id`
  ).run({ ...params, id: v.id })
  return v.id
}

/** Writes the change and works the deadlines out again as one plan, in the caller's transaction; gives the period's id and what it did. */
function applyChange(db: Db, actor: Actor, p: Parsed, r: Ready, now: Date): { periodId: number; effect: PeriodEffect } {
  const today = todayInLondon(now)
  const before = rowsOf(db, p.clientId)
  const factsBefore = factsOf(db, p.clientId, now)
  const periodId = writePeriod(db, actor, p.clientId, p.values, now)
  // The transitional period is written first, so the year end's own recheck already sees it.
  if (r.yearEndAfter) updateClient(db, actor, { id: p.clientId, values: { yearEnd: r.yearEndAfter } }, now)
  regenerateDeadlines(db, p.clientId, { actor, now, whole: true })
  const after = rowsOf(db, p.clientId)
  const windows = windowsOf(factsBefore, factsOf(db, p.clientId, now), [...before, ...after], today)
  return { periodId, effect: effectOf(before, after, windows, today) }
}

function previewOf(client: ClientBits, p: Parsed, r: Ready, effect: PeriodEffect, companiesHouse: PeriodChNote[]): PeriodPreview {
  return { clientId: client.id, client: client.name, period: p.values, yearEnd: { before: r.yearEndBefore, after: r.yearEndAfter }, check: r.check, breakerCount: 0, ...effect, companiesHouse }
}

class RolledBack extends Error {}

/** What saving the period would do, written and rolled back, so the preview is exactly the save's. Managers and partners. */
export function previewPeriod(db: Db, actor: Actor, req: PeriodPreviewInput | undefined, now: Date): PeriodPreview {
  requireRole(actor, 'manager', 'change a client’s accounting period')
  const p = parsePeriod(req, false)
  assertClientAccess(db, actor, p.clientId)
  let preview: PeriodPreview | null = null
  try {
    db.transaction(() => {
      const client = clientOf(db, p.clientId)
      existingPeriod(db, p)
      const r = ready(db, p, client, now)
      const today = todayInLondon(now)
      if (r.check.errors.length) {
        preview = previewOf(client, p, r, NO_EFFECT(), companiesHouseNotes(db, p.clientId, factsOf(db, p.clientId, now), today))
      } else {
        const rows = new Set((db.prepare('SELECT id FROM deadlines WHERE client_id = ?').all(p.clientId) as Array<{ id: number }>).map((x) => x.id))
        const { periodId, effect } = applyChange(db, actor, p, r, now)
        // Companies House's notes as the periods would stand, naming only what outlasts the rollback.
        const notes = companiesHouseNotes(db, p.clientId, factsOf(db, p.clientId, now), today, { written: { id: periodId, as: p.values.id }, rows })
        preview = previewOf(client, p, r, effect, notes)
      }
      throw new RolledBack()
    })()
  } catch (err) {
    if (!(err instanceof RolledBack)) throw err
  }
  return preview!
}

// ── Saving and removing ─────────────────────────────────────────────────────

const CHANGE_WORDS: Record<AccountingPeriodChange, string> = {
  shortened: 'shortened',
  extended: 'extended',
  one_off: 'a one-off',
  first: 'the first period',
  final: 'the final period',
  correction: 'a correction'
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** What a change did, in words: 'moved 3, added 2'. */
function effectWords(e: PeriodEffect): string {
  const done = [
    e.moved.length ? `moved ${count(e.moved.length, 'deadline', 'deadlines')}` : null,
    e.redated.length ? `gave ${count(e.redated.length, 'deadline', 'deadlines')} a new due date` : null,
    e.added.length ? `added ${e.added.length}` : null,
    e.revived.length ? `brought back ${e.revived.length}` : null,
    e.retired.length ? `kept ${e.retired.length} worked on as not needed` : null,
    e.removed.length ? `removed ${e.removed.length} untouched` : null,
    e.noted.length ? `noted ${e.noted.length} from the workbook or added by hand` : null
  ].filter(Boolean)
  return done.length ? `: ${done.join(', ')}` : ''
}

const periodWords = (v: Pick<PeriodValues, 'scope' | 'startsOn' | 'endsOn' | 'change'>): string =>
  `${v.scope === 'ct' ? 'Corporation Tax period' : 'accounting period'} ${formatCivilDate(v.startsOn)} to ${formatCivilDate(v.endsOn)} (${CHANGE_WORDS[v.change]})`

/** The ids of the rows in each of a change's lists, for its audit entry. */
const effectIds = (e: PeriodEffect): Record<keyof PeriodEffect, number[]> => ({
  moved: e.moved.map((r) => r.id),
  redated: e.redated.map((r) => r.id),
  added: e.added.map((r) => r.id),
  revived: e.revived.map((r) => r.id),
  retired: e.retired.map((r) => r.id),
  removed: e.removed.map((r) => r.id),
  noted: e.noted.map((r) => r.id)
})

/** What the `accountingPeriods.save` audit entry keeps: the remove reads the year end back. */
interface SaveRecord {
  period: PeriodValues
  /** The year end the save changed, before and after; null when it stayed. */
  yearEnd: { before: YearEnd | null; after: YearEnd } | null
}

/** Records the period, or changes a recorded one, and moves its deadlines, in one transaction (see the top of this file). Managers and partners. */
export function savePeriod(db: Db, actor: Actor, req: PeriodSaveInput | undefined, now: Date): PeriodSaveResult {
  requireRole(actor, 'manager', 'change a client’s accounting period')
  const p = parsePeriod(req, true)
  if (p.values.limitException) requireRole(actor, 'partner', 'record an exception to the limits on changing an accounting period (CA 2006 s392)')
  assertClientAccess(db, actor, p.clientId)
  return db.transaction((): PeriodSaveResult => {
    const client = clientOf(db, p.clientId)
    const existing = existingPeriod(db, p)
    const r = ready(db, p, client, now)
    const errors = r.check.errors
    if (errors.length) throw invalid(errors.map((e) => e.message).join(' '))
    const { periodId, effect } = applyChange(db, actor, p, r, now)
    const companiesHouse = companiesHouseNotes(db, p.clientId, factsOf(db, p.clientId, now), todayInLondon(now))
    const period: PeriodValues = { ...p.values, id: periodId }
    const saved: SaveRecord = { period, yearEnd: r.yearEndAfter ? { before: r.yearEndBefore, after: r.yearEndAfter } : null }
    const yearEndWords = r.yearEndAfter ? `; the year end is now ${formatYearEnd(r.yearEndAfter, true)}` : ''
    recordChange(
      db,
      actor,
      {
        action: 'accountingPeriods.save',
        entity: 'accounting_period',
        entityId: periodId,
        clientId: client.id,
        summary: `${existing ? 'Changed' : 'Recorded'} ${client.name}’s ${periodWords(period)}${yearEndWords}${effectWords(effect)}`,
        before: existing ? valuesOf(existing) : null,
        after: { ...saved, ...effectIds(effect) }
      },
      now
    )
    return { ...previewOf(client, p, r, effect, companiesHouse), period, periodId }
  })()
}

/**
 * The year end to put back when a recorded period is removed: the one
 * before the first of its saves that changed the year end, when the year end
 * is still the one the last of them set; otherwise null, and it stays.
 */
function yearEndToRestore(db: Db, period: AccountingPeriodsRow, current: YearEnd | null): YearEnd | null {
  const saves = db
    .prepare(
      `SELECT after_json FROM audit_log
       WHERE action = 'accountingPeriods.save' AND entity = 'accounting_period' AND entity_id = ? AND client_id = ? AND after_json IS NOT NULL
       ORDER BY id`
    )
    .all(String(period.id), period.client_id) as Array<{ after_json: string }>
  const changes = saves.map((s) => (JSON.parse(s.after_json) as Partial<SaveRecord>).yearEnd ?? null).filter((y): y is NonNullable<SaveRecord['yearEnd']> => !!y)
  if (changes.length === 0) return null
  const first = changes[0]
  const last = changes[changes.length - 1]
  return first.before && sameYearEnd(current, last.after) ? first.before : null
}

/** Removes a recorded period and works the deadlines out again, in one transaction (see the top of this file). Managers and partners. */
export function removePeriod(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): PeriodRemoveResult {
  requireRole(actor, 'manager', 'change a client’s accounting period')
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The accounting period')
  const found = db.prepare('SELECT client_id FROM accounting_periods WHERE id = ?').get(id) as { client_id: number } | undefined
  if (!found) throw notFound('That accounting period is no longer recorded. Refresh the list and try again.')
  assertClientAccess(db, actor, found.client_id)
  const today = todayInLondon(now)
  return db.transaction((): PeriodRemoveResult => {
    const row = db.prepare('SELECT * FROM accounting_periods WHERE id = ?').get(id) as AccountingPeriodsRow
    const client = clientOf(db, row.client_id)
    const before = rowsOf(db, client.id)
    const factsBefore = factsOf(db, client.id, now)
    const yearEndBefore = recordYearEnd(client)
    const restore = yearEndToRestore(db, row, yearEndBefore)
    db.prepare('DELETE FROM accounting_periods WHERE id = ?').run(id)
    if (restore) updateClient(db, actor, { id: client.id, values: { yearEnd: restore } }, now)
    regenerateDeadlines(db, client.id, { actor, now, whole: true })
    const after = rowsOf(db, client.id)
    const windows = windowsOf(factsBefore, factsOf(db, client.id, now), [...before, ...after], today)
    // Filed rows are never changed, but removing the period would change the period they were filed for.
    refuseFiledTouched(after, windows, 'removing this period')
    const effect = effectOf(before, after, windows, today)
    const period = valuesOf(row)
    recordChange(
      db,
      actor,
      {
        action: 'accountingPeriods.remove',
        entity: 'accounting_period',
        entityId: id,
        clientId: client.id,
        summary: `Removed ${client.name}’s ${periodWords(period)}${restore ? `; the year end is ${formatYearEnd(restore, true)} again` : ''}${effectWords(effect)}`,
        before: period,
        after: { yearEnd: restore ? { before: yearEndBefore, after: restore } : null, ...effectIds(effect) }
      },
      now
    )
    return { clientId: client.id, client: client.name, periodId: id, period, yearEnd: { before: yearEndBefore, after: restore }, ...effect }
  })()
}
