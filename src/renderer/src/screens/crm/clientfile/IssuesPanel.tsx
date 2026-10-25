import { useCallback, useEffect, useState } from 'react'
import type { DataIssue, IssueStatus } from '@shared/types'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { dayText } from '@renderer/lib/dates'
import { call, Notice, Section, smallButton } from '../references/ui'

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Open',
  in_progress: 'Being looked at',
  resolved: 'Resolved',
  accepted_risk: 'Risk accepted'
}
const SEVERITY_TONE = { high: 'border-rose-400/40 text-rose-200', medium: 'border-amber-300/30 text-amber-100/90', low: 'border-white/15 text-white/60' } as const

/**
 * Problems found in the client's data — two VAT numbers, a reference that
 * fails its check, a row that didn't join — to work through: being looked at,
 * resolved, or (partners and managers) the risk accepted.
 */
export function IssuesPanel({ clientRef, onChanged, refresh }: { clientRef: string; onChanged?: () => void; refresh?: unknown }): JSX.Element | null {
  const canAccept = useAuthStore((s) => s.user?.role === 'partner' || s.user?.role === 'manager')
  const [issues, setIssues] = useState<DataIssue[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showClosed, setShowClosed] = useState(false)

  const load = useCallback(async () => {
    const list = await call(window.api.registers.listIssues({ clientRef }), setError)
    if (list) setIssues(list)
  }, [clientRef])
  // Read again whenever the file is (`refresh` changes): saving elsewhere on it can raise or close a flag.
  useEffect(() => {
    void load()
  }, [load, refresh])

  const move = async (issue: DataIssue, status: IssueStatus): Promise<void> => {
    setError(null)
    const r = await window.api.registers.updateIssueStatus(issue.id, status)
    if (!r.ok) return setError(r.error)
    setIssues((list) => (list ?? []).map((i) => (i.id === issue.id ? r.data : i)))
    onChanged?.()
  }

  if (issues === null && !error) return null
  const open = (issues ?? []).filter((i) => i.status === 'open' || i.status === 'in_progress')
  const closed = (issues ?? []).filter((i) => i.status === 'resolved' || i.status === 'accepted_risk')
  if (!error && open.length === 0 && closed.length === 0) return null

  return (
    <Section
      title="Issues found in the data"
      description="Found when the data was imported, or flagged when a reference that fails its check was saved. Work through them here: a flagged reference closes by itself once it is corrected."
    >
      {error && <Notice tone="error">{error}</Notice>}
      {open.length === 0 ? (
        <p className="text-sm text-white/50">None open.</p>
      ) : (
        <ul className="space-y-2" data-testid="client-issues">
          {open.map((i) => (
            <li key={i.id} className="rounded-xl border border-white/10 px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="min-w-0 text-white/85">
                  <span className={`mr-2 rounded-full border px-2 py-0.5 text-[11px] capitalize ${SEVERITY_TONE[i.severity]}`}>{i.severity}</span>
                  {i.description}
                </p>
                <span className="text-xs text-white/60">{ISSUE_STATUS_LABELS[i.status]}</span>
              </div>
              {i.suggested_action && <p className="mt-1 text-xs text-white/55">What to do: {i.suggested_action}</p>}
              <div className="mt-2 flex flex-wrap gap-1">
                {i.status === 'open' && (
                  <button type="button" className={smallButton} onClick={() => void move(i, 'in_progress')}>
                    I’m looking at it
                  </button>
                )}
                <button type="button" className={smallButton} onClick={() => void move(i, 'resolved')} data-testid="issue-resolve">
                  Resolved
                </button>
                {canAccept && (
                  <button type="button" className={smallButton} onClick={() => void move(i, 'accepted_risk')}>
                    Accept the risk
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <div className="mt-3">
          <button type="button" className="text-xs text-aether/90 underline-offset-2 hover:underline" aria-expanded={showClosed} onClick={() => setShowClosed((v) => !v)}>
            {showClosed ? 'Hide' : 'Show'} resolved ({closed.length})
          </button>
          {showClosed && (
            <ul className="mt-2 divide-y divide-white/5 rounded-xl border border-white/10">
              {closed.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 text-white/60">
                    {i.description}
                    <span className="ml-2 text-xs text-white/60">
                      {ISSUE_STATUS_LABELS[i.status]}
                      {i.resolved_by ? ` by ${i.resolved_by}` : ''}
                      {i.resolved_at ? `, ${dayText(i.resolved_at)}` : ''}
                    </span>
                  </span>
                  <button type="button" className={smallButton} onClick={() => void move(i, 'open')}>
                    Open again
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Section>
  )
}
