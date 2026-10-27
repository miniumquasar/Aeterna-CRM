import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TEMPLATES,
  MERGE_FIELDS,
  fillMergeFields,
  followUpWords,
  isMergeKey,
  placeholdersIn,
  statusWords,
  templateKeyFrom,
  templateKeyProblem,
  unfilled,
  whatsappLink,
  whatsappNumber
} from '@shared/contracts/comms'

describe('WhatsApp numbers', () => {
  it('puts UK numbers into international form and leaves others alone', () => {
    expect(whatsappNumber('07700 900123')).toBe('447700900123')
    expect(whatsappNumber('+44 (0)113 496 0000')).toBe('441134960000')
    expect(whatsappNumber('0044 7700 900123')).toBe('447700900123')
    expect(whatsappNumber('+353 87 123 4567')).toBe('353871234567')
    expect(whatsappNumber('447700900123')).toBe('447700900123')
    expect(whatsappNumber('')).toBeNull()
    expect(whatsappNumber('call me')).toBeNull()
    expect(whatsappNumber('123')).toBeNull()
  })

  it('builds the wa.me link with the message encoded', () => {
    expect(whatsappLink('447700900123', 'Hello & welcome\nLine 2')).toBe('https://wa.me/447700900123?text=Hello%20%26%20welcome%0ALine%202')
    expect(whatsappLink('447700900123', '  ')).toBe('https://wa.me/447700900123')
  })
})

describe('merge fields', () => {
  it('fills what it has values for and leaves the rest as written', () => {
    const text = '{greeting}\n\nInvoice {invoice_number} fell due on {invoice_due}. Reply by [date].'
    expect(fillMergeFields(text, { greeting: 'Dear Jo', invoice_number: 'INV-0042', invoice_due: '' })).toBe('Dear Jo\n\nInvoice INV-0042 fell due on {invoice_due}. Reply by [date].')
    expect(unfilled('Dear Jo\n\nInvoice INV-0042 fell due on {invoice_due}. Reply by [date]. Also [date].')).toEqual(['{invoice_due}', '[date]'])
    expect(placeholdersIn('Nothing here')).toEqual([])
    expect(placeholdersIn('[email address] and {x_y} and [Not a blank because it goes on far too long to be one at all]')).toEqual(['[email address]', '{x_y}'])
  })

  it('lists every field once with a label and an example', () => {
    const keys = MERGE_FIELDS.map((f) => f.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const f of MERGE_FIELDS) {
      expect(f.label.length).toBeGreaterThan(0)
      expect(f.example.length).toBeGreaterThan(0)
      expect(isMergeKey(f.key)).toBe(true)
    }
    expect(isMergeKey('made_up')).toBe(false)
  })
})

describe('the built-in templates', () => {
  it('include a Fee Payment Reminder and use only known merge fields', () => {
    const keys = DEFAULT_TEMPLATES.map((t) => t.key)
    expect(keys).toContain('fee_payment_reminder')
    expect(new Set(keys).size).toBe(keys.length)
    for (const t of DEFAULT_TEMPLATES) {
      expect(templateKeyProblem(t.key)).toBeNull()
      expect(t.subject.trim().length).toBeGreaterThan(0)
      expect(t.body.trim().length).toBeGreaterThan(0)
      for (const p of placeholdersIn(`${t.subject}\n${t.body}`)) {
        if (p.startsWith('{')) expect(isMergeKey(p.slice(1, -1)), `${t.key} uses ${p}`).toBe(true)
      }
    }
  })

  it('makes keys from names', () => {
    expect(templateKeyFrom('Fee Payment Reminder')).toBe('fee_payment_reminder')
    expect(templateKeyFrom('  VAT: Q3 chase!  ')).toBe('vat_q3_chase')
    expect(templateKeyProblem('')).toMatch(/short key/)
    expect(templateKeyProblem('Not-Valid')).toMatch(/lower-case/)
    expect(templateKeyProblem('fine_1')).toBeNull()
  })
})

describe('words for the timeline', () => {
  it('say what happened to a message and where a follow-up stands', () => {
    expect(statusWords({ channel: 'email', status: 'opened', sentVia: 'mail_app', direction: 'outgoing' })).toBe('Opened in the mail app')
    expect(statusWords({ channel: 'whatsapp', status: 'opened', sentVia: 'whatsapp', direction: 'outgoing' })).toBe('Opened in WhatsApp')
    expect(statusWords({ channel: 'email', status: 'sent', sentVia: 'smtp', direction: 'outgoing' })).toBe('Sent by SMTP')
    expect(statusWords({ channel: 'email', status: 'failed', sentVia: 'resend', direction: 'outgoing' })).toBe('Not sent')
    expect(statusWords({ channel: 'email', status: 'logged', sentVia: null, direction: 'incoming' })).toBe('Received')
    expect(statusWords({ channel: 'call', status: 'logged', sentVia: null, direction: 'outgoing' })).toBe('Logged')
    expect(followUpWords('none', null, null)).toBe('No follow-up')
    expect(followUpWords('due', '2026-10-27', 0)).toBe('Follow up today')
    expect(followUpWords('due', '2026-10-28', 1)).toBe('Follow up tomorrow')
    expect(followUpWords('due', '2026-10-30', 3)).toBe('Follow up in 3 days')
    expect(followUpWords('overdue', '2026-10-25', -2)).toBe('Follow-up 2 days overdue')
    expect(followUpWords('done', '2026-10-25', null)).toBe('Followed up')
  })
})
