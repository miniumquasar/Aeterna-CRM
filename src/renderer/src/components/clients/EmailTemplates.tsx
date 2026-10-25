/**
 * EmailTemplates — one-click personalised email generation for common
 * accounting firm communications. Templates are pre-filled with client
 * data and can be copied, or sent the practice's way (the mail app by
 * default; see Settings → Email), which records them in the client's messages.
 */

import { useState } from 'react'
import { motion } from 'framer-motion'
import {
  Mail, Copy, CheckCheck, ChevronRight, FileText,
  Receipt, Clock, Users, AlertTriangle, Star,
  ArrowLeft
} from 'lucide-react'
import { GlassCard, GlassButton } from '@aether/index'
import { cn } from '../../lib/utils'
import type { Client } from '@shared/types'
import { formatPence } from '@shared/money'
import { sentence, useEmailSender } from '../email/useEmailSender'
import { fill, placeholderValues } from '../../lib/placeholders'
import { useAuthStore } from '../../stores/crm/auth'

interface Template {
  id: string
  label: string
  icon: React.ComponentType<{ size?: number | string; className?: string }>
  tone: 'aether' | 'divine' | 'danger' | 'muted'
  subject: (c: Client) => string
  body: (c: Client) => string
  tags: string[]
}

function fmt(dateStr: string | null | undefined): string {
  if (!dateStr) return '[date]'
  try {
    return new Date(dateStr).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  } catch {
    return dateStr
  }
}

