/**
 * planDeadlineChanges() against golden output. Before the planner existed
 * (P7.22), applyFacts made its decisions and carried them out itself. Its
 * output was captured from the real regenerateDeadlines on a practice
 * database on 2 Nov 2026, before the change, for each case below: the rows
 * it deleted, the values it wrote over, the rows it closed, the rows it
 * added (in the order it added them), its counts and its audit entry. Each
 * case's input is what applyFacts read: the client, its facts, every stored
 * row in the order the database gave them, and the day. The plan, carried
 * out the way applyFacts carries it out (carriedOut, below), must give
 * exactly that output, so moving the decisions changed none of them.
 *
 * A later task that changes a decision on purpose (P7.23 onwards) changes
 * the golden output of the cases it affects in the same commit. P7.23 did
 * so for three: the year-end edit (its CT rows now move in place), the rows
 * under older rules (a change of rule alone is now reversioned, not moved)
 * and the old open row (an overdue row the rules no longer give is now
 * retired, not deleted). P7.28 did so for every case whose client has a
 * period under way that is due more than a year ahead (the year in
 * progress, rule (b)), or a closed row whose successor is not stored (rule
 * (c)): each such row is now added, and every row added names the rule it
 * came under in the audit entry. The cases' stored rows are still those
 * read before the planner, so a database from before P7.28 gains the year
 * in progress on its first run, and only then (`nothing has changed` now
 * starts from the rows P7.28 stores). P7.6 (an imported row with no
 * register taken as its PAYE scheme's or pension's) changed none: no case
 * has such a row. P7.26 (periods of account from anchors, 2026.13)
 * changed none but the rules' version: no case's accounts on file leave the
 * year end. P7.27 (first accounts over 12 months from the first anniversary
 * of incorporation, CA 2006 s442(3), 2026.14) changed none but the rules'
 * version: no case has a long first period, and none was incorporated on 28
 * February. P7.46 (deadlines from the recorded accounting periods, and every
 * CT600 on the latest limb of FA 1998 Sch 18 para 14(1), 2026.15) changed
 * none but the rules' version: no case has a recorded period or a period of
 * account over 12 months. P7.46c (a CT600 never due before 3 months after
 * HMRC's notice to file, when its served day is recorded, FA 1998 Sch 18
 * para 14(1)(d), 2026.16) changed none but the rules' version: no case has
 * a recorded period, so none has a notice to file. Each task's own
 * decisions are tested after the golden cases.
 */
import { describe, expect, it } from 'vitest'
import {
  HMRC_FILING_DATE_NOTE,
  WITHIN_YEAR_ONLY,
  WITHDRAWN_SUFFIX,
  filingGraceEnds,
  insideWindow,
  matchSlots,
  planDeadlineChanges,
  staleSuffix,
  type DeadlinePlan, type DeadlinePlanCounts, type DeadlinePlanInput, type DeadlineStep, type NewDeadline, type StoredDeadline } from '@shared/domain/deadline-plan'
import { DEADLINE_RULES_VERSION, deadlineOccurrences, hmrcOutsideService, type DeadlineFacts, type DeadlineKind, type DeadlineOccurrence, type HmrcFeed, type HmrcObligation } from '@shared/domain/deadlines'

// ── What applyFacts did, and the plan in the same terms ─────────────────────

type Added = NewDeadline & { origin: 'generated' }

/** A row added, as the audit entry names it. */
type Audited = NonNullable<DeadlinePlan['audit']>['added'][number]

type Written = Pick<StoredDeadline, 'id' | 'dueDate' | 'basis' | 'rule' | 'periodStart' | 'taxYear'>

interface Golden {
  result: DeadlinePlan['counts']
  /** The rows deleted. */
  removed: number[]
  /** The rows written over, with the five values after. */
  updated: Written[]
  /** The rows closed, with the status, date and note after (no row closed here had a note before). */
  closed: Array<{ id: number; status: 'filed'; doneOn: string; note: string }>
  /** The rows added, in the order they were added. */
  inserted: Added[]
  /** The rows retired (P7.23), with the rule and reason written; left out when there are none. */
  retired?: Array<{ id: number; status: 'not_needed'; rule: string; reason: string }>
  /** The rows moved onto a new period (P7.23), with the period end and five values written; left out when there are none. */
  moved?: Array<Written & { periodEnd: string }>
  /** The retired rows brought back (P7.23), open, with the five values written; left out when there are none. */
  revived?: Array<Written & { status: 'open' }>
  /** The historic rows put back on the worklist (P7.28); left out when there are none. */
  reinstated?: number[]
  /** The audit entry (deadlines.regenerate, on the client), or null when none was written. */
  audit: { summary: string; after: Omit<NonNullable<DeadlinePlan['audit']>, 'summary'> } | null
}

/** The counts, with every one not given 0. */
const counts = (c: Partial<DeadlinePlanCounts>): DeadlinePlanCounts => ({ added: 0, revived: 0, reinstated: 0, removed: 0, retired: 0, updated: 0, moved: 0, reversioned: 0, closedByRegister: 0, ...c })

interface Case {
  name: string
  clientName: string
  input: DeadlinePlanInput
  golden: Golden
}

/** The plan carried out as applyFacts carries it out, in the golden output's terms. */
function carriedOut(plan: DeadlinePlan, clientName: string): Golden {
  const out: Golden = { result: plan.counts, removed: [], updated: [], closed: [], inserted: [], audit: null }
  const retired: NonNullable<Golden['retired']> = []
  const moved: NonNullable<Golden['moved']> = []
  const revived: NonNullable<Golden['revived']> = []
  const reinstated: number[] = []
  const written = (step: Extract<DeadlineStep, { dueDate: string }> & { id: number }): Written => ({ id: step.id, dueDate: step.dueDate, basis: step.basis, rule: step.rule, periodStart: step.periodStart, taxYear: step.taxYear })
  for (const step of plan.steps) {
    if (step.action === 'remove') out.removed.push(step.id)
    else if (step.action === 'update') out.updated.push(written(step))
    else if (step.action === 'close') out.closed.push({ id: step.id, status: 'filed', doneOn: step.doneOn, note: step.note })
    else if (step.action === 'retire') retired.push({ id: step.id, status: 'not_needed', rule: step.rule, reason: step.reason })
    else if (step.action === 'move') moved.push({ ...written(step), periodEnd: step.periodEnd })
    else if (step.action === 'revive') revived.push({ ...written(step), status: 'open' })
    else if (step.action === 'reinstate') reinstated.push(step.id)
    else if (step.action === 'insert') {
      // The rule a row was added under is in the audit entry, not on the row.
      const { action: _, reason: __, ...row } = step
      out.inserted.push({ ...row, origin: 'generated' })
    }
  }
  out.removed.sort((a, b) => a - b)
  out.updated.sort((a, b) => a.id - b.id)
  out.closed.sort((a, b) => a.id - b.id)
  if (retired.length) out.retired = retired.sort((a, b) => a.id - b.id)
  if (moved.length) out.moved = moved.sort((a, b) => a.id - b.id)
  if (revived.length) out.revived = revived.sort((a, b) => a.id - b.id)
  if (reinstated.length) out.reinstated = reinstated.sort((a, b) => a - b)
  if (plan.audit) {
    const { summary, ...after } = plan.audit
    out.audit = { summary: `Worked out ${clientName}’s deadlines again: ${summary}`, after }
  }
  return out
}

// ── Building the cases ──────────────────────────────────────────────────────

type RowExtra = Partial<Pick<StoredDeadline, 'periodStart' | 'taxYear' | 'source' | 'origin' | 'status' | 'assigneeId' | 'note' | 'linkedBy' | 'historic' | 'rule' | 'doneOn' | 'sweptFiled'>>

/** A stored row: no period start, tax year or source, generated and open, given to nobody, with no note and nothing linked, unless `extra` says otherwise. */
const row = (id: number, kind: DeadlineKind, periodEnd: string, dueDate: string, rule: string, basis: string, extra: RowExtra = {}): StoredDeadline => ({
  id,
  kind,
  periodEnd,
  periodStart: null,
  taxYear: null,
  source: '',
  dueDate,
  basis,
  rule,
  origin: 'generated',
  status: 'open',
  assigneeId: null,
  note: null,
  linkedBy: [],
  ...extra
})

/** A row applyFacts added: no period start, tax year or source, open and given to nobody, unless `extra` says otherwise. */
const added = (kind: DeadlineKind, periodEnd: string, dueDate: string, rule: string, basis: string, extra: Partial<Added> = {}): Added => ({
  kind,
  periodEnd,
  periodStart: null,
  taxYear: null,
  source: '',
  dueDate,
  basis,
  rule,
  origin: 'generated',
  status: 'open',
  assigneeId: null,
  doneOn: null,
  note: null,
  ...extra
})

/** Rows added, given to someone. */
const givenTo = (assigneeId: number, rows: Added[]): Added[] => rows.map((r) => ({ ...r, assigneeId }))

/** Rows added, as they are stored afterwards under these ids. */
const stored = (rows: Added[], ids: number[]): StoredDeadline[] =>
  rows.map((r, i) => row(ids[i], r.kind, r.periodEnd, r.dueDate, r.rule, r.basis, { periodStart: r.periodStart, taxYear: r.taxYear, source: r.source, status: r.status, assigneeId: r.assigneeId }))

/** Stored rows with some of their values changed, by id. */
const changed = (rows: StoredDeadline[], changes: Record<number, Partial<StoredDeadline>>): StoredDeadline[] => rows.map((r) => ({ ...r, ...changes[r.id] }))

const service = (name: string, dates: { startsOn?: string; endsOn?: string } = {}): DeadlineFacts['services'][number] => ({ service: name, startsOn: null, endsOn: null, ...dates })

/** Sam Staff, who looks after Alder. */
const SAM = 3

const CURRENT: DeadlinePlanInput['client'] = { status: 'active', companyStatus: null, assignedTo: null }

/** Alder Bakeries Ltd: a company with a 31 March year end, VAT on stagger 1, accounts, CT600 and confirmation statements. */
const ALDER_FACTS: DeadlineFacts = {
  type: 'company',
  yearEnd: { month: 3, day: 31 },
  incorporationDate: '2014-06-02',
  companyNumber: '01234567',
  vatStagger: '1',
  services: [service('accounts'), service('ct600'), service('vat'), service('confirmation_statement')],
  payrollSchemes: [],
  pensions: [],
  sa: null
}

const ALDER_CLIENT: DeadlinePlanInput['client'] = { status: 'active', companyStatus: null, assignedTo: SAM }

