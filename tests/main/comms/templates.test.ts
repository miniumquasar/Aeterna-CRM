import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BUILT_IN_TEMPLATES, DEFAULT_TEMPLATES, HMRC_AUTHORISATION_TEMPLATE, MERGE_FIELDS, MERGE_VALUE_KEYS, defaultTemplate, isMergeKey, placeholdersIn } from '@shared/domain/comms'
import { setCommsPlatform } from '@main/records/comms/platform'
import { ensureDefaultTemplates, templateForDeadline } from '@main/records/comms/templates'
import { manager, practice, staff, type Practice } from './helpers'

describe('templates', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(() => {
    p.close()
    setCommsPlatform(null)
  })

  it('starts with the built-in templates, a Fee Payment Reminder among them, which reset rather than delete', async () => {
    const list = await p.ok('staff', 'templates.list', undefined)
    // 0801's templates and the HMRC authorisation request 0802 seeds, every one built in.
    expect(list.map((t) => t.key).sort()).toEqual(BUILT_IN_TEMPLATES.map((t) => t.key).sort())
    expect(list.every((t) => t.builtIn)).toBe(true)
    const fee = list.find((t) => t.key === 'fee_payment_reminder')!
    expect(fee).toMatchObject({ name: 'Fee Payment Reminder', builtIn: true, changed: false, channel: 'both' })
    expect(fee.placeholders).toContain('{invoice_number}')
    expect((await p.refused('manager', 'templates.delete', { id: fee.id })).code).toBe('conflict')
    const edited = await p.ok('manager', 'templates.save', { id: fee.id, values: { subject: 'Reminder: {invoice_number}' } })
    expect(edited).toMatchObject({ subject: 'Reminder: {invoice_number}', changed: true, updatedBy: { id: manager.id } })
    const reset = await p.ok('manager', 'templates.reset', { key: 'fee_payment_reminder' })
    expect(reset).toMatchObject({ subject: fee.subject, changed: false })
    expect(p.audit('templates.reset')[0].summary).toBe('Reset the template “Fee Payment Reminder” to its original wording')
    expect((await p.refused('manager', 'templates.reset', { key: 'not_built_in' })).field).toBe('key')
    expect(ensureDefaultTemplates(p.db, new Date())).toBe(0)
    p.db.prepare("DELETE FROM email_templates WHERE key = 'general_update'").run()
    expect(ensureDefaultTemplates(p.db, new Date())).toBe(1)
  })

  it('lets partners and managers add, change and delete their own templates', async () => {
    expect((await p.refused('staff', 'templates.save', { values: { name: 'Mine', subject: 's', body: 'b' } })).code).toBe('forbidden')
    const t = await p.ok('manager', 'templates.save', { values: { name: 'Payroll reports ready', subject: 'Payroll for {client_name}', body: '{greeting}\n\nThe payroll reports are attached.\n\n{your_name}', channel: 'email' } })
    expect(t).toMatchObject({ key: 'payroll_reports_ready', builtIn: false, changed: false, placeholders: ['{client_name}', '{greeting}', '{your_name}'] })
    expect((await p.refused('manager', 'templates.save', { values: { name: 'Payroll reports ready', subject: 's', body: 'b' } })).code).toBe('conflict')
    expect((await p.refused('manager', 'templates.save', { values: { name: 'No body', subject: 's', body: '  ' } })).field).toBe('body')
    expect((await p.refused('manager', 'templates.save', { values: { key: 'Bad Key', name: 'x', subject: 's', body: 'b' } })).field).toBe('key')
    const changed = await p.ok('manager', 'templates.save', { id: t.id, values: { name: 'Payroll reports', channel: 'both' } })
    expect(changed).toMatchObject({ name: 'Payroll reports', channel: 'both', key: 'payroll_reports_ready' })
    expect(await p.ok('staff', 'templates.get', { key: 'payroll_reports_ready' })).toMatchObject({ name: 'Payroll reports' })
    await p.ok('partner', 'templates.delete', { id: t.id })
    expect((await p.refused('staff', 'templates.get', { key: 'payroll_reports_ready' })).code).toBe('not_found')
    expect(p.audit('templates.create').length + p.audit('templates.update').length + p.audit('templates.delete').length).toBe(3)
  })

  it('fills a template from the client’s record, contact, money, deadlines, the firm and the person', async () => {
    await p.ok('partner', 'firm.update', { name: 'Alder & Birch LLP', phone: '0113 496 0000', email: 'office@alderbirch.example', addressLine1: '12 Market Row', town: 'Leeds', postcode: 'LS1 4AP' })
    const alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, companyNumber: '01234567', yearEnd: { month: 12, day: 31 }, email: 'office@alder.example', address: { line1: '1 Mill Lane', town: 'Leeds', postcode: 'LS2 7EY' } }, ['accounts'])
    await p.ok('partner', 'clients.saveContact', { clientId: alder, values: { name: 'Jo Alder', role: 'director', email: 'jo@alder.example', isPrimary: true } })
    const draft = await p.ok('partner', 'invoices.save', { values: { clientId: alder, lines: [{ description: 'Accounts', netPence: 100000, vatRate: 'standard' }] } })
    await p.ok('partner', 'invoices.issue', { id: draft.invoice.id, invoiceDate: '2026-08-01', dueDate: '2026-09-01' })
    await p.ok('partner', 'receipts.save', { values: { clientId: alder, invoiceId: draft.invoice.id, receivedOn: '2026-09-10', amountPence: 50000 } })
    const m = await p.ok('staff', 'templates.merge', { clientId: alder, templateKey: 'fee_payment_reminder' })
    expect(m.subject).toBe('Our invoice INV-0001: payment reminder')
    expect(m.body).toContain('Dear Jo')
    expect(m.body).toContain('our invoice INV-0001, dated 1 August 2026, fell due on 1 September 2026. £700.00 is still outstanding.')
    expect(m.body).toContain('Sam Staff\nAlder & Birch LLP\n0113 496 0000')
    expect(m.unfilled).toEqual([])
    expect(m.values).toMatchObject({
      client_name: 'Alder Bakeries Ltd',
      company_number: '01234567',
      year_end: '31 December',
      next_year_end: '31 December 2026',
      client_address: '1 Mill Lane, Leeds, LS2 7EY',
      looked_after_by: 'Sam Staff',
      greeting: 'Dear Jo',
      contact_name: 'Jo Alder',
      contact_email: 'jo@alder.example',
      amount_owed: '£700.00',
      amount_overdue: '£700.00',
      firm_address: '12 Market Row, Leeds, LS1 4AP',
      your_role: 'Staff',
      today: '27 October 2026',
      tax_year: '2026-27'
    })
    // Accounts for the year to 31 Dec 2025 fell due on 30 Sep 2026: the next deadline, overdue.
    expect(m.values.deadline_kind).toBe('Annual accounts')
    expect(m.values.deadline_date).toBe('30 September 2026')
    expect(m.values.overdue_deadlines).toBe('1')
    // Text instead of a template, and blanks left for the person.
    const own = await p.ok('staff', 'templates.merge', { clientId: alder, subject: 'Re {client_name}', body: 'Hello {contact_first_name}, see [attachment] about {nonsense}.' })
    expect(own).toMatchObject({ subject: 'Re Alder Bakeries Ltd', body: 'Hello Jo, see [attachment] about {nonsense}.', unfilled: ['[attachment]', '{nonsense}'] })
    // Without a client only the firm's and your own fields are filled.
    const none = await p.ok('staff', 'templates.merge', { templateKey: 'general_update' })
    expect(none.subject).toBe('Checking in from Alder & Birch LLP')
    expect(none.unfilled).toEqual(['{greeting}', '{client_name}'])
    // A person is greeted by their first name when there is no contact.
    const gorse = await p.client('Gorse Plumbing', {}, [], 'sole_trader')
    expect((await p.ok('partner', 'templates.merge', { clientId: gorse, body: '{greeting}' })).body).toBe('Dear Gorse')
    const hazel = await p.client('Hazel Café CIO', {}, [], 'charity')
    expect((await p.ok('partner', 'templates.merge', { clientId: hazel, body: '{greeting}' })).body).toBe('Dear Sir or Madam')
    expect((await p.refused('staff', 'templates.merge', { clientId: hazel, templateKey: 'general_update' })).code).toBe('forbidden')
  })

  it('suggests templates from the client’s own records, best first, saying why', async () => {
    const alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, yearEnd: { month: 12, day: 31 }, email: 'office@alder.example' }, ['accounts'])
    const draft = await p.ok('partner', 'invoices.save', { values: { clientId: alder, lines: [{ description: 'Accounts', netPence: 100000, vatRate: 'standard' }] } })
    await p.ok('partner', 'invoices.issue', { id: draft.invoice.id, invoiceDate: '2026-08-01', dueDate: '2026-09-01' })
    const s = await p.ok('staff', 'templates.suggest', { clientId: alder })
    expect(s.client.name).toBe('Alder Bakeries Ltd')
    expect(s.suggestions.map((x) => [x.templateKey, x.urgency])).toEqual([
      ['records_request', 'overdue'],
      ['fee_payment_reminder', 'overdue'],
      ['aml_documents_request', 'missing'],
      ['engagement_letter', 'missing'],
      ['general_update', 'routine']
    ])
    expect(s.suggestions[0].reason).toBe('The annual accounts for the year ending 31 Dec 2025 fell due on 30 Sep 2026: 27 days overdue.')
    expect(s.suggestions[1].reason).toBe('Invoice INV-0001 for £1,200.00 fell due on 1 Sep 2026: £1,200.00 is still owed, 56 days late.')
    expect(s.suggestions[1].body).toContain('our invoice INV-0001, dated 1 August 2026, fell due on 1 September 2026. £1,200.00 is still outstanding.')
    expect(s.suggestions[2].reason).toBe('No verified AML check is on file for Alder Bakeries Ltd, so identity documents are still needed.')
    // Once the records are in order, only the check-in is left.
    await p.ok('partner', 'invoices.markPaid', { id: draft.invoice.id })
    await p.ok('partner', 'clients.update', { id: alder, values: { engagementLetterOn: '2026-01-10' } })
    await p.ok('partner', 'aml.save', { values: { clientId: alder, kind: 'cdd', checkedOn: '2026-10-01', riskLevel: 'low', outcome: 'verified', idEvidenceType: 'passport', verificationMethod: 'in_person' } as never }).catch(() => undefined)
    const deadlines = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    for (const d of deadlines.open) await p.ok('partner', 'deadlines.markFiled', { id: d.id, doneOn: '2026-09-20' }).catch(() => undefined)
    const quiet = await p.ok('staff', 'templates.suggest', { clientId: alder })
    expect(quiet.suggestions.map((x) => x.templateKey)).not.toContain('fee_payment_reminder')
    expect(quiet.suggestions.map((x) => x.templateKey)).not.toContain('engagement_letter')
    expect(quiet.suggestions[quiet.suggestions.length - 1]).toMatchObject({ templateKey: 'general_update', urgency: 'routine' })
  })

  it('keeps a winding-down client’s open deadlines in the merge fields and suggestions, but not a former client’s, and asks no AML or engagement letter of either', async () => {
    const birch = await p.client('Birch Joinery Ltd', { assignedToId: staff.id, yearEnd: { month: 12, day: 31 } }, ['accounts'])
    const before = await p.ok('staff', 'templates.merge', { clientId: birch, body: '{deadline}' })
    expect(before.values.deadline_kind).toBe('Annual accounts')
    for (const status of ['ceased', 'dissolved'] as const) {
      await p.ok('partner', 'clients.update', { id: birch, values: { status } })
      // Its final accounts, overdue since 30 Sep 2026, are still in the fields and the suggestions until closed (07 §36.5).
      const m = await p.ok('staff', 'templates.merge', { clientId: birch, body: '{deadline} by {deadline_date}' })
      expect(m.values).toMatchObject({ deadline_kind: 'Annual accounts', deadline_date: '30 September 2026', overdue_deadlines: '1' })
      expect(m.body).toBe(`${before.body} by 30 September 2026`)
      const s = await p.ok('staff', 'templates.suggest', { clientId: birch })
      expect(s.suggestions.map((x) => [x.templateKey, x.urgency])).toEqual([
        ['records_request', 'overdue'],
        ['general_update', 'routine']
      ])
      expect(s.suggestions[0].reason).toBe('The annual accounts for the year ending 31 Dec 2025 fell due on 30 Sep 2026: 27 days overdue.')
    }
    // A former client's rows are hidden, here as on the lists.
    await p.ok('partner', 'clients.update', { id: birch, values: { status: 'former_client' } })
    const gone = await p.ok('staff', 'templates.merge', { clientId: birch, body: '{deadline}' })
    expect(gone.values.deadline).toBeUndefined()
    expect(gone).toMatchObject({ body: '{deadline}', unfilled: ['{deadline}'], values: { overdue_deadlines: '0' } })
    expect((await p.ok('staff', 'templates.suggest', { clientId: birch })).suggestions.map((x) => x.templateKey)).toEqual(['general_update'])
  })

  it('words the HMRC authorisation request apart from 0801’s seed, and fills its link and expiry from the values given', async () => {
    expect(DEFAULT_TEMPLATES.map((t) => t.key)).not.toContain('hmrc_authorisation_request')
    expect(defaultTemplate('hmrc_authorisation_request')).toBe(HMRC_AUTHORISATION_TEMPLATE)
    expect(HMRC_AUTHORISATION_TEMPLATE).toMatchObject({ key: 'hmrc_authorisation_request', name: 'HMRC authorisation request', channel: 'email' })
    const fields = placeholdersIn(`${HMRC_AUTHORISATION_TEMPLATE.subject}\n${HMRC_AUTHORISATION_TEMPLATE.body}`)
    expect(fields).toEqual(expect.arrayContaining(['{greeting}', '{hmrc_authorisation_link}', '{hmrc_authorisation_expires_on}', '{your_name}', '{firm_name}']))
    for (const f of fields) expect(isMergeKey(f.slice(1, -1)), f).toBe(true)
    expect([...MERGE_FIELDS.filter((f) => f.group === 'hmrc').map((f) => f.key), 'onboarding_items']).toEqual([...MERGE_VALUE_KEYS])

    await p.ok('partner', 'firm.update', { name: 'Alder & Birch LLP', phone: '0113 496 0000' })
    const alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, email: 'office@alder.example' })
    await p.ok('partner', 'clients.saveContact', { clientId: alder, values: { name: 'Jo Alder', role: 'director', email: 'jo@alder.example', isPrimary: true } })
    const link = 'https://www.tax.service.gov.uk/agent-client-relationships/appoint-someone-to-deal-with-HMRC-for-you/ABCD1234/alder-birch-llp'
    const values = { hmrc_authorisation_link: link, hmrc_authorisation_expires_on: '2026-11-17' }
    const own = { subject: HMRC_AUTHORISATION_TEMPLATE.subject, body: HMRC_AUTHORISATION_TEMPLATE.body }
    const m = await p.ok('staff', 'templates.merge', { clientId: alder, ...own, values })
    expect(m.subject).toBe('Please authorise Alder & Birch LLP with HMRC')
    expect(m.body.startsWith('Dear Jo\n')).toBe(true)
    expect(m.body).toContain(`\n${link}\n`)
    expect(m.body).toContain('The link works until 17 November 2026.')
    expect(m.body).toContain('Sam Staff\nAlder & Birch LLP\n0113 496 0000')
    expect(m.unfilled).toEqual([])
    expect(m.values).toMatchObject({ hmrc_authorisation_link: link, hmrc_authorisation_expires_on: '17 November 2026' })
    // Without the values the two fields stay as written, for the person to see.
    expect((await p.ok('staff', 'templates.merge', { clientId: alder, ...own })).unfilled).toEqual(['{hmrc_authorisation_link}', '{hmrc_authorisation_expires_on}'])
    // A value for any other field is refused: the records fill those.
    for (const other of [{ client_name: 'Someone else' }, { greeting: 'Hi' }, { made_up: 'x' }]) {
      expect(await p.refused('staff', 'templates.merge', { clientId: alder, ...own, values: { ...values, ...other } } as never)).toMatchObject({ code: 'invalid', field: 'values' })
    }
    expect((await p.refused('staff', 'templates.merge', { clientId: alder, ...own, values: { hmrc_authorisation_link: 'javascript:alert(1)' } })).field).toBe('values')
    expect((await p.refused('staff', 'templates.merge', { clientId: alder, ...own, values: { hmrc_authorisation_expires_on: '2026-02-30' } })).field).toBe('values')

    // Its own migration (0802) seeds it, built in and unchanged; a database that has lost it gets it back from templates.reset.
    const seeded = (await p.ok('staff', 'templates.list', undefined)).find((t) => t.key === 'hmrc_authorisation_request')
    expect(seeded).toMatchObject({ name: HMRC_AUTHORISATION_TEMPLATE.name, channel: 'email', builtIn: true, changed: false, subject: HMRC_AUTHORISATION_TEMPLATE.subject, body: HMRC_AUTHORISATION_TEMPLATE.body })
    p.db.prepare("DELETE FROM email_templates WHERE key = 'hmrc_authorisation_request'").run()
    const first = await p.ok('manager', 'templates.reset', { key: 'hmrc_authorisation_request' })
    expect(first).toMatchObject({ key: 'hmrc_authorisation_request', builtIn: true, changed: false, subject: HMRC_AUTHORISATION_TEMPLATE.subject, body: HMRC_AUTHORISATION_TEMPLATE.body })
    expect((await p.ok('staff', 'templates.merge', { clientId: alder, templateKey: 'hmrc_authorisation_request', values })).body).toBe(m.body)
    const edited = await p.ok('manager', 'templates.save', { id: first.id, values: { subject: 'Your HMRC link from {firm_name}', body: '{greeting}\n\n{hmrc_authorisation_link} (until {hmrc_authorisation_expires_on})' } })
    expect(edited.changed).toBe(true)
    const theirs = await p.ok('staff', 'templates.merge', { clientId: alder, templateKey: 'hmrc_authorisation_request', values })
    expect(theirs).toMatchObject({ subject: 'Your HMRC link from Alder & Birch LLP', body: `Dear Jo\n\n${link} (until 17 November 2026)` })
    expect((await p.refused('manager', 'templates.delete', { id: first.id })).code).toBe('conflict')
    const reset = await p.ok('manager', 'templates.reset', { key: 'hmrc_authorisation_request' })
    expect(reset).toMatchObject({ id: first.id, changed: false, subject: HMRC_AUTHORISATION_TEMPLATE.subject, body: HMRC_AUTHORISATION_TEMPLATE.body })
    expect(p.audit('templates.reset').map((a) => a.summary)).toEqual(['Restored the built-in template “HMRC authorisation request”', 'Reset the template “HMRC authorisation request” to its original wording'])
    // 0801's set is unchanged: ensureDefaultTemplates doesn't add it.
    p.db.prepare("DELETE FROM email_templates WHERE key = 'hmrc_authorisation_request'").run()
    expect(ensureDefaultTemplates(p.db, new Date())).toBe(0)
  })

  it('chooses the template for a kind of deadline', () => {
    expect(templateForDeadline('vat')).toBe('vat_return_reminder')
    expect(templateForDeadline('self_assessment')).toBe('self_assessment_reminder')
    expect(templateForDeadline('confirmation_statement')).toBe('confirmation_statement_reminder')
    expect(templateForDeadline('ct600')).toBe('corporation_tax_reminder')
    expect(templateForDeadline('accounts')).toBe('records_request')
    expect(templateForDeadline('p11d')).toBe('deadline_reminder')
  })
})
