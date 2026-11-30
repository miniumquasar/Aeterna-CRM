/**
 * The aml kit's drawn pieces: the status pills (an AML check's standing, its
 * risk and outcome, the screening, an issue's status and severity), the
 * review date with how far off it is, the screening words, a "when" cell, a
 * quiet dash for a missing value, and the sealed ID document number. Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): each takes what it
 * shows as props and gives callbacks out; the kit's state and actions are
 * kept apart from these, and kit.tsx re-exports both, so the AML tab, the
 * client file's AML tab, the AML check dialog and the Data issues table and
 * dialog import from it unchanged. Owned by the aml domain.
 */
import type { ReactNode } from 'react'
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
  type AmlState,
  type CddOutcome,
  type IssueSeverity,
  type IssueStatus,
  type PepOutcome,
  type RiskLevel,
  type SanctionsOutcome
} from '@shared/domain/aml'
import type { CivilDate } from '@shared/domain/dates'
import { GlassBadge, SealedValue } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime } from '@renderer/lib/format'

// ── Status pills ────────────────────────────────────────────────────────────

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

// ── Screening ───────────────────────────────────────────────────────────────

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

// ── Data issues ─────────────────────────────────────────────────────────────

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

// ── Cells ───────────────────────────────────────────────────────────────────

/** A date and time, with a line under it. */
export function WhenCell({ at, under }: { at: string; under?: ReactNode }): JSX.Element {
  return (
    <span className="block min-w-0">
      <span className="tabular block text-fg">{formatDateTime(at)}</span>
      {under && <span className="block truncate text-xs text-fg-muted">{under}</span>}
    </span>
  )
}

/** A value, or a quiet dash when there is none. */
export function orDash(value: string | null | undefined): ReactNode {
  return value ? value : <span className="text-fg-subtle">—</span>
}

// ── The sealed ID document number ───────────────────────────────────────────

export interface SealedIdNumberViewProps {
  /** What the number is, for the labels and toasts ('ID document number'). */
  label: string
  /** True when the check holds a number to show. */
  held: boolean
  /** The number while it is shown; null while hidden. */
  shown: string | null
  /** True while the number is being read. */
  busy: boolean
  onReveal: () => void
  onHide: () => void
  onCopy: () => void
}

/**
 * The sealed ID document number of a check: dots until shown with the eye
 * (which the main process records in the audit log), with a copy button,
 * drawn by the design system's sealed value (D-05).
 */
export function SealedIdNumberView({ label, held, shown, busy, onReveal, onHide, onCopy }: SealedIdNumberViewProps): JSX.Element {
  return <SealedValue label={label} held={held} revealed={shown} busy={busy} onReveal={onReveal} onHide={onHide} onCopy={onCopy} />
}