/** Alder's current cycle, as the rules add it on 27 Oct 2026. */
const ALDER_ADDED: Added[] = givenTo(SAM, [
  added('vat_return', '2026-09-30', '2026-11-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 30 Sep 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
  added('accounts', '2026-03-31', '2026-12-31', 'accounts.private.9m@2026.16', 'Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)'),
  added('ct_payment', '2026-03-31', '2027-01-01', 'ct_payment.9m1d@2026.16', 'Corporation Tax for the period ending 31 Mar 2026: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)'),
  added('vat_return', '2026-12-31', '2027-02-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 31 Dec 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
  added('ct600', '2026-03-31', '2027-03-31', 'ct600.12m@2026.16', 'Corporation Tax return for the period ending 31 Mar 2026: 12 months after the period end'),
  added('vat_return', '2027-03-31', '2027-05-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 31 Mar 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
  added('confirmation_statement', '2027-06-02', '2027-06-16', 'confirmation_statement.14d@2026.16', 'Confirmation statement made up to 2 Jun 2027, the anniversary of incorporation: within 14 days (Companies House)'),
  added('vat_return', '2027-06-30', '2027-08-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 30 Jun 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)')
])

/** Alder's rows as its details were saved one at a time (so the ids follow when each could first be worked out), read back by due date: a database from before P7.28. */
const ALDER_ROWS = stored(ALDER_ADDED, [4, 1, 2, 5, 3, 6, 8, 7])

/** Alder's year in progress on 27 Oct 2026 (P7.28, rule (b)): the year to 31 Mar 2027 has started, so its accounts and Corporation Tax are stored though due more than a year ahead. */
const ALDER_YEAR_IN_PROGRESS: Added[] = givenTo(SAM, [
  added('accounts', '2027-03-31', '2027-12-31', 'accounts.private.9m@2026.16', 'Accounts for the year ending 31 Mar 2027: 9 months after the year end (private company, Companies House)'),
  added('ct_payment', '2027-03-31', '2028-01-01', 'ct_payment.9m1d@2026.16', 'Corporation Tax for the period ending 31 Mar 2027: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)'),
  added('ct600', '2027-03-31', '2028-03-31', 'ct600.12m@2026.16', 'Corporation Tax return for the period ending 31 Mar 2027: 12 months after the period end')
])

/** The year in progress in the audit entry. */
const ALDER_YEAR_IN_PROGRESS_AUDIT: Audited[] = [
  { deadline: 'Annual accounts · Year ending 31 Mar 2027 · due 31 Dec 2027', reason: 'period_started' },
  { deadline: 'Corporation Tax payment · Year ending 31 Mar 2027 · due 1 Jan 2028', reason: 'period_started' },
  { deadline: 'Corporation Tax return · Year ending 31 Mar 2027 · due 31 Mar 2028', reason: 'period_started' }
]

/** Alder's rows once P7.28 has stored the year in progress too. */
const ALDER_ROWS_NOW = [...ALDER_ROWS, ...stored(ALDER_YEAR_IN_PROGRESS, [9, 10, 11])]

/** Birch Builders Ltd: payroll on two PAYE schemes, and P11D. */
const BIRCH_FACTS: DeadlineFacts = {
  type: 'company',
  yearEnd: { month: 3, day: 31 },
  incorporationDate: '2014-06-02',
  companyNumber: '07654321',
  vatStagger: '1',
  services: [service('payroll'), service('p11d')],
  payrollSchemes: [{ id: 1, payeReference: '123/AB45678', status: 'running', cisContractor: false }, { id: 2, payeReference: '475/CD12345', status: 'running', cisContractor: false }],
  pensions: [],
  sa: null
}

const BIRCH_ADDED: Added[] = [
  added('payroll_year_end', '2027-04-05', '2027-04-19', 'payroll_year_end.19apr@2026.16', 'Payroll year end for 2026-27 (PAYE 123/AB45678): the final FPS, or an EPS, by 19 April; P60s to employees by 31 May', { taxYear: '2026-27', source: 'payroll:1' }),
  added('payroll_year_end', '2027-04-05', '2027-04-19', 'payroll_year_end.19apr@2026.16', 'Payroll year end for 2026-27 (PAYE 475/CD12345): the final FPS, or an EPS, by 19 April; P60s to employees by 31 May', { taxYear: '2026-27', source: 'payroll:2' }),
  added('p11d', '2027-04-05', '2027-07-06', 'p11d.6jul@2026.16', 'P11D and P11D(b) for 2026-27: by 6 July after the tax year', { taxYear: '2026-27' })
]

// ── The cases, with applyFacts's output before the change ───────────────────

const CASES: Case[] = [
  {
    name: 'a new company gets its current cycle and the year in progress',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: ALDER_FACTS,
      stored: [],
      today: '2026-10-27'
    },
    // Before P7.28 the eight due within the year were added; now the year to 31 Mar 2027 too (07 §36.2: 8 rows to 11).
    golden: {
      result: counts({ added: 11 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [...ALDER_ADDED, ...ALDER_YEAR_IN_PROGRESS],
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 11',
        after: {
          added: [
            { deadline: 'VAT return · Period ending 30 Sep 2026 · due 7 Nov 2026', reason: 'due_within_year' },
            { deadline: 'Annual accounts · Year ending 31 Mar 2026 · due 31 Dec 2026', reason: 'due_within_year' },
            { deadline: 'Corporation Tax payment · Year ending 31 Mar 2026 · due 1 Jan 2027', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 31 Dec 2026 · due 7 Feb 2027', reason: 'due_within_year' },
            { deadline: 'Corporation Tax return · Year ending 31 Mar 2026 · due 31 Mar 2027', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 31 Mar 2027 · due 7 May 2027', reason: 'due_within_year' },
            { deadline: 'Confirmation statement · Made up to 2 Jun 2027 · due 16 Jun 2027', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 30 Jun 2027 · due 7 Aug 2027', reason: 'due_within_year' },
            ...ALDER_YEAR_IN_PROGRESS_AUDIT
          ],
          removed: [],
          changed: []
        }
      }
    }
  },
  {
    name: 'nothing has changed',
    clientName: 'Alder Bakeries Ltd',
    // Since P7.28 the rows stored for these facts include the year in progress (a database from before it gains those once: below).
    input: {
      client: ALDER_CLIENT,
      facts: ALDER_FACTS,
      stored: stored([...ALDER_ADDED, ...ALDER_YEAR_IN_PROGRESS], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
      today: '2026-10-27'
    },
    golden: {
      result: counts({ added: 0, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [],
      audit: null
    }
  },
  {
    name: 'a year-end edit moves the periods, keeping the filed accounts',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: { ...ALDER_FACTS, yearEnd: { month: 6, day: 30 } },
      stored: changed(ALDER_ROWS, { 1: { status: 'filed' } }),
      today: '2026-10-27'
    },
    // Before P7.23 the CT rows 2 and 3 were deleted and added again for 30 Jun 2026; now they move there in place.
    // Before P7.28 only the accounts to 30 Jun 2026 were added; now the year to 30 Jun 2027, under way since 1 Jul 2026, too.
    golden: {
      result: counts({ added: 4, updated: 2, moved: 2 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: givenTo(SAM, [
        added('accounts', '2026-06-30', '2027-03-31', 'accounts.private.9m@2026.16', 'Accounts for the year ending 30 Jun 2026: 9 months after the year end (private company, Companies House)'),
        added('accounts', '2027-06-30', '2028-03-31', 'accounts.private.9m@2026.16', 'Accounts for the year ending 30 Jun 2027: 9 months after the year end (private company, Companies House)'),
        added('ct_payment', '2027-06-30', '2028-04-01', 'ct_payment.9m1d@2026.16', 'Corporation Tax for the period ending 30 Jun 2027: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)'),
        added('ct600', '2027-06-30', '2028-06-30', 'ct600.12m@2026.16', 'Corporation Tax return for the period ending 30 Jun 2027: 12 months after the period end')
      ]),
      moved: [
        { id: 2, periodEnd: '2026-06-30', dueDate: '2027-04-01', basis: 'Corporation Tax for the period ending 30 Jun 2026: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)', rule: 'ct_payment.9m1d@2026.16', periodStart: null, taxYear: null },
        { id: 3, periodEnd: '2026-06-30', dueDate: '2027-06-30', basis: 'Corporation Tax return for the period ending 30 Jun 2026: 12 months after the period end', rule: 'ct600.12m@2026.16', periodStart: null, taxYear: null }
      ],
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 4, moved 2',
        after: {
          added: [
            { deadline: 'Annual accounts · Year ending 30 Jun 2026 · due 31 Mar 2027', reason: 'due_within_year' },
            { deadline: 'Annual accounts · Year ending 30 Jun 2027 · due 31 Mar 2028', reason: 'period_started' },
            { deadline: 'Corporation Tax payment · Year ending 30 Jun 2027 · due 1 Apr 2028', reason: 'period_started' },
            { deadline: 'Corporation Tax return · Year ending 30 Jun 2027 · due 30 Jun 2028', reason: 'period_started' }
          ],
          removed: [],
          changed: [],
          moved: [
            {
              deadline: 'Corporation Tax payment · Year ending 30 Jun 2026 · due 1 Apr 2027',
              before: { period_end: '2026-03-31', due_date: '2027-01-01', basis: 'Corporation Tax for the period ending 31 Mar 2026: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)' },
              after: { period_end: '2026-06-30', due_date: '2027-04-01', basis: 'Corporation Tax for the period ending 30 Jun 2026: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)' }
            },
            {
              deadline: 'Corporation Tax return · Year ending 30 Jun 2026 · due 30 Jun 2027',
              before: { period_end: '2026-03-31', due_date: '2027-03-31', basis: 'Corporation Tax return for the period ending 31 Mar 2026: 12 months after the period end' },
              after: { period_end: '2026-06-30', due_date: '2027-06-30', basis: 'Corporation Tax return for the period ending 30 Jun 2026: 12 months after the period end' }
            }
          ]
        }
      }
    }
  },
  {
    name: 'time passes: overdue rows stay and the next ones come',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: ALDER_FACTS,
      stored: ALDER_ROWS,
      today: '2027-01-10'
    },
    // Before P7.28 the CT600 for the year to 31 Mar 2027 waited until due within the year; now its period has started.
    golden: {
      result: counts({ added: 4 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: givenTo(SAM, [
        added('vat_return', '2027-09-30', '2027-11-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 30 Sep 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
        ...ALDER_YEAR_IN_PROGRESS
      ]),
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 4',
        after: {
          added: [
            { deadline: 'VAT return · Period ending 30 Sep 2027 · due 7 Nov 2027', reason: 'due_within_year' },
            { deadline: 'Annual accounts · Year ending 31 Mar 2027 · due 31 Dec 2027', reason: 'due_within_year' },
            { deadline: 'Corporation Tax payment · Year ending 31 Mar 2027 · due 1 Jan 2028', reason: 'due_within_year' },
            { deadline: 'Corporation Tax return · Year ending 31 Mar 2027 · due 31 Mar 2028', reason: 'period_started' }
          ],
          removed: [],
          changed: []
        }
      }
    }
  },
  {
    name: 'a service stops and another ends: their open rows go',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: { ...ALDER_FACTS, services: [service('accounts'), service('ct600'), service('confirmation_statement', { endsOn: '2026-12-31' })] },
      stored: ALDER_ROWS,
      today: '2026-10-27'
    },
    // Since P7.28 the year in progress of the services that stay is added too (a database from before it).
    golden: {
      result: counts({ added: 3, removed: 5 }),
      removed: [4, 5, 6, 7, 8],
      updated: [],
      closed: [],
      inserted: ALDER_YEAR_IN_PROGRESS,
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 3, removed 5 that no longer applied',
        after: {
          added: ALDER_YEAR_IN_PROGRESS_AUDIT,
          removed: [
            'VAT return · Period ending 30 Sep 2026 · due 7 Nov 2026',
            'VAT return · Period ending 31 Dec 2026 · due 7 Feb 2027',
            'VAT return · Period ending 31 Mar 2027 · due 7 May 2027',
            'Confirmation statement · Made up to 2 Jun 2027 · due 16 Jun 2027',
            'VAT return · Period ending 30 Jun 2027 · due 7 Aug 2027'
          ],
          changed: []
        }
      }
    }
  },
  {
    name: 'rows stored under older rules are brought up to date',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: ALDER_FACTS,
      stored: changed(ALDER_ROWS, {
        4: { dueDate: '2026-11-01', basis: 'An older reading' },
        1: { periodStart: '2025-04-02' },
        3: { rule: 'ct600.12m@2026.01' },
        5: { taxYear: '2026-27' }
      }),
      today: '2026-10-27'
    },
    // Before P7.23 row 3, whose rule's version alone changed, was counted as moved and in the audit entry; now it is reversioned and left out.
    // Since P7.28 the year in progress is added too (a database from before it).
    golden: {
      result: counts({ added: 3, updated: 3, reversioned: 1 }),
      removed: [],
      updated: [
        { id: 1, dueDate: '2026-12-31', basis: 'Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)', rule: 'accounts.private.9m@2026.16', periodStart: null, taxYear: null },
        { id: 3, dueDate: '2027-03-31', basis: 'Corporation Tax return for the period ending 31 Mar 2026: 12 months after the period end', rule: 'ct600.12m@2026.16', periodStart: null, taxYear: null },
        { id: 4, dueDate: '2026-11-07', basis: 'VAT return for the quarter ending 30 Sep 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)', rule: 'vat.1m7d@2026.16', periodStart: null, taxYear: null },
        { id: 5, dueDate: '2027-02-07', basis: 'VAT return for the quarter ending 31 Dec 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)', rule: 'vat.1m7d@2026.16', periodStart: null, taxYear: null }
      ],
      closed: [],
      inserted: ALDER_YEAR_IN_PROGRESS,
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 3, moved 3',
        after: {
          added: ALDER_YEAR_IN_PROGRESS_AUDIT,
          removed: [],
          changed: [
            { deadline: 'VAT return · Period ending 30 Sep 2026 · due 7 Nov 2026', before: { due_date: '2026-11-01', basis: 'An older reading' }, after: { due_date: '2026-11-07', basis: 'VAT return for the quarter ending 30 Sep 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)' } },
            { deadline: 'Annual accounts · Year ending 31 Mar 2026 · due 31 Dec 2026', before: { due_date: '2026-12-31', basis: 'Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)' }, after: { due_date: '2026-12-31', basis: 'Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)' } },
            { deadline: 'VAT return · Period ending 31 Dec 2026 · due 7 Feb 2027', before: { due_date: '2027-02-07', basis: 'VAT return for the quarter ending 31 Dec 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)' }, after: { due_date: '2027-02-07', basis: 'VAT return for the quarter ending 31 Dec 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)' } }
          ]
        }
      }
    }
  },
  {
    name: 'the pension register closes a re-declaration made and files a new one',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: {
        ...ALDER_FACTS,
        pensions: [
          { id: 1, provider: 'NEST', letterCode: null, dutiesStartDate: '2017-10-01', declarationDate: '2026-10-15' },
          { id: 2, provider: 'The People’s Pension', letterCode: 'B1C2', dutiesStartDate: '2020-10-20', declarationDate: '2026-10-25' }
        ]
      },
      stored: [
        ...ALDER_ROWS.slice(0, 4),
        row(9, 'pension_redeclaration', '2026-10-01', '2027-02-27', 'pension.redeclaration.5m@2026.16', 'Re-declaration of compliance (NEST): within 5 months of the re-enrolment date 1 Oct 2026, the 9th anniversary of the duties start date 1 Oct 2017 (assuming each re-enrolment used the anniversary)', { source: 'pension:1' }),
        ...ALDER_ROWS.slice(4)
      ],
      today: '2026-10-27'
    },
    // Since P7.28 the year in progress is added too (a database from before it), and so is the re-declaration after each made (rule (c)): three years on, in range now that the rules look 42 months ahead.
    golden: {
      result: counts({ added: 6, updated: 1, closedByRegister: 1 }),
      removed: [],
      updated: [
        { id: 9, dueDate: '2027-02-28', basis: 'Re-declaration of compliance (NEST): within 5 months of the re-enrolment date 1 Oct 2026, the 9th anniversary of the duties start date 1 Oct 2017 (assuming each re-enrolment used the anniversary)', rule: 'pension.redeclaration.5m@2026.16', periodStart: null, taxYear: null }
      ],
      closed: [
        { id: 9, status: 'filed', doneOn: '2026-10-15', note: 'Recorded on the workplace pension register.' }
      ],
      inserted: givenTo(SAM, [
        added('pension_redeclaration', '2026-10-20', '2027-03-19', 'pension.redeclaration.5m@2026.16', 'Re-declaration of compliance (The People’s Pension, letter code B1C2): within 5 months of the re-enrolment date 20 Oct 2026, the 6th anniversary of the duties start date 20 Oct 2020 (assuming each re-enrolment used the anniversary)', { source: 'pension:2', status: 'filed', doneOn: '2026-10-25', note: 'Recorded on the workplace pension register.' }),
        ...ALDER_YEAR_IN_PROGRESS,
        added('pension_redeclaration', '2029-10-01', '2030-02-28', 'pension.redeclaration.5m@2026.16', 'Re-declaration of compliance (NEST): within 5 months of the re-enrolment date 1 Oct 2029, the 12th anniversary of the duties start date 1 Oct 2017 (assuming each re-enrolment used the anniversary)', { source: 'pension:1' }),
        added('pension_redeclaration', '2029-10-20', '2030-03-19', 'pension.redeclaration.5m@2026.16', 'Re-declaration of compliance (The People’s Pension, letter code B1C2): within 5 months of the re-enrolment date 20 Oct 2029, the 9th anniversary of the duties start date 20 Oct 2020 (assuming each re-enrolment used the anniversary)', { source: 'pension:2' })
      ]),
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 6, moved 1, closed 1 the pension register shows as done',
        after: {
          added: [
            { deadline: 'Auto-enrolment re-declaration · Re-enrolment 20 Oct 2026 · due 19 Mar 2027', reason: 'due_within_year' },
            ...ALDER_YEAR_IN_PROGRESS_AUDIT,
            { deadline: 'Auto-enrolment re-declaration · Re-enrolment 1 Oct 2029 · due 28 Feb 2030', reason: 'next_after_closed' },
            { deadline: 'Auto-enrolment re-declaration · Re-enrolment 20 Oct 2029 · due 19 Mar 2030', reason: 'next_after_closed' }
          ],
          removed: [],
          changed: [
            { deadline: 'Auto-enrolment re-declaration · Re-enrolment 1 Oct 2026 · due 28 Feb 2027', before: { due_date: '2027-02-27', basis: 'Re-declaration of compliance (NEST): within 5 months of the re-enrolment date 1 Oct 2026, the 9th anniversary of the duties start date 1 Oct 2017 (assuming each re-enrolment used the anniversary)' }, after: { due_date: '2027-02-28', basis: 'Re-declaration of compliance (NEST): within 5 months of the re-enrolment date 1 Oct 2026, the 9th anniversary of the duties start date 1 Oct 2017 (assuming each re-enrolment used the anniversary)' } }
          ]
        }
      }
    }
  },
  {
    name: 'a former client is left alone',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: { ...ALDER_CLIENT, status: 'former_client' },
      facts: { ...ALDER_FACTS, services: [service('accounts'), service('ct600'), service('confirmation_statement')] },
      stored: ALDER_ROWS,
      today: '2026-10-27'
    },
    golden: {
      result: counts({ added: 0, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [],
      audit: null
    }
  },
  {
    name: 'a company dissolved at Companies House is left alone',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: { ...ALDER_CLIENT, companyStatus: 'dissolved' },
      facts: { ...ALDER_FACTS, services: [service('accounts'), service('ct600'), service('confirmation_statement')] },
      stored: ALDER_ROWS,
      today: '2026-10-27'
    },
    golden: {
      result: counts({ added: 0, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [],
      audit: null
    }
  },
  {
    name: 'imported, manual and closed rows keep their keys and are never changed',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: ALDER_FACTS,
      stored: [
        row(3, 'vat_return', '2024-06-30', '2024-08-07', '', 'From the workbook', { origin: 'imported' }),
        row(2, 'vat_return', '2025-12-31', '2026-02-07', '', 'From the workbook', { origin: 'imported' }),
        row(7, 'vat_return', '2026-09-30', '2026-11-01', 'vat.1m7d@2026.01', 'An older reading', { status: 'filed' }),
        row(5, 'accounts', '2026-03-31', '2026-12-30', 'accounts.9m@2026.01', 'An older reading', { status: 'filed' }),
        row(1, 'vat_return', '2026-12-31', '2027-02-07', '', 'From the workbook', { origin: 'imported' }),
        row(4, 'ct600', '2026-03-31', '2027-03-30', '', 'Added by hand', { origin: 'manual' }),
        row(6, 'confirmation_statement', '2027-06-02', '2027-06-16', 'cs.14d@2026.01', 'An older reading', { status: 'not_needed' })
      ],
      today: '2026-10-27'
    },
    // Since P7.28 the year in progress is added too, and the confirmation statement after the one marked not needed (rule (c)).
    golden: {
      result: counts({ added: 7 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: givenTo(SAM, [
        added('ct_payment', '2026-03-31', '2027-01-01', 'ct_payment.9m1d@2026.16', 'Corporation Tax for the period ending 31 Mar 2026: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)'),
        added('vat_return', '2027-03-31', '2027-05-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 31 Mar 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
        added('vat_return', '2027-06-30', '2027-08-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 30 Jun 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)')
      ]).concat(ALDER_YEAR_IN_PROGRESS, givenTo(SAM, [
        added('confirmation_statement', '2028-06-02', '2028-06-16', 'confirmation_statement.14d@2026.16', 'Confirmation statement made up to 2 Jun 2028, the anniversary of incorporation: within 14 days (Companies House)')
      ])),
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 7',
        after: {
          added: [
            { deadline: 'Corporation Tax payment · Year ending 31 Mar 2026 · due 1 Jan 2027', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 31 Mar 2027 · due 7 May 2027', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 30 Jun 2027 · due 7 Aug 2027', reason: 'due_within_year' },
            ...ALDER_YEAR_IN_PROGRESS_AUDIT,
            { deadline: 'Confirmation statement · Made up to 2 Jun 2028 · due 16 Jun 2028', reason: 'next_after_closed' }
          ],
          removed: [],
          changed: []
        }
      }
    }
  },
  {
    name: 'an old open row keeps the range open back to its period',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: ALDER_FACTS,
      stored: [
        row(10, 'accounts', '2023-03-31', '2023-12-30', 'accounts.private.9m@2026.16', 'Accounts for the year ending 31 Mar 2023: 9 months after the year end (private company, Companies House)'),
        row(11, 'vat_return', '2024-02-29', '2024-04-07', 'vat.1m7d@2026.01', 'Not a quarter end'),
        row(9, 'vat_return', '2024-03-31', '2024-05-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 31 Mar 2024: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
        ...ALDER_ROWS
      ],
      today: '2026-10-27'
    },
    // Before P7.23 the overdue row 11 the rules no longer give was deleted; now it is retired.
    // Since P7.28 the year in progress is added too (a database from before it).
    golden: {
      result: counts({ added: 3, removed: 1, retired: 1, updated: 1 }),
      removed: [],
      retired: [
        { id: 11, status: 'not_needed', rule: 'retired:vat.1m7d@2026.01', reason: 'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it is overdue.' }
      ],
      updated: [
        { id: 10, dueDate: '2023-12-31', basis: 'Accounts for the year ending 31 Mar 2023: 9 months after the year end (private company, Companies House)', rule: 'accounts.private.9m@2026.16', periodStart: null, taxYear: null }
      ],
      closed: [],
      inserted: ALDER_YEAR_IN_PROGRESS,
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 3, kept 1 that no longer applied as not needed, moved 1',
        after: {
          added: ALDER_YEAR_IN_PROGRESS_AUDIT,
          removed: [],
          changed: [
            { deadline: 'Annual accounts · Year ending 31 Mar 2023 · due 31 Dec 2023', before: { due_date: '2023-12-30', basis: 'Accounts for the year ending 31 Mar 2023: 9 months after the year end (private company, Companies House)' }, after: { due_date: '2023-12-31', basis: 'Accounts for the year ending 31 Mar 2023: 9 months after the year end (private company, Companies House)' } }
          ],
          retired: [
            'VAT return · Period ending 29 Feb 2024 · due 7 Apr 2024'
          ]
        }
      }
    }
  },
  {
    name: 'the window runs from 31 days back to 365 days ahead, both inclusive',
    clientName: 'Elm Florists Ltd',
    input: {
      client: CURRENT,
      facts: {
        type: 'company',
        yearEnd: null,
        incorporationDate: '2014-10-24',
        companyNumber: '09876543',
        vatStagger: '3',
        services: [service('vat'), service('confirmation_statement')],
        payrollSchemes: [],
        pensions: [],
        sa: null
      },
      stored: [],
      today: '2026-11-07'
    },
    golden: {
      result: counts({ added: 7, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [
        added('vat_return', '2026-08-31', '2026-10-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 31 Aug 2026: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('confirmation_statement', '2026-10-24', '2026-11-07', 'confirmation_statement.14d@2026.16', 'Confirmation statement made up to 24 Oct 2026, the anniversary of incorporation: within 14 days (Companies House)'),
        added('vat_return', '2026-11-30', '2027-01-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 30 Nov 2026: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('vat_return', '2027-02-28', '2027-04-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 28 Feb 2027: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('vat_return', '2027-05-31', '2027-07-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 31 May 2027: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('vat_return', '2027-08-31', '2027-10-07', 'vat.1m7d@2026.16', 'VAT return for the quarter ending 31 Aug 2027: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('confirmation_statement', '2027-10-24', '2027-11-07', 'confirmation_statement.14d@2026.16', 'Confirmation statement made up to 24 Oct 2027, the anniversary of incorporation: within 14 days (Companies House)')
      ],
      audit: {
        summary: 'Worked out Elm Florists Ltd’s deadlines again: added 7',
        after: {
          added: [
            { deadline: 'VAT return · Period ending 31 Aug 2026 · due 7 Oct 2026', reason: 'due_within_year' },
            { deadline: 'Confirmation statement · Made up to 24 Oct 2026 · due 7 Nov 2026', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 30 Nov 2026 · due 7 Jan 2027', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 28 Feb 2027 · due 7 Apr 2027', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 31 May 2027 · due 7 Jul 2027', reason: 'due_within_year' },
            { deadline: 'VAT return · Period ending 31 Aug 2027 · due 7 Oct 2027', reason: 'due_within_year' },
            { deadline: 'Confirmation statement · Made up to 24 Oct 2027 · due 7 Nov 2027', reason: 'due_within_year' }
          ],
          removed: [],
          changed: []
        }
      }
    }
  },
  {
    name: 'payroll for each PAYE scheme, and P11D',
    clientName: 'Birch Builders Ltd',
    input: {
      client: CURRENT,
      facts: BIRCH_FACTS,
      stored: [],
      today: '2026-10-27'
    },
    golden: {
      result: counts({ added: 3, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: BIRCH_ADDED,
      audit: {
        summary: 'Worked out Birch Builders Ltd’s deadlines again: added 3',
        after: {
          added: [
            { deadline: 'Payroll year end · Tax year 2026-27 · due 19 Apr 2027', reason: 'due_within_year' },
            { deadline: 'Payroll year end · Tax year 2026-27 · due 19 Apr 2027', reason: 'due_within_year' },
            { deadline: 'P11D and P11D(b) · Tax year 2026-27 · due 6 Jul 2027', reason: 'due_within_year' }
          ],
          removed: [],
          changed: []
        }
      }
    }
  },
  {
    name: 'a PAYE scheme closes: its rows go',
    clientName: 'Birch Builders Ltd',
    input: {
      client: CURRENT,
      facts: { ...BIRCH_FACTS, payrollSchemes: [BIRCH_FACTS.payrollSchemes[0], { ...BIRCH_FACTS.payrollSchemes[1], status: 'closed' }] },
      stored: stored(BIRCH_ADDED, [1, 2, 3]),
      today: '2026-10-27'
    },
    golden: {
      result: counts({ added: 0, removed: 1, updated: 0, closedByRegister: 0 }),
      removed: [2],
      updated: [],
      closed: [],
      inserted: [],
      audit: {
        summary: 'Worked out Birch Builders Ltd’s deadlines again: removed 1 that no longer applied',
        after: {
          added: [],
          removed: [
            'Payroll year end · Tax year 2026-27 · due 19 Apr 2027'
          ],
          changed: []
        }
      }
    }
  },
  {
    name: 'Self Assessment and MTD for Income Tax',
    clientName: 'Ann Ash',
    input: {
      client: CURRENT,
      facts: {
        type: 'individual',
        yearEnd: null,
        incorporationDate: null,
        companyNumber: null,
        vatStagger: null,
        services: [service('self_assessment'), service('mtd_income_tax')],
        payrollSchemes: [],
        pensions: [],
        sa: { status: 'registered', filingRoutes: ['own_agent'] }
      },
      stored: [],
      today: '2026-10-27'
    },
    // Since P7.28 the return for 2026-27, under way since 6 April, is added too; MTD updates still come only within the year.
    golden: {
      result: counts({ added: 6 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [
        added('mtd_update', '2026-10-05', '2026-11-07', 'mtd.7th@2026.16', 'MTD for Income Tax quarterly update for 6 Jul 2026 to 5 Oct 2026 (2026-27): by 7 Nov 2026', { periodStart: '2026-07-06', taxYear: '2026-27' }),
        added('self_assessment', '2026-04-05', '2027-01-31', 'sa.31jan@2026.16', 'Self Assessment return for 2025-26: online by 31 January after the tax year', { taxYear: '2025-26' }),
        added('mtd_update', '2027-01-05', '2027-02-07', 'mtd.7th@2026.16', 'MTD for Income Tax quarterly update for 6 Oct 2026 to 5 Jan 2027 (2026-27): by 7 Feb 2027', { periodStart: '2026-10-06', taxYear: '2026-27' }),
        added('mtd_update', '2027-04-05', '2027-05-07', 'mtd.7th@2026.16', 'MTD for Income Tax quarterly update for 6 Jan 2027 to 5 Apr 2027 (2026-27): by 7 May 2027', { periodStart: '2027-01-06', taxYear: '2026-27' }),
        added('mtd_update', '2027-07-05', '2027-08-07', 'mtd.7th@2026.16', 'MTD for Income Tax quarterly update for 6 Apr 2027 to 5 Jul 2027 (2027-28): by 7 Aug 2027', { periodStart: '2027-04-06', taxYear: '2027-28' }),
        added('self_assessment', '2027-04-05', '2028-01-31', 'sa.31jan@2026.16', 'Self Assessment return for 2026-27: online by 31 January after the tax year', { taxYear: '2026-27' })
      ],
      audit: {
        summary: 'Worked out Ann Ash’s deadlines again: added 6',
        after: {
          added: [
            { deadline: 'MTD quarterly update · 6 Jul 2026 to 5 Oct 2026 · due 7 Nov 2026', reason: 'due_within_year' },
            { deadline: 'Self Assessment return · Tax year 2025-26 · due 31 Jan 2027', reason: 'due_within_year' },
            { deadline: 'MTD quarterly update · 6 Oct 2026 to 5 Jan 2027 · due 7 Feb 2027', reason: 'due_within_year' },
            { deadline: 'MTD quarterly update · 6 Jan 2027 to 5 Apr 2027 · due 7 May 2027', reason: 'due_within_year' },
            { deadline: 'MTD quarterly update · 6 Apr 2027 to 5 Jul 2027 · due 7 Aug 2027', reason: 'due_within_year' },
            { deadline: 'Self Assessment return · Tax year 2026-27 · due 31 Jan 2028', reason: 'period_started' }
          ],
          removed: [],
          changed: []
        }
      }
    }
  },
  {
    name: 'a partnership return',
    clientName: 'Cedar & Co',
    input: {
      client: CURRENT,
      facts: {
        type: 'partnership',
        yearEnd: null,
        incorporationDate: null,
        companyNumber: null,
        vatStagger: null,
        services: [service('partnership_return')],
        payrollSchemes: [],
        pensions: [],
        sa: null
      },
      stored: [],
      today: '2026-10-27'
    },
    // Since P7.28 the return for 2026-27, under way since 6 April, is added too.
    golden: {
      result: counts({ added: 2 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [
        added('partnership_return', '2026-04-05', '2027-01-31', 'sa800.31jan@2026.16', 'Partnership return (SA800) for 2025-26: online by 31 January after the tax year', { taxYear: '2025-26' }),
        added('partnership_return', '2027-04-05', '2028-01-31', 'sa800.31jan@2026.16', 'Partnership return (SA800) for 2026-27: online by 31 January after the tax year', { taxYear: '2026-27' })
      ],
      audit: {
        summary: 'Worked out Cedar & Co’s deadlines again: added 2',
        after: {
          added: [
            { deadline: 'Partnership return · Tax year 2025-26 · due 31 Jan 2027', reason: 'due_within_year' },
            { deadline: 'Partnership return · Tax year 2026-27 · due 31 Jan 2028', reason: 'period_started' }
          ],
          removed: [],
          changed: []
        }
      }
    }
  },
  {
    name: 'a trust return',
    clientName: 'Dunmore Family Trust',
    input: {
      client: CURRENT,
      facts: {
        type: 'trust',
        yearEnd: null,
        incorporationDate: null,
        companyNumber: null,
        vatStagger: null,
        services: [service('trust_return')],
        payrollSchemes: [],
        pensions: [],
        sa: null
      },
      stored: [],
      today: '2026-10-27'
    },
    // Since P7.28 the return for 2026-27, under way since 6 April, is added too.
    golden: {
      result: counts({ added: 2 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [
        added('trust_return', '2026-04-05', '2027-01-31', 'sa900.31jan@2026.16', 'Trust and estate return (SA900) for 2025-26: online by 31 January after the tax year', { taxYear: '2025-26' }),
        added('trust_return', '2027-04-05', '2028-01-31', 'sa900.31jan@2026.16', 'Trust and estate return (SA900) for 2026-27: online by 31 January after the tax year', { taxYear: '2026-27' })
      ],
      audit: {
        summary: 'Worked out Dunmore Family Trust’s deadlines again: added 2',
        after: {
          added: [
            { deadline: 'Trust and estate return · Tax year 2025-26 · due 31 Jan 2027', reason: 'due_within_year' },
            { deadline: 'Trust and estate return · Tax year 2026-27 · due 31 Jan 2028', reason: 'period_started' }
          ],
          removed: [],
          changed: []
        }
      }
    }
  }
]

describe('planDeadlineChanges', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('gives the decisions applyFacts made before the planner: %s', (_, c) => {
    expect(carriedOut(planDeadlineChanges(c.input), c.clientName)).toEqual(c.golden)
  })

  it('takes each stored row in the order it was read, updating before closing, then adds in the rules’ order', () => {
    const steps = (name: string): Array<[string, number | string]> =>
      planDeadlineChanges(CASES.find((c) => c.name === name)!.input).steps.map((s) => [s.action, s.action === 'insert' ? `${s.kind}|${s.periodEnd}|${s.source}` : s.id])
    const yearInProgress: Array<[string, string]> = [
      ['insert', 'accounts|2027-03-31|'],
      ['insert', 'ct_payment|2027-03-31|'],
      ['insert', 'ct600|2027-03-31|']
    ]
    expect(steps('the pension register closes a re-declaration made and files a new one')).toEqual([
      ['update', 9],
      ['close', 9],
      ['insert', 'pension_redeclaration|2026-10-20|pension:2'],
      ...yearInProgress,
      ['insert', 'pension_redeclaration|2029-10-01|pension:1'],
      ['insert', 'pension_redeclaration|2029-10-20|pension:2']
    ])
    expect(steps('an old open row keeps the range open back to its period')).toEqual([['update', 10], ['retire', 11], ...yearInProgress])
    expect(steps('a year-end edit moves the periods, keeping the filed accounts')).toEqual([
      ['move', 2],
      ['move', 3],
      ['insert', 'accounts|2026-06-30|'],
      ['insert', 'accounts|2027-06-30|'],
      ['insert', 'ct_payment|2027-06-30|'],
      ['insert', 'ct600|2027-06-30|']
    ])
  })

  it('is pure: it changes nothing it is given, and the same input always gives the same plan', () => {
    for (const c of CASES) {
      const before = structuredClone(c.input)
      const plan = planDeadlineChanges(c.input)
      expect(c.input).toEqual(before)
      expect(planDeadlineChanges(structuredClone(c.input))).toEqual(plan)
    }
  })
})

// ── What P7.23 changed ──────────────────────────────────────────────────────

/** A step in short: the action, the row's id (or an added row's key), and the values that matter here. */
const brief = (step: DeadlineStep): Array<string | number | null> => {
  switch (step.action) {
    case 'insert':
      return [step.action, `${step.kind}|${step.periodEnd}|${step.source}`, step.dueDate]
    case 'move':
      return [step.action, step.id, step.periodEnd, step.dueDate]
    case 'update':
    case 'revive':
      return [step.action, step.id, step.dueDate, step.rule]
    case 'retire':
      return [step.action, step.id, step.rule]
    case 'remove':
      return [step.action, step.id]
    case 'close':
      return [step.action, step.id, step.doneOn]
    case 'reinstate':
      return [step.action, step.id]
    case 'adopt':
      return [step.action, step.id, step.dueDate, step.rule, step.clearHistoric ? 'from history' : 'live']
    case 'rekey':
      return [step.action, step.id, step.periodEnd, step.dueDate]
    case 'supersede':
      return [step.action, step.id]
    case 'file':
    case 'refile':
      return [step.action, step.id, step.doneOn]
    case 'claim':
      return [step.action, step.id, step.source]
  }
}

/** Alder with only VAT returns. */
const ALDER_VAT_ONLY: DeadlineFacts = { ...ALDER_FACTS, services: [service('vat')] }
const NO_VAT: DeadlineFacts = { ...ALDER_FACTS, services: [service('accounts'), service('ct600'), service('confirmation_statement')] }

describe('planDeadlineChanges: a touched row is retired, not deleted (P7.23)', () => {
  it('retires an open row the rules no longer give when it has a note, was given away by hand, has something linked or is overdue, and deletes an untouched one', () => {
    // VAT stops on 10 Nov 2026: row 4 (due 7 Nov) is overdue and has a note; 5 was given to someone else; 6 has an HMRC submission; 7 is untouched (left with nobody is not a hand assignment).
    const plan = planDeadlineChanges({
      client: ALDER_CLIENT,
      facts: NO_VAT,
      stored: changed(ALDER_ROWS_NOW, { 4: { note: 'Waiting for the bank statements' }, 5: { assigneeId: 9 }, 6: { linkedBy: ['an HMRC submission'] }, 7: { assigneeId: null } }),
      today: '2026-11-10'
    })
    expect(plan.steps.map(brief)).toEqual([
      ['retire', 4, 'retired:vat.1m7d@2026.16'],
      ['retire', 5, 'retired:vat.1m7d@2026.16'],
      ['retire', 6, 'retired:vat.1m7d@2026.16'],
      ['remove', 7]
    ])
    const reasons = plan.steps.flatMap((s) => (s.action === 'retire' ? [[s.id, s.reason]] : []))
    expect(reasons).toEqual([
      [4, 'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it has a note and is overdue.'],
      [5, 'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it was given to someone by hand.'],
      [6, 'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it has an HMRC submission linked to it.']
    ])
    expect(plan.counts).toEqual(counts({ removed: 4, retired: 3 }))
    expect(plan.audit).toEqual({
      summary: 'removed 1 that no longer applied, kept 3 that no longer applied as not needed',
      added: [],
      removed: ['VAT return · Period ending 30 Jun 2027 · due 7 Aug 2027'],
      changed: [],
      retired: ['VAT return · Period ending 30 Sep 2026 · due 7 Nov 2026', 'VAT return · Period ending 31 Dec 2026 · due 7 Feb 2027', 'VAT return · Period ending 31 Mar 2027 · due 7 May 2027']
    })
  })

  it('brings a retired row back as the same row when the rules give its key again, however long ago it was due', () => {
    const retired = { status: 'not_needed' as const, rule: 'retired:vat.1m7d@2026.16' }
    const rows = [
      row(20, 'vat_return', '2026-06-30', '2026-08-07', 'vat.1m7d@2026.16', 'Filed', { status: 'filed', assigneeId: SAM }),
      ...changed(ALDER_ROWS.filter((r) => r.kind === 'vat_return' && r.id !== 7), { 4: retired, 5: retired }),
      // Marked not needed by a person: never brought back.
      row(21, 'vat_return', '2027-06-30', '2027-08-07', 'vat.1m7d@2026.16', 'Dormant', { status: 'not_needed', assigneeId: SAM })
    ]
    // On 10 Jan 2027 row 4 was due 64 days ago, beyond the 31 days a new row may be: it comes back all the same.
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_VAT_ONLY, stored: rows, today: '2027-01-10' })
    expect(plan.steps.map(brief)).toEqual([
      ['revive', 4, '2026-11-07', 'vat.1m7d@2026.16'],
      ['revive', 5, '2027-02-07', 'vat.1m7d@2026.16'],
      ['insert', 'vat_return|2027-09-30|', '2027-11-07']
    ])
    expect(plan.counts).toEqual(counts({ added: 3, revived: 2 }))
    expect(plan.audit?.summary).toBe('added 1, brought back 2 that apply again')
    expect(plan.audit?.revived).toEqual(['VAT return · Period ending 30 Sep 2026 · due 7 Nov 2026', 'VAT return · Period ending 31 Dec 2026 · due 7 Feb 2027'])
    // Deleted instead, the same period would not come back: it is too long overdue to be added.
    const deleted = planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_VAT_ONLY, stored: rows.filter((r) => r.id !== 4), today: '2027-01-10' })
    expect(deleted.steps.map(brief)).not.toContainEqual(expect.arrayContaining(['vat_return|2026-09-30|']))
  })

  it('reads a retired row’s period as part of the range, so an old one can still come back', () => {
    const old = row(30, 'vat_return', '2024-06-30', '2024-08-07', 'retired:vat.1m7d@2026.16', 'Retired', { status: 'not_needed' })
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_VAT_ONLY, stored: [old, ...ALDER_ROWS.filter((r) => r.kind === 'vat_return')], today: '2026-10-27' })
    expect(plan.steps.map(brief)).toEqual([['revive', 30, '2024-08-07', 'vat.1m7d@2026.16']])
  })
})

describe('planDeadlineChanges: period rows move in place (P7.23)', () => {
  it('moves a confirmation statement onto its new date, keeping the row', () => {
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: { ...ALDER_FACTS, incorporationDate: '2014-06-20' }, stored: ALDER_ROWS_NOW, today: '2026-10-27' })
    expect(plan.steps.map(brief)).toEqual([['move', 8, '2027-06-20', '2027-07-04']])
    expect(plan.counts).toEqual(counts({ updated: 1, moved: 1 }))
    expect(plan.audit?.summary).toBe('moved 1')
    expect(plan.audit?.moved).toEqual([
      {
        deadline: 'Confirmation statement · Made up to 20 Jun 2027 · due 4 Jul 2027',
        before: { period_end: '2027-06-02', due_date: '2027-06-16', basis: 'Confirmation statement made up to 2 Jun 2027, the anniversary of incorporation: within 14 days (Companies House)' },
        after: { period_end: '2027-06-20', due_date: '2027-07-04', basis: 'Confirmation statement made up to 20 Jun 2027, the anniversary of incorporation: within 14 days (Companies House)' }
      }
    ])
  })

  it('never moves a row onto a key already stored, in any origin or status', () => {
    const imported = row(40, 'ct600', '2026-06-30', '2027-06-30', '', 'From the workbook', { origin: 'imported' })
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: { ...ALDER_FACTS, yearEnd: { month: 6, day: 30 } }, stored: [...changed(ALDER_ROWS_NOW, { 1: { status: 'filed' } }), imported], today: '2026-10-27' })
    // The year in progress (rows 9 to 11, P7.28) moves onto the year to 30 Jun 2027, which it shares most with.
    expect(plan.steps.map(brief)).toEqual([
      ['move', 2, '2026-06-30', '2027-04-01'],
      ['remove', 3],
      ['move', 9, '2027-06-30', '2028-03-31'],
      ['move', 10, '2027-06-30', '2028-04-01'],
      ['move', 11, '2027-06-30', '2028-06-30'],
      ['insert', 'accounts|2026-06-30|', '2027-03-31']
    ])
  })

  it('moves one to one, the largest overlap first, whatever order the rows were read in', () => {
    // A year end moved to 31 Dec leaves one CT600 to take: the period to 31 Dec 2025 shares 275 days with the year to 31 Mar 2026, and 90 with the year to 31 Mar 2025 (overdue, so kept).
    const older = row(30, 'ct600', '2025-03-31', '2026-03-31', 'ct600.12m@2026.16', 'Corporation Tax return for the period ending 31 Mar 2025: 12 months after the period end', { assigneeId: SAM })
    const newer = ALDER_ROWS.find((r) => r.id === 3)!
    const input = (stored: StoredDeadline[]): DeadlinePlanInput => ({ client: ALDER_CLIENT, facts: { ...ALDER_FACTS, yearEnd: { month: 12, day: 31 }, services: [service('ct600')] }, stored, today: '2026-10-27' })
    // (The CT600 service gives the CT payments too; none is stored, so they are added, with the CT600 for the year to 31 Dec 2026, under way.)
    const payments = [
      ['insert', 'ct_payment|2025-12-31|', '2026-10-01'],
      ['insert', 'ct_payment|2026-12-31|', '2027-10-01'],
      ['insert', 'ct600|2026-12-31|', '2027-12-31']
    ]
    expect(planDeadlineChanges(input([older, newer])).steps.map(brief)).toEqual([['retire', 30, 'retired:ct600.12m@2026.16'], ['move', 3, '2025-12-31', '2026-12-31'], ...payments])
    expect(planDeadlineChanges(input([newer, older])).steps.map(brief)).toEqual([['move', 3, '2025-12-31', '2026-12-31'], ['retire', 30, 'retired:ct600.12m@2026.16'], ...payments])
  })

  it('never moves a VAT row: a new stagger replaces the quarters', () => {
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: { ...ALDER_VAT_ONLY, vatStagger: '2' }, stored: ALDER_ROWS.filter((r) => r.kind === 'vat_return'), today: '2026-10-27' })
    expect(plan.steps.filter((s) => s.action === 'move')).toEqual([])
    expect(plan.counts.removed).toBe(4)
    expect(plan.counts.added).toBeGreaterThan(0)
  })
})

describe('planDeadlineChanges: a new version of the rules (P7.23)', () => {
  it('writes the new rule, counts it as reversioned, and writes nothing to the client’s history', () => {
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_FACTS, stored: ALDER_ROWS_NOW.map((r) => ({ ...r, rule: r.rule.replace('@2026.16', '@2026.01') })), today: '2026-10-27' })
    expect(plan.steps.map((s) => s.action)).toEqual(Array(11).fill('update'))
    expect(plan.steps.every((s) => s.action === 'update' && s.rule.endsWith('@2026.16'))).toBe(true)
    expect(plan.counts).toEqual(counts({ reversioned: 11 }))
    expect(plan.audit).toBeNull()
  })

  it('brings rows made under 2026.12 up to periods from anchors with nothing but reversioned, while the accounts on file follow the year end (P7.26)', () => {
    const plan = planDeadlineChanges({
      client: ALDER_CLIENT,
      facts: { ...ALDER_FACTS, accountsOnFile: ['2024-03-31', '2025-03-31', '2026-03-31'] },
      stored: ALDER_ROWS_NOW.map((r) => ({ ...r, rule: r.rule.replace(`@${DEADLINE_RULES_VERSION}`, '@2026.12') })),
      today: '2026-10-27'
    })
    expect(plan.steps.every((s) => s.action === 'update' && s.rule.endsWith(`@${DEADLINE_RULES_VERSION}`))).toBe(true)
    expect(plan.counts).toEqual(counts({ reversioned: 11 }))
    expect(plan.audit).toBeNull()
  })
})

// ── What P7.28 changed ──────────────────────────────────────────────────────

/** The stored rows once applyFacts has carried the plan out, as the next run reads them: rows added take the next ids, in order. */
function storedAfter(rows: readonly StoredDeadline[], plan: DeadlinePlan): StoredDeadline[] {
  let next = Math.max(0, ...rows.map((r) => r.id)) + 1
  const out = new Map<number, StoredDeadline>(rows.map((r) => [r.id, { ...r }]))
  for (const step of plan.steps) {
    if (step.action === 'insert') {
      const { action: _, reason: __, doneOn: ___, ...r } = step
      out.set(next, { ...r, id: next, origin: 'generated', linkedBy: [] })
      next += 1
      continue
    }
    const r = out.get(step.id)!
    if (step.action === 'remove') out.delete(step.id)
    else if (step.action === 'retire') out.set(step.id, { ...r, status: 'not_needed', rule: step.rule })
    else if (step.action === 'close') out.set(step.id, { ...r, status: 'filed', note: r.note ?? step.note })
    else if (step.action === 'reinstate') out.set(step.id, { ...r, historic: false })
    else if (step.action === 'supersede') out.set(step.id, { ...r, status: 'not_needed' })
    else if (step.action === 'refile') out.set(step.id, { ...r, doneOn: step.doneOn, note: step.note, sweptFiled: false })
    else if (step.action === 'file') out.set(step.id, { ...r, status: 'filed', doneOn: step.doneOn, note: r.note ?? step.note, historic: step.clearHistoric ? false : r.historic })
    else if (step.action === 'adopt' || step.action === 'rekey') {
      const { action: _, id: __, clearHistoric, ...values } = step
      out.set(step.id, { ...r, ...values, historic: clearHistoric ? false : r.historic })
    } else {
      const { action, id: _, ...values } = step
      out.set(step.id, { ...r, ...values, ...(action === 'revive' ? { status: 'open' as const } : {}) })
    }
  }
  return [...out.values()]
}

/** The rows added, in short: the key without its source, the due date and the rule it came under. */
const additionsOf = (plan: DeadlinePlan): Array<[string, string, string]> => plan.steps.flatMap((s) => (s.action === 'insert' ? [[`${s.kind}|${s.periodEnd}`, s.dueDate, s.reason] as [string, string, string]] : []))

/** Alder with only its accounts, for the late filer. */
const ALDER_ACCOUNTS_ONLY: DeadlineFacts = { ...ALDER_FACTS, services: [service('accounts')] }

/** The late filer on 31 Oct 2026: its accounts to 31 Mar 2024 were imported as filed that day; those to 31 Mar 2025, due 31 Dec 2025, were never stored (too long overdue when the client was added). */
function lateFiler(extra: StoredDeadline[] = []): StoredDeadline[] {
  const rows = [row(1, 'accounts', '2024-03-31', '2024-12-31', '', 'From the workbook', { origin: 'imported', status: 'filed', assigneeId: SAM }), ...extra]
  return storedAfter(rows, planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_ACCOUNTS_ONLY, stored: rows, today: '2026-10-31' }))
}

describe('planDeadlineChanges: the year in progress (P7.28)', () => {
  it('adds a period under way though due more than a year ahead (rule (b)): a 31 December company gains only its CT600 for 2026, an individual Self Assessment for 2026-27', () => {
    const december: DeadlineFacts = { ...ALDER_FACTS, yearEnd: { month: 12, day: 31 }, vatStagger: null, services: [service('accounts'), service('ct600')] }
    const started = (facts: DeadlineFacts): Array<[string, string, string]> => additionsOf(planDeadlineChanges({ client: CURRENT, facts, stored: [], today: '2026-10-27' })).filter(([, , why]) => why === 'period_started')
    expect(started(december)).toEqual([['ct600|2026-12-31', '2027-12-31', 'period_started']])
    const individual: DeadlineFacts = { type: 'individual', yearEnd: null, incorporationDate: null, companyNumber: null, vatStagger: null, services: [service('self_assessment')], payrollSchemes: [], pensions: [], sa: null }
    expect(started(individual)).toEqual([['self_assessment|2027-04-05', '2028-01-31', 'period_started']])
  })

  it('keeps VAT, CIS and MTD to the year ahead (rule (a) alone): an annual VAT return under way waits until it is due within the year, even straight after a close', () => {
    expect([...WITHIN_YEAR_ONLY]).toEqual(['vat_return', 'cis_return', 'mtd_update'])
    const annual: DeadlineFacts = { ...ALDER_FACTS, vatStagger: 'annual', services: [service('vat')] }
    const filed = row(1, 'vat_return', '2026-03-31', '2026-05-31', 'vat.annual.2m@2026.16', 'Filed', { status: 'filed', assigneeId: SAM })
    const on = (today: string, closed: DeadlinePlanInput['closed'] = null): DeadlinePlan => planDeadlineChanges({ client: ALDER_CLIENT, facts: annual, stored: [filed], today, closed })
    // On 2 Apr 2026 the VAT year to 31 Mar 2027 has started, and the next after the one filed; it is due on 31 May 2027, 424 days ahead.
    expect(on('2026-04-02').steps).toEqual([])
    expect(on('2026-04-02', { id: 1, on: '2026-04-02' }).steps).toEqual([])
    expect(additionsOf(on('2026-05-31'))).toEqual([['vat_return|2027-03-31', '2027-05-31', 'due_within_year']])
  })

  it('adds the next one after the latest closed row though its period has not started (rule (c)): a CT payment paid early', () => {
    const ct: DeadlineFacts = { ...ALDER_FACTS, services: [service('ct600')] }
    const input = (stored: StoredDeadline[]): DeadlinePlanInput => ({ client: ALDER_CLIENT, facts: ct, stored, today: '2027-03-01' })
    const rows = storedAfter([], planDeadlineChanges(input([])))
    expect(rows.map((r) => `${r.kind}|${r.periodEnd}`)).toEqual(['ct600|2026-03-31', 'ct_payment|2027-03-31', 'ct600|2027-03-31'])
    expect(planDeadlineChanges(input(rows)).steps).toEqual([])
    // The payment for the year to 31 Mar 2027 is made early, on 28 Feb 2027: the next one, for a year not started and due in 2029, is added.
    const paid = changed(rows, { 2: { status: 'filed' } })
    const plan = planDeadlineChanges(input(paid))
    expect(additionsOf(plan)).toEqual([['ct_payment|2028-03-31', '2029-01-01', 'next_after_closed']])
    expect(plan.audit?.added).toEqual([{ deadline: 'Corporation Tax payment · Year ending 31 Mar 2028 · due 1 Jan 2029', reason: 'next_after_closed' }])
    // Marked not needed by a person, it counts as closed too.
    expect(additionsOf(planDeadlineChanges(input(changed(rows, { 2: { status: 'not_needed' } }))))).toEqual(additionsOf(plan))
    // A retired row does not count: one kept from an old year end, on a later period the rules don't give, changes nothing.
    const retired = row(9, 'ct_payment', '2028-06-30', '2029-04-01', 'retired:ct_payment.9m1d@2026.16', 'Retired', { status: 'not_needed' })
    expect(additionsOf(planDeadlineChanges(input([...paid, retired])))).toEqual(additionsOf(plan))
  })

  it('keeps the 31-day lookback in a run of its own, and drops it straight after a close: the late filer’s next accounts go on the list live and overdue', () => {
    const rows = lateFiler()
    expect(rows.filter((r) => r.kind === 'accounts').map((r) => [r.periodEnd, r.status])).toEqual([
      ['2024-03-31', 'filed'],
      ['2026-03-31', 'open'],
      ['2027-03-31', 'open']
    ])
    const input: DeadlinePlanInput = { client: ALDER_CLIENT, facts: ALDER_ACCOUNTS_ONLY, stored: rows, today: '2026-10-31' }
    // The background check and the import keep the lookback: the accounts to 31 Mar 2025 were due 10 months ago.
    expect(planDeadlineChanges(input).steps).toEqual([])
    const after = planDeadlineChanges({ ...input, closed: { id: 1, on: '2026-10-31' } })
    expect(after.steps).toEqual([
      {
        action: 'insert',
        reason: 'next_after_closed',
        kind: 'accounts',
        periodEnd: '2025-03-31',
        periodStart: null,
        taxYear: null,
        source: '',
        dueDate: '2025-12-31',
        basis: 'Accounts for the year ending 31 Mar 2025: 9 months after the year end (private company, Companies House)',
        rule: 'accounts.private.9m@2026.16',
        status: 'open',
        assigneeId: SAM,
        doneOn: null,
        note: null
      }
    ])
    expect(after.audit).toEqual({ summary: 'added 1', added: [{ deadline: 'Annual accounts · Year ending 31 Mar 2025 · due 31 Dec 2025', reason: 'next_after_closed' }], removed: [], changed: [] })
    // Only the successor of the row just closed, when it is the latest closed: closing an older one keeps the lookback.
    const older = row(5, 'accounts', '2023-03-31', '2023-12-31', '', 'From the workbook', { origin: 'imported', status: 'filed', assigneeId: SAM })
    expect(planDeadlineChanges({ ...input, stored: [...rows, older], closed: { id: 5, on: '2026-10-31' } }).steps).toEqual([])
  })

  it('puts a historic successor back on the worklist straight after a close, saying why', () => {
    const historic = row(7, 'accounts', '2025-03-31', '2025-12-31', '', 'From the workbook', { origin: 'imported', historic: true })
    const rows = lateFiler([historic])
    const input: DeadlinePlanInput = { client: ALDER_CLIENT, facts: ALDER_ACCOUNTS_ONLY, stored: rows, today: '2026-10-31' }
    expect(planDeadlineChanges(input).steps).toEqual([])
    const after = planDeadlineChanges({ ...input, closed: { id: 1, on: '2026-10-31' } })
    expect(after.steps).toEqual([{ action: 'reinstate', id: 7 }])
    expect(after.counts).toEqual(counts({ added: 1, reinstated: 1 }))
    expect(after.audit).toEqual({
      summary: 'brought 1 back to the worklist: the previous period was filed on 31 Oct 2026',
      added: [],
      removed: [],
      changed: [],
      reinstated: ['Annual accounts · Year ending 31 Mar 2025 · due 31 Dec 2025']
    })
    expect(planDeadlineChanges({ ...input, stored: storedAfter(rows, after) }).steps).toEqual([])
  })

  it('adds nothing whose period opens after the day the business ceased', () => {
    const keys = (ceasedOn: string): string[] => additionsOf(planDeadlineChanges({ client: { ...ALDER_CLIENT, ceasedOn }, facts: ALDER_FACTS, stored: [], today: '2026-10-27' })).map(([key]) => key)
    // The VAT quarters from January open after 31 Dec 2026; the year in progress and the confirmation statement opened before it.
    expect(keys('2026-12-31')).toEqual([
      'vat_return|2026-09-30',
      'accounts|2026-03-31',
      'ct_payment|2026-03-31',
      'vat_return|2026-12-31',
      'ct600|2026-03-31',
      'confirmation_statement|2027-06-02',
      'accounts|2027-03-31',
      'ct_payment|2027-03-31',
      'ct600|2027-03-31'
    ])
    expect(keys('2026-03-31')).toEqual(['accounts|2026-03-31', 'ct_payment|2026-03-31', 'ct600|2026-03-31'])
  })

  it('asks the rules for 42 months ahead, or as far as the latest open row, so no row goes only because time passes', () => {
    const pension: DeadlineFacts = { ...ALDER_FACTS, services: [], pensions: [{ id: 1, provider: 'NEST', letterCode: null, dutiesStartDate: '2016-10-01', declarationDate: null }] }
    // The fifth re-declaration, for 1 Oct 2031: beyond 42 months from 27 Oct 2026, but stored and open.
    const far = deadlineOccurrences(pension, { from: '2031-01-01', to: '2031-12-31' }).find((o) => o.periodEnd === '2031-10-01')!
    const stored = row(1, far.kind, far.periodEnd, far.dueDate, far.rule, far.basis, { source: far.source, assigneeId: SAM })
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: pension, stored: [stored], today: '2026-10-27' }).steps).toEqual([])
    // On a period the rules don't give, the same row goes.
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: pension, stored: [{ ...stored, periodEnd: '2031-10-02' }], today: '2026-10-27' }).steps.map(brief)).toEqual([['remove', 1]])
  })

  it('writes nothing on a second run with the same facts', () => {
    const inputs: DeadlinePlanInput[] = [
      ...CASES.map((c) => c.input),
      { client: ALDER_CLIENT, facts: ALDER_ACCOUNTS_ONLY, stored: lateFiler(), today: '2026-10-31', closed: { id: 1, on: '2026-10-31' } },
      { client: { ...ALDER_CLIENT, ceasedOn: '2026-12-31' }, facts: ALDER_FACTS, stored: [], today: '2026-10-27' }
    ]
    for (const input of inputs) {
      const first = planDeadlineChanges(input)
      expect(planDeadlineChanges({ ...input, stored: storedAfter(input.stored, first), closed: null }).steps).toEqual([])
    }
  })
})

