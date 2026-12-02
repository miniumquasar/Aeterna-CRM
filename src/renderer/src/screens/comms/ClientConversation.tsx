/**
 * One client's conversation: who they are and how to reach them, the ways
 * to write to them or log something, the follow-ups still open, and the
 * timeline, filtered by kind. The Communications screen and the client
 * file's Communications tab both show it. Owned by the comms domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientConversation()
 * holds the read, what Show is set to, the dialog open (with the one a link
 * asked for) and the way to the other place; this picks the problem or
 * loading state, or ClientConversationView with what the hook returns.
 */
import { Loading } from '@renderer/components/ui'
import { ClientProblem } from '@renderer/screens/clients/kit/ui'
import { ClientConversationView } from './ClientConversationView'
import { useClientConversation, type ConversationPlace } from './useClientConversation'

export interface ClientConversationProps {
  clientId: number
  /** Where it is shown: the screen offers the client file; the client file offers the screen. */
  place: ConversationPlace
}

export function ClientConversation({ clientId, place }: ClientConversationProps): JSX.Element {
  const t = useClientConversation(clientId, place)
  if (t.state === 'error') return <ClientProblem error={t.error} onRetry={t.retry} retrying={t.retrying} what="The conversation" />
  if (t.state === 'loading') return <Loading label="Loading the conversation…" />
  return <ClientConversationView {...t} />
}
