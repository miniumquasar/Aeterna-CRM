/**
 * The assistant: a conversation with the model on this computer (Ollama),
 * with look-ups into the practice's records — clients, deadlines, tasks,
 * money, AML, Companies House — and exactly the access of the person signed
 * in. Before anything else it checks that it can run here; when it can't,
 * it says what is missing and how to put it right instead of failing on the
 * first question. Conversations are kept and can be read again; partners
 * and managers can read everyone's.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useAssistantScreen() holds
 * the screen's state and calls, and AssistantScreenView draws them; while
 * the assistant isn't ready, AssistantSetup fills the view's set-up slot.
 * The conversation panel, keyed by the conversation open so it starts afresh
 * with each, draws ConversationView from useAssistantConversation(), with
 * ClientPicker in its client-picker slot.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { AssistantScreenView, ConversationView } from './AssistantScreenView'
import { AssistantSetup } from './kit'
import { useAssistantConversation, useAssistantScreen, type AssistantConversationProps } from './useAssistantScreen'

export default function AssistantScreen({ params }: ScreenProps): JSX.Element {
  const s = useAssistantScreen(params)
  return <AssistantScreenView {...s} setup={s.setup && <AssistantSetup {...s.setup} />} conversation={<Conversation key={s.conversationKey} {...s.conversation} />} />
}

function Conversation(props: AssistantConversationProps): JSX.Element {
  return <ConversationView {...useAssistantConversation(props)} clientPicker={<ClientPicker label="About a client (optional)" value={null} onChange={props.onClient} />} />
}