// ── What P7.6 changed ───────────────────────────────────────────────────────

/** Birch with its payroll on its first PAYE scheme alone. */
const ONE_SCHEME: DeadlineFacts = { ...BIRCH_FACTS, services: [service('payroll')], payrollSchemes: [BIRCH_FACTS.payrollSchemes[0]] }
/** Birch with its payroll on both PAYE schemes. */
const TWO_SCHEMES: DeadlineFacts = { ...BIRCH_FACTS, services: [service('payroll')] }
/** Birch with one pension, its duties starting on 1 Oct 2017 (re-enrolment every three years from it). */
const ONE_PENSION: DeadlineFacts = { ...BIRCH_FACTS, services: [], payrollSchemes: [], pensions: [{ id: 4, provider: 'NEST', letterCode: null, dutiesStartDate: '2017-10-01', declarationDate: null }] }

/** The workbook's payroll year end for 2026-27, as the import stores it: no register, open, given to Sam. */
const importedYearEnd = (extra: RowExtra = {}): StoredDeadline =>
  row(1, 'payroll_year_end', '2027-04-05', '2027-04-19', 'workbook', 'From the workbook', { origin: 'imported', taxYear: '2026-27', assigneeId: SAM, ...extra })

describe('planDeadlineChanges: one row per obligation when the rules key it to a register (P7.6)', () => {
  it('takes the imported payroll year end as the one PAYE scheme’s instead of adding a second row, and a second run changes nothing', () => {
    const input: DeadlinePlanInput = { client: ALDER_CLIENT, facts: ONE_SCHEME, stored: [importedYearEnd()], today: '2026-10-27' }
    // Without it, the rules would add the scheme's own row on the same tax year (DC-12).
    expect(additionsOf(planDeadlineChanges({ ...input, stored: [] }))).toEqual([['payroll_year_end|2027-04-05', '2027-04-19', 'due_within_year']])
    const plan = planDeadlineChanges(input)
    expect(plan.steps).toEqual([{ action: 'claim', id: 1, source: 'payroll:1' }])
    expect(plan.counts).toEqual(counts({}))
    expect(plan.audit).toEqual({ summary: 'linked 1 imported deadline to its PAYE scheme', added: [], removed: [], changed: [], linked: ['Payroll year end · Tax year 2026-27 · due 19 Apr 2027'] })
    const after = storedAfter(input.stored, plan)
    // The same row, still imported and as the workbook gave it, now on the scheme's key.
    expect(after).toEqual([{ ...importedYearEnd(), source: 'payroll:1' }])
    expect(planDeadlineChanges({ ...input, stored: after }).steps).toEqual([])
  })

  it('leaves the imported row as it is with two PAYE schemes, since it could be either’s, and adds each scheme’s own', () => {
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: TWO_SCHEMES, stored: [importedYearEnd()], today: '2026-10-27' })
    expect(plan.steps.map(brief)).toEqual([
      ['insert', 'payroll_year_end|2027-04-05|payroll:1', '2027-04-19'],
      ['insert', 'payroll_year_end|2027-04-05|payroll:2', '2027-04-19']
    ])
    expect(plan.audit?.linked).toBeUndefined()
  })

  it('claims nothing when the scheme’s own row is already stored beside the imported one, and nothing from a row with a register or one the rules made', () => {
    const own = row(2, 'payroll_year_end', '2027-04-05', '2027-04-19', `payroll_year_end.19apr@${DEADLINE_RULES_VERSION}`, 'Generated', { taxYear: '2026-27', source: 'payroll:1', assigneeId: SAM })
    const rules = deadlineOccurrences(ONE_SCHEME, { from: '2027-04-05', to: '2027-04-05' })[0]
    const theirs = { ...own, basis: rules.basis, rule: rules.rule }
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: ONE_SCHEME, stored: [importedYearEnd(), theirs], today: '2026-10-27' }).steps).toEqual([])
    // A generated row with no register is the rules' own (payroll with no scheme): it goes as any row the rules no longer give, and the scheme's is added.
    const generated = { ...importedYearEnd({ origin: 'generated', rule: rules.rule }), basis: rules.basis }
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: ONE_SCHEME, stored: [generated], today: '2026-10-27' }).steps.map(brief)).toEqual([
      ['remove', 1],
      ['insert', 'payroll_year_end|2027-04-05|payroll:1', '2027-04-19']
    ])
  })

  it('takes a filed imported re-declaration as the one pension’s, so no open row stands beside it, and the next one follows it (rule (c))', () => {
    const filed = row(1, 'pension_redeclaration', '2026-10-01', '2027-02-28', 'workbook', 'From the workbook', { origin: 'imported', status: 'filed', doneOn: '2026-10-15', assigneeId: SAM })
    const input: DeadlinePlanInput = { client: ALDER_CLIENT, facts: ONE_PENSION, stored: [filed], today: '2026-10-27' }
    const plan = planDeadlineChanges(input)
    expect(plan.steps.map(brief)).toEqual([
      ['claim', 1, 'pension:4'],
      ['insert', 'pension_redeclaration|2029-10-01|pension:4', '2030-02-28']
    ])
    expect(additionsOf(plan)).toEqual([['pension_redeclaration|2029-10-01', '2030-02-28', 'next_after_closed']])
    expect(plan.audit?.summary).toBe('linked 1 imported deadline to its pension, added 1')
    const after = storedAfter(input.stored, plan)
    expect(after.find((r) => r.id === 1)).toEqual({ ...filed, source: 'pension:4' })
    expect(planDeadlineChanges({ ...input, stored: after }).steps).toEqual([])
  })
})