const TEMPLATES: Template[] = [
  {
    id: 'doc_request',
    label: 'Document Request',
    icon: FileText,
    tone: 'aether',
    tags: ['all', 'company', 'individual', 'sole_trader'],
    subject: (c) => `Document Request — ${c.client_name} — ${new Date().getFullYear()}/${(new Date().getFullYear() + 1).toString().slice(2)}`,
    body: (c) => `Dear ${c.contact_name || c.client_name},

I hope this message finds you well. We are now commencing the preparation of your ${c.client_category === 'company' ? 'year-end accounts and corporation tax return' : 'self-assessment tax return'} for the ${c.client_category === 'company' ? `period ending ${c.year_end_month || '[year end]'}` : `tax year ending 5 April ${new Date().getFullYear()}`}.

To progress this work, please provide the following at your earliest convenience:

${c.client_category === 'company' ? `• Latest bank statements for all business accounts
• Sales invoices and purchase invoices for the period
• Credit card statements
• Fixed asset additions/disposals during the year
• Directors' loan account movements
• Details of any dividends paid` : `• P60 certificate(s) from all employments
• P45 if you left an employment during the year
• Details of any rental income and associated expenses
• Bank interest certificates
• Dividend vouchers from all shareholdings
• Details of any capital gains or losses`}

Please send documents via our secure portal or contact us if you have any questions.

Kind regards,
[Your Name]
[Firm Name]
Tel: [Phone]`,
  },

  {
    id: 'sa_reminder',
    label: 'Self Assessment Reminder',
    icon: Clock,
    tone: 'divine',
    tags: ['individual', 'sole_trader'],
    subject: (c) => `Self Assessment — Action Required — ${c.client_name}`,
    body: (c) => `Dear ${c.contact_name || c.client_name},

This is a friendly reminder that your self-assessment tax return for the year ending 5 April ${new Date().getFullYear()} is due for submission.

Key deadlines:
• 31 October: Paper return deadline
• 31 January ${new Date().getFullYear() + 1}: Online return and tax payment deadline
• 31 July ${new Date().getFullYear() + 1}: Second payment on account (if applicable)

${c.next_sa_due ? `Your specific deadline: ${fmt(c.next_sa_due)}` : ''}

To avoid interest and penalties (currently £100 for returns filed more than 3 months late, rising to £10 per day thereafter), please provide us with all necessary information as soon as possible.

Please contact us if you are unsure what documents are required.

Kind regards,
[Your Name]
[Firm Name]`,
  },

  {
    id: 'ct_reminder',
    label: 'Corporation Tax Reminder',
    icon: Receipt,
    tone: 'aether',
    tags: ['company'],
    subject: (c) => `Corporation Tax Return — ${c.client_name} — Deadline Approaching`,
    body: (c) => `Dear ${c.contact_name || c.director || c.client_name},

We are writing to remind you that the corporation tax return (CT600) for ${c.business_name || c.client_name}${c.reg_no ? ` (Company No. ${c.reg_no})` : ''} is due for filing.

Important dates:
• CT600 filing deadline: ${fmt(c.ct_next_due)} (12 months after the accounting period end)
• Statutory accounts at Companies House: ${fmt(c.accounts_due)}
• Confirmation Statement due: ${fmt(c.conf_stmt_due)}

To prepare your accounts and tax return, we will require:
• Bank statements for the full accounting period
• Management accounts or bookkeeping records
• Details of any new fixed asset purchases
• Any HMRC correspondence received during the year

Please do not hesitate to contact us if you have any questions or require clarification.

Yours sincerely,
[Your Name]
[Firm Name]`,
  },

  {
    id: 'vat_reminder',
    label: 'VAT Return Reminder',
    icon: Receipt,
    tone: 'divine',
    tags: ['company', 'sole_trader', 'individual'],
    subject: (c) => `VAT Return Due — ${c.client_name}${c.vat_no ? ` (VAT No. ${c.vat_no})` : ''}`,
    body: (c) => `Dear ${c.contact_name || c.client_name},

Your next VAT return is due for submission to HMRC${c.vat_due ? ` by ${fmt(c.vat_due)}` : ' shortly'}.

${c.vat_scheme ? `VAT Scheme: ${c.vat_scheme.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}` : ''}${c.vat_no ? `\nVAT Registration No: ${c.vat_no}` : ''}

Please provide us with:
• All sales invoices for the VAT period
• All purchase invoices and receipts
• Bank statements for the period
• Any import/export documentation (if applicable)

${c.mtd_vat_status === 'enrolled' ? 'As you are enrolled in Making Tax Digital (MTD) for VAT, please ensure your digital records are up to date in your accounting software.' : 'Please note: HMRC requires all VAT-registered businesses to use MTD-compatible software.'}

Late submission can result in penalties under the new VAT penalty regime. Please send us the information as soon as possible.

Kind regards,
[Your Name]
[Firm Name]`,
  },

  {
    id: 'fee_proposal',
    label: 'Fee Proposal',
    icon: Star,
    tone: 'aether',
    tags: ['all'],
    subject: (c) => `Fee Proposal — ${c.client_name} — ${new Date().getFullYear()}`,
    body: (c) => `Dear ${c.contact_name || c.client_name},

Following our recent review, I am pleased to set out our proposed fee structure for the forthcoming year for ${c.business_name || c.client_name}.

Proposed Fees for ${new Date().getFullYear()}/${(new Date().getFullYear() + 1).toString().slice(2)}:

${c.client_category === 'company' ? `• Statutory Accounts Preparation: £[amount]
• Corporation Tax Return (CT600): £[amount]
• Annual Confirmation Statement: £[amount]
${c.vat_no ? '• VAT Returns (quarterly): £[amount] per return' : ''}
${c.payroll_frequency !== 'none' && c.payroll_frequency ? `• Payroll Management (${c.payroll_frequency}): £[amount] per month` : ''}` : `• Self Assessment Tax Return: £[amount]
${c.vat_no ? '• VAT Returns (quarterly): £[amount] per return' : ''}
${c.payroll_frequency !== 'none' && c.payroll_frequency ? `• Payroll Management: £[amount] per month` : ''}`}

${c.annual_fee_pence ? `Current annual fee: ${formatPence(c.annual_fee_pence)}\nProposed annual fee: £[new amount]` : ''}

Fees are exclusive of VAT where applicable. Payment is due within 30 days of invoice.

We aim to provide exceptional service and are available throughout the year for general queries. Please do not hesitate to contact me to discuss this proposal.

Yours sincerely,
[Your Name]
[Firm Name]`,
  },

  {
    id: 'payroll_confirmation',
    label: 'Payroll Completion',
    icon: Users,
    tone: 'danger',
    tags: ['company', 'sole_trader'],
    subject: (c) => `Payroll Processed — ${c.client_name} — [Month Year]`,
    body: (c) => `Dear ${c.contact_name || c.client_name},

Please find below a summary of the payroll for ${c.business_name || c.client_name} for [Month Year].

Payroll Summary:
• Number of employees: ${c.no_employees || '[number]'}
• Total gross pay: £[amount]
• Total employee NIC: £[amount]
• Total employer NIC: £[amount]
• Total PAYE tax: £[amount]
• Employee pension contributions: £[amount]
• Employer pension contributions: £[amount]
• Net pay: £[amount]

HMRC Payment Due:
The total PAYE/NIC liability of £[amount] is due to HMRC by the 19th of next month (or 22nd if paying electronically).

Payment reference: ${c.paye_ref || '[PAYE reference]'}

Please find attached the payslips for distribution to employees.

${c.pension_provider ? `Pension contributions of £[amount] have been submitted to ${c.pension_provider}.` : ''}

Kind regards,
[Your Name]
[Firm Name]`,
  },

  {
    id: 'welcome',
    label: 'Welcome / Engagement Letter',
    icon: Mail,
    tone: 'divine',
    tags: ['all'],
    subject: (c) => `Welcome to [Firm Name] — ${c.client_name}`,
    body: (c) => `Dear ${c.contact_name || c.client_name},

Thank you for choosing [Firm Name] as your accountants and tax advisers. We are delighted to welcome you as a client.

This letter confirms the terms of our engagement and the services we will be providing:

Scope of Services:
${c.client_category === 'company' ? `• Preparation of statutory accounts for ${c.business_name || c.client_name}
• Corporation Tax Return (CT600) preparation and filing
• Annual Confirmation Statement at Companies House
${c.vat_no ? '• VAT Return preparation and submission\n' : ''}${c.payroll_frequency !== 'none' && c.payroll_frequency ? `• ${c.payroll_frequency.charAt(0).toUpperCase() + c.payroll_frequency.slice(1)} payroll management\n` : ''}• General tax and accounting advice` : `• Self Assessment Tax Return (SA100) preparation and filing
${c.vat_no ? '• VAT Return preparation and submission\n' : ''}• General tax and accounting advice`}

Your Responsibilities:
• Provide all necessary records and information promptly when requested
• Keep us informed of any significant changes in your financial or business circumstances
• Review and approve work before submission to HMRC or Companies House
• Ensure all tax liabilities are paid by the relevant deadlines

Next Steps:
1. Please sign and return the enclosed engagement letter
2. Complete the client information form
3. Provide a letter of authority (64-8) for HMRC correspondence
4. Arrange transfer of records from your previous accountant (if applicable)

We look forward to working with you. Please do not hesitate to contact us if you have any questions.

Yours sincerely,
[Your Name]
Partner / Director
[Firm Name]`,
  },

  {
    id: 'overdue_reminder',
    label: 'Overdue Filing Alert',
    icon: AlertTriangle,
    tone: 'danger',
    tags: ['all'],
    subject: (c) => `URGENT: Overdue Filing — ${c.client_name} — Immediate Action Required`,
    body: (c) => `Dear ${c.contact_name || c.client_name},

We are writing urgently regarding outstanding compliance obligations for ${c.business_name || c.client_name}.

The following filings are now overdue or are at risk of becoming overdue:
${c.accounts_due && new Date(c.accounts_due) < new Date() ? `• Statutory Accounts at Companies House: OVERDUE (was due ${fmt(c.accounts_due)})` : ''}
${c.ct_next_due && new Date(c.ct_next_due) < new Date() ? `• Corporation Tax Return (CT600): OVERDUE (was due ${fmt(c.ct_next_due)})` : ''}
${c.vat_due && new Date(c.vat_due) < new Date() ? `• VAT Return: OVERDUE (was due ${fmt(c.vat_due)})` : ''}
${c.conf_stmt_due && new Date(c.conf_stmt_due) < new Date() ? `• Confirmation Statement: OVERDUE (was due ${fmt(c.conf_stmt_due)})` : ''}

Penalties:
Late filing of accounts at Companies House: £150–£1,500 depending on how late. For two consecutive late years, the penalty is doubled.
Late CT600: £100 immediately, rising to £1,000+ with further delays.
Late VAT: Subject to the new VAT penalty points system, potentially leading to a financial penalty.

Immediate Action Required:
Please contact us as a matter of urgency so we can minimise any penalties and bring your compliance up to date.

Please call us on [Phone] or reply to this email immediately.

Yours sincerely,
[Your Name]
[Firm Name]`,
  },
]

