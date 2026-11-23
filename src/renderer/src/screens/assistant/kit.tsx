/**
 * The assistant's shared pieces: whether it can run on this computer (the
 * status, checked on open, again on request, every `pollMs` while it isn't
 * ready — so starting Ollama shows without a click — and as a download
 * moves along), the words for each state, and the set-up panel that says
 * what is missing and how to put it right, with the download for partners
 * and managers.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, RefreshCw, Settings2, Sparkles, X } from 'lucide-react'
import type { AiPullProgress, AiStatus } from '@shared/contracts/integrations'
import type { Channel } from '@shared/ipc/contract'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassCard, toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

export const ASSISTANT_QUERIES: readonly Channel[] = ['assistant.status', 'assistant.settings', 'assistant.conversations', 'assistant.conversation']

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

export interface AiStatusState {
  status: AiStatus | null
  error: unknown
  checking: boolean
  /** The last download to finish (or fail, or be cancelled) while the screen was open. */
  finished: AiPullProgress | null
  ready: boolean
  refresh: () => void
}

/** The assistant's status, kept current: polled while not ready, and updated as a download moves along. */
export function useAiStatus(pollMs = 0): AiStatusState {
  const client = useQueryClient()
  const [pull, setPull] = useState<AiPullProgress | null>(null)
  const [finished, setFinished] = useState<AiPullProgress | null>(null)
  const q = useApiQuery('assistant.status', undefined, {
    staleTime: 5_000,
    refetchInterval: (query) => (pollMs && query.state.data?.state !== 'ready' ? pollMs : false)
  })
  useApiEvent('assistant.pullProgressed', (p) => {
    setPull(p.done ? null : p)
    if (p.done) {
      setFinished(p)
      void client.invalidateQueries({ queryKey: ['assistant.status'] })
      void client.invalidateQueries({ queryKey: ['assistant.settings'] })
    }
  })
  const status = q.data ? { ...q.data, pulling: pull ?? q.data.pulling } : null
  return { status, error: q.isError ? q.error : null, checking: q.isFetching, finished, ready: status?.state === 'ready', refresh: () => void q.refetch() }
}

/** The download, as a bar that fills and a sentence; Cancel beside it. */
export function PullProgress({ status }: { status: AiStatus }): JSX.Element | null {
  const p = status.pulling
  const cancel = useApiMutation('assistant.cancelPull', { onError: (e) => toast.error('The download couldn’t be cancelled', { description: e.message }) })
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
          <GlassButton size="sm" variant="ghost" icon={X} onClick={() => cancel.mutate(undefined)} loading={cancel.isPending}>
            Cancel the download
          </GlassButton>
        </div>
      )}
    </div>
  )
}

/** What is missing, and the steps to put it right on this computer. */
export function AssistantSetup({ status, checking, finished, onCheck, compact = false }: { status: AiStatus; checking: boolean; finished: AiPullProgress | null; onCheck: () => void; compact?: boolean }): JSX.Element {
  const download = useApiMutation('assistant.pullModel', {
    invalidates: ['assistant.status'],
    onSuccess: (r) => toast.info(r.started ? `Downloading “${r.model}”` : `“${r.model}” is already downloading`, { description: 'Keep AETERNA CRM open until it finishes.' }),
    onError: (e) => toast.error('The download couldn’t start', { description: e.message })
  })
  return (
    <GlassCard title="The assistant isn’t ready on this computer yet" subtitle={aiStateText(status)} eyebrow={compact ? undefined : 'Assistant'} data-testid="ai-setup">
      <div className="flex flex-col gap-4">
        {status.pulling ? (
          <PullProgress status={status} />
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
            <WriteButton variant="primary" size="sm" icon={Download} onClick={() => download.mutate({})} loading={download.isPending} data-testid="ai-download">
              Download the model here ({status.model})
            </WriteButton>
          )}
          {!status.pulling && (
            <GlassButton size="sm" icon={RefreshCw} onClick={onCheck} loading={checking} data-testid="ai-check">
              Check again
            </GlassButton>
          )}
          {status.state === 'no_model' && status.models.length > 0 && (
            <GlassButton size="sm" variant="ghost" icon={Settings2} onClick={() => navigate('settings', { section: 'assistant' })}>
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