// ── HMRC's periods (P8.55) ──────────────────────────────────────────────────

const V = DEADLINE_RULES_VERSION

/** An obligation from HMRC: open, or fulfilled when it has a received date. */
const ob = (start: string, end: string, due: string, received: string | null = null, marker: HmrcObligation['marker'] = null): HmrcObligation => ({
  start,
  end,
  due,
  status: received ? 'fulfilled' : 'open',
  received,
  marker
})

/** Alder's four quarters of 2026 from HMRC: the first two received, the last two outstanding, fetched in full for the year. */
const ALDER_2026: HmrcObligation[] = [
  ob('2026-01-01', '2026-03-31', '2026-05-07', '2026-05-02'),
  ob('2026-04-01', '2026-06-30', '2026-08-07', '2026-08-05'),
  ob('2026-07-01', '2026-09-30', '2026-11-07'),
  ob('2026-10-01', '2026-12-31', '2027-02-07')
]

const feed = (obligations: HmrcObligation[], extra: Partial<HmrcFeed> = {}): HmrcFeed => ({ state: 'ok', complete: { from: '2026-01-01', to: '2026-12-31' }, obligations, ...extra })
/** Alder with VAT only, and HMRC's feed. */
const withFeed = (f: HmrcFeed, facts: DeadlineFacts = ALDER_VAT_ONLY): DeadlineFacts => ({ ...facts, hmrc: { vat: f } })

