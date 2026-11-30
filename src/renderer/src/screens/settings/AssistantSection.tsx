/**
 * Settings → Assistant: whether the assistant can run on this PC (Ollama
 * installed, running, the model downloaded) with the steps if not, the
 * model the practice uses (managers and partners choose; any model on this
 * PC, or another by name), and the way to the Assistant screen. Owned by
 * the integrations domain.
 *
 * The container (03_UI_Spec §7.1): useAssistantSection() holds the status,
 * the settings, the model chosen or typed and its save; this picks the
 * loading or problem state, or AssistantSectionView with what the hook
 * returns and, while the assistant isn't ready, the kit's set-up panel.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { AssistantSetup } from '@renderer/screens/assistant/kit'
import { AssistantSectionView } from './AssistantSectionView'
import { useAssistantSection } from './useAssistantSection'

export default function AssistantSection(): JSX.Element {
  const a = useAssistantSection()
  if (a.state === 'loading') return <Loading label="Checking the assistant…" />
  if (a.state === 'error') return <LoadProblem size="sm" title={a.title} error={a.error} onRetry={a.retry} retrying={a.retrying} />
  return <AssistantSectionView {...a} setup={a.setup && <AssistantSetup {...a.setup} compact />} />
}
