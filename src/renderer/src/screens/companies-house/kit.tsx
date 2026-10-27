/**
 * The Companies House screens' shared pieces: the status pill, the words
 * for a red flag, the list of changes noticed, and the queries to refresh
 * after a Companies House write.
 */
import type { ReactNode } from 'react'
import { AlertTriangle, Landmark } from 'lucide-react'
import type { ChChange } from '@shared/contracts/integrations'
import type { Channel } from '@shared/ipc/contract'
import { companyStatusLabel, companyStatusNeedsLook } from '@shared/domain/client-status'
import { GlassBadge, type BadgeTone } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'

export const COMPANIES_HOUSE_QUERIES: readonly Channel[] = ['companiesHouse.settings', 'companiesHouse.status', 'companiesHouse.forClient', 'companiesHouse.changes', 'companiesHouse.preview', 'clients.get', 'clients.list', 'deadlines.forClient', 'deadlines.list', 'deadlines.summary']

/** The company status as a pill: active is calm, anything else needs a look. */
export function CompanyStatusBadge({ status, detail, size = 'sm' }: { status: string | null; detail?: string | null; size?: 'sm' | 'md' }): JSX.Element {
  const strikeOff = detail === 'active-proposal-to-strike-off'
  const label = strikeOff ? 'Proposal to strike off' : (companyStatusLabel(status) ?? 'Status unknown')
  const tone: BadgeTone = strikeOff ? 'danger' : !status ? 'neutral' : status === 'dissolved' ? 'neutral' : companyStatusNeedsLook(status) ? 'danger' : 'success'
  return (
    <GlassBadge tone={tone} size={size} dot>
      {label}
    </GlassBadge>
  )
}

/** The red flags as pills, or nothing. */
export function RedFlags({ flags, size = 'sm' }: { flags: readonly string[]; size?: 'sm' | 'md' }): JSX.Element | null {
  if (!flags.length) return null
  return (
    <span className="flex flex-wrap gap-1.5">
      {flags.map((f) => (
        <GlassBadge key={f} tone="danger" size={size} icon={AlertTriangle}>
          {f}
        </GlassBadge>
      ))}
    </span>
  )
}

/** A date, overdue in red when Companies House says it is. */
export function DueCell({ date, overdue }: { date: string | null; overdue: boolean | null }): ReactNode {
  if (!date) return <span className="text-fg-subtle">—</span>
  return (
    <span className={overdue ? 'font-medium text-danger' : 'text-fg'}>
      {formatDate(date)}
      {overdue ? ' · overdue' : ''}
    </span>
  )
}

/** The changes the daily check or the stream noticed, newest first. */
export function ChangesList({ changes, showClient = false, limit }: { changes: readonly ChChange[]; showClient?: boolean; limit?: number }): JSX.Element {
  const shown = limit ? changes.slice(0, limit) : changes
  if (!shown.length) return <p className="text-[13px] text-fg-muted">Nothing noticed yet.</p>
  return (
    <ul className="-my-1 divide-y divide-line/10" aria-label="Changes noticed at Companies House">
      {shown.map((c) => (
        <li key={c.id} className="flex items-start gap-3 py-2 text-sm">
          <span className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${c.redFlag ? 'bg-danger-soft text-danger' : 'bg-fg/[0.06] text-fg-muted'}`} aria-hidden>
            {c.redFlag ? <AlertTriangle size={13} /> : <Landmark size={13} />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-fg">
              {showClient && c.client ? <span className="font-medium">{c.client.name}: </span> : null}
              {c.summary}
            </span>
            <span className="block text-xs text-fg-muted">
              {formatDate(c.foundAt.slice(0, 10))} · {c.categoryLabel} · {c.source === 'stream' ? 'from the stream' : 'from the daily check'}
              {c.redFlag ? ' · red flag' : ''}
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}