/** The occurrence the facts give for one VAT period end. */
const vatPeriod = (facts: DeadlineFacts, end: string): DeadlineOccurrence =>
  deadlineOccurrences(facts, { from: '2024-01-01', to: '2030-12-31' }).find((o) => o.kind === 'vat_return' && o.periodEnd === end)!

/** A stored VAT row as the rules (without HMRC) made it. */
const ruleRow = (id: number, end: string, extra: RowExtra = {}): StoredDeadline => {
  const o = vatPeriod(ALDER_VAT_ONLY, end)
  return row(id, 'vat_return', o.periodEnd, o.dueDate, o.rule, o.basis, { assigneeId: SAM, ...extra })
}

/** A stored row exactly as an HMRC period gives it. */
const hmrcRow = (id: number, facts: DeadlineFacts, end: string, extra: RowExtra = {}): StoredDeadline => {
  const o = vatPeriod(facts, end)
  return row(id, 'vat_return', o.periodEnd, o.dueDate, o.rule, o.basis, { periodStart: o.periodStart, assigneeId: SAM, ...extra })
}

const flagsOf = (plan: DeadlinePlan): Array<[string, number | null]> => (plan.hmrc?.flags ?? []).map((f) => [f.code, f.deadlineId])

describe('matchSlots (P8.55)', () => {
  const period = (end: string, kind: DeadlineKind = 'vat_return', taxYear: string | null = null) => ({ kind, periodEnd: end, source: '', taxYear })

  it('takes the exact key first, then the nearest end within 10 days, one to one', () => {
    const rows = [
      row(1, 'vat_return', '2026-04-05', '2026-05-12', 'vat.1m7d@x', ''),
      row(2, 'vat_return', '2026-03-31', '2026-05-07', 'vat.1m7d@x', ''),
      row(3, 'vat_return', '2026-07-04', '2026-08-11', 'vat.1m7d@x', ''),
      row(4, 'vat_return', '2026-07-02', '2026-08-09', 'vat.1m7d@x', ''),
      row(5, 'vat_return', '2026-10-11', '2026-11-18', 'vat.1m7d@x', '')
    ]
    // 31 Mar: row 2 on the key, not row 1 five days off. 30 Jun: row 4 (2 days) before row 3 (4 days). 30 Sep: row 5 is 11 days off, so nothing.
    expect([...matchSlots([period('2026-03-31'), period('2026-06-30'), period('2026-09-30')], rows)]).toEqual([
      [0, 1],
      [1, 3]
    ])
  })

  it('matches manual and retired rows only on the exact key, and never another kind', () => {
    const rows = [
      row(1, 'vat_return', '2026-03-28', '2026-05-05', '', '', { origin: 'manual' }),
      row(2, 'vat_return', '2026-06-27', '2026-08-04', 'retired:vat.1m7d@x', '', { status: 'not_needed' }),
      row(3, 'vat_return', '2026-09-30', '2026-11-07', '', '', { origin: 'manual' }),
      row(4, 'mtd_update', '2026-12-31', '2027-02-05', '', '')
    ]
    expect([...matchSlots([period('2026-03-31'), period('2026-06-30'), period('2026-09-30'), period('2026-12-31')], rows)]).toEqual([[2, 2]])
  })

  it('takes the tax year as the slot for Self Assessment', () => {
    const rows = [row(1, 'self_assessment', '2026-04-05', '2027-01-31', 'sa.31jan@x', '', { taxYear: '2025-26' }), row(2, 'self_assessment', '2027-04-05', '2028-01-31', 'sa.31jan@x', '', { taxYear: '2026-27' })]
    expect([...matchSlots([period('2027-01-31', 'self_assessment', '2026-27')], rows)]).toEqual([[0, 1]])
    expect([...matchSlots([period('2027-01-31', 'self_assessment', '2024-25')], rows)]).toEqual([])
  })
})

