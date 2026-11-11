/**
 * applyFacts against every reconciliation rule of 07 §27.4, and the cases
 * of §28 it answers (a mass change, the feed stops), through a registered
 * fake HMRC fact source: no sync and no HMRC call, only the facts the sync
 * would supply, so each rule is checked where it is carried out, in the
 * database (P8.56a).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recordChange } from '@main/access/audit'
import {
  clearDeadlineFactSources,
  clearHeldPlanRecorders,
  heldIssueKey,
  regenerateAllDeadlines,
  regenerateDeadlines,
  registerDeadlineFactSource,
  registerHeldPlanRecorder,
  type DeadlineTrigger,
  type HeldDeadlinePlan
} from '@main/records/compliance'
import { DEADLINE_RULES_VERSION, type HmrcFeed, type HmrcItsaFeed, type HmrcItsaObligation, type HmrcObligation } from '@shared/domain/deadlines'
import { WITHDRAWN_SUFFIX } from '@shared/domain/deadline-plan'
import { NOW, partner, practice, staff, type Practice } from './helpers'

const V = DEADLINE_RULES_VERSION
const HMRC_RULE = `vat.hmrc@${V}`
const RULE_RULE = `vat.1m7d@${V}`

/** Alder: a company on VAT stagger 1 (quarters to Mar, Jun, Sep, Dec), looked after by staff. */
const ALDER = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567', vatStagger: '1', assignedToId: staff.id }

/** An obligation from HMRC: open, or fulfilled when it has a received date. */
const ob = (start: string, end: string, due: string, received: string | null = null, marker: HmrcObligation['marker'] = null): HmrcObligation => ({
  start,
  end,
  due,
  status: received ? 'fulfilled' : 'open',
  received,
  marker
})

/** The quarter to 30 Sep 2026, due 7 Nov 2026: outstanding on the day (27 Oct 2026). */
const Q3 = ob('2026-07-01', '2026-09-30', '2026-11-07')
/** The quarter to 30 Jun 2026, received 5 Aug 2026. */
const Q2_RECEIVED = ob('2026-04-01', '2026-06-30', '2026-08-07', '2026-08-05')

/** A live feed, fetched in full for 2026 unless told otherwise. */
const feed = (obligations: HmrcObligation[], extra: Partial<HmrcFeed> = {}): HmrcFeed => ({ state: 'ok', complete: { from: '2026-01-01', to: '2026-12-31' }, obligations, ...extra })

interface VatRow {
  id: number
  period_end: string
  period_start: string | null
  due_date: string
  status: string
  rule: string
  origin: string
  historic: number
  done_on: string | null
  note: string | null
  not_needed_reason: string | null
  assignee_id: number | null
}

interface Issue {
  dedupe_key: string
  kind: string
  severity: string
  status: string
  entity_id: string | null
}

