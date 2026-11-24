import { beforeEach, describe, expect, it } from 'vitest'
import { raiseIssue } from '@main/access/issues'
import { issueTarget } from '@main/records/aml/issues'
import { issueKindLabel } from '@shared/domain/aml'
import { manager, practice, staff, type Practice } from './helpers'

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
    expect(p.audit('issues.setStatusBulk')).toHaveLength(0)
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

  it('knows where each kind of record is put right', () => {
    expect(issueTarget('payroll_scheme', '3', 7)).toEqual({ route: 'clientFile', params: { clientId: 7, tab: 'registers' }, label: 'Open the registers' })
    expect(issueTarget('aml_check', '3', 7)?.params.tab).toBe('aml')
    expect(issueTarget('something_new', null, 7)).toEqual({ route: 'clientFile', params: { clientId: 7, tab: 'overview' }, label: 'Open the client' })
    expect(issueTarget('firm', '1', null)?.route).toBe('settings')
    expect(issueTarget(null, null, null)).toBeNull()
  })
})
