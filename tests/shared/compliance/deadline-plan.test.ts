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
 * retired, not deleted). Its own decisions are tested after the golden
 * cases.
 */
import { describe, expect, it } from 'vitest'
import { planDeadlineChanges, type DeadlinePlan, type DeadlinePlanCounts, type DeadlinePlanInput, type DeadlineStep, type NewDeadline, type StoredDeadline } from '@shared/domain/deadline-plan'
import type { DeadlineFacts, DeadlineKind } from '@shared/domain/deadlines'

// ── What applyFacts did, and the plan in the same terms ─────────────────────

type Added = NewDeadline & { origin: 'generated' }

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
  /** The audit entry (deadlines.regenerate, on the client), or null when none was written. */
  audit: { summary: string; after: Omit<NonNullable<DeadlinePlan['audit']>, 'summary'> } | null
}

/** The counts, with every one not given 0. */
const counts = (c: Partial<DeadlinePlanCounts>): DeadlinePlanCounts => ({ added: 0, revived: 0, removed: 0, retired: 0, updated: 0, moved: 0, reversioned: 0, closedByRegister: 0, ...c })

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
  const written = (step: Extract<DeadlineStep, { dueDate: string }> & { id: number }): Written => ({ id: step.id, dueDate: step.dueDate, basis: step.basis, rule: step.rule, periodStart: step.periodStart, taxYear: step.taxYear })
  for (const step of plan.steps) {
    if (step.action === 'remove') out.removed.push(step.id)
    else if (step.action === 'update') out.updated.push(written(step))
    else if (step.action === 'close') out.closed.push({ id: step.id, status: 'filed', doneOn: step.doneOn, note: step.note })
    else if (step.action === 'retire') retired.push({ id: step.id, status: 'not_needed', rule: step.rule, reason: step.reason })
    else if (step.action === 'move') moved.push({ ...written(step), periodEnd: step.periodEnd })
    else if (step.action === 'revive') revived.push({ ...written(step), status: 'open' })
    else {
      const { action: _, ...row } = step
      out.inserted.push({ ...row, origin: 'generated' })
    }
  }
  out.removed.sort((a, b) => a - b)
  out.updated.sort((a, b) => a.id - b.id)
  out.closed.sort((a, b) => a.id - b.id)
  if (retired.length) out.retired = retired.sort((a, b) => a.id - b.id)
  if (moved.length) out.moved = moved.sort((a, b) => a.id - b.id)
  if (revived.length) out.revived = revived.sort((a, b) => a.id - b.id)
  if (plan.audit) {
    const { summary, ...after } = plan.audit
    out.audit = { summary: `Worked out ${clientName}’s deadlines again: ${summary}`, after }
  }
  return out
}

// ── Building the cases ──────────────────────────────────────────────────────

type RowExtra = Partial<Pick<StoredDeadline, 'periodStart' | 'taxYear' | 'source' | 'origin' | 'status' | 'assigneeId' | 'note' | 'linkedBy'>>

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
  added('vat_return', '2026-09-30', '2026-11-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 30 Sep 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
  added('accounts', '2026-03-31', '2026-12-31', 'accounts.private.9m@2026.11', 'Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)'),
  added('ct_payment', '2026-03-31', '2027-01-01', 'ct_payment.9m1d@2026.11', 'Corporation Tax for the period ending 31 Mar 2026: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)'),
  added('vat_return', '2026-12-31', '2027-02-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 31 Dec 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
  added('ct600', '2026-03-31', '2027-03-31', 'ct600.12m@2026.11', 'Corporation Tax return for the period ending 31 Mar 2026: 12 months after the period end'),
  added('vat_return', '2027-03-31', '2027-05-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 31 Mar 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
  added('confirmation_statement', '2027-06-02', '2027-06-16', 'confirmation_statement.14d@2026.11', 'Confirmation statement made up to 2 Jun 2027, the anniversary of incorporation: within 14 days (Companies House)'),
  added('vat_return', '2027-06-30', '2027-08-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 30 Jun 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)')
])

/** Alder's rows as its details were saved one at a time (so the ids follow when each could first be worked out), read back by due date. */
const ALDER_ROWS = stored(ALDER_ADDED, [4, 1, 2, 5, 3, 6, 8, 7])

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
  added('payroll_year_end', '2027-04-05', '2027-04-19', 'payroll_year_end.19apr@2026.11', 'Payroll year end for 2026-27 (PAYE 123/AB45678): the final FPS, or an EPS, by 19 April; P60s to employees by 31 May', { taxYear: '2026-27', source: 'payroll:1' }),
  added('payroll_year_end', '2027-04-05', '2027-04-19', 'payroll_year_end.19apr@2026.11', 'Payroll year end for 2026-27 (PAYE 475/CD12345): the final FPS, or an EPS, by 19 April; P60s to employees by 31 May', { taxYear: '2026-27', source: 'payroll:2' }),
  added('p11d', '2027-04-05', '2027-07-06', 'p11d.6jul@2026.11', 'P11D and P11D(b) for 2026-27: by 6 July after the tax year', { taxYear: '2026-27' })
]

