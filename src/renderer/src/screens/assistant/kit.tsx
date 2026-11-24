/**
 * The assistant's shared pieces: whether it can run on this computer (the
 * status, checked on open, again on request, every `pollMs` while it isn't
 * ready — so starting Ollama shows without a click — and as a download
 * moves along), the words for each state, and the set-up panel that says
 * what is missing and how to put it right, with the download for partners
 * and managers.
 *
 * The words and drawn pieces are in AssistantKitView.tsx and the state and
 * actions in useAssistantKit.ts; both are re-exported here, so importers do
 * not change. PullProgress and AssistantSetup keep their names and props:
 * each takes its actions from the hook and draws its view.
 */
import type { AiPullProgress, AiStatus } from '@shared/contracts/integrations'
import { AssistantSetupView, PullProgressView } from './AssistantKitView'
import { useAssistantSetup, useCancelPull } from './useAssistantKit'

export { aiStateText, bytesText, pullFraction, pullText } from './AssistantKitView'
export { ASSISTANT_QUERIES, useAiStatus, type AiStatusState } from './useAssistantKit'

/** The download, as a bar that fills and a sentence; Cancel beside it. */
export function PullProgress({ status }: { status: AiStatus }): JSX.Element | null {
  const cancel = useCancelPull()
  return <PullProgressView status={status} {...cancel} />
}

/** What is missing, and the steps to put it right on this computer. */
export function AssistantSetup({ status, checking, finished, onCheck, compact = false }: { status: AiStatus; checking: boolean; finished: AiPullProgress | null; onCheck: () => void; compact?: boolean }): JSX.Element {
  const setup = useAssistantSetup()
  return <AssistantSetupView status={status} checking={checking} finished={finished} onCheck={onCheck} compact={compact} {...setup} />
}
