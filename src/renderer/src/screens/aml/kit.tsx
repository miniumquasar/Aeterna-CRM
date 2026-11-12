/**
 * Small pieces the AML tab, the client file's AML tab, the Data issues
 * screen, the client file's Issues tab and the audit log share: the status
 * pills, the review date with how far off it is, the screening words, the
 * queries a change makes stale, and a "when" cell. Owned by the aml domain.
 */
import { useState, type ReactNode } from 'react'
import { Copy, Eye, EyeOff } from 'lucide-react'
import {
  AML_STATE_LABELS,
  AML_STATE_TONES,
  CDD_OUTCOME_LABELS,
  CDD_OUTCOME_TONES,
  ISSUE_SEVERITY_LABELS,
  ISSUE_SEVERITY_TONES,
  ISSUE_STATUS_LABELS,
  ISSUE_STATUS_TONES,
  PEP_OUTCOME_LABELS,
  RISK_LEVEL_LABELS,
  RISK_LEVEL_TONES,
  SANCTIONS_OUTCOME_LABELS,
  reviewDueWords,
  type AmlRevealResult,
  type AmlState,
  type CddOutcome,
  type IssueSeverity,
  type IssueStatus,
  type PepOutcome,
  type RiskLevel,
  type SanctionsOutcome
} from '@shared/contracts/aml'
import { REAUTH_ACTIONS } from '@shared/contracts/auth'
import type { CivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { GlassBadge, GlassButton, Reference, Tooltip, toast } from '@renderer/components/ui'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { useApiMutation } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime } from '@renderer/lib/format'
import { copyText } from '@renderer/screens/clients/kit/ui'

/** Every query a change to an AML check can affect. */
export const AML_QUERIES: readonly Channel[] = ['aml.list', 'aml.summary', 'aml.forClient', 'aml.get', 'onboarding.gaps', 'onboarding.forClient', 'clients.deleteCheck']

/** Every query a change to an issue can affect. */
export const ISSUE_QUERIES: readonly Channel[] = ['issues.list', 'issues.summary', 'issues.get']

export function AmlStateBadge({ state, size = 'sm' }: { state: AmlState; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={AML_STATE_TONES[state]} dot size={size}>
      {AML_STATE_LABELS[state]}
    </GlassBadge>
  )
}

export function RiskBadge({ risk, size = 'sm' }: { risk: RiskLevel | null; size?: 'sm' | 'md' }): JSX.Element {
  if (!risk) return <span className="text-fg-subtle">—</span>
  return (
    <GlassBadge tone={RISK_LEVEL_TONES[risk]} dot size={size}>
      {RISK_LEVEL_LABELS[risk]} risk
    </GlassBadge>
  )
}

export function OutcomeBadge({ outcome, size = 'sm' }: { outcome: CddOutcome; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={CDD_OUTCOME_TONES[outcome]} dot size={size}>
      {CDD_OUTCOME_LABELS[outcome]}
    </GlassBadge>
  )
}

/** The review date, with how far off it is underneath. */
export function ReviewCell({ reviewDueOn, today, muted = false }: { reviewDueOn: CivilDate | null; today: CivilDate; muted?: boolean }): JSX.Element {
  if (!reviewDueOn) return <span className="text-fg-subtle">—</span>
  const words = reviewDueWords(reviewDueOn, today)
  const overdue = words.startsWith('Overdue')
  return (
    <span className="block min-w-0">
      <span className="tabular block font-medium text-fg">{formatDate(reviewDueOn)}</span>
      <span className={cx('tabular block text-xs', overdue && !muted ? 'font-medium text-danger' : 'text-fg-muted')}>{muted ? 'Kept on file' : words}</span>
    </span>
  )
}

/** PEP and sanctions screening in one line: 'Clear', 'PEP · sanctions clear', 'Not screened'. */
export function screeningWords(pep: PepOutcome, sanctions: SanctionsOutcome): { text: string; tone: 'neutral' | 'success' | 'warning' | 'danger' } {
  if (pep === 'not_checked' && sanctions === 'not_checked') return { text: 'Not screened', tone: 'neutral' }
  if (pep === 'clear' && sanctions === 'clear') return { text: 'Clear', tone: 'success' }
  const parts: string[] = []
  if (pep === 'pep') parts.push('PEP')
  else if (pep === 'associate') parts.push('PEP associate')
  else if (pep === 'not_checked') parts.push('PEP not screened')
  if (sanctions === 'match') parts.push('sanctions match')
  else if (sanctions === 'potential_match') parts.push('possible sanctions match')
  else if (sanctions === 'not_checked') parts.push('sanctions not screened')
  const tone = sanctions === 'match' || sanctions === 'potential_match' || pep === 'pep' ? 'danger' : 'warning'
  return { text: parts.join(' · ') || `${PEP_OUTCOME_LABELS[pep]} · ${SANCTIONS_OUTCOME_LABELS[sanctions]}`, tone }
}

