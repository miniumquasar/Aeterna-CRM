/**
 * The assistant's briefing on Forecast and the client file, when the local
 * assistant is set up. Owned by the integrations domain; the analytics
 * domain's ForecastScreen and the clients domain's Overview tab render it.
 * Nothing shows until the assistant is ready on this computer; then a
 * button asks for the briefing, and the answer comes with the model's name
 * and exactly what it was given, so it can be checked: the assistant can be
 * wrong.
 *
 * The container (03_UI_Spec §7.1): useAssistantBriefing() holds the status,
 * the request and its answer; AssistantBriefingView draws what it returns.
 */
import type { BriefingSubject } from '@shared/contracts/integrations'
import { AssistantBriefingView } from './AssistantBriefingView'
import { useAssistantBriefing } from './useAssistantBriefing'

export type { BriefingSubject }

export interface AssistantBriefingProps {
  subject: BriefingSubject
}

export function AssistantBriefing({ subject }: AssistantBriefingProps): JSX.Element | null {
  const s = useAssistantBriefing(subject)
  return s.ready ? <AssistantBriefingView {...s} /> : null
}
