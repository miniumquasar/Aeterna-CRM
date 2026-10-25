/**
 * ComplianceChecklist — per-client-type regulatory task list.
 * Shows what the firm must do for each client based on their category
 * and service agreements, flagging missing data and upcoming deadlines.
 */

import { useMemo } from 'react'
import {
  CheckCircle,
  AlertTriangle,
  Clock,
  XCircle,
  Info,
  FileText,
  Building,
  Users,
  Calculator,
  CreditCard,
  ShieldCheck,
  Receipt,
  TrendingUp
} from 'lucide-react'
import { GlassCard, GlassBadge } from '@aether/index'
import { cn } from '../../lib/utils'
import type { Client } from '@shared/types'

interface CheckItem {
  id: string
  label: string
  detail: string
  status: 'ok' | 'warn' | 'missing' | 'na'
  icon: React.ComponentType<{ size?: number | string; className?: string }>
  deadline?: string
}

interface CheckSection {
  id: string
  title: string
  tone: 'aether' | 'divine' | 'danger' | 'muted'
  icon: React.ComponentType<{ size?: number | string; className?: string }>
  items: CheckItem[]
}

function daysUntil(dateStr: string | null): number | null {
  if (!dateStr) return null
  const diff = new Date(dateStr).getTime() - Date.now()
  return Math.ceil(diff / (1000 * 60 * 60 * 24))
}

function deadlineStatus(dateStr: string | null): 'ok' | 'warn' | 'missing' | 'na' {
  if (!dateStr) return 'missing'
  const d = daysUntil(dateStr)
  if (d === null) return 'missing'
  if (d < 0) return 'warn'   // overdue
  if (d <= 30) return 'warn'
  return 'ok'
}