export function ScreeningBadge({ pep, sanctions, size = 'sm' }: { pep: PepOutcome; sanctions: SanctionsOutcome; size?: 'sm' | 'md' }): JSX.Element {
  const s = screeningWords(pep, sanctions)
  return (
    <GlassBadge tone={s.tone} dot size={size}>
      {s.text}
    </GlassBadge>
  )
}

export function IssueStatusBadge({ status, size = 'sm' }: { status: IssueStatus; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={ISSUE_STATUS_TONES[status]} dot size={size}>
      {ISSUE_STATUS_LABELS[status]}
    </GlassBadge>
  )
}

export function SeverityBadge({ severity, size = 'sm' }: { severity: IssueSeverity; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={ISSUE_SEVERITY_TONES[severity]} size={size}>
      {ISSUE_SEVERITY_LABELS[severity]}
    </GlassBadge>
  )
}

/** A date and time, with a line under it. */
export function WhenCell({ at, under }: { at: string; under?: ReactNode }): JSX.Element {
  return (
    <span className="block min-w-0">
      <span className="tabular block text-fg">{formatDateTime(at)}</span>
      {under && <span className="block truncate text-xs text-fg-muted">{under}</span>}
    </span>
  )
}

/** A label above a value, for a facts list. */
export function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }): JSX.Element {
  return (
    <div className={cx('min-w-0', className)}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm leading-6 text-fg">{children}</dd>
    </div>
  )
}

/** A value, or a quiet dash when there is none. */
export function orDash(value: string | null | undefined): ReactNode {
  return value ? value : <span className="text-fg-subtle">—</span>
}

const MASKED = '•••• •••• ••'

/**
 * The sealed ID document number of a check: dots until shown with the eye
 * (which the main process records in the audit log), with a copy button.
 * It is shown only to a manager or a partner who entered their password
 * lately: a refusal for want of it asks for the password and tries once more.
 */
export function SealedIdNumber({ checkId, set, label = 'ID document number' }: { checkId: number; set: boolean; label?: string }): JSX.Element {
  const [shown, setShown] = useState<string | null>(null)
  const look = useApiMutation('aml.reveal')
  const open = async (): Promise<string | null> => {
    if (shown) return shown
    let r: AmlRevealResult
    try {
      // The number asks for the password again when it wasn't given lately (OD-7); the question is answered here, not as an error.
      r = await withReauth(() => look.mutateAsync({ id: checkId }), { action: REAUTH_ACTIONS.idNumber })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(`The ${label.toLowerCase()} couldn’t be shown`, { description: err instanceof Error ? err.message : String(err) })
      return null
    }
    if (!r.value) return null
    setShown(r.value)
    return r.value
  }
  if (!set) return <span className="text-fg-subtle">Not held</span>
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <Reference className="truncate">{shown ?? MASKED}</Reference>
      <Tooltip content={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()} (recorded in the audit log)`} describe={false}>
        <GlassButton
          variant="ghost"
          size="sm"
          iconOnly
          icon={shown ? EyeOff : Eye}
          loading={look.isPending}
          aria-label={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`}
          data-print="hide"
          onClick={(e) => {
            e.stopPropagation()
            if (shown) setShown(null)
            else void open()
          }}
        />
      </Tooltip>
      <Tooltip content={`Copy the ${label.toLowerCase()}`} describe={false}>
        <GlassButton
          variant="ghost"
          size="sm"
          iconOnly
          icon={Copy}
          aria-label={`Copy the ${label.toLowerCase()}`}
          data-print="hide"
          onClick={(e) => {
            e.stopPropagation()
            void open().then((v) => {
              if (v) void copyText(v, label)
            })
          }}
        />
      </Tooltip>
    </span>
  )
}
