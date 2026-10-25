/**
 * Which message suits a client now (records/suggest.ts): worked out from the
 * client's deadlines, fees and missing information, in that order.
 */
import { describe, expect, it } from 'vitest'
import { suggestTemplate } from '../../src/main/records/suggest'
import { createWork, WORK } from '../../src/main/records/work'
import { local, partner, practice, staffA } from './helpers'

function withTemplates() {
  const db = practice()
  const t = db.prepare('INSERT INTO email_templates (template_key, client_ref, label, subject, body) VALUES (?, ?, ?, ?, ?)')
  for (const [key, label] of [
    ['overdue_alert', 'Overdue Filing Alert'], ['payment_reminder', 'Fee Payment Reminder'], ['vat_reminder', 'VAT Return Reminder'],
    ['sa_reminder', 'Self Assessment Reminder'], ['ct_reminder', 'Corporation Tax Reminder'], ['document_request', 'Document Request'],
    ['welcome_letter', 'Welcome Letter']
  ]) t.run(key, null, label, 'Subject', 'Body')
  return db
}

describe('suggesting a message', () => {
  it('says nothing when nothing stands out', () => {
    expect(suggestTemplate(withTemplates(), staffA, 'C1')).toBeNull()
  })

  it('puts an overdue filing first, then overdue fees, then what is due soon', () => {
    const db = withTemplates()
    db.exec(`UPDATE clients SET vat_due = '${local(-12)}', next_sa_due = '${local(10)}' WHERE ref = 'C1'`)
    createWork(db, partner, WORK.payments, { client_ref: 'C1', amount_pence: 100000, vat_pence: 20000, invoice_date: local(-60), due_date: local(-30) })
    expect(suggestTemplate(db, staffA, 'C1')).toMatchObject({
      templateKey: 'overdue_alert', label: 'Overdue Filing Alert', reason: expect.stringMatching(/^VAT return was due 12 days ago \(/),
      // The template's own blanks, filled in from the deadline.
      values: { filing_type: 'VAT return', days_overdue: '12', deadline_date: new Date(`${local(-12)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) }
    })

    db.exec("UPDATE clients SET vat_due = NULL WHERE ref = 'C1'")
    expect(suggestTemplate(db, staffA, 'C1')).toMatchObject({
      templateKey: 'payment_reminder', reason: '£1,200.00 of fees is overdue on 1 invoice.', values: { amount_overdue: '£1,200.00', amount_owed: '£1,200.00' }
    })

    db.exec("UPDATE payments SET status = 'paid' WHERE client_ref = 'C1'")
    expect(suggestTemplate(db, staffA, 'C1')).toMatchObject({ templateKey: 'sa_reminder', reason: expect.stringMatching(/^Self assessment is due in 10 days \(/) })
  })

  it('fills in the period a reminder is about', () => {
    const db = withTemplates()
    db.prepare("INSERT INTO compliance_periods (client_ref, obligation, period_key, period_end, tax_year, due_date) VALUES ('C1', 'self_assessment', '2025-26', '2026-04-05', '2025-26', ?)").run(local(20))
    expect(suggestTemplate(db, staffA, 'C1')).toMatchObject({ templateKey: 'sa_reminder', values: { tax_year: '2026' } })
    db.exec("DELETE FROM compliance_periods")
    db.prepare("INSERT INTO compliance_periods (client_ref, obligation, period_key, period_end, due_date) VALUES ('C1', 'vat_return', '2026-09-30', '2026-09-30', ?)").run(local(15))
    expect(suggestTemplate(db, staffA, 'C1')).toMatchObject({ templateKey: 'vat_reminder', values: { vat_period: '30 September 2026' } })
  })

  it('asks for missing information, and welcomes a new client once', () => {
    const db = withTemplates()
    db.exec(`INSERT INTO onboarding_observations (client_ref, field_name, label, status) VALUES
      ('C1', 'engagement_letter', 'Engagement letter', 'missing'), ('C1', 'id_document', 'Photo ID', 'missing')`)
    expect(suggestTemplate(db, staffA, 'C1')).toMatchObject({ templateKey: 'document_request', reason: 'Still missing from the client’s file: engagement letter, photo id.' })
    db.exec("UPDATE onboarding_observations SET status = 'provided'; UPDATE clients SET status = 'Prospect' WHERE ref = 'C1'")
    expect(suggestTemplate(db, staffA, 'C1')?.templateKey).toBe('welcome_letter')
    db.exec("INSERT INTO communication_log (client_ref, channel, template_key, status) VALUES ('C1', 'email', 'welcome_letter', 'sent')")
    expect(suggestTemplate(db, staffA, 'C1')).toBeNull()
  })

  it('only suggests templates the practice has, under the client’s own name for them', () => {
    const db = withTemplates()
    db.exec(`UPDATE clients SET vat_due = '${local(-2)}' WHERE ref = 'C1'`)
    db.exec("DELETE FROM email_templates WHERE template_key = 'overdue_alert'")
    expect(suggestTemplate(db, staffA, 'C1')).toBeNull() // nothing else applies, and there is no overdue template
    db.exec(`UPDATE clients SET vat_due = '${local(3)}' WHERE ref = 'C1'`)
    db.exec("INSERT INTO email_templates (template_key, client_ref, label, subject, body) VALUES ('vat_reminder', 'C1', 'Alpha’s VAT nudge', 'S', 'B')")
    expect(suggestTemplate(db, staffA, 'C1')).toMatchObject({ templateKey: 'vat_reminder', label: 'Alpha’s VAT nudge' })
    expect(() => suggestTemplate(db, staffA, 'C2')).toThrow(/assigned to you/)
  })
})
