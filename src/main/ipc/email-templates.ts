import { ipcMain } from 'electron'
import { getDb } from '../db/schema'
import { chosenModel, generate, LocalAiError } from '../system/local-ai'
import { deleteTemplate, getTemplate, listTemplates, resetTemplate, upsertTemplate } from '../records/templates'
import { actor, reply, rows } from './session'

export interface EmailTemplate {
  id: number
  template_key: string
  client_ref: string | null
  label: string
  subject: string
  body: string
  is_ai_generated: number
  tags: string | null
  created_at: string
  updated_at: string
}

// ─── Default global templates seeded on first run ────────────────────────────
const DEFAULT_TEMPLATES = [
  {
    template_key: 'document_request',
    label: 'Document Request',
    subject: 'Documents Required — {client_name}',
    body: `Dear {contact_name},

I hope this message finds you well.

As we approach the preparation of your {service_description}, we kindly request the following documents at your earliest convenience:

• Bank statements for the period {tax_period}
• Sales invoices and receipts
• Purchase invoices and expenses
• Payroll records (if applicable)
• Any correspondence received from HMRC

Please send these to us by {deadline_date} to ensure we can file on time.

If you have any questions, please do not hesitate to contact us.

Kind regards,
{firm_name}`,
    tags: 'documents,request,general'
  },
  {
    template_key: 'sa_reminder',
    label: 'Self Assessment Reminder',
    subject: 'Self Assessment Tax Return — Action Required',
    body: `Dear {contact_name},

This is a reminder that your Self Assessment Tax Return for the tax year ending 5 April {tax_year} is due for submission.

Filing deadline: {deadline_date}
Your UTR: {utr}

To avoid a £100 late filing penalty, please ensure you provide us with the following:

• P60 or P45 from all employments
• Details of any dividends received
• Bank interest statements
• Details of any rental income or capital gains
• Pension contributions

Please contact us as soon as possible to confirm your instructions.

Kind regards,
{firm_name}`,
    tags: 'sa,self_assessment,reminder'
  },
  {
    template_key: 'ct_reminder',
    label: 'Corporation Tax Reminder',
    subject: 'Corporation Tax Return — {client_name}',
    body: `Dear {contact_name},

We wish to draw your attention to the upcoming Corporation Tax filing deadline for {client_name}.

Company number: {reg_no}
CT reference: {ct_ref}
Filing deadline: {deadline_date}

To complete your CT600 Corporation Tax return, we will require:

• Final management accounts / bookkeeping records
• Director's salary and dividends schedule
• Fixed asset additions and disposals
• Any loan account movements

Please forward the above at your earliest convenience.

Kind regards,
{firm_name}`,
    tags: 'ct600,corporation_tax,reminder'
  },
  {
    template_key: 'vat_reminder',
    label: 'VAT Return Reminder',
    subject: 'VAT Return Due — {client_name}',
    body: `Dear {contact_name},

Your VAT return for the period ending {vat_period} is due for submission by {deadline_date}.

VAT registration number: {vat_no}
Scheme: {vat_scheme}

Please provide your sales and purchase records so we can prepare and file the return on your behalf.

Payments on account should be made to HMRC by {deadline_date} to avoid interest charges.

Kind regards,
{firm_name}`,
    tags: 'vat,reminder'
  },
  {
    template_key: 'fee_proposal',
    label: 'Fee Proposal',
    subject: 'Our Fees for Professional Services — {client_name}',
    body: `Dear {contact_name},

Thank you for choosing our firm to act as your accountants. We are pleased to confirm our professional fees for the services agreed:

Services to be provided:
{services_list}

Annual fee: £{annual_fee} + VAT

Fees are invoiced {fee_frequency} and are payable within 30 days of invoice date.

Please sign and return the enclosed engagement letter to confirm your instructions.

Kind regards,
{firm_name}`,
    tags: 'fee,engagement,proposal'
  },
  {
    template_key: 'payroll_confirmation',
    label: 'Payroll Confirmation',
    subject: 'Payroll Processed — {payroll_period}',
    body: `Dear {contact_name},

Please find below confirmation that payroll has been processed for {payroll_period}:

Company: {client_name}
PAYE reference: {paye_ref}
Number of employees: {no_employees}

RTI Full Payment Submission has been filed with HMRC.

Please ensure PAYE/NIC payments reach HMRC by the 19th of this month (22nd for electronic payments).

Kind regards,
{firm_name}`,
    tags: 'payroll,rti,confirmation'
  },
  {
    template_key: 'welcome_letter',
    label: 'Welcome / Engagement Letter',
    subject: 'Welcome to {firm_name} — Engagement Confirmation',
    body: `Dear {contact_name},

Thank you for appointing {firm_name} as your accountants and tax advisers.

We are pleased to confirm our engagement to provide the following services:
{services_list}

This letter, together with the attached Terms of Business, constitutes the basis of our engagement.

Your dedicated contact: {assigned_to}
Client reference: {ref}

We look forward to working with you.

Yours sincerely,
{firm_name}`,
    tags: 'welcome,engagement,onboarding'
  },
  {
    template_key: 'overdue_alert',
    label: 'Overdue Filing Alert',
    subject: 'URGENT: Overdue Filing — {client_name}',
    body: `Dear {contact_name},

We write to inform you that the following filing is now overdue:

Client: {client_name}
Filing: {filing_type}
Original deadline: {deadline_date}
Days overdue: {days_overdue}

Late filing penalties may apply. Please contact us immediately to discuss how to proceed.

HMRC may issue an automatic penalty of £100 for late Self Assessment returns, and Companies House may strike off companies with persistent late filings.

Please call us urgently on {firm_phone}.

Kind regards,
{firm_name}`,
    tags: 'urgent,overdue,penalty'
  },
  {
    template_key: 'payment_reminder',
    label: 'Fee Payment Reminder',
    subject: 'Payment reminder — {client_name}',
    body: `Dear {contact_name},

Our records show that {amount_overdue} of our fees is now overdue.

Client reference: {ref}
Total outstanding: {amount_owed}

If you have already paid, thank you, and please disregard this reminder. If not, we would be grateful if you could arrange payment at your earliest convenience, or call us on {firm_phone} if you would like to discuss it.

Kind regards,
{firm_name}`,
    tags: 'fees,credit_control,reminder'
  }
]