describe('insideWindow and the filing grace (P8.55)', () => {
  const window = { from: '2026-01-01', to: '2026-12-31' }
  it('takes a period as inside only when it starts on or after from and ends on or before to; with no start, when it ends a period length after from', () => {
    expect(insideWindow({ periodStart: '2026-01-01', periodEnd: '2026-03-31' }, window, 3)).toBe(true)
    expect(insideWindow({ periodStart: '2025-12-01', periodEnd: '2026-02-28' }, window, 3)).toBe(false)
    expect(insideWindow({ periodStart: '2026-10-01', periodEnd: '2027-01-31' }, window, 3)).toBe(false)
    expect(insideWindow({ periodStart: null, periodEnd: '2026-03-31' }, window, 3)).toBe(false)
    expect(insideWindow({ periodStart: null, periodEnd: '2026-04-30' }, window, 3)).toBe(true)
    expect(insideWindow({ periodStart: null, periodEnd: '2026-04-30' }, window, 12)).toBe(false)
    expect(insideWindow({ periodStart: '2026-01-01', periodEnd: '2026-03-31' }, null, 3)).toBe(false)
  })

  it('ends the grace at the end of the second working day after filing, bank holidays skipped', () => {
    expect(filingGraceEnds('2026-11-06')).toBe('2026-11-10') // Friday to Tuesday
    expect(filingGraceEnds('2026-12-24')).toBe('2026-12-30') // Christmas, a weekend and the Boxing Day substitute
  })
})

describe('planDeadlineChanges: HMRC’s periods (P8.55)', () => {
  const facts = withFeed(feed(ALDER_2026))

  it('inserts what HMRC holds and no row takes: outstanding whatever its due date, received as filed, and the rules beyond HMRC’s horizon', () => {
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: [], today: '2027-01-10' })
    expect(additionsOf(plan)).toEqual([
      ['vat_return|2026-03-31', '2026-05-07', 'hmrc_received'],
      ['vat_return|2026-06-30', '2026-08-07', 'hmrc_received'],
      ['vat_return|2026-09-30', '2026-11-07', 'hmrc_outstanding'],
      ['vat_return|2026-12-31', '2027-02-07', 'hmrc_outstanding'],
      ['vat_return|2027-03-31', '2027-05-07', 'due_within_year'],
      ['vat_return|2027-06-30', '2027-08-07', 'due_within_year'],
      ['vat_return|2027-09-30', '2027-11-07', 'due_within_year']
    ])
    const filed = plan.steps.find((s) => s.action === 'insert' && s.periodEnd === '2026-03-31')
    expect(filed).toMatchObject({ status: 'filed', doneOn: '2026-05-02', rule: `vat.hmrc@${V}`, periodStart: '2026-01-01', assigneeId: SAM, note: 'HMRC shows this return received on 2 May 2026.' })
    expect(plan.hmrc).toMatchObject({ synced: ['vat_return'], frozen: false, flags: [], breaker: { destructive: 0, counted: [], held: false, why: null } })
    // A second run on the same facts writes nothing.
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: storedAfter([], plan), today: '2027-01-10' }).steps).toEqual([])
  })

  it('adds a received return only back to the history start, 24 months ago', () => {
    const old = withFeed(feed([ob('2024-10-01', '2024-12-31', '2025-02-07', '2025-02-01'), ...ALDER_2026], { complete: null }))
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: old, stored: [], today: '2027-01-10' })
    expect(additionsOf(plan).map(([k]) => k)).not.toContain('vat_return|2024-12-31')
  })

  it('adopts the row on HMRC’s key, of any origin: HMRC’s values, the row kept, and taken out of history', () => {
    const stored = [ruleRow(1, '2026-09-30', { historic: true, note: 'Waiting' }), row(2, 'vat_return', '2026-12-31', '2027-02-07', '', 'Typed in', { origin: 'manual', assigneeId: 9 })]
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored, today: '2026-11-10' })
    const adopted = plan.steps.filter((s) => s.action === 'adopt').map(brief)
    expect(adopted).toEqual([
      ['adopt', 1, '2026-11-07', `vat.hmrc@${V}`, 'from history'],
      ['adopt', 2, '2027-02-07', `vat.hmrc@${V}`, 'live']
    ])
    expect(plan.counts).toMatchObject({ updated: 2, reinstated: 1 })
    expect(plan.audit?.summary).toContain('brought 1 back to the worklist by HMRC')
    expect(plan.hmrc?.breaker.destructive).toBe(0)
  })

  it('counts a change of rule alone as reversioned, and writes no history for it', () => {
    const stored = ALDER_2026.slice(2).map((o, i) => ({ ...hmrcRow(i + 1, facts, o.end), rule: 'vat.hmrc@2026.01' }))
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored, today: '2026-11-10' })
    expect(plan.steps.filter((s) => s.action === 'adopt').map(brief)).toEqual([
      ['adopt', 1, '2026-11-07', `vat.hmrc@${V}`, 'live'],
      ['adopt', 2, '2027-02-07', `vat.hmrc@${V}`, 'live']
    ])
    expect(plan.counts.reversioned).toBe(2)
    expect(plan.counts.updated).toBe(0)
  })

  describe('a period HMRC ends on another day (a 4-4-5 calendar)', () => {
    const shifted = withFeed(feed([ob('2026-07-05', '2026-10-04', '2026-11-11')], { complete: { from: '2026-07-01', to: '2026-10-31' } }))

    it('rekeys a generated row in its slot, keeping the row', () => {
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: shifted, stored: [ruleRow(1, '2026-09-30')], today: '2026-11-01' })
      expect(plan.steps.filter((s) => s.action !== 'insert').map(brief)).toEqual([['rekey', 1, '2026-10-04', '2026-11-11']])
      expect(plan.counts).toMatchObject({ updated: 1, moved: 1 })
      expect(plan.hmrc?.breaker).toMatchObject({ destructive: 1, counted: [0], held: false })
    })

    it('replaces an imported row in its slot with HMRC’s, closed as not needed with the reason', () => {
      const imported = row(1, 'vat_return', '2026-09-30', '2026-11-07', '', 'From the workbook', { origin: 'imported' })
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: shifted, stored: [imported], today: '2026-11-01' })
      expect(plan.steps[0]).toEqual({ action: 'supersede', id: 1, reason: 'Replaced by HMRC’s record of this period (5 Jul 2026–4 Oct 2026)' })
      expect(plan.steps[1]).toMatchObject({ action: 'insert', reason: 'hmrc_outstanding', periodEnd: '2026-10-04', dueDate: '2026-11-11' })
      expect(plan.hmrc?.superseded).toBe(1)
      expect(plan.audit?.summary).toContain('replaced 1 with HMRC’s record of the period')
      // The only open VAT row replaced: the client is held.
      expect(plan.hmrc?.breaker).toMatchObject({ destructive: 1, held: true, why: 'every open VAT return would be removed or replaced' })
    })

    it('never moves a manual row: it is flagged, and HMRC’s row is added beside it', () => {
      const manual = row(1, 'vat_return', '2026-09-30', '2026-11-07', '', 'Typed in', { origin: 'manual' })
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: shifted, stored: [manual], today: '2026-11-01' })
      expect(plan.steps.map(brief)).toEqual([['insert', 'vat_return|2026-10-04|', '2026-11-11']])
      expect(flagsOf(plan)).toEqual([['hmrc_manual_slot', 1]])
      expect(plan.hmrc?.flags[0]?.message).toBe('HMRC’s record of this period is 5 Jul 2026–4 Oct 2026; keep this row or mark it not needed.')
    })
  })

  it('closes an open row in the slot of a received return as filed on HMRC’s date, out of history, imported rows included', () => {
    const received = withFeed(feed([ob('2026-07-01', '2026-09-30', '2026-11-07', '2026-11-05')]))
    const stored = [ruleRow(1, '2026-09-30', { historic: true })]
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: received, stored, today: '2026-11-10' })
    expect(plan.steps.filter((s) => s.action === 'file')).toEqual([{ action: 'file', id: 1, doneOn: '2026-11-05', note: 'HMRC shows this return received on 5 Nov 2026.', clearHistoric: true }])
    expect(plan.hmrc?.filed).toBe(1)
    const imported = row(2, 'vat_return', '2026-09-28', '2026-11-07', '', 'From the workbook', { origin: 'imported' })
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: received, stored: [imported], today: '2026-11-10' }).steps.filter((s) => s.action === 'file').map(brief)).toEqual([['file', 2, '2026-11-05']])
  })

  it('flags a row filed here that HMRC still shows outstanding only past its due date and the filing grace, and never reopens it', () => {
    const filed = ruleRow(1, '2026-09-30', { status: 'filed', doneOn: '2026-11-06' })
    const on = (today: string) => planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: [filed], today })
    expect(flagsOf(on('2026-11-10'))).toEqual([])
    expect(flagsOf(on('2026-11-11'))).toEqual([['hmrc_still_open', 1]])
    expect(on('2026-11-11').steps.filter((s) => s.action !== 'insert')).toEqual([])
  })

  it('says how current HMRC’s record is in the still-open flag when the day of the last good sync is known, and reads as before when it is not (P8.59c)', () => {
    const filed = ruleRow(1, '2026-09-30', { status: 'filed', doneOn: '2026-11-02' })
    const message = (f: DeadlineFacts): string | undefined => planDeadlineChanges({ client: ALDER_CLIENT, facts: f, stored: [filed], today: '2026-11-11' }).hmrc?.flags.find((x) => x.code === 'hmrc_still_open')?.message
    expect(message(withFeed(feed(ALDER_2026, { asAt: '2026-11-09' })))).toBe('Marked filed here on 2 Nov 2026, but HMRC still shows this return outstanding (as at 9 Nov 2026). Check the submission.')
    expect(message(withFeed(feed(ALDER_2026, { asAt: null })))).toBe('Marked filed here on 2 Nov 2026, but HMRC still shows this return outstanding. Check the submission.')
    expect(message(facts)).toBe('Marked filed here on 2 Nov 2026, but HMRC still shows this return outstanding. Check the submission.')
  })

  it('flags a row marked not needed: an error while HMRC expects it, information once received', () => {
    const stored = [ruleRow(1, '2026-06-30', { status: 'not_needed' }), ruleRow(2, '2026-09-30', { status: 'not_needed' })]
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored, today: '2026-11-10' })
    expect((plan.hmrc?.flags ?? []).map((f) => [f.code, f.severity, f.deadlineId])).toEqual([
      ['hmrc_received_not_needed', 'info', 1],
      ['hmrc_open_not_needed', 'error', 2]
    ])
    expect(plan.steps.filter((s) => s.action !== 'insert')).toEqual([])
  })

  describe('a row no HMRC period takes', () => {
    // HMRC holds Q2 and Q3, fetched in full from 1 Apr to 30 Sep; a 0000 obligation for May is never a period.
    const narrow = withFeed(
      feed([ob('2026-04-01', '2026-06-30', '2026-08-07'), ob('2026-05-01', '2026-05-31', '2026-07-07', null, 'outside'), ob('2026-07-01', '2026-09-30', '2026-11-07')], {
        complete: { from: '2026-04-01', to: '2026-09-30' }
      })
    )
    const month = (id: number, end: string, start: string | null, extra: RowExtra = {}) => row(id, 'vat_return', end, addDue(end), `vat.1m7d@${V}`, 'Monthly', { periodStart: start, ...extra })
    const addDue = (end: string): string => vatPeriod({ ...ALDER_VAT_ONLY, vatStagger: 'monthly' }, end).dueDate

    it('removes a rule-made row only when its whole period is inside the window fetched in full, and flags imported and manual rows instead; the HMRC row HMRC no longer lists makes a third destructive change, so it is held (P8.65k)', () => {
      const stored = [
        { ...month(1, '2026-05-31', '2026-05-01'), dueDate: '2026-12-07' }, // inside and untouched: removed (the 0000 obligation does not keep it)
        month(2, '2026-04-30', null), // no start, ends less than a quarter after from: kept
        month(3, '2026-02-28', '2026-02-01'), // starts before the window: kept
        row(7, 'vat_return', '2026-06-07', '2026-07-14', `vat.1m7d@${V}`, 'Odd', { periodStart: '2026-05-08' }), // inside, but overdue, so touched: retired
        month(4, '2026-08-31', '2026-08-01', { origin: 'imported', rule: '' }), // inside, imported: flagged
        month(5, '2026-07-31', '2026-07-01', { rule: `vat.hmrc@${V}` }), // inside, HMRC's own: withdrawn, counted, and here held: accepting keeps it open, flagged (OD-80)
        month(6, '2026-05-31', '2026-05-01', { origin: 'manual', rule: '', source: 'x' }) // inside, manual: flagged
      ]
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: narrow, stored, today: '2026-10-01' })
      expect(plan.steps.filter((s) => s.action !== 'insert').map(brief)).toEqual([
        ['remove', 1],
        ['retire', 7, `retired:vat.1m7d@${V}`],
        ['adopt', 5, addDue('2026-07-31'), `vat.hmrc@${V}`, 'live']
      ])
      expect(plan.counts).toMatchObject({ removed: 2, retired: 1, updated: 1 })
      expect(flagsOf(plan)).toEqual([
        ['hmrc_no_obligation', 4],
        ['hmrc_no_obligation', 6]
      ])
      expect(plan.hmrc?.heldFlags.map((f) => [f.code, f.deadlineId])).toEqual([['hmrc_obligation_withdrawn', 5]])
      const counted = plan.steps.flatMap((s, i) => (s.action === 'remove' || s.action === 'retire' || s.action === 'adopt' ? [i] : []))
      expect(plan.hmrc?.breaker).toEqual({ destructive: 3, counted, held: true, why: '3 destructive changes to HMRC’s deadlines, more than 2' })
    })

    it('flags an imported VAT row due after the 7th hmrc_no_obligation like the rest, now that its period end snaps to the stagger (C6.9, DC-14)', () => {
      const stored = [
        { ...month(1, '2026-08-31', '2026-08-01', { origin: 'imported', rule: '' }), dueDate: '2026-10-10' }, // due after the 7th
        row(2, 'vat_return', '2026-08-15', '2026-09-22', '', 'Imported', { periodStart: '2026-07-16', origin: 'imported' }),
        { ...month(3, '2026-07-31', '2026-07-01', { origin: 'imported', rule: '' }), dueDate: '2026-09-07' }, // due on the 7th
        { ...month(4, '2026-05-31', '2026-05-01', { origin: 'manual', rule: '', source: 'x' }), dueDate: '2026-07-12' } // manual
      ]
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: narrow, stored, today: '2026-10-01' })
      expect(plan.steps.filter((s) => s.action !== 'insert')).toEqual([])
      const none = 'HMRC has no return for this period: mark it not needed, or check the VAT number.'
      expect((plan.hmrc?.flags ?? []).map((f) => [f.code, f.severity, f.deadlineId, f.message])).toEqual([
        ['hmrc_no_obligation', 'warning', 1, none],
        ['hmrc_no_obligation', 'warning', 2, none],
        ['hmrc_no_obligation', 'warning', 3, none],
        ['hmrc_no_obligation', 'warning', 4, none]
      ])
    })

    it('removes or flags nothing when no window was fetched in full, or the trader is insolvent', () => {
      for (const extra of [{ complete: null }, { state: 'insolvent' as const }]) {
        const f = withFeed({ ...narrow.hmrc!.vat!, ...extra })
        const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: f, stored: [month(1, '2026-05-31', '2026-05-01'), month(5, '2026-07-31', '2026-07-01', { rule: `vat.hmrc@${V}` })], today: '2026-10-01' })
        expect(plan.steps.filter((s) => s.action !== 'insert')).toEqual([])
        expect(plan.hmrc?.flags).toEqual([])
      }
    })

    it('keeps one row per period: the one matched to HMRC survives, the other goes to the no-obligation rule (DC-12)', () => {
      const stored = [ruleRow(1, '2026-09-30'), ruleRow(2, '2026-09-30', { periodStart: '2026-07-01', source: '' })].map((r, i) => (i === 1 ? { ...r, periodEnd: '2026-09-27' } : r))
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: narrow, stored, today: '2026-10-01' })
      expect(plan.steps.filter((s) => s.action !== 'insert').map(brief)).toEqual([
        ['adopt', 1, '2026-11-07', `vat.hmrc@${V}`, 'live'],
        ['remove', 2]
      ])
    })

    it('never removes an HMRC row beyond HMRC’s horizon', () => {
      const far = row(1, 'vat_return', '2027-02-28', '2027-04-07', `vat.hmrc@${V}`, 'HMRC', { periodStart: '2026-12-01' })
      expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: narrow, stored: [far], today: '2026-10-01' }).steps.filter((s) => s.action !== 'insert')).toEqual([])
    })
  })

  it('plans nothing for HMRC’s rows while the feed is stopped but the stale basis: frozen, flagged, and the rules only beyond the last period end', () => {
    // HMRC's due date for Q3 moved and Q4 was received since the rows were stored: neither is applied.
    const before = withFeed(feed(ALDER_2026))
    const stored = [hmrcRow(1, before, '2026-09-30'), hmrcRow(2, before, '2026-12-31'), ruleRow(3, '2026-03-31', { periodStart: '2026-01-01', rule: 'vat.1m7d@2026.01' })]
    const changedFeed = [ALDER_2026[0]!, ALDER_2026[1]!, ob('2026-07-01', '2026-09-30', '2026-11-20'), ob('2026-10-01', '2026-12-31', '2027-02-07', '2027-01-15')]
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: withFeed(feed(changedFeed, { state: 'stopped' })), stored, today: '2026-11-10' })
    // P8.56c: each open HMRC row keeps its dates and gains only the stale suffix.
    expect(plan.steps.filter((s) => s.action !== 'insert')).toEqual(
      [stored[0]!, stored[1]!].map((r) => ({ action: 'adopt', id: r.id, clearHistoric: false, dueDate: r.dueDate, basis: `${r.basis} (HMRC’s record; no longer updated)`, rule: r.rule, periodStart: r.periodStart, taxYear: r.taxYear }))
    )
    expect(plan.steps.filter((s) => s.action === 'insert').every((s) => s.action === 'insert' && !s.rule.includes('.hmrc@') && s.periodEnd > '2026-12-31')).toBe(true)
    expect(plan.hmrc?.frozen).toBe(true)
    expect(flagsOf(plan)).toEqual([
      ['hmrc_feed_stopped', 1],
      ['hmrc_feed_stopped', 2]
    ])
  })

  it('writes nothing on a second run with the same facts, whichever outcome the first had', () => {
    const shifted = withFeed(feed([ob('2026-07-05', '2026-10-04', '2026-11-11')], { complete: { from: '2026-07-01', to: '2026-10-31' } }))
    const received = withFeed(feed([ob('2026-07-01', '2026-09-30', '2026-11-07', '2026-11-05')]))
    const inputs: DeadlinePlanInput[] = [
      { client: ALDER_CLIENT, facts: shifted, stored: [ruleRow(1, '2026-09-30')], today: '2026-11-01' },
      { client: ALDER_CLIENT, facts: shifted, stored: [row(1, 'vat_return', '2026-09-30', '2026-11-07', '', 'From the workbook', { origin: 'imported' })], today: '2026-11-01' },
      { client: ALDER_CLIENT, facts: received, stored: [ruleRow(1, '2026-09-30', { historic: true })], today: '2026-11-10' },
      { client: ALDER_CLIENT, facts, stored: [ruleRow(1, '2026-09-30', { historic: true })], today: '2026-11-10' }
    ]
    for (const input of inputs) {
      const first = planDeadlineChanges(input)
      expect(first.steps.length).toBeGreaterThan(0)
      expect(planDeadlineChanges({ ...input, stored: storedAfter(input.stored, first) }).steps).toEqual([])
    }
  })

  describe('the breaker', () => {
    it('holds a client over 2 destructive steps, naming the steps it holds; inserts are never counted', () => {
      const narrow = withFeed(feed([ob('2026-10-01', '2026-12-31', '2027-02-07')], { complete: { from: '2026-04-01', to: '2026-12-31' } }))
      const monthly = (id: number, end: string, start: string) => row(id, 'vat_return', end, '2026-12-07', `vat.1m7d@${V}`, 'Monthly', { periodStart: start })
      const stored = [monthly(1, '2026-04-30', '2026-04-01'), monthly(2, '2026-05-31', '2026-05-01'), monthly(3, '2026-06-30', '2026-06-01'), ruleRow(4, '2026-12-31')]
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: narrow, stored, today: '2026-10-01' })
      const removals = plan.steps.flatMap((s, i) => (s.action === 'remove' ? [i] : []))
      expect(removals).toHaveLength(3)
      expect(plan.hmrc?.breaker).toEqual({ destructive: 3, counted: removals, held: true, why: '3 destructive changes to HMRC’s deadlines, more than 2' })
    })

    it('counts a due date moved later by more than 7 days, and not one moved by 7 or fewer', () => {
      const later = (days: number) => withFeed(feed([ob('2026-07-01', '2026-09-30', ['2026-11-07', '2026-11-14', '2026-11-15'][days === 7 ? 1 : 2]!)]))
      const stored = [ruleRow(1, '2026-09-30')]
      expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: later(7), stored, today: '2026-10-01' }).hmrc?.breaker.destructive).toBe(0)
      expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: later(8), stored, today: '2026-10-01' }).hmrc?.breaker).toMatchObject({ destructive: 1, held: false })
    })

    it('holds a client whose obligations list comes back empty: each open HMRC row waits behind a held step that keeps it open, its withdrawn flag held with it and no retire step planned (P8.65k, OD-80)', () => {
      const stored = [hmrcRow(1, withFeed(feed(ALDER_2026)), '2026-09-30'), hmrcRow(2, withFeed(feed(ALDER_2026)), '2026-12-31')]
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: withFeed(feed([])), stored, today: '2026-10-01' })
      const held = plan.steps.filter((s) => s.action !== 'insert')
      expect(held.map(brief)).toEqual(stored.map((s) => ['adopt', s.id, s.dueDate, s.rule, 'live']))
      expect(held.map((s) => (s.action === 'adopt' ? s.basis : null))).toEqual(stored.map((s) => `${s.basis}${WITHDRAWN_SUFFIX}`))
      expect(plan.steps.some((s) => s.action === 'retire' || s.action === 'remove')).toBe(false)
      expect(flagsOf(plan)).toEqual([])
      expect(plan.hmrc?.heldFlags.map((f) => [f.code, f.severity, f.deadlineId, f.message])).toEqual(
        stored.map((s) => ['hmrc_obligation_withdrawn', 'warning', s.id, 'HMRC no longer lists this period. Check before filing.'])
      )
      const counted = plan.steps.flatMap((s, i) => (s.action === 'adopt' ? [i] : []))
      expect(plan.hmrc?.breaker).toEqual({ destructive: 2, counted, held: true, why: 'HMRC lists none of the client’s open VAT return periods' })
      expect(plan.counts).toMatchObject({ removed: 0, retired: 0, updated: 2 })
      expect(plan.audit?.summary).toBe('added 2, flagged 2 periods HMRC no longer lists, to be checked')
    })

    it('flags the rows a partner accepted, as an unheld plan flags one, without counting or holding them again; HMRC listing a period again gives its own basis back (OD-80)', () => {
      const listed = withFeed(feed(ALDER_2026))
      const kept = (id: number, end: string): StoredDeadline => {
        const s = hmrcRow(id, listed, end)
        return { ...s, basis: `${s.basis}${WITHDRAWN_SUFFIX}` }
      }
      const stored = [kept(1, '2026-09-30'), kept(2, '2026-12-31')]
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: withFeed(feed([])), stored, today: '2026-10-01' })
      expect(plan.steps.filter((s) => s.action !== 'insert')).toEqual([])
      expect(flagsOf(plan)).toEqual([
        ['hmrc_obligation_withdrawn', 1],
        ['hmrc_obligation_withdrawn', 2]
      ])
      expect(plan.hmrc?.heldFlags).toEqual([])
      expect(plan.hmrc?.breaker).toEqual({ destructive: 0, counted: [], held: false, why: null })
      expect(plan.counts).toMatchObject({ updated: 0, removed: 0 })
      expect(plan.audit?.summary).toBe('added 2')

      const again = planDeadlineChanges({ client: ALDER_CLIENT, facts: listed, stored, today: '2026-10-01' })
      const own = stored.map((s) => hmrcRow(s.id, listed, s.periodEnd))
      expect(again.steps.filter((s) => s.action !== 'insert').map((s) => (s.action === 'adopt' ? [s.id, s.basis] : s.action))).toEqual(own.map((s) => [s.id, s.basis]))
      expect(flagsOf(again)).toEqual([])
    })

    it('still flags a single period HMRC stops listing among others it lists, counting it without holding the client (P8.65k)', () => {
      const facts = withFeed(feed(ALDER_2026))
      const stored = [hmrcRow(1, facts, '2026-09-30'), hmrcRow(2, facts, '2026-12-31')]
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: withFeed(feed(ALDER_2026.slice(0, 3))), stored, today: '2026-10-01' })
      expect(plan.steps.filter((s) => s.action !== 'insert')).toEqual([])
      expect(flagsOf(plan)).toEqual([['hmrc_obligation_withdrawn', 2]])
      expect(plan.hmrc?.breaker).toEqual({ destructive: 1, counted: [], held: false, why: null })
    })

    it('names the day HMRC stopped listing the period in the withdrawn flag when the feed carries it, and reads as before when it does not (P8.59e)', () => {
      const facts = withFeed(feed(ALDER_2026))
      const stored = [hmrcRow(1, facts, '2026-09-30'), hmrcRow(2, facts, '2026-12-31')]
      const message = (gone?: HmrcObligation[]): string | undefined =>
        planDeadlineChanges({ client: ALDER_CLIENT, facts: withFeed(feed(ALDER_2026.slice(0, 3), gone ? { gone } : {})), stored, today: '2026-11-10' }).hmrc?.flags.find((f) => f.code === 'hmrc_obligation_withdrawn')?.message
      expect(message([{ ...ALDER_2026[3]!, goneSince: '2026-11-08' }])).toBe('HMRC no longer lists this period (since 8 Nov 2026). Check before filing.')
      expect(message([{ ...ALDER_2026[3]!, goneSince: null }])).toBe('HMRC no longer lists this period. Check before filing.')
      expect(message([{ ...ob('2026-04-01', '2026-06-30', '2026-08-07'), goneSince: '2026-11-08' }])).toBe('HMRC no longer lists this period. Check before filing.')
      expect(message()).toBe('HMRC no longer lists this period. Check before filing.')
    })

    it('leaves a client with no HMRC feed out of it', () => {
      expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_VAT_ONLY, stored: [], today: '2026-10-01' }).hmrc).toBeNull()
    })
  })
})

