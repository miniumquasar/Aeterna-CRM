/**
 * A mail server's report that an email didn't arrive, as one writes it (RFC
 * 3464), for the tests of what the app makes of it (block 11E). Everyone in
 * it is made up.
 */
import { OFFICE } from './kit'

export interface Report {
  action?: string
  about?: string
  /** What stands for the email it is about: all of it, its headers alone, or nothing. */
  original?: 'message/rfc822' | 'text/rfc822-headers' | null
  kind?: string
  fields?: string[]
  answers?: string
}
export function report({ action = 'failed', about = 'own-1@alder.example', original = 'message/rfc822', kind = 'report-type=delivery-status', fields, answers }: Report = {}): Buffer {
  const status = fields ?? ['Final-Recipient: rfc822; Ann.Lee@Example.com', `Action: ${action}`, 'Status: 5.1.1', 'Diagnostic-Code: smtp; 550 5.1.1 <ann.lee@example.com>: Recipient address', '    rejected: User unknown']
  const parts = [
    '--r', 'Content-Type: text/plain', '', 'It could not be delivered.', '', '--r', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; mx.alder.example', '', ...status, '',
    ...(original ? ['--r', `Content-Type: ${original}`, '', `Message-ID:`, ` <${about}>`, `From: ${OFFICE}`, 'Subject: Your return', '', ...(original === 'message/rfc822' ? ['Dear Ann', ''] : [])] : []), '--r--', ''
  ]
  const head = ['Message-ID: <r1@mx.alder.example>', 'From: Mail Delivery System <mailer-daemon@alder.example>', `To: ${OFFICE}`, 'Subject: Undelivered Mail Returned to Sender',
    'Date: Tue, 29 Dec 2026 18:31:00 +0000', ...(answers ? [`In-Reply-To: <${answers}>`] : [])]
  return Buffer.from([...head, 'MIME-Version: 1.0', `Content-Type: multipart/report; ${kind}; boundary="r"`, '', ...parts].join('\r\n'))
}