interface EmailTemplatesProps {
  client: Client
}

export function EmailTemplates({ client }: EmailTemplatesProps) {
  const [selected, setSelected] = useState<Template | null>(null)
  const [copied, setCopied] = useState(false)

  const relevantTemplates = TEMPLATES.filter(t =>
    t.tags.includes('all') || t.tags.includes(client.client_category)
  )

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const email = useEmailSender((r) => {
    if (r) setNote({ ok: r.success, text: sentence(r) })
  })

  const me = useAuthStore((s) => s.user)
  const handleOpenMailClient = async (subject: string, body: string) => {
    setNote(null)
    const values = await placeholderValues(client, me?.name)
    void email.compose({ clientRef: client.ref, to: client.email ?? '', subject: fill(subject, values), body: fill(body, values), templateKey: selected?.id ?? null })
  }

  return (
    <div className="flex flex-col gap-4 h-full">
      {!selected ? (
        <>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/55 ml-1">
            Email templates
          </p>
          <div className="space-y-2">
            {relevantTemplates.map((t, i) => {
              const Icon = t.icon
              return (
                <motion.button
                  key={t.id}
                  onClick={() => setSelected(t)}
                  initial={{ opacity: 0, x: -5 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.05 }}
                  className="w-full flex items-center gap-4 px-4 py-3 rounded-2xl text-left transition-all duration-300 group relative overflow-hidden bg-white/[0.02] border border-white/5 hover:bg-white/[0.04] hover:border-white/10"
                >
                  <div className={cn(
                    "w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 transition-all",
                    t.tone === 'aether' && "bg-aether/10 text-aether border border-aether/20",
                    t.tone === 'divine' && "bg-divine/10 text-divine border border-divine/20",
                    t.tone === 'danger' && "bg-danger/10 text-danger border border-danger/20"
                  )}>
                    <Icon size={16} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-white/90 group-hover:text-white transition-colors">{t.label}</p>
                    <p className="text-[10px] text-white/55 mt-0.5 truncate uppercase tracking-widest font-light">
                      {client.email || 'No Signature Detected'}
                    </p>
                  </div>
                  <ChevronRight aria-hidden size={14} className="text-white/40 group-hover:text-white/75 transition-all transform group-hover:translate-x-1" />
                </motion.button>
              )
            })}
          </div>
        </>
      ) : (
        <motion.div
          initial={{ opacity: 0, x: 10 }}
          animate={{ opacity: 1, x: 0 }}
          className="flex flex-col gap-4 h-full"
        >
          {/* Back + header */}
          <div className="flex items-center gap-3">
             <GlassButton variant="ghost" size="sm" onClick={() => setSelected(null)} className="h-8 px-2">
                <ArrowLeft aria-hidden size={14} className="mr-1" /> Back
             </GlassButton>
             <div className="h-4 w-px bg-white/5" />
             <span className="text-[10px] font-bold text-white/55 uppercase tracking-[0.2em]">
                Drafting: {selected.label}
             </span>
          </div>

          {/* Subject Field */}
          <GlassCard className="p-3 border-white/5">
            <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-white/55 mb-1.5 ml-1">Subject</p>
            <p className="text-xs font-medium text-white/80 px-2">{selected.subject(client)}</p>
          </GlassCard>

          {/* Body Terminal */}
          <div className="flex-1 relative min-h-0">
            <div className="h-full rounded-2xl px-4 py-4 overflow-y-auto bg-void border border-white/5 custom-scrollbar">
              <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-white/55 mb-3 ml-1">Message</p>
              <pre className="text-xs leading-relaxed whitespace-pre-wrap font-sans text-white/60">
                {selected.body(client)}
              </pre>
            </div>
          </div>

          {/* Actions */}
          <div className="flex gap-3 flex-shrink-0 pt-2">
            <GlassButton
              variant="secondary"
              onClick={() => handleCopy(`Subject: ${selected.subject(client)}\n\n${selected.body(client)}`)}
              className={cn("flex-1", copied && "text-aether border-aether/40")}
            >
              {copied ? <CheckCheck aria-hidden size={14} className="mr-2" /> : <Copy aria-hidden size={14} className="mr-2" />}
              {copied ? 'Copied' : 'Copy'}
            </GlassButton>

            {client.email && (
              <GlassButton
                variant="primary"
                onClick={() => void handleOpenMailClient(selected.subject(client), selected.body(client))}
                className="flex-1"
              >
                <Mail aria-hidden size={14} className="mr-2" /> {email.actionLabel}
              </GlassButton>
            )}
          </div>
          {note && (
            <p role={note.ok ? 'status' : 'alert'} className={cn('flex-shrink-0 text-xs', note.ok ? 'text-emerald-300' : 'text-rose-300')}>
              {note.text}
            </p>
          )}
          {email.dialog}
        </motion.div>
      )}
    </div>
  )
}