export function registerEmailTemplateHandlers(): void {
  // Every built-in template is there: added on a new installation, and a built-in
  // added in a later version appears on an existing one. Built-ins can't be
  // deleted, so one that is missing was never there; the practice's wording of the
  // others is left alone (the unique index makes this insert skip them).
  const db = getDb()
  const insert = db.prepare(`
    INSERT OR IGNORE INTO email_templates (template_key, client_ref, label, subject, body, tags)
    VALUES (@template_key, NULL, @label, @subject, @body, @tags)
  `)
  db.transaction((templates: typeof DEFAULT_TEMPLATES) => {
    for (const t of templates) insert.run(t)
  })(DEFAULT_TEMPLATES)

  const builtIn = new Set(DEFAULT_TEMPLATES.map((t) => t.template_key))

  // The practice's templates, with the client's own versions when a client is given (staff: their own clients)
  ipcMain.handle('email-templates:list', (_e, clientRef?: string): EmailTemplate[] =>
    rows('templates', [], () => listTemplates(getDb(), actor(), clientRef) as EmailTemplate[]))

  // A client's own version takes priority over the practice template
  ipcMain.handle('email-templates:get', (_e, templateKey: string, clientRef?: string): EmailTemplate | null =>
    rows('templates', null, () => getTemplate(getDb(), actor(), templateKey, clientRef) as EmailTemplate | null))

  // Practice templates: partners and managers. A client's version: anyone who works on that client.
  ipcMain.handle('email-templates:upsert', (_e, data: Partial<EmailTemplate> & { template_key: string; label: string; subject: string; body: string }) =>
    reply('templates', () => upsertTemplate(getDb(), actor(), data)))

  // A client's version, or a practice template the practice added. Built-in ones are reset instead.
  ipcMain.handle('email-templates:delete', (_e, id: number) =>
    reply('templates', () => {
      deleteTemplate(getDb(), actor(), id, builtIn)
      return {}
    })
  )

  // Puts a built-in practice template back to its original wording
  ipcMain.handle('email-templates:reset-default', (_e, templateKey: string) =>
    reply('templates', () => {
      resetTemplate(getDb(), actor(), templateKey, DEFAULT_TEMPLATES.find((t) => t.template_key === templateKey))
      return {}
    })
  )

  // A client's email written by the assistant on this computer, from a template.
  ipcMain.handle('email-templates:ai-generate', async (_e, params: {
    templateKey: string
    clientData: Record<string, string | number | null>
    instruction?: string
  }) => {
    try {
      actor()
    } catch {
      return { success: false, error: 'Sign in first.' }
    }
    const db = getDb()
    const model = chosenModel(db)
    const key = typeof params?.templateKey === 'string' ? params.templateKey : ''
    const baseTemplate = db.prepare('SELECT * FROM email_templates WHERE template_key = ? AND client_ref IS NULL').get(key) as EmailTemplate | undefined
    const clientJson = JSON.stringify(params?.clientData ?? {}, null, 2).slice(0, 8000)
    const instruction = typeof params?.instruction === 'string' ? params.instruction.slice(0, 2000) : ''

    const prompt = `You are a professional UK accountant's communication assistant.

Generate a personalised email for a client with the following details:
${clientJson}

Base template subject: "${baseTemplate?.subject ?? ''}"
Base template body:
"""
${baseTemplate?.body ?? ''}
"""

${instruction ? `Additional instruction: ${instruction}` : ''}

Rules:
1. Replace all {placeholders} with actual client data where available
2. Keep the professional UK accounting firm tone
3. Use British English spelling and conventions (e.g. "programme" not "program")
4. If a placeholder has no data, remove it gracefully
5. Return your response as valid JSON with exactly two fields: "subject" and "body"
6. Do not include any explanation outside the JSON

Response format:
{"subject": "...", "body": "..."}`

    let responseText: string
    try {
      responseText = await generate(model, prompt, 90_000)
    } catch (err) {
      return { success: false, error: err instanceof LocalAiError ? err.message : 'The assistant couldn’t write the email. Try again.' }
    }
    const match = responseText.match(/\{[\s\S]*"subject"[\s\S]*"body"[\s\S]*\}/)
    if (!match) return { success: false, error: 'The assistant didn’t write an email this time. Try again.' }
    try {
      const parsed = JSON.parse(match[0]) as { subject?: unknown; body?: unknown }
      if (typeof parsed.subject !== 'string' || typeof parsed.body !== 'string') throw new Error('shape')
      return { success: true, subject: parsed.subject, body: parsed.body }
    } catch {
      return { success: false, error: 'The assistant didn’t write an email this time. Try again.' }
    }
  })
}