// ── HMRC's service and stop flags, and the stale basis (P8.56c) ────────────

describe('planDeadlineChanges: HMRC’s periods outside the VAT service, after the stop, and a frozen feed’s basis (P8.56c)', () => {
  const withService = (dates: { startsOn?: string; endsOn?: string }, obligations: HmrcObligation[] = ALDER_2026): DeadlineFacts => ({ ...ALDER_VAT_ONLY, services: [service('vat', dates)], hmrc: { vat: feed(obligations) } })
  const nonInsert = (plan: DeadlinePlan): DeadlineStep[] => plan.steps.filter((s) => s.action !== 'insert')
  const hmrcInserts = (plan: DeadlinePlan): Array<[string, string, string]> => additionsOf(plan).filter(([, , reason]) => reason.startsWith('hmrc_'))

  it('gives HMRC’s periods the service refuses, marked before or after it, as deadlineOccurrences() builds them', () => {
    const before = withService({ startsOn: '2026-12-01' })
    expect(hmrcOutsideService(before).map((o) => [o.periodEnd, o.outside, o.open, o.rule, o.doneOn ?? null])).toEqual([
      ['2026-03-31', 'before', false, `vat.hmrc@${V}`, '2026-05-02'],
      ['2026-06-30', 'before', false, `vat.hmrc@${V}`, '2026-08-05'],
      ['2026-09-30', 'before', true, `vat.hmrc@${V}`, null]
    ])
    expect(hmrcOutsideService(before)[2]!.basis).toBe(vatPeriod(withFeed(feed(ALDER_2026)), '2026-09-30').basis)
    expect(hmrcOutsideService(withService({ endsOn: '2026-09-30' })).map((o) => [o.periodEnd, o.outside])).toEqual([['2026-12-31', 'after']])
    // deadlineOccurrences() still leaves them out.
    expect(deadlineOccurrences(before, { from: '2026-01-01', to: '2026-12-31' }).map((o) => o.periodEnd)).toEqual(['2026-12-31'])
    expect(hmrcOutsideService(ALDER_VAT_ONLY)).toEqual([])
  })

  it('inserts an open obligation due before the VAT service’s start with hmrc_before_service, on no row and then on the row it made', () => {
    const facts = withService({ startsOn: '2026-12-01' })
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: [], today: '2026-11-10' })
    // The received returns before the service are left to OD-50's rule, as before.
    expect(hmrcInserts(plan)).toEqual([
      ['vat_return|2026-09-30', '2026-11-07', 'hmrc_outstanding'],
      ['vat_return|2026-12-31', '2027-02-07', 'hmrc_outstanding']
    ])
    expect(plan.hmrc?.flags).toEqual([
      {
        code: 'hmrc_before_service',
        severity: 'warning',
        deadlineId: null,
        kind: 'vat_return',
        periodEnd: '2026-09-30',
        message: 'HMRC expects a return for 1 Jul 2026 to 30 Sep 2026, due before the VAT service started. Check the service dates.'
      }
    ])
    const after = storedAfter([], plan)
    const again = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: after, today: '2026-11-10' })
    expect(again.steps).toEqual([])
    expect(flagsOf(again)).toEqual([['hmrc_before_service', after.find((r) => r.periodEnd === '2026-09-30')!.id]])
  })

  it('never inserts an obligation ending after the VAT service’s end: flagged hmrc_after_service, with no row, or on the row in its slot, which is kept', () => {
    const facts = withService({ endsOn: '2026-09-30' })
    const message = 'HMRC expects a return for 1 Oct 2026 to 31 Dec 2026, after the VAT service ended. Check the service dates.'
    const bare = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: [], today: '2026-11-10' })
    expect(additionsOf(bare).map(([key]) => key)).not.toContain('vat_return|2026-12-31')
    expect(bare.hmrc?.flags.filter((f) => f.code === 'hmrc_after_service')).toEqual([{ code: 'hmrc_after_service', severity: 'warning', deadlineId: null, kind: 'vat_return', periodEnd: '2026-12-31', message }])
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: storedAfter([], bare), today: '2026-11-10' }).steps).toEqual([])

    // A rule-made row in its slot, a few days off, that the rules no longer give: kept, not removed or moved.
    const stored = [ruleRow(7, '2026-12-31'), hmrcRow(8, withFeed(feed(ALDER_2026)), '2026-09-30')]
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored, today: '2026-11-10' })
    expect(nonInsert(plan)).toEqual([])
    // Only the returns HMRC received within the service are added.
    expect(additionsOf(plan)).toEqual([
      ['vat_return|2026-03-31', '2026-05-07', 'hmrc_received'],
      ['vat_return|2026-06-30', '2026-08-07', 'hmrc_received']
    ])
    expect(flagsOf(plan)).toEqual([['hmrc_after_service', 7]])
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: storedAfter(stored, plan), today: '2026-11-10' }).steps).toEqual([])
  })

  it('keeps an open obligation that opens after the business stopped, flagged hmrc_after_stop: inserted, adopted or left as it is, never removed or superseded', () => {
    const client = { ...ALDER_CLIENT, ceasedOn: '2026-09-15' }
    const facts = withFeed(feed(ALDER_2026))
    const message = 'HMRC still expects a return for 1 Oct 2026 to 31 Dec 2026, after the date this business stopped. Check it.'
    const cases: Array<{ stored: StoredDeadline[]; steps: Array<Array<string | number | null>>; on: number | null }> = [
      // No row: inserted, and the rules add nothing after the stop.
      { stored: [hmrcRow(1, facts, '2026-09-30')], steps: [], on: null },
      // A rule-made row on HMRC's key: adopted.
      { stored: [hmrcRow(1, facts, '2026-09-30'), ruleRow(2, '2026-12-31', { periodStart: '2026-10-01' })], steps: [['adopt', 2]], on: 2 },
      // An imported row on another end: left as it is, not superseded.
      { stored: [hmrcRow(1, facts, '2026-09-30'), row(2, 'vat_return', '2026-12-28', '2027-02-04', '', 'From the workbook', { origin: 'imported' })], steps: [], on: 2 },
      // A rule-made row on another end: left as it is, not moved.
      { stored: [hmrcRow(1, facts, '2026-09-30'), row(2, 'vat_return', '2026-12-28', '2027-02-04', `vat.1m7d@${V}`, 'Rules', { assigneeId: SAM })], steps: [], on: 2 }
    ]
    for (const c of cases) {
      const plan = planDeadlineChanges({ client, facts, stored: c.stored, today: '2026-11-10' })
      expect(nonInsert(plan).map((s) => [s.action, 'id' in s ? s.id : null])).toEqual(c.steps)
      expect(hmrcInserts(plan).filter(([, , reason]) => reason === 'hmrc_outstanding')).toEqual(c.on === null ? [['vat_return|2026-12-31', '2027-02-07', 'hmrc_outstanding']] : [])
      expect(additionsOf(plan).filter(([, , reason]) => !reason.startsWith('hmrc_'))).toEqual([])
      // On a stored row, the flag names the row's own period end.
      const periodEnd = c.stored.find((r) => r.id === c.on)?.periodEnd ?? '2026-12-31'
      expect(plan.hmrc?.flags).toEqual([{ code: 'hmrc_after_stop', severity: 'warning', deadlineId: c.on, kind: 'vat_return', periodEnd, message }])
      // A second plan removes none of it, and flags the stored row.
      const after = storedAfter(c.stored, plan)
      const again = planDeadlineChanges({ client, facts, stored: after, today: '2026-11-10' })
      expect(again.steps).toEqual([])
      expect(after.filter((r) => r.status === 'open').length).toBe(c.stored.length + (c.on === null ? 1 : 0))
      expect(flagsOf(again)).toEqual([['hmrc_after_stop', c.on ?? after.find((r) => r.periodEnd === '2026-12-31')!.id]])
    }
  })

  describe('a frozen feed’s basis', () => {
    const live = withFeed(feed(ALDER_2026))
    const stored = [hmrcRow(1, live, '2026-09-30'), hmrcRow(2, live, '2026-06-30', { status: 'filed', doneOn: '2026-08-05' }), ruleRow(3, '2027-03-31')]
    const frozen = (asAt?: string | null): DeadlineFacts => withFeed(feed(ALDER_2026, { state: 'stopped', complete: null, ...(asAt === undefined ? {} : { asAt }) }))

    it('gives each open HMRC row the suffix once, with the day of the last good sync or without it, never destructively', () => {
      for (const [asAt, suffix] of [
        ['2026-11-01', ' (HMRC’s record as at 1 Nov 2026; no longer updated)'],
        [null, ' (HMRC’s record; no longer updated)'],
        [undefined, ' (HMRC’s record; no longer updated)']
      ] as const) {
        expect(staleSuffix(asAt ?? null)).toBe(suffix)
        const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: frozen(asAt), stored, today: '2026-11-10' })
        expect(nonInsert(plan)).toEqual([{ action: 'adopt', id: 1, clearHistoric: false, dueDate: '2026-11-07', basis: `${stored[0]!.basis}${suffix}`, rule: stored[0]!.rule, periodStart: '2026-07-01', taxYear: null }])
        // Counted as reversioned: no change in the client's history (the rules beyond the last period end add as before).
        expect(plan.counts).toMatchObject({ reversioned: 1, updated: 0, removed: 0 })
        expect(plan.audit?.changed).toEqual([])
        expect(plan.hmrc?.breaker).toMatchObject({ destructive: 0, held: false })
        expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: frozen(asAt), stored: storedAfter(stored, plan), today: '2026-11-10' }).steps).toEqual([])
      }
    })

    it('says how current HMRC’s record is in the feed-stopped flag when the day of the last good sync is known, and reads as before when it is not (P8.59c)', () => {
      const messages = (asAt?: string | null): string[] =>
        (planDeadlineChanges({ client: ALDER_CLIENT, facts: frozen(asAt), stored, today: '2026-11-10' }).hmrc?.flags ?? []).filter((f) => f.code === 'hmrc_feed_stopped').map((f) => f.message)
      expect(messages('2026-11-01')).toEqual(['HMRC is no longer updating this client (as at 1 Nov 2026). Keep, file or mark each period not needed.'])
      for (const asAt of [null, undefined]) expect(messages(asAt)).toEqual(['HMRC is no longer updating this client. Keep, file or mark each period not needed.'])
    })

    it('replaces an earlier stale suffix rather than adding a second', () => {
      const stale = [{ ...stored[0]!, basis: `${stored[0]!.basis} (HMRC’s record; no longer updated)` }]
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: frozen('2026-11-01'), stored: stale, today: '2026-11-10' })
      expect(nonInsert(plan)).toMatchObject([{ action: 'adopt', id: 1, basis: `${stored[0]!.basis} (HMRC’s record as at 1 Nov 2026; no longer updated)` }])
    })

    it('restores HMRC’s basis once the feed is back', () => {
      const first = planDeadlineChanges({ client: ALDER_CLIENT, facts: frozen('2026-11-01'), stored, today: '2026-11-10' })
      const stale = storedAfter(stored, first)
      const back = planDeadlineChanges({ client: ALDER_CLIENT, facts: live, stored: stale, today: '2026-11-10' })
      expect(nonInsert(back)).toMatchObject([{ action: 'adopt', id: 1, basis: stored[0]!.basis, dueDate: '2026-11-07' }])
      expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: live, stored: storedAfter(stale, back), today: '2026-11-10' }).steps.filter((s) => s.action !== 'insert')).toEqual([])
    })
  })
})