export function ComplianceChecklist({ client }: { client: Client }) {
  const cat = client.client_category

  const sections = useMemo<CheckSection[]>(() => {
    const result: CheckSection[] = []

    // ── Engagement & Onboarding ───────────────────────────────────────────────
    result.push({
      id: 'engagement',
      title: 'Engagement & Onboarding',
      tone: 'aether',
      icon: ShieldCheck,
      items: [
        {
          id: 'eng_letter',
          label: 'Engagement Letter Signed',
          detail: 'Legally required before commencing work for any client',
          status: client.engagement_letter === 1 ? 'ok' : 'missing',
          icon: FileText,
        },
        {
          id: 'auth_64_8',
          label: '64-8 Authority (Agent Authorisation)',
          detail: 'Allows the firm to correspond with HMRC on behalf of the client',
          status: client.signed_64_8 === 1 ? 'ok' : (cat === 'individual' || cat === 'sole_trader' || cat === 'company' ? 'missing' : 'na'),
          icon: FileText,
        },
        {
          id: 'aml_check',
          label: 'AML / CDD Completed',
          detail: 'Anti-Money Laundering Customer Due Diligence — required for all clients under MLR 2017',
          status: 'warn',
          icon: ShieldCheck,
        },
        {
          id: 'assigned',
          label: 'Staff Member Assigned',
          detail: 'Client must have a responsible manager or partner assigned',
          status: client.assigned_to ? 'ok' : 'warn',
          icon: Users,
        },
      ],
    })

    // ── Financial Compliance ─────────────────────────────────────────────────
    result.push({
      id: 'financial',
      title: 'Financial Compliance',
      tone: 'divine',
      icon: CreditCard,
      items: [
        {
          id: 'utr',
          label: 'UTR Recorded',
          detail: 'Unique Taxpayer Reference required for all tax filings',
          status: client.utr ? 'ok' : 'missing',
          icon: FileText,
        },
        {
          id: 'accounts',
          label: 'Accounts Filing Status',
          detail: 'Next set of accounts due to Companies House',
          status: deadlineStatus(client.accounts_due),
          icon: Calculator,
          deadline: client.accounts_due || undefined,
        },
        {
          id: 'ct_return',
          label: 'CT Return Due',
          detail: 'Corporation Tax return submission deadline',
          status: deadlineStatus(client.ct_next_due),
          icon: Receipt,
          deadline: client.ct_next_due || undefined,
        },
      ],
    })

    // ── Entity Records ───────────────────────────────────────────────────────
    if (cat === 'company' || cat === 'charity') {
      result.push({
        id: 'entity',
        title: 'Registry Compliance',
        tone: 'danger',
        icon: Building,
        items: [
          {
            id: 'reg_no',
            label: 'Registration Number',
            detail: 'Companies House or Charity Commission registration no.',
            status: client.reg_no ? 'ok' : 'missing',
            icon: Info,
          },
          {
            id: 'year_end',
            label: 'Year End Date',
            detail: 'Accounting Reference Date (ARD)',
            status: client.year_end_month ? 'ok' : 'warn',
            icon: Clock,
          },
        ],
      })
    }

    // ── Digital & MTD ────────────────────────────────────────────────────────
    result.push({
      id: 'digital',
      title: 'Digital Sovereignty',
      tone: 'aether',
      icon: TrendingUp,
      items: [
        {
          id: 'mtd_vat',
          label: 'MTD for VAT',
          detail: 'Making Tax Digital for VAT compliance status',
          status: client.mtd_vat_status === 'enrolled' ? 'ok' : (client.vat_no ? 'warn' : 'na'),
          icon: CreditCard,
        },
        {
          id: 'payroll',
          label: 'PAYE Scheme',
          detail: 'Real Time Information (RTI) compliance',
          status: client.paye_ref ? 'ok' : (client.payroll_frequency !== 'none' ? 'missing' : 'na'),
          icon: Users,
        },
      ],
    })

    return result
  }, [client, cat])

  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <GlassCard key={section.id} className="p-0 overflow-hidden border-white/5">
          <div className="px-5 py-3 border-b border-white/5 flex items-center justify-between bg-white/[0.02]">
            <div className="flex items-center gap-3">
              <div className={cn(
                "p-2 rounded-lg bg-white/5",
                section.tone === 'aether' && "text-aether",
                section.tone === 'divine' && "text-divine",
                section.tone === 'danger' && "text-danger"
              )}>
                <section.icon size={16} />
              </div>
              <h4 className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/80">
                {section.title}
              </h4>
            </div>
            <GlassBadge tone={section.tone}>
              {section.items.filter(i => i.status === 'ok').length} / {section.items.filter(i => i.status !== 'na').length}
            </GlassBadge>
          </div>

          <div className="divide-y divide-white/5">
            {section.items.map((item) => (
              <div key={item.id} className="px-6 py-4 flex items-start gap-4 hover:bg-white/[0.01] transition-colors group">
                <div className={cn(
                  "mt-1 p-1.5 rounded-md",
                  item.status === 'ok' ? 'text-aether' :
                  item.status === 'warn' ? 'text-amber-400' :
                  item.status === 'missing' ? 'text-danger' : 'text-white/55'
                )}>
                  {item.status === 'ok' ? <CheckCircle aria-hidden size={14} /> :
                   item.status === 'warn' ? <AlertTriangle aria-hidden size={14} /> :
                   item.status === 'missing' ? <XCircle aria-hidden size={14} /> : <Info aria-hidden size={14} />}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-white/90 group-hover:text-white transition-colors">
                      {item.label}
                    </p>
                    {item.deadline && (
                      <span className="text-[10px] font-mono text-white/55 tracking-tighter">
                        {item.deadline}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-white/60 mt-0.5 line-clamp-1 font-light tracking-wide italic">
                    {item.detail}
                  </p>
                </div>

                <div className="opacity-0 group-hover:opacity-100 transition-all text-white/50 mt-1">
                  <item.icon size={12} />
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      ))}
    </div>
  )
}