// ── The cases, with applyFacts's output before the change ───────────────────

const CASES: Case[] = [
  {
    name: 'a new company gets its current cycle',
    clientName: 'Alder Bakeries Ltd',
    input: {
      client: ALDER_CLIENT,
      facts: ALDER_FACTS,
      stored: [],
      today: '2026-10-27'
    },
    golden: {
      result: counts({ added: 8, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: ALDER_ADDED,
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 8',
        after: {
          added: [
            'VAT return · Period ending 30 Sep 2026 · due 7 Nov 2026',
            'Annual accounts · Year ending 31 Mar 2026 · due 31 Dec 2026',
            'Corporation Tax payment · Year ending 31 Mar 2026 · due 1 Jan 2027',
            'VAT return · Period ending 31 Dec 2026 · due 7 Feb 2027',
            'Corporation Tax return · Year ending 31 Mar 2026 · due 31 Mar 2027',
            'VAT return · Period ending 31 Mar 2027 · due 7 May 2027',
            'Confirmation statement · Made up to 2 Jun 2027 · due 16 Jun 2027',
            'VAT return · Period ending 30 Jun 2027 · due 7 Aug 2027'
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
    input: {
      client: ALDER_CLIENT,
      facts: ALDER_FACTS,
      stored: stored(ALDER_ADDED, [1, 2, 3, 4, 5, 6, 7, 8]),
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
    golden: {
      result: counts({ added: 1, updated: 2, moved: 2 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: givenTo(SAM, [
        added('accounts', '2026-06-30', '2027-03-31', 'accounts.private.9m@2026.11', 'Accounts for the year ending 30 Jun 2026: 9 months after the year end (private company, Companies House)')
      ]),
      moved: [
        { id: 2, periodEnd: '2026-06-30', dueDate: '2027-04-01', basis: 'Corporation Tax for the period ending 30 Jun 2026: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)', rule: 'ct_payment.9m1d@2026.11', periodStart: null, taxYear: null },
        { id: 3, periodEnd: '2026-06-30', dueDate: '2027-06-30', basis: 'Corporation Tax return for the period ending 30 Jun 2026: 12 months after the period end', rule: 'ct600.12m@2026.11', periodStart: null, taxYear: null }
      ],
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 1, moved 2',
        after: {
          added: [
            'Annual accounts · Year ending 30 Jun 2026 · due 31 Mar 2027'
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
    golden: {
      result: counts({ added: 3, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: givenTo(SAM, [
        added('vat_return', '2027-09-30', '2027-11-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 30 Sep 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
        added('accounts', '2027-03-31', '2027-12-31', 'accounts.private.9m@2026.11', 'Accounts for the year ending 31 Mar 2027: 9 months after the year end (private company, Companies House)'),
        added('ct_payment', '2027-03-31', '2028-01-01', 'ct_payment.9m1d@2026.11', 'Corporation Tax for the period ending 31 Mar 2027: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)')
      ]),
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 3',
        after: {
          added: [
            'VAT return · Period ending 30 Sep 2027 · due 7 Nov 2027',
            'Annual accounts · Year ending 31 Mar 2027 · due 31 Dec 2027',
            'Corporation Tax payment · Year ending 31 Mar 2027 · due 1 Jan 2028'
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
    golden: {
      result: counts({ added: 0, removed: 5, updated: 0, closedByRegister: 0 }),
      removed: [4, 5, 6, 7, 8],
      updated: [],
      closed: [],
      inserted: [],
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: removed 5 that no longer applied',
        after: {
          added: [],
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
    golden: {
      result: counts({ updated: 3, reversioned: 1 }),
      removed: [],
      updated: [
        { id: 1, dueDate: '2026-12-31', basis: 'Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)', rule: 'accounts.private.9m@2026.11', periodStart: null, taxYear: null },
        { id: 3, dueDate: '2027-03-31', basis: 'Corporation Tax return for the period ending 31 Mar 2026: 12 months after the period end', rule: 'ct600.12m@2026.11', periodStart: null, taxYear: null },
        { id: 4, dueDate: '2026-11-07', basis: 'VAT return for the quarter ending 30 Sep 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)', rule: 'vat.1m7d@2026.11', periodStart: null, taxYear: null },
        { id: 5, dueDate: '2027-02-07', basis: 'VAT return for the quarter ending 31 Dec 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)', rule: 'vat.1m7d@2026.11', periodStart: null, taxYear: null }
      ],
      closed: [],
      inserted: [],
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: moved 3',
        after: {
          added: [],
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
        row(9, 'pension_redeclaration', '2026-10-01', '2027-02-27', 'pension.redeclaration.5m@2026.11', 'Re-declaration of compliance (NEST): within 5 months of the re-enrolment date 1 Oct 2026, the 9th anniversary of the duties start date 1 Oct 2017 (assuming each re-enrolment used the anniversary)', { source: 'pension:1' }),
        ...ALDER_ROWS.slice(4)
      ],
      today: '2026-10-27'
    },
    golden: {
      result: counts({ added: 1, removed: 0, updated: 1, closedByRegister: 1 }),
      removed: [],
      updated: [
        { id: 9, dueDate: '2027-02-28', basis: 'Re-declaration of compliance (NEST): within 5 months of the re-enrolment date 1 Oct 2026, the 9th anniversary of the duties start date 1 Oct 2017 (assuming each re-enrolment used the anniversary)', rule: 'pension.redeclaration.5m@2026.11', periodStart: null, taxYear: null }
      ],
      closed: [
        { id: 9, status: 'filed', doneOn: '2026-10-15', note: 'Recorded on the workplace pension register.' }
      ],
      inserted: givenTo(SAM, [
        added('pension_redeclaration', '2026-10-20', '2027-03-19', 'pension.redeclaration.5m@2026.11', 'Re-declaration of compliance (The People’s Pension, letter code B1C2): within 5 months of the re-enrolment date 20 Oct 2026, the 6th anniversary of the duties start date 20 Oct 2020 (assuming each re-enrolment used the anniversary)', { source: 'pension:2', status: 'filed', doneOn: '2026-10-25', note: 'Recorded on the workplace pension register.' })
      ]),
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 1, moved 1, closed 1 the pension register shows as done',
        after: {
          added: [
            'Auto-enrolment re-declaration · Re-enrolment 20 Oct 2026 · due 19 Mar 2027'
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
    golden: {
      result: counts({ added: 3, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: givenTo(SAM, [
        added('ct_payment', '2026-03-31', '2027-01-01', 'ct_payment.9m1d@2026.11', 'Corporation Tax for the period ending 31 Mar 2026: 9 months and 1 day after the period end (for a company that doesn’t pay by quarterly instalments)'),
        added('vat_return', '2027-03-31', '2027-05-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 31 Mar 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
        added('vat_return', '2027-06-30', '2027-08-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 30 Jun 2027: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)')
      ]),
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: added 3',
        after: {
          added: [
            'Corporation Tax payment · Year ending 31 Mar 2026 · due 1 Jan 2027',
            'VAT return · Period ending 31 Mar 2027 · due 7 May 2027',
            'VAT return · Period ending 30 Jun 2027 · due 7 Aug 2027'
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
        row(10, 'accounts', '2023-03-31', '2023-12-30', 'accounts.private.9m@2026.11', 'Accounts for the year ending 31 Mar 2023: 9 months after the year end (private company, Companies House)'),
        row(11, 'vat_return', '2024-02-29', '2024-04-07', 'vat.1m7d@2026.01', 'Not a quarter end'),
        row(9, 'vat_return', '2024-03-31', '2024-05-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 31 Mar 2024: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'),
        ...ALDER_ROWS
      ],
      today: '2026-10-27'
    },
    // Before P7.23 the overdue row 11 the rules no longer give was deleted; now it is retired.
    golden: {
      result: counts({ removed: 1, retired: 1, updated: 1 }),
      removed: [],
      retired: [
        { id: 11, status: 'not_needed', rule: 'retired:vat.1m7d@2026.01', reason: 'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it is overdue.' }
      ],
      updated: [
        { id: 10, dueDate: '2023-12-31', basis: 'Accounts for the year ending 31 Mar 2023: 9 months after the year end (private company, Companies House)', rule: 'accounts.private.9m@2026.11', periodStart: null, taxYear: null }
      ],
      closed: [],
      inserted: [],
      audit: {
        summary: 'Worked out Alder Bakeries Ltd’s deadlines again: kept 1 that no longer applied as not needed, moved 1',
        after: {
          added: [],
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
        added('vat_return', '2026-08-31', '2026-10-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 31 Aug 2026: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('confirmation_statement', '2026-10-24', '2026-11-07', 'confirmation_statement.14d@2026.11', 'Confirmation statement made up to 24 Oct 2026, the anniversary of incorporation: within 14 days (Companies House)'),
        added('vat_return', '2026-11-30', '2027-01-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 30 Nov 2026: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('vat_return', '2027-02-28', '2027-04-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 28 Feb 2027: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('vat_return', '2027-05-31', '2027-07-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 31 May 2027: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('vat_return', '2027-08-31', '2027-10-07', 'vat.1m7d@2026.11', 'VAT return for the quarter ending 31 Aug 2027: 1 month and 7 days after the quarter end (quarters ending May, Aug, Nov, Feb)'),
        added('confirmation_statement', '2027-10-24', '2027-11-07', 'confirmation_statement.14d@2026.11', 'Confirmation statement made up to 24 Oct 2027, the anniversary of incorporation: within 14 days (Companies House)')
      ],
      audit: {
        summary: 'Worked out Elm Florists Ltd’s deadlines again: added 7',
        after: {
          added: [
            'VAT return · Period ending 31 Aug 2026 · due 7 Oct 2026',
            'Confirmation statement · Made up to 24 Oct 2026 · due 7 Nov 2026',
            'VAT return · Period ending 30 Nov 2026 · due 7 Jan 2027',
            'VAT return · Period ending 28 Feb 2027 · due 7 Apr 2027',
            'VAT return · Period ending 31 May 2027 · due 7 Jul 2027',
            'VAT return · Period ending 31 Aug 2027 · due 7 Oct 2027',
            'Confirmation statement · Made up to 24 Oct 2027 · due 7 Nov 2027'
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
            'Payroll year end · Tax year 2026-27 · due 19 Apr 2027',
            'Payroll year end · Tax year 2026-27 · due 19 Apr 2027',
            'P11D and P11D(b) · Tax year 2026-27 · due 6 Jul 2027'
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
    golden: {
      result: counts({ added: 5, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [
        added('mtd_update', '2026-10-05', '2026-11-07', 'mtd.7th@2026.11', 'MTD for Income Tax quarterly update for 6 Jul 2026 to 5 Oct 2026 (2026-27): by 7 Nov 2026', { periodStart: '2026-07-06', taxYear: '2026-27' }),
        added('self_assessment', '2026-04-05', '2027-01-31', 'sa.31jan@2026.11', 'Self Assessment return for 2025-26: online by 31 January after the tax year', { taxYear: '2025-26' }),
        added('mtd_update', '2027-01-05', '2027-02-07', 'mtd.7th@2026.11', 'MTD for Income Tax quarterly update for 6 Oct 2026 to 5 Jan 2027 (2026-27): by 7 Feb 2027', { periodStart: '2026-10-06', taxYear: '2026-27' }),
        added('mtd_update', '2027-04-05', '2027-05-07', 'mtd.7th@2026.11', 'MTD for Income Tax quarterly update for 6 Jan 2027 to 5 Apr 2027 (2026-27): by 7 May 2027', { periodStart: '2027-01-06', taxYear: '2026-27' }),
        added('mtd_update', '2027-07-05', '2027-08-07', 'mtd.7th@2026.11', 'MTD for Income Tax quarterly update for 6 Apr 2027 to 5 Jul 2027 (2027-28): by 7 Aug 2027', { periodStart: '2027-04-06', taxYear: '2027-28' })
      ],
      audit: {
        summary: 'Worked out Ann Ash’s deadlines again: added 5',
        after: {
          added: [
            'MTD quarterly update · 6 Jul 2026 to 5 Oct 2026 · due 7 Nov 2026',
            'Self Assessment return · Tax year 2025-26 · due 31 Jan 2027',
            'MTD quarterly update · 6 Oct 2026 to 5 Jan 2027 · due 7 Feb 2027',
            'MTD quarterly update · 6 Jan 2027 to 5 Apr 2027 · due 7 May 2027',
            'MTD quarterly update · 6 Apr 2027 to 5 Jul 2027 · due 7 Aug 2027'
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
    golden: {
      result: counts({ added: 1, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [
        added('partnership_return', '2026-04-05', '2027-01-31', 'sa800.31jan@2026.11', 'Partnership return (SA800) for 2025-26: online by 31 January after the tax year', { taxYear: '2025-26' })
      ],
      audit: {
        summary: 'Worked out Cedar & Co’s deadlines again: added 1',
        after: {
          added: [
            'Partnership return · Tax year 2025-26 · due 31 Jan 2027'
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
    golden: {
      result: counts({ added: 1, removed: 0, updated: 0, closedByRegister: 0 }),
      removed: [],
      updated: [],
      closed: [],
      inserted: [
        added('trust_return', '2026-04-05', '2027-01-31', 'sa900.31jan@2026.11', 'Trust and estate return (SA900) for 2025-26: online by 31 January after the tax year', { taxYear: '2025-26' })
      ],
      audit: {
        summary: 'Worked out Dunmore Family Trust’s deadlines again: added 1',
        after: {
          added: [
            'Trust and estate return · Tax year 2025-26 · due 31 Jan 2027'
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
    expect(steps('the pension register closes a re-declaration made and files a new one')).toEqual([
      ['update', 9],
      ['close', 9],
      ['insert', 'pension_redeclaration|2026-10-20|pension:2']
    ])
    expect(steps('an old open row keeps the range open back to its period')).toEqual([
      ['update', 10],
      ['retire', 11]
    ])
    expect(steps('a year-end edit moves the periods, keeping the filed accounts')).toEqual([
      ['move', 2],
      ['move', 3],
      ['insert', 'accounts|2026-06-30|']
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
      stored: changed(ALDER_ROWS, { 4: { note: 'Waiting for the bank statements' }, 5: { assigneeId: 9 }, 6: { linkedBy: ['an HMRC submission'] }, 7: { assigneeId: null } }),
      today: '2026-11-10'
    })
    expect(plan.steps.map(brief)).toEqual([
      ['retire', 4, 'retired:vat.1m7d@2026.11'],
      ['retire', 5, 'retired:vat.1m7d@2026.11'],
      ['retire', 6, 'retired:vat.1m7d@2026.11'],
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
    const retired = { status: 'not_needed' as const, rule: 'retired:vat.1m7d@2026.11' }
    const rows = [
      row(20, 'vat_return', '2026-06-30', '2026-08-07', 'vat.1m7d@2026.11', 'Filed', { status: 'filed', assigneeId: SAM }),
      ...changed(ALDER_ROWS.filter((r) => r.kind === 'vat_return' && r.id !== 7), { 4: retired, 5: retired }),
      // Marked not needed by a person: never brought back.
      row(21, 'vat_return', '2027-06-30', '2027-08-07', 'vat.1m7d@2026.11', 'Dormant', { status: 'not_needed', assigneeId: SAM })
    ]
    // On 10 Jan 2027 row 4 was due 64 days ago, beyond the 31 days a new row may be: it comes back all the same.
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_VAT_ONLY, stored: rows, today: '2027-01-10' })
    expect(plan.steps.map(brief)).toEqual([
      ['revive', 4, '2026-11-07', 'vat.1m7d@2026.11'],
      ['revive', 5, '2027-02-07', 'vat.1m7d@2026.11'],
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
    const old = row(30, 'vat_return', '2024-06-30', '2024-08-07', 'retired:vat.1m7d@2026.11', 'Retired', { status: 'not_needed' })
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_VAT_ONLY, stored: [old, ...ALDER_ROWS.filter((r) => r.kind === 'vat_return')], today: '2026-10-27' })
    expect(plan.steps.map(brief)).toEqual([['revive', 30, '2024-08-07', 'vat.1m7d@2026.11']])
  })
})

describe('planDeadlineChanges: period rows move in place (P7.23)', () => {
  it('moves a confirmation statement onto its new date, keeping the row', () => {
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: { ...ALDER_FACTS, incorporationDate: '2014-06-20' }, stored: ALDER_ROWS, today: '2026-10-27' })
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
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: { ...ALDER_FACTS, yearEnd: { month: 6, day: 30 } }, stored: [...changed(ALDER_ROWS, { 1: { status: 'filed' } }), imported], today: '2026-10-27' })
    expect(plan.steps.map(brief)).toEqual([
      ['move', 2, '2026-06-30', '2027-04-01'],
      ['remove', 3],
      ['insert', 'accounts|2026-06-30|', '2027-03-31']
    ])
  })

  it('moves one to one, the largest overlap first, whatever order the rows were read in', () => {
    // A year end moved to 31 Dec leaves one CT600 to take: the period to 31 Dec 2025 shares 275 days with the year to 31 Mar 2026, and 90 with the year to 31 Mar 2025 (overdue, so kept).
    const older = row(30, 'ct600', '2025-03-31', '2026-03-31', 'ct600.12m@2026.11', 'Corporation Tax return for the period ending 31 Mar 2025: 12 months after the period end', { assigneeId: SAM })
    const newer = ALDER_ROWS.find((r) => r.id === 3)!
    const input = (stored: StoredDeadline[]): DeadlinePlanInput => ({ client: ALDER_CLIENT, facts: { ...ALDER_FACTS, yearEnd: { month: 12, day: 31 }, services: [service('ct600')] }, stored, today: '2026-10-27' })
    // (The CT600 service gives the CT payments too; none is stored, so they are added.)
    const payments = [
      ['insert', 'ct_payment|2025-12-31|', '2026-10-01'],
      ['insert', 'ct_payment|2026-12-31|', '2027-10-01']
    ]
    expect(planDeadlineChanges(input([older, newer])).steps.map(brief)).toEqual([['retire', 30, 'retired:ct600.12m@2026.11'], ['move', 3, '2025-12-31', '2026-12-31'], ...payments])
    expect(planDeadlineChanges(input([newer, older])).steps.map(brief)).toEqual([['move', 3, '2025-12-31', '2026-12-31'], ['retire', 30, 'retired:ct600.12m@2026.11'], ...payments])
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
    const plan = planDeadlineChanges({ client: ALDER_CLIENT, facts: ALDER_FACTS, stored: ALDER_ROWS.map((r) => ({ ...r, rule: r.rule.replace('@2026.11', '@2026.01') })), today: '2026-10-27' })
    expect(plan.steps.map((s) => s.action)).toEqual(Array(8).fill('update'))
    expect(plan.steps.every((s) => s.action === 'update' && s.rule.endsWith('@2026.11'))).toBe(true)
    expect(plan.counts).toEqual(counts({ reversioned: 8 }))
    expect(plan.audit).toBeNull()
  })
})
