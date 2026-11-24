/**
 * The assistant's shared pieces: whether it can run on this computer (the
 * status, checked on open, again on request, every `pollMs` while it isn't
 * ready — so starting Ollama shows without a click — and as a download
 * moves along), the words for each state, and the set-up panel that says
 * what is missing and how to put it right, with the download for partners
 * and managers.
 *
 * The words and drawn pieces are in AssistantKitView.tsx and re-exported
 * here, so importers do not change; PullProgress and AssistantSetup keep
 * their names and props and draw their views.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AiPullProgress, AiStatus } from '@shared/contracts/integrations'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { AssistantSetupView, PullProgressView, type PullCancel } from './AssistantKitView'

export { aiStateText, bytesText, pullFraction, pullText } from './AssistantKitView'

export const ASSISTANT_QUERIES: readonly Channel[] = ['assistant.status', 'assistant.settings', 'assistant.conversations', 'assistant.conversation']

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

/** Cancel the download, with its toast. */
function useCancelPull(): PullCancel {
  const cancel = useApiMutation('assistant.cancelPull', { onError: (e) => toast.error('The download couldn’t be cancelled', { description: e.message }) })
  return { cancelling: cancel.isPending, onCancel: () => cancel.mutate(undefined) }
}

/** The download, as a bar that fills and a sentence; Cancel beside it. */
export function PullProgress({ status }: { status: AiStatus }): JSX.Element | null {
  const cancel = useCancelPull()
  return <PullProgressView status={status} {...cancel} />
}

/** What is missing, and the steps to put it right on this computer. */
export function AssistantSetup({ status, checking, finished, onCheck, compact = false }: { status: AiStatus; checking: boolean; finished: AiPullProgress | null; onCheck: () => void; compact?: boolean }): JSX.Element {
  const cancel = useCancelPull()
  const download = useApiMutation('assistant.pullModel', {
    invalidates: ['assistant.status'],
    onSuccess: (r) => toast.info(r.started ? `Downloading “${r.model}”` : `“${r.model}” is already downloading`, { description: 'Keep AETERNA CRM open until it finishes.' }),
    onError: (e) => toast.error('The download couldn’t start', { description: e.message })
  })
  return (
    <AssistantSetupView
      status={status}
      checking={checking}
      finished={finished}
      onCheck={onCheck}
      compact={compact}
      downloading={download.isPending}
      onDownload={() => download.mutate({})}
      onChooseModel={() => navigate('settings', { section: 'assistant' })}
      {...cancel}
    />
  )
}
