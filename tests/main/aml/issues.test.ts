import { beforeEach, describe, expect, it } from 'vitest'
import { raiseIssue } from '@main/access/issues'
import { UserFacingError } from '@main/ipc/errors'
import { applyValue, issueTarget } from '@main/records/aml/issues'
import type { IssueTarget } from '@shared/contracts/aml'
import { issueKindLabel } from '@shared/domain/aml'
import { makeUtr } from '../../fixtures/workbook'
import { NOW, manager, practice, staff, type Practice } from './helpers'

describe('the data issue register', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let utrIssue: number
  let firmIssue: number
  beforeEach(async () => {
    p = practice()
    // A UTR that fails its check raises an issue through the clients domain itself.
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, utr: '1234567890' })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
    utrIssue = raiseIssue(p.db, { dedupeKey: `reference:client:${alder}:utr`, source: 'reference_check', kind: 'utr_check', title: 'The UTR doesn’t pass its check', detail: 'The check digit is wrong.', clientId: alder, entity: 'client', entityId: alder, field: 'utr' }).id
    raiseIssue(p.db, { dedupeKey: `import:duplicate:${cedar}`, source: 'import', kind: 'duplicate', severity: 'error', title: 'Two rows in the workbook name this client', clientId: cedar, entity: 'client', entityId: cedar })
    firmIssue = raiseIssue(p.db, { dedupeKey: 'firm:vatNumber', source: 'reference_check', kind: 'firm_vat_number_check', title: 'The firm’s VAT number doesn’t pass its check', entity: 'firm', entityId: 1, field: 'vat_number' }).id
    raiseIssue(p.db, { dedupeKey: 'import:note', source: 'import', kind: 'note', severity: 'info', title: 'Three rows had no email address', clientId: null })
  })

  it('lists the most serious first with the record each concerns and where to put it right', async () => {
    const list = await p.ok('manager', 'issues.list', {})
    expect(list.rows.map((r) => [r.severity, r.title])).toEqual([
      ['error', 'Two rows in the workbook name this client'],
      ['warning', 'The firm’s VAT number doesn’t pass its check'],
      ['warning', 'The UTR doesn’t pass its check'],
      ['info', 'Three rows had no email address']
    ])
    const utr = list.rows.find((r) => r.id === utrIssue)!
    expect(utr.client).toEqual({ id: alder, code: expect.any(String), name: 'Alder Bakeries Ltd' })
    expect(utr.fieldLabel).toBe('UTR')
    expect(utr.entityLabel).toBe('Client')
    expect(utr.sourceLabel).toBe('Reference checks')
    expect(utr.target).toEqual({ route: 'clientFile', params: { clientId: alder, tab: 'overview' }, label: 'Open the client' })
    const firm = list.rows.find((r) => r.id === firmIssue)!
    expect(firm.target).toEqual({ route: 'settings', params: { section: 'firm' }, label: 'Open the firm’s details' })
    expect(firm.fieldLabel).toBe('VAT number')
    expect(list.facets.status).toEqual({ open: 4, in_progress: 0, resolved: 0, waived: 0 })
    expect(list.facets.severity).toEqual({ error: 1, warning: 2, info: 1 })
    expect(list.facets.sources.map((s) => [s.label, s.count])).toEqual([
      ['Reference checks', 2],
      ['Workbook import', 2]
    ])
  })

  it('narrows by severity, source, client and words; staff see their own clients’ issues only', async () => {
    expect((await p.ok('manager', 'issues.list', { severity: 'error' })).rows.map((r) => r.id)).toHaveLength(1)
    expect((await p.ok('manager', 'issues.list', { source: 'import' })).total).toBe(2)
    expect((await p.ok('manager', 'issues.list', { clientId: alder })).rows.map((r) => r.id)).toEqual([utrIssue])
    expect((await p.ok('manager', 'issues.list', { search: 'vat' })).rows.map((r) => r.id)).toEqual([firmIssue])
    expect((await p.ok('manager', 'issues.list', { search: 'alder' })).rows.map((r) => r.id)).toEqual([utrIssue])
    expect((await p.ok('staff', 'issues.list', {})).rows.map((r) => r.id)).toEqual([utrIssue])
    expect((await p.refused('staff', 'issues.list', { clientId: cedar })).code).toBe('forbidden')
    expect((await p.refused('staff', 'issues.get', { id: firmIssue })).code).toBe('not_found')
    expect((await p.ok('manager', 'issues.get', { id: firmIssue })).title).toContain('VAT number')
  })

  it('marks issues in progress, resolved and waived (with a reason), many at once, and audits each', async () => {
    const ids = (await p.ok('manager', 'issues.list', {})).rows.map((r) => r.id)
    const progress = await p.ok('staff', 'issues.setStatus', { ids: [utrIssue], status: 'in_progress' })
    expect(progress.changed).toBe(1)
    expect(progress.issues[0]).toMatchObject({ status: 'in_progress', statusBy: { name: staff.name } })
    expect((await p.refused('manager', 'issues.setStatus', { ids, status: 'waived' })).field).toBe('reason')
    expect((await p.refused('manager', 'issues.setStatus', { ids: [], status: 'resolved' })).field).toBe('ids')
    const resolved = await p.ok('manager', 'issues.setStatus', { ids, status: 'resolved' })
    expect(resolved.changed).toBe(4)
    expect(p.audit('issues.setStatus').map((e) => e.summary)).toEqual([
      'Marked in progress the issue “The UTR doesn’t pass its check” for Alder Bakeries Ltd',
      'Marked resolved the issue “Two rows in the workbook name this client” for Cedar Consulting Ltd',
      'Marked resolved the issue “The firm’s VAT number doesn’t pass its check”',
      'Marked resolved the issue “The UTR doesn’t pass its check” for Alder Bakeries Ltd',
      'Marked resolved the issue “Three rows had no email address”'
    ])
    // Resolving again changes nothing; the open view is empty and the resolved view holds them.
    expect((await p.ok('manager', 'issues.setStatus', { ids, status: 'resolved' })).changed).toBe(0)
    expect((await p.ok('manager', 'issues.list', {})).total).toBe(0)
    expect((await p.ok('manager', 'issues.list', { view: 'resolved' })).total).toBe(4)
    expect((await p.ok('manager', 'issues.summary', undefined)).resolvedRecently).toBe(4)
    // Waiving records the reason; the problem seen again stays waived.
    const waived = await p.ok('manager', 'issues.setStatus', { ids: [utrIssue], status: 'waived', reason: 'HMRC confirmed the UTR by letter.' })
    expect(waived.issues[0]).toMatchObject({ status: 'waived', waivedReason: 'HMRC confirmed the UTR by letter.' })
    expect(p.audit('issues.setStatus').at(-1)?.summary).toBe('Waived the issue “The UTR doesn’t pass its check” for Alder Bakeries Ltd: HMRC confirmed the UTR by letter.')
    raiseIssue(p.db, { dedupeKey: `reference:client:${alder}:utr`, source: 'reference_check', kind: 'utr_check', title: 'The UTR doesn’t pass its check', clientId: alder })
    expect((await p.ok('manager', 'issues.get', { id: utrIssue })).status).toBe('waived')
    // Reopening clears the reason.
    const reopened = await p.ok('manager', 'issues.setStatus', { ids: [utrIssue], status: 'open' })
    expect(reopened.issues[0]).toMatchObject({ status: 'open', waivedReason: null, resolvedAt: null })
    expect(p.audit('issues.setStatus').at(-1)?.summary).toBe('Reopened the issue “The UTR doesn’t pass its check” for Alder Bakeries Ltd')
  })

  it('changes every issue matching the filters, counted first, auditing each and the whole', async () => {
    const reason = 'Seen at the import; nothing to do.'
    // A preview counts (the query's limit is not used) and changes nothing; it needs no reason yet.
    const count = p.ipc.auditCount()
    expect(await p.ok('manager', 'issues.setStatus', { query: { source: 'import', limit: 1 }, status: 'waived', preview: true })).toEqual({ matched: 2, changed: 2, issues: [] })
    expect(p.ipc.auditCount()).toBe(count)
    expect((await p.ok('manager', 'issues.list', { source: 'import' })).total).toBe(2)
    expect((await p.refused('manager', 'issues.setStatus', { query: { source: 'import' }, status: 'waived' })).field).toBe('reason')
    const waived = await p.ok('manager', 'issues.setStatus', { query: { source: 'import' }, status: 'waived', reason })
    expect(waived).toEqual({ matched: 2, changed: 2, issues: [] })
    expect(p.audit('issues.setStatus').map((e) => e.summary)).toEqual([
      `Waived the issue “Two rows in the workbook name this client” for Cedar Consulting Ltd: ${reason}`,
      `Waived the issue “Three rows had no email address”: ${reason}`
    ])
    const bulk = p.audit('issues.setStatusBulk')
    expect(bulk).toHaveLength(1)
    expect(bulk[0]).toMatchObject({ summary: `Waived 2 issues matching the filters: ${reason}`, client_id: null, before: null })
    expect(bulk[0].after).toEqual({ query: { view: 'open', source: 'import' }, status: 'waived', waived_reason: reason, matched: 2, changed: 2 })
    expect((await p.ok('manager', 'issues.list', { view: 'waived' })).rows.map((r) => r.waivedReason)).toEqual([reason, reason])
    // Nothing left to match: nothing changes and no summary is recorded.
    expect(await p.ok('manager', 'issues.setStatus', { query: { source: 'import' }, status: 'waived', reason })).toEqual({ matched: 0, changed: 0, issues: [] })
    expect(p.audit('issues.setStatusBulk')).toHaveLength(1)
    // Every filter narrows the selection as it narrows the list: one kind, in the waived view, for one client.
    const reopened = await p.ok('manager', 'issues.setStatus', { query: { view: 'waived', kind: 'duplicate', clientId: cedar }, status: 'open' })
    expect(reopened).toMatchObject({ matched: 1, changed: 1 })
    expect(p.audit('issues.setStatusBulk').at(-1)).toMatchObject({
      summary: `Reopened 1 issue matching the filters (${issueKindLabel('duplicate')})`,
      client_id: cedar,
      after: { query: { view: 'waived', kind: 'duplicate', clientId: cedar }, status: 'open', waived_reason: null, matched: 1, changed: 1 }
    })
    // Some already so: the counts say how many of the matches changed.
    await p.ok('manager', 'issues.setStatus', { ids: [utrIssue], status: 'resolved' })
    expect(await p.ok('manager', 'issues.setStatus', { query: { view: 'all', source: 'reference_check' }, status: 'resolved', preview: true })).toEqual({ matched: 2, changed: 1, issues: [] })
    await p.ok('manager', 'issues.setStatus', { query: { view: 'all', source: 'reference_check' }, status: 'resolved' })
    expect(p.audit('issues.setStatusBulk').at(-1)?.summary).toBe('Marked resolved 1 of 2 issues matching the filters')
  })

  it('selects by query within what the person may see, and refuses more than 5,000 or ticks and filters together', async () => {
    // Staff reach their own clients' issues only, and a client they can't see is refused.
    expect(await p.ok('staff', 'issues.setStatus', { query: {}, status: 'in_progress', preview: true })).toEqual({ matched: 1, changed: 1, issues: [] })
    expect(await p.ok('staff', 'issues.setStatus', { query: { view: 'all' }, status: 'in_progress' })).toEqual({ matched: 1, changed: 1, issues: [] })
    expect((await p.ok('manager', 'issues.get', { id: utrIssue })).status).toBe('in_progress')
    expect((await p.ok('manager', 'issues.get', { id: firmIssue })).status).toBe('open')
    // The change by query records its one summary, in the name of the person who made it; the preview before it recorded none.
    const summaries = p.audit('issues.setStatusBulk')
    expect(summaries).toEqual([
      { actor_name: staff.name, summary: 'Marked in progress 1 issue matching the filters', client_id: null, before: null, after: { query: { view: 'all' }, status: 'in_progress', waived_reason: null, matched: 1, changed: 1 } }
    ])
    const recorded = p.ipc.auditCount()
    expect((await p.refused('staff', 'issues.setStatus', { query: { clientId: cedar }, status: 'resolved' })).code).toBe('forbidden')
    // A preview by id counts and changes nothing.
    expect(await p.ok('manager', 'issues.setStatus', { ids: [firmIssue], status: 'resolved', preview: true })).toEqual({ matched: 1, changed: 1, issues: [] })
    expect((await p.ok('manager', 'issues.get', { id: firmIssue })).status).toBe('open')
    // Ticked ids and a query together are refused.
    const both = { ids: [firmIssue], query: { source: 'import' }, status: 'resolved' } as unknown as { ids: number[]; status: 'resolved' }
    expect((await p.refused('manager', 'issues.setStatus', both)).field).toBe('ids')
    // More than 5,000 matching issues are refused, preview or not, and nothing changes.
    p.db.transaction(() => {
      for (let i = 1; i <= 5001; i += 1) raiseIssue(p.db, { dedupeKey: `bulk:${i}`, source: 'bulk', kind: 'note', severity: 'info', title: `Made-up issue ${i}` })
    })()
    const tooMany = await p.refused('manager', 'issues.setStatus', { query: { source: 'bulk' }, status: 'resolved', preview: true })
    expect(tooMany).toMatchObject({ code: 'invalid', field: 'query' })
    expect(tooMany.message).toContain('5,001 issues match the filters')
    expect((await p.refused('manager', 'issues.setStatus', { query: { source: 'bulk' }, status: 'resolved' })).field).toBe('query')
    expect((await p.ok('manager', 'issues.list', { source: 'bulk', limit: 1 })).total).toBe(5001)
    // The refusals and the preview by id record nothing: no change, and no summary beside the one above.
    expect(p.ipc.auditCount()).toBe(recorded)
    expect(p.audit('issues.setStatusBulk')).toEqual(summaries)
  })

  it('keeps a note on an issue', async () => {
    const noted = await p.ok('staff', 'issues.setNote', { id: utrIssue, note: 'Asked the client for the HMRC letter.' })
    expect(noted.note).toBe('Asked the client for the HMRC letter.')
    expect(p.audit('issues.setNote')[0].summary).toBe('Changed the note on the issue “The UTR doesn’t pass its check” for Alder Bakeries Ltd')
    const count = p.ipc.auditCount()
    await p.ok('staff', 'issues.setNote', { id: utrIssue, note: 'Asked the client for the HMRC letter.' })
    expect(p.ipc.auditCount()).toBe(count)
    expect((await p.ok('staff', 'issues.setNote', { id: utrIssue, note: '' })).note).toBeNull()
    expect((await p.ok('manager', 'issues.list', { search: 'letter' })).total).toBe(0)
    expect((await p.refused('staff', 'issues.setNote', { id: firmIssue, note: 'x' })).code).toBe('not_found')
  })

  it('points an import finding at the record its workbook row became, through the import links', async () => {
    const at = NOW.toISOString()
    const link = (table: string, key: string, id: number, system = 'master-workbook'): void => {
      p.db
        .prepare(`INSERT INTO import_links (source_system, entity_table, external_key, entity_id, snapshot_json, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', ?, ?)`)
        .run(system, table, key, id, at, at)
    }
    // A finding as the import writes it: the workbook row id as entity_id, and a link for the issue itself.
    const finding = (key: string, entity: string, rowId: string, clientId: number, system = 'master-workbook'): number => {
      const id = raiseIssue(p.db, { dedupeKey: `import:${key}`, source: 'import', kind: 'missing_input', title: `Made-up finding ${key}`, clientId, entity, entityId: rowId }).id
      link('data_issues', key, id, system)
      return id
    }
    const target = async (id: number): Promise<IssueTarget | null> => (await p.ok('manager', 'issues.get', { id })).target
    const deadline = Number(
      p.db.prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin) VALUES (?, 'accounts', '2025-12-31', '2026-09-30', 'Made up for the test', 'imported')").run(alder).lastInsertRowid
    )
    link('deadlines', 'ACC-0001', deadline)
    const contact = Number(p.db.prepare("INSERT INTO client_contacts (client_id, name) VALUES (?, 'Ann Alder')").run(alder).lastInsertRowid)
    link('client_contacts', 'CON-0001', contact)
    const scheme = Number(p.db.prepare("INSERT INTO payroll_schemes (client_id, paye_reference) VALUES (?, '123/AB456')").run(alder).lastInsertRowid)
    const year = Number(p.db.prepare("INSERT INTO payroll_scheme_years (scheme_id, tax_year) VALUES (?, '2025-26')").run(scheme).lastInsertRowid)
    link('payroll_scheme_years', 'PAY-0001', year)

    const onDeadline = finding('due_rule:ACC-0001', 'deadline', 'ACC-0001', alder)
    expect(await target(onDeadline)).toEqual({ route: 'clientFile', params: { clientId: alder, tab: 'deadlines', recordId: deadline }, label: 'Open the deadlines' })
    const listed = (await p.ok('manager', 'issues.list', { clientId: alder })).rows.find((r) => r.id === onDeadline)
    expect(listed?.target?.params.recordId).toBe(deadline)
    expect((await target(finding('invalid_contact:Contacts:CON-0001:EMAIL', 'client_contact', 'CON-0001', alder)))?.params).toEqual({ clientId: alder, tab: 'contacts', recordId: contact })
    // A PAYE scheme is keyed by its reference, so it is reached through the year row the finding was read from.
    expect((await target(finding('scheme_without_employees:Payroll_PAYE:PAY-0001:EMPLOYEES', 'payroll_scheme', 'PAY-0001', alder)))?.params).toEqual({ clientId: alder, tab: 'registers', recordId: scheme })

    // Not traced, so the tab alone: a row the import didn't write, a finding from another source system,
    // another client's issue naming the same row, a finding with no link of its own, and one not raised by the import.
    const tabOnly = { clientId: alder, tab: 'deadlines' }
    expect((await target(finding('due_rule:ACC-0404', 'deadline', 'ACC-0404', alder)))?.params).toEqual(tabOnly)
    expect((await target(finding('elsewhere:ACC-0001', 'deadline', 'ACC-0001', alder, 'another-workbook')))?.params).toEqual(tabOnly)
    expect((await target(finding('cedar:ACC-0001', 'deadline', 'ACC-0001', cedar)))?.params).toEqual({ clientId: cedar, tab: 'deadlines' })
    const unlinked = raiseIssue(p.db, { dedupeKey: 'import:unlinked', source: 'import', kind: 'missing_input', title: 'Made-up finding with no link', clientId: alder, entity: 'deadline', entityId: 'ACC-0001' }).id
    expect((await target(unlinked))?.params).toEqual(tabOnly)
    const checked = raiseIssue(p.db, { dedupeKey: 'reference:ACC-0001', source: 'reference_check', kind: 'missing_input', title: 'Made-up check', clientId: alder, entity: 'deadline', entityId: 'ACC-0001' }).id
    link('data_issues', 'reference:ACC-0001', checked)
    expect((await target(checked))?.params).toEqual(tabOnly)
    // A record deleted since is no longer named.
    p.db.prepare('DELETE FROM deadlines WHERE id = ?').run(deadline)
    expect((await target(onDeadline))?.params).toEqual(tabOnly)
  })

  it('knows where each kind of record is put right', () => {
    expect(issueTarget('payroll_scheme', '3', 7)).toEqual({ route: 'clientFile', params: { clientId: 7, tab: 'registers' }, label: 'Open the registers' })
    expect(issueTarget('aml_check', '3', 7)?.params.tab).toBe('aml')
    expect(issueTarget('something_new', null, 7)).toEqual({ route: 'clientFile', params: { clientId: 7, tab: 'overview' }, label: 'Open the client' })
    expect(issueTarget('firm', '1', null)?.route).toBe('settings')
    expect(issueTarget(null, null, null)).toBeNull()
  })
})

