/**
 * The assistant kit's words and drawn pieces: each state in one sentence,
 * sizes and a download in words, the download as a bar that fills with
 * Cancel beside it, and the set-up panel that says what is missing and how
 * to put it right, with the download for partners and managers. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1, OD-2 strict): each takes
 * what it shows as props and gives callbacks out; the kit's state and
 * actions are kept apart from these, and kit.tsx re-exports both, so the
 * Assistant screen, its briefing and Settings → Assistant import from it
 * unchanged. Owned by the integrations domain.
 */
import { Download, RefreshCw, Settings2, Sparkles, X } from 'lucide-react'
import type { AiPullProgress, AiStatus } from '@shared/contracts/integrations'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassCard } from '@renderer/components/ui'

// ── Words ───────────────────────────────────────────────────────────────────

/** The state in one sentence. */
export function aiStateText(s: Pick<AiStatus, 'state' | 'model'>): string {
  switch (s.state) {
    case 'ready':
      return `Ready. The model “${s.model}” runs on this computer, and nothing you ask leaves it.`
    case 'no_model':
      return `Ollama is running, but the model “${s.model}” isn’t on this computer yet.`
    case 'not_running':
      return 'Ollama is installed on this computer, but it isn’t running.'
    case 'not_installed':
      return 'The assistant runs on Ollama, which isn’t installed on this computer yet.'
    case 'not_verified':
      return 'A program is answering on the assistant’s address, but it couldn’t be confirmed as Ollama, so nothing is sent to it.'
  }
}

/** 4_900_000_000 → "4.9 GB", 52_000_000 → "52 MB". */
export function bytesText(n: number | null): string {
  if (n === null || !Number.isFinite(n) || n < 0) return ''
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`
  return `${Math.max(1, Math.round(n / 1e3))} KB`
}

/** How a download is going, in words: "Downloading: 1.2 GB of 4.9 GB (24%)". */
export function pullText(p: AiPullProgress): string {
  if (p.done) return p.error ? p.error : p.status === 'Cancelled' ? 'Download cancelled.' : `“${p.model}” is downloaded.`
  if (p.total && p.completed !== null) {
    const pct = Math.min(100, Math.floor((p.completed / p.total) * 100))
    return `Downloading “${p.model}”: ${bytesText(p.completed)} of ${bytesText(p.total)} (${pct}%)`
  }
  return `Downloading “${p.model}”: ${p.status.toLowerCase()}…`
}

/** The fraction downloaded (0 to 1), or null before the size is known. */
export const pullFraction = (p: AiPullProgress): number | null => (p.total && p.completed !== null ? Math.min(1, p.completed / p.total) : null)

// ── The download ────────────────────────────────────────────────────────────

/** What PullProgressView takes besides the status: Cancel the download. */
export interface PullCancel {
  /** True while the download is being cancelled. */
  cancelling: boolean
  onCancel: () => void
}

export interface PullProgressViewProps extends PullCancel {
  status: AiStatus
}

/** The download, as a bar that fills and a sentence; Cancel beside it. */
export function PullProgressView({ status, cancelling, onCancel }: PullProgressViewProps): JSX.Element | null {
  const p = status.pulling
  if (!p) return null
  const fraction = pullFraction(p)
  return (
    <div className="flex flex-col gap-2" data-testid="ai-pull-progress">
      <p className="text-sm text-fg" role="status">
        {pullText(p)}
      </p>
      <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-accent-soft" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction === null ? undefined : Math.floor(fraction * 100)}>
        <div className={`h-full rounded-full bg-accent-text ${fraction === null ? 'w-1/4 animate-pulse' : ''}`} style={fraction === null ? undefined : { width: `${Math.max(2, fraction * 100)}%` }} />
      </div>
      {status.canDownload && (
        <div>
          <GlassButton size="sm" variant="ghost" icon={X} onClick={() => onCancel()} loading={cancelling}>
            Cancel the download
          </GlassButton>
        </div>
      )}
    </div>
  )
}

// ── The set-up panel ────────────────────────────────────────────────────────

/** What AssistantSetupView takes besides the status and the check: the download, its Cancel, and the way to Settings. */
export interface AssistantSetupActions extends PullCancel {
  /** True while the model's download is being started. */
  downloading: boolean
  onDownload: () => void
  /** Choose another model in Settings: goes to Settings → Assistant. */
  onChooseModel: () => void
}

export interface AssistantSetupViewProps extends AssistantSetupActions {
  status: AiStatus
  /** True while the status is being checked again. */
  checking: boolean
  /** The last download to finish (or fail, or be cancelled) while the screen was open. */
  finished: AiPullProgress | null
  onCheck: () => void
  /** In Settings → Assistant: no eyebrow. */
  compact?: boolean
}

/** What is missing, and the steps to put it right on this computer. */
export function AssistantSetupView({ status, checking, finished, onCheck, compact = false, downloading, onDownload, cancelling, onCancel, onChooseModel }: AssistantSetupViewProps): JSX.Element {
  return (
    <GlassCard title="The assistant isn’t ready on this computer yet" subtitle={aiStateText(status)} eyebrow={compact ? undefined : 'Assistant'} data-testid="ai-setup">
      <div className="flex flex-col gap-4">
        {status.pulling ? (
          <PullProgressView status={status} cancelling={cancelling} onCancel={onCancel} />
        ) : (
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 text-fg" data-testid="ai-steps">
            {status.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
        {finished && !status.pulling && (
          <p className={`text-sm ${finished.error ? 'text-danger' : 'text-fg-muted'}`} role="status">
            {pullText(finished)}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2" data-print="hide">
          {status.state === 'no_model' && !status.pulling && status.canDownload && (
            <WriteButton variant="primary" size="sm" icon={Download} onClick={() => onDownload()} loading={downloading} data-testid="ai-download">
              Download the model here ({status.model})
            </WriteButton>
          )}
          {!status.pulling && (
            <GlassButton size="sm" icon={RefreshCw} onClick={onCheck} loading={checking} data-testid="ai-check">
              Check again
            </GlassButton>
          )}
          {status.state === 'no_model' && status.models.length > 0 && (
            <GlassButton size="sm" variant="ghost" icon={Settings2} onClick={() => onChooseModel()}>
              Choose another model in Settings
            </GlassButton>
          )}
        </div>
        {status.state === 'no_model' && status.canDownload && !status.pulling && <p className="text-[13px] text-fg-muted">The model is several gigabytes. It downloads once, then works without the internet. Keep AETERNA CRM open until it finishes.</p>}
        {status.models.length > 0 && status.state === 'no_model' && <p className="text-[13px] text-fg-muted">Models already on this computer: {status.models.join(', ')}.</p>}
        <p className="flex items-center gap-2 text-[13px] text-fg-muted">
          <Sparkles size={14} aria-hidden />
          Ollama is free, and runs on this computer: nothing you ask the assistant leaves it.
        </p>
      </div>
    </GlassCard>
  )
}
