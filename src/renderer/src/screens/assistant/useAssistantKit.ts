/**
 * The assistant kit's state and actions: whether the assistant can run on
 * this computer (the status, checked on open, again on request, every
 * `pollMs` while it isn't ready — so starting Ollama shows without a click
 * — and as a download moves along), Cancel the download, and the set-up
 * panel's download and way to Settings (03_UI_Spec §7.1, OD-2 strict). The
 * kit's words and drawn pieces are in AssistantKitView.tsx; kit.tsx
 * re-exports both and draws PullProgress and AssistantSetup from them, so
 * the Assistant screen, its briefing and Settings → Assistant import from it
 * unchanged. Owned by the integrations domain.
 *
 * The channels:
 *  - `assistant.status`, polled every `pollMs` while not ready; the
 *    `assistant.pullProgressed` event carries the download as it moves
 *    along, and once it ends the status and the models the settings list are
 *    read again through PULLED_QUERIES;
 *  - `assistant.pullModel` (Download the model here), invalidating through
 *    PULL_STARTED_QUERIES, and `assistant.cancelPull` (Cancel the download),
 *    invalidating nothing, as the event says when it ends; each with its own
 *    toast.
 *
 *   const setup = useAssistantSetup()
 *   <AssistantSetupView status={status} checking={checking} finished={finished} onCheck={refresh} {...setup} />
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AiPullProgress, AiStatus } from '@shared/contracts/integrations'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import type { AssistantSetupActions, PullCancel } from './AssistantKitView'

export const ASSISTANT_QUERIES: readonly Channel[] = ['assistant.status', 'assistant.settings', 'assistant.conversations', 'assistant.conversation']
/** After a download starts: the status, which shows it. Part of ASSISTANT_QUERIES. */
export const PULL_STARTED_QUERIES: readonly Channel[] = ['assistant.status']
/** After a download ends (or fails, or is cancelled): the status and the models the settings list. Part of ASSISTANT_QUERIES. */
export const PULLED_QUERIES: readonly Channel[] = ['assistant.status', 'assistant.settings']

// ── The status ──────────────────────────────────────────────────────────────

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
      for (const c of PULLED_QUERIES) void client.invalidateQueries({ queryKey: [c] })
    }
  })
  const status = q.data ? { ...q.data, pulling: pull ?? q.data.pulling } : null
  return { status, error: q.isError ? q.error : null, checking: q.isFetching, finished, ready: status?.state === 'ready', refresh: () => void q.refetch() }
}

// ── The download ────────────────────────────────────────────────────────────

/** Cancel the download, with its toast. */
export function useCancelPull(): PullCancel {
  const cancel = useApiMutation('assistant.cancelPull', { onError: (e) => toast.error('The download couldn’t be cancelled', { description: e.message }) })
  return { cancelling: cancel.isPending, onCancel: () => cancel.mutate(undefined) }
}

/** The set-up panel's actions: Download the model here, Cancel the download, and Choose another model in Settings. */
export function useAssistantSetup(): AssistantSetupActions {
  const cancel = useCancelPull()
  const download = useApiMutation('assistant.pullModel', {
    invalidates: PULL_STARTED_QUERIES,
    onSuccess: (r) => toast.info(r.started ? `Downloading “${r.model}”` : `“${r.model}” is already downloading`, { description: 'Keep AETERNA CRM open until it finishes.' }),
    onError: (e) => toast.error('The download couldn’t start', { description: e.message })
  })
  return { ...cancel, downloading: download.isPending, onDownload: () => download.mutate({}), onChooseModel: () => navigate('settings', { section: 'assistant' }) }
}