describe('applying the other value of a choose-a-value issue', () => {
  let p: Practice
  let alder: number
  const kept = makeUtr('234567891')
  const other = makeUtr('111222333')
  const link = (table: string, key: string, id: number): void => {
    const at = NOW.toISOString()
    p.db
      .prepare(`INSERT INTO import_links (source_system, entity_table, external_key, entity_id, snapshot_json, created_at, updated_at) VALUES ('master-workbook', ?, ?, ?, '{}', ?, ?)`)
      .run(table, key, id, at, at)
  }
  /** A choose-a-value finding as the import writes it: the workbook row id as entity_id, its two values in params_json, and a link of its own. */
  const finding = (key: string, kind: string, params: unknown, over: { entity: string; entityId: string; field: string; title: string }): number => {
    const id = raiseIssue(p.db, { dedupeKey: `import:${key}`, source: 'import', kind, clientId: alder, ...over }).id
    p.db.prepare('UPDATE data_issues SET params_json = ? WHERE id = ?').run(params === null ? null : JSON.stringify(params), id)
    link('data_issues', key, id)
    return id
  }
  const ctUtrFinding = (): number =>
    finding('conflicting_value:Corporation_Tax:CT-0002:CT_UTR', 'conflicting_value', { table: 'clients', column: 'ct_utr', kept, other }, {
      entity: 'deadline',
      entityId: 'CT-0002',
      field: 'CT_UTR',
      title: 'Two different values for CT_UTR on one client; the first was kept'
    })
  const refusal = (run: () => unknown): { code: string; message: string; field?: string } => {
    try {
      run()
    } catch (err) {
      if (err instanceof UserFacingError) return { code: err.code, message: err.message, field: err.field }
      throw err
    }
    throw new Error('It was allowed, but should have been refused.')
  }
  const statusOf = (id: number): unknown => (p.db.prepare('SELECT status FROM data_issues WHERE id = ?').get(id) as { status: string }).status

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, ctUtr: kept })
  })

  it('hands the dialog the two values a choose-a-value issue offers, and none for a sealed value, unreadable values or another kind', async () => {
    const ct = ctUtrFinding()
    const due = finding('due_rule:ACC-0001', 'due_date_differs_from_rule', { workbook: '2026-10-31', rule: '2026-09-30' }, {
      entity: 'deadline',
      entityId: 'ACC-0001',
      field: 'due_date',
      title: 'Accounts for the period ending 31 Dec 2025: the workbook says due 31 Oct 2026, the statutory rule gives 30 Sep 2026'
    })
    // A sealed value's issue (the NI number) holds no values, and values missing the one set aside can't be offered.
    const sealed = finding('conflicting_value:Clients:C0001:NINO', 'conflicting_value', null, { entity: 'client', entityId: 'C0001', field: 'NINO', title: 'Two different values for NINO on one client; the first was kept' })
    const partial = finding('conflicting_value:Clients:C0001:UTR', 'conflicting_value', { table: 'clients', column: 'utr', kept }, { entity: 'client', entityId: 'C0001', field: 'UTR', title: 'Two different values for UTR on one client; the first was kept' })
    const utr = raiseIssue(p.db, { dedupeKey: `reference:client:${alder}:utr`, source: 'reference_check', kind: 'utr_check', title: 'The UTR doesn’t pass its check', clientId: alder, entity: 'client', entityId: alder, field: 'utr' }).id

    expect((await p.ok('staff', 'issues.get', { id: ct })).values).toEqual({ choice: 'other', kept, other })
    expect((await p.ok('staff', 'issues.get', { id: due })).values).toEqual({ choice: 'rule', workbook: '2026-10-31', rule: '2026-09-30' })
    const made = [ct, due, sealed, partial, utr]
    const rows = (await p.ok('staff', 'issues.list', { view: 'all' })).rows.filter((r) => made.includes(r.id))
    expect(Object.fromEntries(rows.map((r) => [r.id, r.values]))).toEqual({
      [ct]: { choice: 'other', kept, other },
      [due]: { choice: 'rule', workbook: '2026-10-31', rule: '2026-09-30' },
      [sealed]: null,
      [partial]: null,
      [utr]: null
    })
  })

  it('writes the value set aside to the client through the clients domain, resolves the issue and audits both', () => {
    const id = ctUtrFinding()
    const issue = applyValue(p.db, staff, { id, choice: 'other' }, NOW)
    expect(issue).toMatchObject({ id, status: 'resolved', resolvedAt: NOW.toISOString(), waivedReason: null, statusBy: { id: staff.id, name: staff.name } })
    expect(p.db.prepare('SELECT ct_utr FROM clients WHERE id = ?').get(alder)).toEqual({ ct_utr: other })
    expect(p.audit('clients.update').at(-1)).toMatchObject({ actor_name: staff.name, client_id: alder, before: { ct_utr: kept }, after: { ct_utr: other } })
    expect(p.audit('issues.applyValue')).toEqual([
      {
        actor_name: staff.name,
        client_id: alder,
        summary: 'Used the other value for the issue “Two different values for CT_UTR on one client; the first was kept” for Alder Bakeries Ltd and marked it resolved',
        before: { status: 'open', waived_reason: null },
        after: { status: 'resolved', waived_reason: null, choice: 'other', table: 'clients', column: 'ct_utr', record_id: alder, written: true }
      }
    ])
    // Applied again: the client holds the value and the issue is resolved, so nothing changes and nothing is recorded.
    const count = p.ipc.auditCount()
    expect(applyValue(p.db, staff, { id, choice: 'other' }, NOW).status).toBe('resolved')
    expect(p.ipc.auditCount()).toBe(count)
  })

  it('makes the deadline due on the rule’s date through compliance, a manager’s change by hand, resolves the issue and audits both', () => {
    const deadline = Number(
      p.db
        .prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, rule, origin) VALUES (?, 'accounts', '2025-12-31', '2026-10-31', 'Recorded in the master workbook (Accounts ACC-0001).', 'workbook', 'imported')")
        .run(alder).lastInsertRowid
    )
    link('deadlines', 'ACC-0001', deadline)
    const title = 'Accounts for the period ending 31 Dec 2025: the workbook says due 31 Oct 2026, the statutory rule gives 30 Sep 2026'
    const id = finding('due_rule:ACC-0001', 'due_date_differs_from_rule', { workbook: '2026-10-31', rule: '2026-09-30' }, { entity: 'deadline', entityId: 'ACC-0001', field: 'due_date', title })
    // Changing a date the workbook gave is a manager's (compliance refuses staff), and nothing is written.
    expect(refusal(() => applyValue(p.db, staff, { id, choice: 'rule' }, NOW)).code).toBe('forbidden')
    expect(statusOf(id)).toBe('open')
    expect(p.audit('deadlines.edit')).toHaveLength(0)
    expect(p.audit('issues.applyValue')).toHaveLength(0)

    const issue = applyValue(p.db, manager, { id, choice: 'rule' }, NOW)
    expect(issue).toMatchObject({ id, status: 'resolved', statusBy: { id: manager.id, name: manager.name } })
    expect(p.db.prepare('SELECT due_date, basis, rule, origin FROM deadlines WHERE id = ?').get(deadline)).toEqual({
      due_date: '2026-09-30',
      basis: `Due date changed by ${manager.name} on 27 Oct 2026: set to the statutory rule’s date from the data issue register. The workbook gave 31 Oct 2026.`,
      rule: 'manual:override:imported:workbook',
      origin: 'manual'
    })
    const edits = p.audit('deadlines.edit')
    expect(edits).toHaveLength(1)
    expect(edits[0]).toMatchObject({ actor_name: manager.name, client_id: alder, before: { due_date: '2026-10-31', origin: 'imported' }, after: { due_date: '2026-09-30', origin: 'manual' } })
    expect(edits[0].summary).toContain('by hand from 31 Oct 2026 to 30 Sep 2026')
    expect(p.audit('issues.applyValue')).toEqual([
      {
        actor_name: manager.name,
        client_id: alder,
        summary: `Used the statutory rule’s date (30 Sep 2026) for the issue “${title}” for Alder Bakeries Ltd and marked it resolved`,
        before: { status: 'open', waived_reason: null },
        after: { status: 'resolved', waived_reason: null, choice: 'rule', table: 'deadlines', column: 'due_date', record_id: deadline, written: true }
      }
    ])
  })

  it('refuses an issue without its two values, the wrong choice, and a value changed since the import', async () => {
    // A sealed value's issue (the NI number) holds no values: there is nothing to apply.
    const sealed = finding('conflicting_value:Clients:C0001:NINO', 'conflicting_value', null, { entity: 'client', entityId: 'C0001', field: 'NINO', title: 'Two different values for NINO on one client; the first was kept' })
    expect(refusal(() => applyValue(p.db, manager, { id: sealed, choice: 'other' }, NOW))).toMatchObject({ code: 'conflict', message: expect.stringContaining('doesn’t hold the two values') })
    // Nor does an issue of another kind.
    const utr = raiseIssue(p.db, { dedupeKey: `reference:client:${alder}:utr`, source: 'reference_check', kind: 'utr_check', title: 'The UTR doesn’t pass its check', clientId: alder, entity: 'client', entityId: alder, field: 'utr' }).id
    expect(refusal(() => applyValue(p.db, manager, { id: utr, choice: 'other' }, NOW)).code).toBe('conflict')
    // The choice must suit the kind.
    const ct = ctUtrFinding()
    expect(refusal(() => applyValue(p.db, manager, { id: ct, choice: 'rule' }, NOW))).toMatchObject({ code: 'invalid', field: 'choice' })
    // Changed since the import: the client holds neither value, so it is left as it is.
    const corrected = makeUtr('555666777')
    await p.ok('partner', 'clients.update', { id: alder, values: { ctUtr: corrected } })
    expect(refusal(() => applyValue(p.db, manager, { id: ct, choice: 'other' }, NOW))).toMatchObject({ code: 'conflict', message: expect.stringContaining('changed since the import') })
    expect(p.db.prepare('SELECT ct_utr FROM clients WHERE id = ?').get(alder)).toEqual({ ct_utr: corrected })
    expect([statusOf(sealed), statusOf(utr), statusOf(ct)]).toEqual(['open', 'open', 'open'])
    expect(p.audit('issues.applyValue')).toHaveLength(0)
  })
})
