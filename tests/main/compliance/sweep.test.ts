import { beforeEach, describe, expect, it } from 'vitest'
import { raiseIssue } from '@main/access/issues'
import { sweepDeadlines } from '@main/records/compliance/sweep'
import { SWEEP_LIMIT, type SweepDeadlinesInput } from '@shared/contracts/compliance'
import type { DeadlineKind } from '@shared/domain/deadlines'
import { addClient } from '../../helpers/db'
import { NOW, manager, partner, practice, staff, type Practice } from './helpers'

interface Row {
  id: number
  status: string
  done_on: string | null
  reference: string | null
  historic: number
  done_by: number | null
}

interface Extra {
  origin?: string
  status?: string
  historic?: number
  reference?: string
}

describe('sweeping old open imported periods (sweepDeadlines, 07 §6.4)', () => {
  let p: Practice
  let alder: number
  let birch: number
  let former: number
  beforeEach(() => {
    p = practice()
    alder = addClient(p.db, { name: 'Alder Bakeries Ltd' })
    birch = addClient(p.db, { name: 'Birch Joinery Ltd' })
    former = addClient(p.db, { name: 'Cedar Florists Ltd', status: 'former_client' })
    p.db.prepare("UPDATE clients SET vat_number = 'GB123456789' WHERE id = ?").run(birch)
  })

  const at = NOW.toISOString()
  const add = (clientId: number, kind: DeadlineKind, periodEnd: string, dueDate: string, extra: Extra = {}): number => {
    const filed = extra.status === 'filed'
    return Number(
      p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, rule, status, historic, reference, done_on, done_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'From the workbook', ?, 'workbook', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          clientId,
          kind,
          periodEnd,
          dueDate,
          extra.origin ?? 'imported',
          extra.status ?? 'open',
          extra.historic ?? 0,
          extra.reference ?? null,
          filed ? dueDate : null,
          filed ? at : null,
          at,
          at
        ).lastInsertRowid
    )
  }
  const row = (id: number): Row => p.db.prepare('SELECT id, status, done_on, reference, historic, done_by FROM deadlines WHERE id = ?').get(id) as Row
  const audits = (): Array<{ entity_id: string | null; client_id: number | null; summary: string; before: unknown; after: unknown }> =>
    (
      p.db.prepare("SELECT entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE action = 'deadlines.sweep' ORDER BY id").all() as Array<{
        entity_id: string | null
        client_id: number | null
        summary: string
        before_json: string | null
        after_json: string | null
      }>
    ).map((r) => ({
      entity_id: r.entity_id,
      client_id: r.client_id,
      summary: r.summary,
      before: r.before_json ? JSON.parse(r.before_json) : null,
      after: r.after_json ? JSON.parse(r.after_json) : null
    }))
  const refusal = (fn: () => unknown): { code: string; message: string } => {
    try {
      fn()
    } catch (e) {
      return e as { code: string; message: string }
    }
    throw new Error('It was allowed, but should have been refused.')
  }
  const sweep = (req: SweepDeadlinesInput): ReturnType<typeof sweepDeadlines> => sweepDeadlines(p.db, partner, req, NOW)

  it('selects only open, non-historic imported rows of the kind, due long enough ago, on live clients', () => {
    const old = add(alder, 'accounts', '2022-03-31', '2022-12-31')
    const older = add(alder, 'accounts', '2021-03-31', '2021-12-31')
    const recent = add(alder, 'accounts', '2025-12-31', '2026-09-30') // 27 days ago: not more than 30
    const generated = add(alder, 'accounts', '2020-03-31', '2020-12-31', { origin: 'generated' })
    const manual = add(alder, 'accounts', '2019-03-31', '2019-12-31', { origin: 'manual' })
    const historic = add(alder, 'accounts', '2018-03-31', '2018-12-31', { historic: 1 })
    const filed = add(alder, 'accounts', '2017-03-31', '2017-12-31', { status: 'filed' })
    const formerRow = add(former, 'accounts', '2022-03-31', '2022-12-31')
    const otherKind = add(alder, 'ct600', '2022-03-31', '2023-03-31')
    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'historic', preview: true })).toEqual({ matched: 2, changed: 2 })
    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'historic' })).toEqual({ matched: 2, changed: 2 })
    expect([old, older].map((id) => row(id).historic)).toEqual([1, 1])
    for (const id of [recent, generated, manual, filed, formerRow, otherKind]) expect(row(id)).toMatchObject({ historic: 0 })
    expect(row(historic).historic).toBe(1)
    expect(row(recent).status).toBe('open')
    // With no look-back, the row due 27 days ago is swept too.
    expect(sweep({ kind: 'accounts', olderThanDays: 0, action: 'historic' })).toEqual({ matched: 1, changed: 1 })
    expect(row(recent).historic).toBe(1)
  })

  it('when filing, also selects historic rows of either origin, such as the gap P7.12 fills as history (C6.12a)', () => {
    const gap = add(alder, 'accounts', '2023-03-31', '2023-12-31', { origin: 'generated', historic: 1 })
    const importedHistory = add(alder, 'accounts', '2022-03-31', '2022-12-31', { historic: 1 })
    const live = add(alder, 'accounts', '2021-03-31', '2021-12-31')
    const generatedLive = add(alder, 'accounts', '2020-03-31', '2020-12-31', { origin: 'generated' })
    const manualHistory = add(alder, 'accounts', '2019-03-31', '2019-12-31', { origin: 'manual', historic: 1 })
    const recentGap = add(alder, 'accounts', '2025-12-31', '2026-09-30', { origin: 'generated', historic: 1 })
    const formerGap = add(former, 'accounts', '2023-03-31', '2023-12-31', { origin: 'generated', historic: 1 })
    const vatGap = add(birch, 'vat_return', '2023-03-31', '2023-05-07', { origin: 'generated', historic: 1 })
    // Treating as history leaves the rows already history alone.
    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'historic', preview: true })).toEqual({ matched: 1, changed: 1 })
    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'file_on_due_date', preview: true })).toEqual({ matched: 3, changed: 3 })
    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'file_on_due_date' })).toEqual({ matched: 3, changed: 3 })
    expect(row(gap)).toMatchObject({ status: 'filed', done_on: '2023-12-31', reference: null, historic: 0, done_by: partner.id })
    expect(row(importedHistory)).toMatchObject({ status: 'filed', historic: 0 })
    expect(row(live)).toMatchObject({ status: 'filed', historic: 0 })
    for (const id of [manualHistory, recentGap, formerGap]) expect(row(id)).toMatchObject({ status: 'open', historic: 1 })
    expect(row(generatedLive)).toMatchObject({ status: 'open', historic: 0 })
    const entry = audits().find((a) => a.entity_id === String(gap))!
    expect(entry).toMatchObject({ before: { status: 'open', historic: true }, after: { status: 'filed', historic: false } })
    // OD-52 still holds: a historic VAT row of a client with a VAT number is matched but left open.
    expect(sweep({ kind: 'vat_return', olderThanDays: 30, action: 'file_on_due_date' })).toEqual({ matched: 1, changed: 0 })
    expect(row(vatGap)).toMatchObject({ status: 'open', historic: 1 })
  })

  it('a preview only counts, writing nothing', () => {
    const a = add(alder, 'accounts', '2022-03-31', '2022-12-31')
    add(alder, 'accounts', '2021-03-31', '2021-12-31')
    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'file_on_due_date', preview: true })).toEqual({ matched: 2, changed: 2 })
    expect(row(a)).toMatchObject({ status: 'open', done_on: null, historic: 0 })
    expect(audits()).toEqual([])
  })

  it('marks each filed on its due date with no reference, one audit entry a row plus a summary', () => {
    const a = add(alder, 'accounts', '2022-03-31', '2022-12-31', { reference: 'OLD' })
    const b = add(birch, 'accounts', '2021-03-31', '2021-12-31')
    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'file_on_due_date' })).toEqual({ matched: 2, changed: 2 })
    expect(row(a)).toMatchObject({ status: 'filed', done_on: '2022-12-31', reference: null, historic: 0, done_by: partner.id })
    expect(row(b)).toMatchObject({ status: 'filed', done_on: '2021-12-31', reference: null })
    const log = audits()
    expect(log).toHaveLength(3)
    // Soonest due first.
    expect(log[0]).toMatchObject({
      entity_id: String(b),
      client_id: birch,
      summary: 'Swept the Annual accounts (year ending 31 Mar 2021) for Birch Joinery Ltd: marked filed on its due date, 31 Dec 2021',
      before: { status: 'open', done_on: null, reference: null, historic: false },
      after: { status: 'filed', done_on: '2021-12-31', reference: null, historic: false }
    })
    expect(log[1]).toMatchObject({ entity_id: String(a), client_id: alder, before: { reference: 'OLD' }, after: { reference: null } })
    expect(log[2]).toMatchObject({
      entity_id: null,
      client_id: null,
      after: { kind: 'accounts', olderThanDays: 30, action: 'file_on_due_date', matched: 2, changed: 2, leftOpen: 0 }
    })
    expect(log[2].summary).toContain('2 marked filed on the due date')
  })

  it('treats each as history, audited with the flag before and after', () => {
    const a = add(alder, 'confirmation_statement', '2022-06-02', '2022-06-16')
    expect(sweep({ kind: 'confirmation_statement', olderThanDays: 365, action: 'historic' })).toEqual({ matched: 1, changed: 1 })
    expect(row(a)).toMatchObject({ status: 'open', historic: 1, done_on: null })
    const log = audits()
    expect(log[0]).toMatchObject({ entity_id: String(a), before: { historic: false, status: 'open' }, after: { historic: true, status: 'open' } })
    expect(log[0].summary).toContain('treated as history')
    expect(log[1].after).toMatchObject({ matched: 1, changed: 1, leftOpen: 0, action: 'historic' })
  })

  it('leaves VAT and MTD rows of a client with a VAT number open when filing; only history changes them (OD-52)', () => {
    const noVatNumber = add(alder, 'vat_return', '2022-03-31', '2022-05-07')
    const withVatNumber = add(birch, 'vat_return', '2022-03-31', '2022-05-07')
    const mtd = add(birch, 'mtd_update', '2022-03-31', '2022-05-07')
    expect(sweep({ kind: 'vat_return', olderThanDays: 30, action: 'file_on_due_date', preview: true })).toEqual({ matched: 2, changed: 1 })
    expect(sweep({ kind: 'vat_return', olderThanDays: 30, action: 'file_on_due_date' })).toEqual({ matched: 2, changed: 1 })
    expect(row(noVatNumber)).toMatchObject({ status: 'filed', done_on: '2022-05-07' })
    expect(row(withVatNumber)).toMatchObject({ status: 'open', historic: 0 })
    expect(audits().at(-1)!.after).toMatchObject({ matched: 2, changed: 1, leftOpen: 1 })
    expect(sweep({ kind: 'mtd_update', olderThanDays: 30, action: 'file_on_due_date' })).toEqual({ matched: 1, changed: 0 })
    expect(row(mtd).status).toBe('open')
    expect(sweep({ kind: 'vat_return', olderThanDays: 30, action: 'historic' })).toEqual({ matched: 1, changed: 1 })
    expect(row(withVatNumber)).toMatchObject({ status: 'open', historic: 1 })
    expect(sweep({ kind: 'mtd_update', olderThanDays: 30, action: 'historic' })).toEqual({ matched: 1, changed: 1 })
    expect(row(mtd).historic).toBe(1)
  })

  it('changes at most SWEEP_LIMIT rows a call, soonest due first; the next call takes the rest', () => {
    const insert = p.db.prepare(
      `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, rule, status, historic, created_at, updated_at)
       VALUES (?, 'other', ?, ?, 'From the workbook', 'imported', 'workbook', 'open', 0, ?, ?)`
    )
    p.db.transaction(() => {
      for (let i = 0; i < SWEEP_LIMIT + 2; i++) {
        const day = new Date(Date.UTC(2000, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)
        insert.run(alder, day, day, at, at)
      }
    })()
    expect(sweep({ kind: 'other', olderThanDays: 30, action: 'historic', preview: true })).toEqual({ matched: SWEEP_LIMIT + 2, changed: SWEEP_LIMIT })
    expect(sweep({ kind: 'other', olderThanDays: 30, action: 'historic' })).toEqual({ matched: SWEEP_LIMIT + 2, changed: SWEEP_LIMIT })
    expect(audits()).toHaveLength(SWEEP_LIMIT + 1)
    expect(sweep({ kind: 'other', olderThanDays: 30, action: 'historic' })).toEqual({ matched: 2, changed: 2 })
  })

  it('is for partners only: a manager and staff are refused, changing nothing', () => {
    const a = add(alder, 'accounts', '2022-03-31', '2022-12-31')
    const req: SweepDeadlinesInput = { kind: 'accounts', olderThanDays: 30, action: 'file_on_due_date' }
    expect(refusal(() => sweepDeadlines(p.db, manager, req, NOW))).toMatchObject({ code: 'forbidden', message: 'Only a partner can sweep old open periods.' })
    expect(refusal(() => sweepDeadlines(p.db, staff, req, NOW)).code).toBe('forbidden')
    expect(row(a).status).toBe('open')
    expect(audits()).toEqual([])
  })

  it('checks what it is given', () => {
    expect(refusal(() => sweep({ kind: 'nope' as never, olderThanDays: 30, action: 'historic' })).code).toBe('invalid')
    expect(refusal(() => sweep({ kind: 'accounts', olderThanDays: -1, action: 'historic' })).code).toBe('invalid')
    expect(refusal(() => sweep({ kind: 'accounts', olderThanDays: 1.5, action: 'historic' })).code).toBe('invalid')
    expect(refusal(() => sweep({ kind: 'accounts', olderThanDays: 30, action: 'delete' as never })).code).toBe('invalid')
    expect(refusal(() => sweep({ kind: 'accounts', olderThanDays: 30, action: 'historic', preview: false as never })).code).toBe('invalid')
  })

  it('resolves the import issues that point at each swept row; a preview resolves nothing (07 §6.4)', () => {
    const link = (deadlineId: number, workbookId: string): void => {
      p.db
        .prepare(
          `INSERT INTO import_links (source_system, entity_table, external_key, entity_id, snapshot_json, created_at, updated_at)
           VALUES ('master_workbook', 'deadlines', ?, ?, '{}', ?, ?)`
        )
        .run(workbookId, deadlineId, at, at)
    }
    const issue = (key: string, entityId: string, extra: { entity?: string; source?: string; clientId?: number | null } = {}): string => {
      raiseIssue(
        p.db,
        {
          dedupeKey: key,
          source: extra.source ?? 'import',
          kind: 'workbook_accounts',
          title: 'The deadline has passed with no filing date recorded',
          clientId: extra.clientId === undefined ? alder : extra.clientId,
          entity: extra.entity ?? 'deadline',
          entityId
        },
        NOW
      )
      return key
    }
    const status = (key: string): { status: string; resolved_by: number | null } =>
      p.db.prepare('SELECT status, resolved_by FROM data_issues WHERE dedupe_key = ?').get(key) as { status: string; resolved_by: number | null }

    const swept = add(alder, 'accounts', '2022-03-31', '2022-12-31')
    const notSwept = add(alder, 'accounts', '2025-12-31', '2026-09-30') // too recent
    link(swept, 'ACC-0001')
    link(notSwept, 'ACC-0002')
    const mine = issue('import:due_rule:ACC-0001', 'ACC-0001')
    const noClient = issue('import:no_filing:ACC-0001', 'ACC-0001', { clientId: null })
    const otherRow = issue('import:due_rule:ACC-0002', 'ACC-0002')
    const otherEntity = issue('import:client:ACC-0001', 'ACC-0001', { entity: 'client' })
    const otherSource = issue('utr:ACC-0001', 'ACC-0001', { source: 'reference_check' })
    const otherClient = issue('import:due_rule:ACC-0001:birch', 'ACC-0001', { clientId: birch })

    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'file_on_due_date', preview: true })).toEqual({ matched: 1, changed: 1 })
    expect(status(mine).status).toBe('open')

    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'file_on_due_date' })).toEqual({ matched: 1, changed: 1 })
    expect(status(mine)).toEqual({ status: 'resolved', resolved_by: partner.id })
    expect(status(noClient).status).toBe('resolved')
    for (const key of [otherRow, otherEntity, otherSource, otherClient]) expect(status(key).status).toBe('open')
    const summary = audits().at(-1)!
    expect(summary.after).toMatchObject({ issuesResolved: 2 })
    expect(summary.summary).toContain('2 import issues resolved')
  })

  it('writes no summary when nothing matches', () => {
    expect(sweep({ kind: 'accounts', olderThanDays: 30, action: 'historic' })).toEqual({ matched: 0, changed: 0 })
    expect(audits()).toEqual([])
  })
})