describe('applyFacts and HMRC’s facts (07 §27.4)', () => {
  let p: Practice
  let alder: number
  let now: Date
  /** What the fake source supplies: each client's VAT feed, and its Income Tax feed. */
  const feeds = new Map<number, HmrcFeed | null>()
  const itsaFeeds = new Map<number, HmrcItsaFeed>()
  let reads = 0

  const run = (clientId: number, trigger: DeadlineTrigger = 'sync', whole = false) => regenerateDeadlines(p.db, clientId, { actor: partner, now, trigger, ...(whole ? { whole } : {}) })

  const vat = (clientId: number): VatRow[] =>
    p.db
      .prepare(
        `SELECT id, period_end, period_start, due_date, status, rule, origin, historic, done_on, note, not_needed_reason, assignee_id
         FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end, id`
      )
      .all(clientId) as VatRow[]
  const at = (clientId: number, end: string): VatRow[] => vat(clientId).filter((r) => r.period_end === end)
  const one = (clientId: number, end: string): VatRow => {
    const rows = at(clientId, end)
    expect(rows).toHaveLength(1)
    return rows[0]!
  }
  /** The row's status, rule, historic and done_on, as the rules of §27.4 are checked. */
  const state = (r: VatRow) => ({ status: r.status, rule: r.rule, historic: r.historic, done_on: r.done_on })

  const issues = (clientId: number): Issue[] =>
    p.db.prepare("SELECT dedupe_key, kind, severity, status, entity_id FROM data_issues WHERE dedupe_key LIKE ? ORDER BY id").all(`hmrc:${clientId}:%`) as Issue[]
  const openFlags = (clientId: number): Array<[string, string, number]> =>
    issues(clientId)
      .filter((i) => i.status === 'open')
      .map((i) => [i.kind, i.severity, Number(i.entity_id)])

  /** A row as a person or the import left it. */
  const put = (
    clientId: number,
    row: { end: string; due: string; kind?: string; start?: string | null; origin?: string; status?: string; rule?: string; historic?: boolean; doneOn?: string | null; reason?: string | null; note?: string | null }
  ): number => {
    const t = now.toISOString()
    const r = p.db
      .prepare(
        `INSERT INTO deadlines (client_id, kind, period_end, period_start, source, due_date, basis, rule, origin, status, assignee_id, done_on, done_at, not_needed_reason, note, historic,
           created_at, updated_at, created_by, updated_by)
         VALUES (?, ?, ?, ?, '', ?, 'As recorded', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`
      )
      .run(
        clientId,
        row.kind ?? 'vat_return',
        row.end,
        row.start ?? null,
        row.due,
        row.rule ?? '',
        row.origin ?? 'manual',
        row.status ?? 'open',
        staff.id,
        row.doneOn ?? null,
        (row.status ?? 'open') === 'open' ? null : t,
        row.reason ?? null,
        row.note ?? null,
        row.historic ? 1 : 0,
        t,
        t
      )
    return Number(r.lastInsertRowid)
  }
  /** Takes the rule-made VAT rows away, so a case starts from the rows it puts. */
  const clearVat = (clientId: number): void => {
    p.db.prepare("DELETE FROM deadlines WHERE client_id = ? AND kind = 'vat_return'").run(clientId)
  }
  const audits = (): number => p.audit('deadlines.regenerate').length

  beforeEach(async () => {
    feeds.clear()
    itsaFeeds.clear()
    reads = 0
    now = NOW
    registerDeadlineFactSource({
      id: 'integrations.hmrc.test',
      supply(_db, clientIds) {
        reads += 1
        const out = new Map<number, { hmrc: { vat: HmrcFeed | null; itsa?: HmrcItsaFeed } }>()
        for (const id of clientIds) {
          const itsa = itsaFeeds.get(id)
          if (feeds.has(id) || itsa) out.set(id, { hmrc: { vat: feeds.get(id) ?? null, ...(itsa ? { itsa } : {}) } })
        }
        return out
      }
    })
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', ALDER, ['vat'])
  })
  afterEach(() => {
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
  })

  it('works out a client with no feed from the rules alone (the start every case below is compared with)', () => {
    expect(vat(alder).map((r) => [r.period_end, r.due_date, r.rule])).toEqual([
      ['2026-09-30', '2026-11-07', RULE_RULE],
      ['2026-12-31', '2027-02-07', RULE_RULE],
      ['2027-03-31', '2027-05-07', RULE_RULE],
      ['2027-06-30', '2027-08-07', RULE_RULE]
    ])
    expect(reads).toBeGreaterThan(0)
  })


  /** HMRC's 2026 for Alder: Q2 received, Q3 and Q4 outstanding (stagger 1). */
  const Q4 = ob('2026-10-01', '2026-12-31', '2027-02-07')
  const ALDER_2026 = [Q2_RECEIVED, Q3, Q4]

  describe('an open obligation', () => {
    it('inserts one no row takes, open, with HMRC’s rule, dates and the client’s assignee, whatever its due date', () => {
      clearVat(alder)
      const q1 = ob('2026-01-01', '2026-03-31', '2026-05-07') // overdue since May: outside the 31-day lookback, still outstanding at HMRC
      feeds.set(alder, feed([q1, Q3]))
      run(alder)
      const row = one(alder, '2026-03-31')
      expect(state(row)).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(row).toMatchObject({ period_start: '2026-01-01', due_date: '2026-05-07', origin: 'generated', assignee_id: staff.id })
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([])
      expect(p.audit('deadlines.regenerate').at(-1)!.after).toMatchObject({ added: expect.arrayContaining([expect.objectContaining({ reason: 'hmrc_outstanding' })]) })
    })

    it('adopts the row on HMRC’s key, manual included: HMRC’s due date and rule, out of history, origin, assignee and note kept', () => {
      clearVat(alder)
      const manual = put(alder, { end: '2026-09-30', due: '2026-11-10', origin: 'manual', historic: true, note: 'Client sends records late' })
      feeds.set(alder, feed([Q3]))
      run(alder)
      const row = one(alder, '2026-09-30')
      expect(row.id).toBe(manual)
      expect(state(row)).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(row).toMatchObject({ due_date: '2026-11-07', period_start: '2026-07-01', origin: 'manual', assignee_id: staff.id, note: 'Client sends records late' })
      expect(openFlags(alder)).toEqual([])
      expect(p.audit('deadlines.regenerate').at(-1)!.summary).toContain('brought 1 back to the worklist by HMRC')
    })

    it('adopts a row the rules stored early for the year in progress in place, under the same key', () => {
      const early = one(alder, '2026-12-31')
      expect(early.rule).toBe(RULE_RULE)
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      const row = one(alder, '2026-12-31')
      expect(row.id).toBe(early.id)
      expect(state(row)).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(row).toMatchObject({ period_start: '2026-10-01', due_date: '2027-02-07', origin: 'generated' })
    })

    it('rekeys an open generated row in the slot onto HMRC’s period end, keeping its id and assignee, out of history', () => {
      const q3 = one(alder, '2026-09-30')
      p.db.prepare("UPDATE deadlines SET period_end = '2026-10-05', due_date = '2026-11-12', historic = 1 WHERE id = ?").run(q3.id)
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      expect(at(alder, '2026-10-05')).toEqual([])
      const row = one(alder, '2026-09-30')
      expect(row.id).toBe(q3.id)
      expect(state(row)).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(row).toMatchObject({ due_date: '2026-11-07', assignee_id: staff.id })
      expect(openFlags(alder)).toEqual([])
      expect(p.audit('deadlines.regenerate').at(-1)!.after).toMatchObject({ moved: [expect.objectContaining({ before: expect.objectContaining({ period_end: '2026-10-05' }) })] })
    })

    it('replaces an open imported row in the slot with HMRC’s: closed as not needed with the reason, HMRC’s row added', () => {
      p.db.prepare("DELETE FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end = '2026-09-30'").run(alder)
      const imported = put(alder, { end: '2026-10-05', due: '2026-11-12', origin: 'imported' })
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      const old = one(alder, '2026-10-05')
      expect(old.id).toBe(imported)
      expect(state(old)).toEqual({ status: 'not_needed', rule: '', historic: 0, done_on: null })
      expect(old.not_needed_reason).toBe('Replaced by HMRC’s record of this period (1 Jul 2026–30 Sep 2026)')
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([])
    })

    it('never moves a manual row in the slot with another end: flagged hmrc_manual_slot, and HMRC’s row added beside it', () => {
      p.db.prepare("DELETE FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end = '2026-09-30'").run(alder)
      const manual = put(alder, { end: '2026-10-05', due: '2026-11-12', origin: 'manual' })
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      expect(state(one(alder, '2026-10-05'))).toEqual({ status: 'open', rule: '', historic: 0, done_on: null })
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([['hmrc_manual_slot', 'warning', manual]])
      // Once HMRC's row is there beside it, the next run gives the same flag, not another.
      run(alder, 'six_hourly_check')
      expect(state(one(alder, '2026-10-05'))).toEqual({ status: 'open', rule: '', historic: 0, done_on: null })
      expect(issues(alder).map((i) => [i.kind, i.status])).toEqual([['hmrc_manual_slot', 'open']])
    })

    it('never reopens a row filed here that HMRC still shows outstanding: hmrc_still_open past the due date and the grace, resolved once HMRC shows it received', () => {
      clearVat(alder)
      const filed = put(alder, { end: '2026-06-30', start: '2026-04-01', due: '2026-08-07', origin: 'generated', rule: HMRC_RULE, status: 'filed', doneOn: '2026-08-01' })
      feeds.set(alder, feed([ob('2026-04-01', '2026-06-30', '2026-08-07'), Q3]))
      run(alder)
      expect(state(one(alder, '2026-06-30'))).toEqual({ status: 'filed', rule: HMRC_RULE, historic: 0, done_on: '2026-08-01' })
      expect(openFlags(alder)).toEqual([['hmrc_still_open', 'warning', filed]])

      // HMRC now shows it received: the flag clears itself, and the row filed here keeps its own date.
      feeds.set(alder, feed([Q2_RECEIVED, Q3]))
      run(alder)
      expect(state(one(alder, '2026-06-30'))).toEqual({ status: 'filed', rule: HMRC_RULE, historic: 0, done_on: '2026-08-01' })
      expect(openFlags(alder)).toEqual([])
      expect(issues(alder).map((i) => [i.kind, i.status])).toEqual([['hmrc_still_open', 'resolved']])
    })

    it('leaves a row marked not needed as it is, with the error hmrc_open_not_needed', () => {
      clearVat(alder)
      const notNeeded = put(alder, { end: '2026-09-30', due: '2026-11-07', status: 'not_needed', reason: 'Client deregistered' })
      feeds.set(alder, feed([Q3]))
      run(alder)
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'not_needed', rule: '', historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([['hmrc_open_not_needed', 'error', notNeeded]])
    })
  })

  describe('a fulfilled obligation', () => {
    it('closes an open row in the slot as filed on HMRC’s received date, by nobody, out of history', () => {
      const q3 = one(alder, '2026-09-30')
      p.db.prepare('UPDATE deadlines SET historic = 1 WHERE id = ?').run(q3.id)
      feeds.set(alder, feed([Q2_RECEIVED, ob('2026-07-01', '2026-09-30', '2026-11-07', '2026-10-20'), Q4]))
      run(alder)
      const row = one(alder, '2026-09-30')
      expect(row.id).toBe(q3.id)
      expect(state(row)).toEqual({ status: 'filed', rule: RULE_RULE, historic: 0, done_on: '2026-10-20' })
      expect(row.note).toBe('HMRC shows this return received on 20 Oct 2026.')
      expect(p.db.prepare('SELECT done_by FROM deadlines WHERE id = ?').get(q3.id)).toEqual({ done_by: null })
      expect(openFlags(alder)).toEqual([])
    })

    it('inserts one no row takes as filed back to the history start (24 months), and none older', () => {
      clearVat(alder)
      feeds.set(alder, feed([ob('2024-07-01', '2024-09-30', '2024-11-07', '2024-11-01'), ob('2024-10-01', '2024-12-31', '2025-02-07', '2025-02-03'), Q2_RECEIVED, Q3]))
      run(alder)
      expect(at(alder, '2024-09-30')).toEqual([])
      expect(state(one(alder, '2024-12-31'))).toEqual({ status: 'filed', rule: HMRC_RULE, historic: 0, done_on: '2025-02-03' })
      expect(state(one(alder, '2026-06-30'))).toEqual({ status: 'filed', rule: HMRC_RULE, historic: 0, done_on: '2026-08-05' })
      expect(one(alder, '2026-06-30').note).toBe('HMRC shows this return received on 5 Aug 2026.')
      expect(openFlags(alder)).toEqual([])
    })

    it('changes nothing on a row filed here another way', () => {
      clearVat(alder)
      const filed = put(alder, { end: '2026-06-30', due: '2026-08-07', status: 'filed', doneOn: '2026-08-03' })
      feeds.set(alder, feed([Q2_RECEIVED, Q3]))
      run(alder)
      const row = one(alder, '2026-06-30')
      expect(row.id).toBe(filed)
      expect(state(row)).toEqual({ status: 'filed', rule: '', historic: 0, done_on: '2026-08-03' })
      expect(openFlags(alder)).toEqual([])
    })

    it('leaves a row marked not needed as it is, with the information hmrc_received_not_needed', () => {
      clearVat(alder)
      const notNeeded = put(alder, { end: '2026-06-30', due: '2026-08-07', status: 'not_needed', reason: 'Filed by the previous accountant' })
      feeds.set(alder, feed([Q2_RECEIVED, Q3]))
      run(alder)
      expect(state(one(alder, '2026-06-30'))).toEqual({ status: 'not_needed', rule: '', historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([['hmrc_received_not_needed', 'info', notNeeded]])
    })
  })

  describe('a row no obligation takes', () => {
    it('removes a rule-made row whose whole period is inside the window fetched in full, and flags an imported or manual one hmrc_no_obligation', () => {
      const ruleMade = put(alder, { end: '2026-10-31', start: '2026-10-01', due: '2026-12-07', origin: 'generated', rule: RULE_RULE })
      const imported = put(alder, { end: '2026-11-30', start: '2026-11-01', due: '2027-01-07', origin: 'imported' })
      const manual = put(alder, { end: '2026-05-31', start: '2026-05-01', due: '2026-07-07', origin: 'manual' })
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      expect(p.db.prepare('SELECT count(*) AS n FROM deadlines WHERE id = ?').get(ruleMade)).toEqual({ n: 0 })
      expect(state(one(alder, '2026-11-30'))).toEqual({ status: 'open', rule: '', historic: 0, done_on: null })
      expect(state(one(alder, '2026-05-31'))).toEqual({ status: 'open', rule: '', historic: 0, done_on: null })
      expect(openFlags(alder).sort()).toEqual(
        [
          ['hmrc_no_obligation', 'warning', imported],
          ['hmrc_no_obligation', 'warning', manual]
        ].sort()
      )
      expect(p.audit('deadlines.regenerate').at(-1)!.after).toMatchObject({ removed: [expect.stringContaining('31 Oct 2026')] })
    })

    it('leaves a row whose period starts before the window as it is, for the historic sweep', () => {
      const before = put(alder, { end: '2025-12-31', start: '2025-10-01', due: '2026-02-07', origin: 'generated', rule: RULE_RULE })
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      const row = one(alder, '2025-12-31')
      expect(row.id).toBe(before)
      expect(state(row)).toEqual({ status: 'open', rule: RULE_RULE, historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([])
    })

    it('flags an imported VAT row due after the 7th vat_period_from_due_date, naming HMRC’s nearest period end, and keeps hmrc_no_obligation for the rest (DC-14)', () => {
      // Due 10 Dec, worked back to 31 Oct: a month late for HMRC's 30 Sep quarter (stagger 1).
      const late = put(alder, { end: '2026-10-31', start: '2026-08-01', due: '2026-12-10', origin: 'imported' })
      const onTheSeventh = put(alder, { end: '2026-08-31', start: '2026-06-01', due: '2026-10-07', origin: 'imported' })
      const manual = put(alder, { end: '2026-05-31', start: '2026-03-01', due: '2026-07-12', origin: 'manual' })
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      expect(state(one(alder, '2026-10-31'))).toEqual({ status: 'open', rule: '', historic: 0, done_on: null })
      expect(openFlags(alder).sort()).toEqual(
        [
          ['vat_period_from_due_date', 'warning', late],
          ['hmrc_no_obligation', 'warning', onTheSeventh],
          ['hmrc_no_obligation', 'warning', manual]
        ].sort()
      )
      const title = (id: number) => (p.db.prepare("SELECT title FROM data_issues WHERE entity_id = ? AND dedupe_key LIKE 'hmrc:%' AND status = 'open'").get(String(id)) as { title: string }).title
      expect(title(late)).toBe('This period was worked out from a due date after the 7th and may be a month late; HMRC has a return ending 30 Sep 2026.')
      run(alder)
      expect(openFlags(alder)).toHaveLength(3)
    })

    it('keeps one live row per period (DC-12): the row on HMRC’s key survives, a generated twin goes, an imported twin is flagged', () => {
      const q3 = one(alder, '2026-09-30')
      const twin = put(alder, { end: '2026-10-02', start: '2026-07-01', due: '2026-11-09', origin: 'generated', rule: RULE_RULE })
      const imported = put(alder, { end: '2026-10-05', start: '2026-07-01', due: '2026-11-07', origin: 'imported' })
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(one(alder, '2026-09-30').id).toBe(q3.id)
      expect(p.db.prepare('SELECT count(*) AS n FROM deadlines WHERE id = ?').get(twin)).toEqual({ n: 0 })
      expect(state(one(alder, '2026-10-05'))).toEqual({ status: 'open', rule: '', historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([['hmrc_no_obligation', 'warning', imported]])
    })

    it('keeps an HMRC row HMRC stops listing, flagged hmrc_obligation_withdrawn, and clears the flag when HMRC lists it again', () => {
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      const q3 = one(alder, '2026-09-30')
      feeds.set(alder, feed([Q2_RECEIVED, Q4]))
      run(alder)
      expect(one(alder, '2026-09-30').id).toBe(q3.id)
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([['hmrc_obligation_withdrawn', 'warning', q3.id]])
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      expect(openFlags(alder)).toEqual([])
    })
  })

  describe('HMRC’s periods and the rules beyond them', () => {
    it('lets HMRC win over a stagger on the record that contradicts it, projecting at HMRC’s cadence beyond its horizon; the rows it replaces wait for a partner', () => {
      const before = vat(alder)
      feeds.set(
        alder,
        feed([ob('2026-02-01', '2026-04-30', '2026-06-07', '2026-06-01'), ob('2026-05-01', '2026-07-31', '2026-09-07', '2026-09-01'), ob('2026-08-01', '2026-10-31', '2026-12-07')])
      )
      run(alder)
      expect(state(one(alder, '2026-10-31'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(at(alder, '2027-01-31').map((r) => r.rule)).toEqual([RULE_RULE])
      // The four stagger-1 rows are more than the breaker lets go at once: still open, each held for a partner.
      for (const r of before) expect(state(one(alder, r.period_end))).toEqual({ status: 'open', rule: RULE_RULE, historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual(before.map((r) => ['hmrc_change_held', 'warning', r.id]))
      // A partner accepts: the held changes apply whole, and their issues are resolved.
      run(alder, 'sync', true)
      expect(before.flatMap((r) => at(alder, r.period_end))).toEqual([])
      expect(vat(alder).filter((r) => r.status === 'open').map((r) => r.period_end)).toEqual(['2026-10-31', '2027-01-31', '2027-04-30', '2027-07-31'])
      expect(openFlags(alder)).toEqual([])
    })

    it('projects a blank stagger at the one HMRC’s periods show, at once', async () => {
      const birch = await p.client('Birch Joinery Ltd', { ...ALDER, companyNumber: '07654321', vatStagger: null }, ['vat'])
      expect(vat(birch)).toEqual([])
      feeds.set(birch, feed(ALDER_2026))
      run(birch)
      expect(vat(birch).map((r) => [r.period_end, r.status, r.rule])).toEqual([
        ['2026-06-30', 'filed', HMRC_RULE],
        ['2026-09-30', 'open', HMRC_RULE],
        ['2026-12-31', 'open', HMRC_RULE],
        ['2027-03-31', 'open', RULE_RULE],
        ['2027-06-30', 'open', RULE_RULE]
      ])
      expect(p.db.prepare("SELECT basis FROM deadlines WHERE client_id = ? AND period_end = '2027-03-31'").get(birch)).toEqual({ basis: expect.stringContaining('as HMRC’s periods show') })
    })

    it('keys irregular periods by HMRC’s end and projects none beyond them', async () => {
      const birch = await p.client('Birch Joinery Ltd', { ...ALDER, companyNumber: '07654321', vatStagger: null }, ['vat'])
      feeds.set(birch, feed([ob('2026-04-05', '2026-07-04', '2026-08-11', '2026-08-10'), ob('2026-07-05', '2026-10-04', '2026-11-11')]))
      run(birch)
      expect(vat(birch).map((r) => [r.period_end, r.status, r.rule, r.done_on])).toEqual([
        ['2026-07-04', 'filed', HMRC_RULE, '2026-08-10'],
        ['2026-10-04', 'open', HMRC_RULE, null]
      ])
    })

    it('takes an annual period’s row and due date from HMRC, and projects none beyond it while connected', async () => {
      const birch = await p.client('Birch Joinery Ltd', { ...ALDER, companyNumber: '07654321', vatStagger: 'annual' }, ['vat'])
      feeds.set(birch, feed([ob('2025-11-01', '2026-10-31', '2026-12-31')], { complete: { from: '2025-11-01', to: '2026-10-31' } }))
      run(birch)
      const hmrcRow = ['2026-10-31', '2026-12-31', 'open', HMRC_RULE, 0, null]
      // The rules' annual row for the year to 31 Mar 2027 is no longer given; it was Birch's only open VAT row, so its removal waits for a partner.
      const projected = one(birch, '2027-03-31')
      expect(vat(birch).map((r) => [r.period_end, r.due_date, r.status, r.rule, r.historic, r.done_on])).toEqual([hmrcRow, ['2027-03-31', '2027-05-31', 'open', `vat.annual.2m@${V}`, 0, null]])
      expect(openFlags(birch)).toEqual([['hmrc_change_held', 'warning', projected.id]])
      run(birch, 'sync', true)
      expect(vat(birch).map((r) => [r.period_end, r.due_date, r.status, r.rule, r.historic, r.done_on])).toEqual([hmrcRow])
    })

    it('treats a 9999 obligation as the final return: the projected rows after it go, counted by the breaker, and none comes back', () => {
      const after = vat(alder).filter((r) => r.period_end > '2026-09-30')
      expect(after).toHaveLength(3)
      feeds.set(alder, feed([Q2_RECEIVED, ob('2026-07-01', '2026-09-30', '2026-11-07', null, 'final')]))
      run(alder)
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      // Three removals at once: held for a partner, still open.
      expect(openFlags(alder)).toEqual(after.map((r) => ['hmrc_change_held', 'warning', r.id]))
      run(alder, 'sync', true)
      expect(vat(alder).map((r) => r.period_end)).toEqual(['2026-06-30', '2026-09-30'])
      run(alder, 'six_hourly_check')
      expect(vat(alder).map((r) => r.period_end)).toEqual(['2026-06-30', '2026-09-30'])
    })

    it('never makes a deadline of a 0000 obligation, nor lets it take a row’s slot', () => {
      const q4 = one(alder, '2026-12-31')
      feeds.set(alder, feed([Q3, ob('2026-10-01', '2026-12-31', '2027-02-07', null, 'outside')]))
      run(alder)
      const row = one(alder, '2026-12-31')
      expect(row.id).toBe(q4.id)
      expect(state(row)).toEqual({ status: 'open', rule: RULE_RULE, historic: 0, done_on: null })
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([])
    })

    it('gives no VAT deadlines while the VAT service is off, whatever HMRC holds', async () => {
      const cedar = await p.client('Cedar Lettings Ltd', { ...ALDER, companyNumber: '08765432' }, ['accounts'])
      feeds.set(cedar, feed(ALDER_2026))
      run(cedar)
      expect(vat(cedar)).toEqual([])
      expect(openFlags(cedar)).toEqual([])
    })
  })

  describe('a feed that is not live', () => {
    it.each(['insolvent', 'not_found'] as const)('removes nothing while the feed is %s', (stateName) => {
      const ruleMade = put(alder, { end: '2026-10-31', start: '2026-10-01', due: '2026-12-07', origin: 'generated', rule: RULE_RULE })
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      const q3 = one(alder, '2026-09-30')
      expect(at(alder, '2026-10-31')).toEqual([]) // a live feed removes it
      const kept = put(alder, { end: '2026-10-31', start: '2026-10-01', due: '2026-12-07', origin: 'generated', rule: RULE_RULE })
      expect(kept).not.toBe(ruleMade)
      feeds.set(alder, feed([Q2_RECEIVED, Q4], { state: stateName }))
      run(alder)
      expect(state(one(alder, '2026-10-31'))).toEqual({ status: 'open', rule: RULE_RULE, historic: 0, done_on: null })
      expect(one(alder, '2026-09-30').id).toBe(q3.id)
      expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(openFlags(alder)).toEqual([])
    })

    it.each(['stopped', 'not_authorised'] as const)(
      'freezes a %s feed: every open HMRC row kept, an overdue one outside the lookback included, flagged hmrc_feed_stopped, the other hmrc: flags kept',
      (stateName) => {
        clearVat(alder)
        const manual = put(alder, { end: '2026-10-03', due: '2026-11-10', origin: 'manual' })
        const q1 = ob('2026-01-01', '2026-03-31', '2026-05-07')
        feeds.set(alder, feed([q1, Q2_RECEIVED, Q3, Q4]))
        run(alder)
        const live = vat(alder)
        expect(openFlags(alder)).toEqual([['hmrc_manual_slot', 'warning', manual]])

        // HMRC stops updating the client: the last accepted obligations, frozen, and HMRC no longer lists Q1 and Q3 anywhere.
        feeds.set(alder, feed([Q2_RECEIVED, Q4], { state: stateName }))
        run(alder)
        expect(vat(alder)).toEqual(live)
        expect(state(one(alder, '2026-03-31'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
        const openHmrc = live.filter((r) => r.status === 'open' && r.rule === HMRC_RULE).map((r) => r.id)
        expect(openHmrc).toHaveLength(3)
        expect(openFlags(alder).sort()).toEqual([['hmrc_manual_slot', 'warning', manual], ...openHmrc.map((id) => ['hmrc_feed_stopped', 'warning', id] as [string, string, number])].sort())

        // A recheck while frozen changes nothing either; once the feed is live again the stopped flags clear.
        regenerateAllDeadlines(p.db, { actor: partner, now })
        expect(vat(alder)).toEqual(live)
        feeds.set(alder, feed([q1, Q2_RECEIVED, Q3, Q4]))
        run(alder)
        expect(openFlags(alder)).toEqual([['hmrc_manual_slot', 'warning', manual]])
      }
    )
  })

  describe('each feed frozen on its own (P8.80a)', () => {
    /** Birch: a sole trader on VAT stagger 1 and MTD for Income Tax, looked after by staff. */
    const BIRCH = { vatStagger: '1', assignedToId: staff.id }
    const iq = (start: string, end: string, due: string, received: string | null = null): HmrcItsaObligation => ({ ...ob(start, end, due, received), kind: 'quarterly', taxYear: '2026-27', business: 'XAIS00000000001' })
    /** HMRC's 2026-27 for Birch: the first quarter received, the rest and the tax return outstanding. */
    const BIRCH_ITSA = [
      iq('2026-04-06', '2026-07-05', '2026-08-07', '2026-08-01'),
      iq('2026-07-06', '2026-10-05', '2026-11-07'),
      iq('2026-10-06', '2027-01-05', '2027-02-07'),
      iq('2027-01-06', '2027-04-05', '2027-05-07'),
      { ...ob('2026-04-06', '2027-04-05', '2028-01-31'), kind: 'tax_return', taxYear: '2026-27', business: null } satisfies HmrcItsaObligation
    ]
    const itsaFeed = (extra: Partial<HmrcItsaFeed> = {}): HmrcItsaFeed => ({
      state: 'ok',
      complete: { from: '2026-04-06', to: '2027-04-05' },
      obligations: BIRCH_ITSA,
      statuses: [{ taxYear: '2026-27', status: 'mtd_mandated' }],
      agentType: 'main',
      ...extra
    })
    const kindOf = (id: number): string => (p.db.prepare('SELECT kind FROM deadlines WHERE id = ?').get(id) as { kind: string }).kind
    /** The open flags as [code, kind of the row, row id]. */
    const flagsOf = (clientId: number): Array<[string, string, number]> => openFlags(clientId).map(([code, , id]) => [code, kindOf(id), id] as [string, string, number]).sort()
    const openOf = (clientId: number, kind: string, rule: string): number[] =>
      (p.db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND kind = ? AND status = 'open' AND rule = ? ORDER BY id").all(clientId, kind, rule) as Array<{ id: number }>).map((r) => r.id)

    let birch: number
    let vatManual: number
    let mtdManual: number
    beforeEach(async () => {
      birch = await p.client('Birch Joinery', BIRCH, ['vat', 'mtd_income_tax'], 'sole_trader')
      clearVat(birch)
      // A manual row in a VAT slot and one in an Income Tax slot, each with another end: both flagged hmrc_manual_slot while both feeds are live.
      vatManual = put(birch, { end: '2026-10-03', due: '2026-11-10', origin: 'manual' })
      mtdManual = put(birch, { kind: 'mtd_update', end: '2026-10-03', start: '2026-07-06', due: '2026-11-07', origin: 'manual' })
      feeds.set(birch, feed(ALDER_2026))
      itsaFeeds.set(birch, itsaFeed())
      run(birch)
      expect(flagsOf(birch)).toEqual(
        [
          ['hmrc_manual_slot', 'vat_return', vatManual],
          ['hmrc_manual_slot', 'mtd_update', mtdManual]
        ].sort()
      )
    })

    it('raises and resolves the VAT flags while the Income Tax feed is stopped, and keeps every Income Tax flag as it is', () => {
      // The VAT flag no longer true (its row has gone), a new one in another VAT slot, and HMRC stops updating Income Tax.
      p.db.prepare('DELETE FROM deadlines WHERE id = ?').run(vatManual)
      const vatNew = put(birch, { end: '2026-12-28', due: '2027-02-04', origin: 'manual' })
      itsaFeeds.set(birch, itsaFeed({ state: 'stopped', obligations: BIRCH_ITSA.slice(0, 2) }))
      const mtdRows = p.db.prepare("SELECT * FROM deadlines WHERE client_id = ? AND kind IN ('mtd_update', 'self_assessment') ORDER BY id").all(birch)
      run(birch)
      const stopped = [...openOf(birch, 'mtd_update', `mtd.hmrc@${V}`), ...openOf(birch, 'self_assessment', `sa.hmrc@${V}`)]
      expect(stopped.length).toBeGreaterThan(0)
      expect(flagsOf(birch)).toEqual(
        [
          ['hmrc_manual_slot', 'vat_return', vatNew],
          ['hmrc_manual_slot', 'mtd_update', mtdManual],
          ...stopped.map((id) => ['hmrc_feed_stopped', kindOf(id), id])
        ].sort()
      )
      expect(issues(birch).find((i) => i.dedupe_key === `hmrc:${birch}:hmrc_manual_slot:${vatManual}`)?.status).toBe('resolved')
      // The stopped feed's rows are kept as they were, but for the basis that says HMRC no longer updates them.
      const after = p.db.prepare("SELECT * FROM deadlines WHERE client_id = ? AND kind IN ('mtd_update', 'self_assessment') ORDER BY id").all(birch) as Array<Record<string, unknown>>
      expect(after.map(({ id, period_end, due_date, status, rule }) => ({ id, period_end, due_date, status, rule }))).toEqual(
        (mtdRows as Array<Record<string, unknown>>).map(({ id, period_end, due_date, status, rule }) => ({ id, period_end, due_date, status, rule }))
      )

      // A recheck changes nothing; once the Income Tax feed is live again its stopped flags clear and its own flags are worked out again.
      const flags = issues(birch)
      run(birch)
      expect(issues(birch)).toEqual(flags)
      itsaFeeds.set(birch, itsaFeed())
      run(birch)
      expect(flagsOf(birch)).toEqual(
        [
          ['hmrc_manual_slot', 'vat_return', vatNew],
          ['hmrc_manual_slot', 'mtd_update', mtdManual]
        ].sort()
      )
    })

    it('raises only hmrc_feed_stopped and resolves nothing while both feeds are stopped, as before', () => {
      p.db.prepare('DELETE FROM deadlines WHERE id = ?').run(vatManual)
      put(birch, { end: '2026-12-28', due: '2027-02-04', origin: 'manual' })
      feeds.set(birch, feed(ALDER_2026, { state: 'stopped' }))
      itsaFeeds.set(birch, itsaFeed({ state: 'not_authorised' }))
      run(birch)
      const stopped = [
        ...openOf(birch, 'vat_return', HMRC_RULE),
        ...openOf(birch, 'mtd_update', `mtd.hmrc@${V}`),
        ...openOf(birch, 'self_assessment', `sa.hmrc@${V}`)
      ]
      expect(issues(birch).filter((i) => i.status === 'open').map((i) => i.dedupe_key).sort()).toEqual(
        [
          `hmrc:${birch}:hmrc_manual_slot:${vatManual}`,
          `hmrc:${birch}:hmrc_manual_slot:${mtdManual}`,
          ...stopped.map((id) => `hmrc:${birch}:hmrc_feed_stopped:${id}`)
        ].sort()
      )
      expect(issues(birch).filter((i) => i.status !== 'open')).toEqual([])
    })
  })

  describe('HMRC’s filing date over the sweep’s (P8.56d)', () => {
    /** The quarter to 30 Jun 2026 as the import left it, marked filed on its due date by a partner (`doneOn`), and, when `swept`, by Part A's sweep with its audit entry. */
    const sweptRow = (doneOn: string, swept: boolean): number => {
      const id = put(alder, { end: '2026-06-30', start: '2026-04-01', due: '2026-08-07', origin: 'imported', status: 'filed', doneOn, note: 'From the workbook' })
      p.db.prepare('UPDATE deadlines SET done_by = ? WHERE id = ?').run(partner.id, id)
      if (swept) recordChange(p.db, partner, { action: 'deadlines.sweep', entity: 'deadline', entityId: id, clientId: alder, summary: 'Marked filed on its due date' }, now)
      return id
    }
    const filing = (id: number) => p.db.prepare('SELECT status, done_on, done_by, note, assignee_id FROM deadlines WHERE id = ?').get(id)

    it('replaces a swept row’s filing date with HMRC’s received date, with the note and one audit line, then plans nothing', () => {
      clearVat(alder)
      const id = sweptRow('2026-08-07', true)
      feeds.set(alder, feed([Q2_RECEIVED, Q3]))
      run(alder)
      expect(filing(id)).toEqual({ status: 'filed', done_on: '2026-08-05', done_by: partner.id, note: 'From the workbook\nFiling date from HMRC', assignee_id: staff.id })
      expect(p.audit('deadlines.hmrcFilingDate').map((a) => [a.summary, a.client_id])).toEqual([['Filing date from HMRC: 5 Aug 2026; it was 7 Aug 2026', alder]])
      expect(p.audit('deadlines.regenerate').at(-1)!.after).toMatchObject({ refiled: ['VAT return · Period ending 30 Jun 2026 · due 7 Aug 2026'] })
      expect(openFlags(alder)).toEqual([])

      const audited = audits()
      run(alder)
      run(alder, 'six_hourly_check')
      expect(filing(id)).toMatchObject({ done_on: '2026-08-05' })
      expect(p.audit('deadlines.hmrcFilingDate')).toHaveLength(1)
      expect(audits()).toBe(audited)
    })

    it('leaves a row a person filed on its due date, and a swept row whose filing date a person changed, as they are', () => {
      for (const [doneOn, swept] of [
        ['2026-08-07', false],
        ['2026-08-03', true]
      ] as const) {
        clearVat(alder)
        const id = sweptRow(doneOn, swept)
        feeds.set(alder, feed([Q2_RECEIVED, Q3]))
        run(alder)
        expect(filing(id)).toEqual({ status: 'filed', done_on: doneOn, done_by: partner.id, note: 'From the workbook', assignee_id: staff.id })
      }
      expect(p.audit('deadlines.hmrcFilingDate')).toEqual([])
    })
  })

  describe('HMRC’s flags on a period with no stored row (P8.56d)', () => {
    const vatDates = (startsOn: string | null, endsOn: string | null): void => {
      p.db.prepare("UPDATE client_services SET starts_on = ?, ends_on = ? WHERE client_id = ? AND service = 'vat'").run(startsOn, endsOn, alder)
    }

    it('inserts an obligation due before the VAT service’s start and raises hmrc_before_service on the new row, in the same run, and the same issue on the next', () => {
      clearVat(alder)
      vatDates('2026-12-01', null)
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      const q3 = one(alder, '2026-09-30')
      expect(state(q3)).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      const expected = [{ dedupe_key: `hmrc:${alder}:hmrc_before_service:${q3.id}`, kind: 'hmrc_before_service', severity: 'warning', status: 'open', entity_id: String(q3.id) }]
      expect(issues(alder)).toEqual(expected)
      run(alder)
      expect(issues(alder)).toEqual(expected)
    })

    it('flags an obligation ending after the VAT service’s end on the period, with no row, and resolves the flag once the service’s dates cover it', () => {
      clearVat(alder)
      vatDates(null, '2026-09-30')
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      expect(at(alder, '2026-12-31')).toEqual([])
      const key = `hmrc:${alder}:hmrc_after_service:vat_return:2026-12-31`
      expect(issues(alder)).toEqual([{ dedupe_key: key, kind: 'hmrc_after_service', severity: 'warning', status: 'open', entity_id: null }])
      run(alder)
      expect(issues(alder)).toEqual([{ dedupe_key: key, kind: 'hmrc_after_service', severity: 'warning', status: 'open', entity_id: null }])

      vatDates(null, null)
      run(alder)
      expect(state(one(alder, '2026-12-31'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      expect(issues(alder)).toEqual([{ dedupe_key: key, kind: 'hmrc_after_service', severity: 'warning', status: 'resolved', entity_id: null }])
    })
  })

  describe('the breaker, for every trigger (07 §27.1, §28)', () => {
    it('holds 30 of 40 clients whose obligations list came back empty, flags nothing withdrawn, and the six-hourly check afterwards changes nothing; a partner accepting keeps the rows open and flags them withdrawn (P8.65k, OD-80, P8.65xa)', async () => {
      const ids = [alder]
      for (let i = 1; i < 40; i += 1) ids.push(await p.client(`Client ${String(i).padStart(2, '0')} Ltd`, { ...ALDER, companyNumber: `1${String(i).padStart(7, '0')}` }, ['vat']))
      for (const id of ids) feeds.set(id, feed(ALDER_2026))
      regenerateAllDeadlines(p.db, { actor: partner, now, trigger: 'sync' })
      const snapshot = (): unknown => p.db.prepare("SELECT * FROM deadlines WHERE kind = 'vat_return' ORDER BY id").all()
      const before = snapshot()
      const empty = ids.slice(0, 30)
      for (const id of empty) feeds.set(id, feed([]))
      regenerateAllDeadlines(p.db, { actor: partner, now, trigger: 'sync' })
      expect(snapshot()).toEqual(before)
      // Each of the 30 is held by its own breaker: every open HMRC row waits for a partner, and none is flagged withdrawn.
      const openHmrc = (id: number): VatRow[] => vat(id).filter((r) => r.rule === HMRC_RULE && r.status === 'open')
      for (const id of empty) {
        const open = openHmrc(id)
        expect(open).toHaveLength(2)
        expect(openFlags(id)).toEqual(open.map((r) => ['hmrc_change_held', 'warning', r.id]))
        expect(issues(id).filter((i) => i.status === 'open').map((i) => i.dedupe_key)).toEqual(open.map((r) => heldIssueKey(id, r.id)))
      }
      for (const id of ids.slice(30)) expect(openFlags(id)).toEqual([])

      const audited = audits()
      regenerateAllDeadlines(p.db, { actor: partner, now })
      expect(snapshot()).toEqual(before)
      expect(audits()).toBe(audited)
      for (const id of empty) expect(openFlags(id).map(([kind]) => kind)).toEqual(['hmrc_change_held', 'hmrc_change_held'])

      // Each held change says what accepting does.
      const kept = openHmrc(alder).map((r) => r.id)
      const heldDetail = (id: number): string => (p.db.prepare('SELECT detail FROM data_issues WHERE dedupe_key = ?').get(heldIssueKey(alder, id)) as { detail: string }).detail
      for (const id of kept) {
        expect(heldDetail(id)).toMatch(/^VAT return for the period ending .*: keep it open and flag it to be checked: HMRC no longer lists this period\. Held because HMRC lists none of the client’s open VAT return periods\.$/)
      }

      // A partner accepts one client's held look (OD-80; 07 §27.4): its HMRC rows stay open, none not needed and none deleted,
      // each basis saying HMRC no longer lists the period, each flagged withdrawn in that run, and the held changes are settled.
      const basis = (id: number): string => (p.db.prepare('SELECT basis FROM deadlines WHERE id = ?').get(id) as { basis: string }).basis
      const own = kept.map(basis)
      run(alder, 'sync', true)
      expect(openHmrc(alder).map((r) => r.id)).toEqual(kept)
      expect(vat(alder).filter((r) => kept.includes(r.id)).map((r) => [r.status, r.rule, r.not_needed_reason])).toEqual(kept.map(() => ['open', HMRC_RULE, null]))
      expect(kept.map(basis)).toEqual(own.map((b) => `${b}${WITHDRAWN_SUFFIX}`))
      expect(openFlags(alder)).toEqual(kept.map((id) => ['hmrc_obligation_withdrawn', 'warning', id]))

      // The check afterwards keeps each one flagged, as an unheld plan flags one, holds nothing again and changes nothing.
      const accepted = snapshot()
      const flagged = issues(alder)
      run(alder)
      expect(snapshot()).toEqual(accepted)
      expect(issues(alder)).toEqual(flagged)

      // HMRC lists the periods again: each row's own basis comes back and the flags are resolved.
      feeds.set(alder, feed(ALDER_2026))
      run(alder)
      expect(kept.map(basis)).toEqual(own)
      expect(openFlags(alder)).toEqual([])
    })

    it('holds a due date moved 30 days later on every client, keeps it held without planning it again, and applies it when a partner accepts', async () => {
      const ids = [alder]
      for (let i = 1; i < 5; i += 1) ids.push(await p.client(`Client ${i} Ltd`, { ...ALDER, companyNumber: `2${String(i).padStart(7, '0')}` }, ['vat']))
      const q1 = ob('2026-01-01', '2026-03-31', '2026-05-07')
      for (const id of ids) feeds.set(id, feed([q1, Q2_RECEIVED, Q3, Q4]))
      regenerateAllDeadlines(p.db, { actor: partner, now, trigger: 'sync' })
      const later = (o: HmrcObligation): HmrcObligation => ({ ...o, due: { '2026-05-07': '2026-06-06', '2026-11-07': '2026-12-07', '2027-02-07': '2027-03-09' }[o.due] ?? o.due })
      for (const id of ids) feeds.set(id, feed([q1, Q2_RECEIVED, Q3, Q4].map(later)))
      regenerateAllDeadlines(p.db, { actor: partner, now, trigger: 'sync' })
      for (const id of ids) {
        const open = vat(id).filter((r) => r.rule === HMRC_RULE && r.status === 'open')
        expect(open.map((r) => r.due_date)).toEqual(['2026-05-07', '2026-11-07', '2027-02-07'])
        expect(openFlags(id)).toEqual(open.map((r) => ['hmrc_change_held', 'warning', r.id]))
        expect(issues(id).filter((i) => i.status === 'open').map((i) => i.dedupe_key)).toEqual(open.map((r) => heldIssueKey(id, r.id)))
      }

      // The six-hourly check plans the held steps again but leaves them waiting, and writes nothing.
      const audited = audits()
      regenerateAllDeadlines(p.db, { actor: partner, now })
      expect(audits()).toBe(audited)
      for (const id of ids) expect(vat(id).filter((r) => r.rule === HMRC_RULE && r.status === 'open').map((r) => r.due_date)).toEqual(['2026-05-07', '2026-11-07', '2027-02-07'])

      // A partner accepts one client's changes: they apply whole, and its held issues are resolved.
      run(alder, 'sync', true)
      expect(vat(alder).filter((r) => r.rule === HMRC_RULE && r.status === 'open').map((r) => r.due_date)).toEqual(['2026-06-06', '2026-12-07', '2027-03-09'])
      expect(openFlags(alder)).toEqual([])
      expect(openFlags(ids[1]!).map(([kind]) => kind)).toEqual(['hmrc_change_held', 'hmrc_change_held', 'hmrc_change_held'])
    })

    it('runs for every trigger, and hands a plan held by any trigger but the sync to the ledger’s recorders', () => {
      const recorded: HeldDeadlinePlan[] = []
      registerHeldPlanRecorder('test', (_db, plan) => recorded.push(plan))
      const triggers: DeadlineTrigger[] = ['six_hourly_check', 'client_change', 'import', 'feed_setting', 'environment_switch', 'parser_upgrade', 'rules_bump', 'sync']
      for (const trigger of triggers) {
        clearVat(alder)
        p.db.prepare("DELETE FROM data_issues WHERE dedupe_key LIKE 'hmrc:%'").run()
        feeds.delete(alder)
        run(alder, 'client_change')
        const rows = vat(alder)
        // HMRC's final return ends the projection: three removals, held whatever ran the rules.
        feeds.set(alder, feed([Q2_RECEIVED, ob('2026-07-01', '2026-09-30', '2026-11-07', null, 'final')]))
        run(alder, trigger)
        expect(rows.filter((r) => r.period_end > '2026-09-30').every((r) => at(alder, r.period_end).length === 1)).toBe(true)
        expect(openFlags(alder).map(([kind]) => kind)).toEqual(['hmrc_change_held', 'hmrc_change_held', 'hmrc_change_held'])
        // Everything else applied in the same run: Q2 added as filed, Q3 adopted.
        expect(state(one(alder, '2026-06-30'))).toEqual({ status: 'filed', rule: HMRC_RULE, historic: 0, done_on: '2026-08-05' })
        expect(state(one(alder, '2026-09-30'))).toEqual({ status: 'open', rule: HMRC_RULE, historic: 0, done_on: null })
      }
      expect(recorded.map((r) => [r.trigger, r.clientId, r.held])).toEqual(triggers.filter((t) => t !== 'sync').map((t) => [t, alder, 3]))
      expect(recorded[0]!.steps).toEqual([
        'VAT return for the period ending 31 Dec 2026: remove it',
        'VAT return for the period ending 31 Mar 2027: remove it',
        'VAT return for the period ending 30 Jun 2027: remove it'
      ])
    })

    it('runs the six-hourly check as a rules bump or a parser upgrade when either changed since the last check, and records the held plan under it', () => {
      const recorded: HeldDeadlinePlan[] = []
      registerHeldPlanRecorder('test', (_db, plan) => recorded.push(plan))
      registerDeadlineFactSource({ id: 'integrations.hmrc.versioned', version: 'vat-1.0/1', supply: () => new Map() })
      const checkedUnder = (rules: string, parser: string): void => {
        p.db.prepare("DELETE FROM settings WHERE \"group\" = 'compliance' AND key = 'checkedUnder'").run()
        p.db
          .prepare("INSERT INTO settings (\"group\", key, value) VALUES ('compliance', 'checkedUnder', ?)")
          .run(JSON.stringify({ rules, sources: { 'integrations.hmrc.versioned': parser } }))
      }
      const heldBy = (setUp: () => void): void => {
        clearVat(alder)
        p.db.prepare("DELETE FROM data_issues WHERE dedupe_key LIKE 'hmrc:%'").run()
        feeds.delete(alder)
        run(alder, 'client_change')
        feeds.set(alder, feed([Q2_RECEIVED, ob('2026-07-01', '2026-09-30', '2026-11-07', null, 'final')]))
        setUp()
        regenerateAllDeadlines(p.db, { actor: null, now })
      }
      heldBy(() => checkedUnder('2026.01', 'vat-1.0/1'))
      heldBy(() => checkedUnder(V, 'vat-0.9/1'))
      // The versions now are the ones checked under: the next check is an ordinary one.
      heldBy(() => undefined)
      expect(recorded.map((r) => [r.trigger, r.clientId, r.held])).toEqual([
        ['rules_bump', alder, 3],
        ['parser_upgrade', alder, 3],
        ['six_hourly_check', alder, 3]
      ])
    })

    it('never passes a client HMRC does not feed through the breaker', async () => {
      const before = vat(alder)
      await p.ok('partner', 'clients.update', { id: alder, values: { vatStagger: '2' } })
      expect(before.flatMap((r) => at(alder, r.period_end).filter((x) => x.id === r.id))).toEqual([])
      expect(vat(alder).map((r) => r.period_end)).toEqual(['2026-10-31', '2027-01-31', '2027-04-30', '2027-07-31'])
      expect(issues(alder)).toEqual([])
    })

    it('writes nothing on a second run with the same facts', () => {
      put(alder, { end: '2026-11-30', start: '2026-11-01', due: '2027-01-07', origin: 'imported' })
      put(alder, { end: '2026-03-31', due: '2026-05-07', status: 'not_needed', reason: 'Not ours' })
      feeds.set(alder, feed([ob('2026-01-01', '2026-03-31', '2026-05-07', '2026-05-02'), ...ALDER_2026]))
      run(alder)
      const rows = p.db.prepare('SELECT * FROM deadlines WHERE client_id = ? ORDER BY id').all(alder)
      const flags = issues(alder)
      const audited = audits()
      now = new Date(NOW.getTime() + 60 * 60 * 1000)
      expect(run(alder)).toMatchObject({ added: 0, removed: 0, updated: 0, moved: 0 })
      run(alder, 'six_hourly_check')
      expect(p.db.prepare('SELECT * FROM deadlines WHERE client_id = ? ORDER BY id').all(alder)).toEqual(rows)
      expect(issues(alder)).toEqual(flags)
      expect(audits()).toBe(audited)
    })
  })
})
