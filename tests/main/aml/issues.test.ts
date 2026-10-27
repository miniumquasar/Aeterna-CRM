import { beforeEach, describe, expect, it } from 'vitest'
import { raiseIssue } from '@main/access/issues'
import { issueTarget } from '@main/records/aml/issues'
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