// ── HMRC's filing date over the sweep's (P8.56d) ────────────────────────────

describe('planDeadlineChanges: HMRC’s received date over a filing date the sweep guessed (P8.56d)', () => {
  const facts = withFeed(feed(ALDER_2026))
  /** The quarter to 30 Jun 2026 as the import left it and Part A's sweep marked it: filed on its due date. */
  const swept = (extra: Partial<StoredDeadline> = {}): StoredDeadline =>
    row(1, 'vat_return', '2026-06-30', '2026-08-07', '', 'From the workbook', { origin: 'imported', status: 'filed', doneOn: '2026-08-07', sweptFiled: true, assigneeId: SAM, ...extra })
  const others = (): StoredDeadline[] => [hmrcRow(2, facts, '2026-03-31', { status: 'filed', doneOn: '2026-05-02' }), hmrcRow(3, facts, '2026-09-30'), hmrcRow(4, facts, '2026-12-31')]
  const nonInsert = (plan: DeadlinePlan): DeadlineStep[] => plan.steps.filter((s) => s.action !== 'insert')

  it('gives a swept row HMRC’s received date with its note, once, never destructively, in the counts and the audit entry', () => {
    const stored = [swept(), ...others()]
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored, today: '2026-11-10' })
    expect(nonInsert(plan)).toEqual([{ action: 'refile', id: 1, doneOn: '2026-08-05', note: HMRC_FILING_DATE_NOTE }])
    expect(HMRC_FILING_DATE_NOTE).toBe('Filing date from HMRC')
    expect(plan.hmrc).toMatchObject({ refiled: 1, filed: 0, breaker: { destructive: 0, counted: [], held: false } })
    expect(plan.audit?.refiled).toEqual(['VAT return · Period ending 30 Jun 2026 · due 7 Aug 2026'])
    expect(plan.audit?.summary).toContain('took HMRC’s filing date for 1 marked filed on the due date')
    expect(plan.hmrc?.flags).toEqual([])
    const again = planDeadlineChanges({ client: ALDER_CLIENT, facts, stored: storedAfter(stored, plan), today: '2026-11-10' })
    expect(nonInsert(again)).toEqual([])
    expect(again.hmrc?.refiled).toBe(0)
  })

  it('leaves a row filed by a person, a swept row HMRC received on its due date, and every row of a frozen feed as they are', () => {
    for (const s of [swept({ sweptFiled: false }), swept({ sweptFiled: undefined }), swept({ doneOn: '2026-08-05', dueDate: '2026-08-05' })]) {
      const facts2 = s.dueDate === '2026-08-05' ? withFeed(feed(ALDER_2026.map((o) => (o.end === '2026-06-30' ? { ...o, due: '2026-08-05' } : o)))) : facts
      const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: facts2, stored: [s, ...others()], today: '2026-11-10' })
      expect(plan.steps.filter((x) => x.action === 'refile')).toEqual([])
    }
    const frozen = withFeed(feed(ALDER_2026, { state: 'stopped', complete: null }))
    expect(planDeadlineChanges({ client: ALDER_CLIENT, facts: frozen, stored: [swept(), ...others()], today: '2026-11-10' }).steps.filter((x) => x.action === 'refile')).toEqual([])
  })
})

describe('planDeadlineChanges: manual rows are noted, never changed (P7.37)', () => {
  const TODAY = '2026-10-27'
  const ACCOUNTS_RULE = 'accounts.private.9m@2026.16'
  /** Alder's accounts to 31 Mar 2026 (id 1), its date changed by a manager: due 31 Jan 2027, where the rules give 31 Dec 2026. */
  const overridden = (dueDate = '2027-01-31'): StoredDeadline[] =>
    changed(ALDER_ROWS_NOW, { 1: { origin: 'manual', rule: `manual:override:generated:${ACCOUNTS_RULE}`, dueDate, basis: 'Changed by Pat Partner: Companies House extension' } })
  const plan = (rows: StoredDeadline[], facts: DeadlineFacts = ALDER_FACTS, client: DeadlinePlanInput['client'] = ALDER_CLIENT): DeadlinePlan =>
    planDeadlineChanges({ client, facts, stored: rows, today: TODAY })
  const notesOf = (p: DeadlinePlan): Array<[string, number, string | null, boolean]> => p.manualNotes.map((n) => [n.code, n.deadlineId, n.rulesDueDate, n.override])
  /** The steps that name a row, or add one on a key, of the rows given. */
  const touching = (p: DeadlinePlan, rows: StoredDeadline[]): DeadlineStep[] => {
    const ids = new Set(rows.map((r) => r.id))
    const keys = new Set(rows.map((r) => `${r.kind}|${r.periodEnd}|${r.source}`))
    return p.steps.filter((s) => (s.action === 'insert' ? keys.has(`${s.kind}|${s.periodEnd}|${s.source}`) : ids.has(s.id)))
  }

  it('notes an override whose key the rules give with another due date (override_stale), and leaves it as it is', () => {
    const rows = overridden()
    const p = plan(rows)
    expect(p.steps).toEqual([])
    expect(notesOf(p)).toEqual([['override_stale', 1, '2026-12-31', true]])
    expect(p.manualNotes[0]).toMatchObject({ kind: 'accounts', periodEnd: '2026-03-31', dueDate: '2027-01-31' })
    expect(p.manualNotes[0].message).toBe(
      'Kept by hand as due 31 Jan 2027; the rules give this Annual accounts for Year ending 31 Mar 2026 as due 31 Dec 2026. Check the date, or undo the override.'
    )
  })

  it('notes nothing for a manual row the rules give with the same due date', () => {
    expect(plan(overridden('2026-12-31')).manualNotes).toEqual([])
  })

  it('notes an override whose key the rules no longer give (manual_off_rules) and never removes or retires it, though the generated rows around it go', () => {
    const rows = overridden()
    const p = plan(rows, NO_VAT_NO_ACCOUNTS)
    expect(notesOf(p)).toEqual([['manual_off_rules', 1, null, true]])
    expect(p.manualNotes[0].message).toBe('Kept by hand: the rules don’t give this Annual accounts for Year ending 31 Mar 2026. Check the client’s services and dates, or mark it not needed if it no longer applies.')
    expect(touching(p, rows.filter((r) => r.id === 1))).toEqual([])
    expect(p.steps.some((s) => s.action === 'remove' || s.action === 'retire')).toBe(true)
  })

  it('notes a statutory row added by hand that the rules don’t give, and an override of a row the rules give again, but never an *other* row or a closed one', () => {
    const rows = [
      ...ALDER_ROWS_NOW,
      row(20, 'self_assessment', '2026-04-05', '2027-01-31', 'manual', 'Added by Sam Staff on 1 Oct 2026: director’s return', { origin: 'manual', taxYear: '2025-26' }),
      row(21, 'other', '2026-12-31', '2027-01-15', 'manual', 'Added by Sam Staff on 1 Oct 2026: grant claim', { origin: 'manual', source: 'manual:1' }),
      row(22, 'self_assessment', '2025-04-05', '2026-01-31', 'manual', 'Added by hand', { origin: 'manual', taxYear: '2024-25', status: 'filed' })
    ]
    const p = plan(rows)
    expect(notesOf(p)).toEqual([['manual_off_rules', 20, null, false]])
    expect(touching(p, rows.slice(-3))).toEqual([])
  })

  it('asks the rules about a manual row’s own period end, however far ahead it is, and adds nothing beside it', () => {
    const far = row(30, 'vat_return', '2031-03-31', '2031-05-10', 'manual', 'Added by hand', { origin: 'manual' })
    const p = plan([...ALDER_ROWS_NOW, far])
    expect(p.manualNotes.map((n) => [n.code, n.deadlineId, n.rulesDueDate, n.override])).toEqual([['override_stale', 30, '2031-05-07', false]])
    expect(p.manualNotes[0].message.endsWith('as due 7 May 2031. Check the date.')).toBe(true)
    expect(touching(p, [far])).toEqual([])
    expect(plan([...ALDER_ROWS_NOW, { ...far, dueDate: '2031-05-07' }]).manualNotes).toEqual([])
  })

  it('notes nothing for a client the practice no longer acts for', () => {
    expect(plan(overridden(), ALDER_FACTS, { ...ALDER_CLIENT, status: 'former_client' }).manualNotes).toEqual([])
  })
})

/** Alder with only its confirmation statements: the rules give no accounts, Corporation Tax or VAT. */
const NO_VAT_NO_ACCOUNTS: DeadlineFacts = { ...ALDER_FACTS, services: [service('confirmation_statement')] }
