/**
 * Communications: every client's conversation in one place. Conversations:
 * the clients with recent or open communications, follow-ups needing a look
 * first, searchable, beside the chosen client's timeline with the ways to
 * write to them or log something; Templates beside it. A link can ask for a
 * client and a dialog: { clientId, compose: 'email' | 'whatsapp', log: 'call'
 * | 'meeting' | 'note', tab: 'templates' }. Owned by the comms domain.
 *
 * While the `enquiries` switch is on, managers and partners have a third tab,
 * Review list ({ tab: 'review' }, screens/messages/ReviewTab): the messages
 * from people the app can't place, with how many wait beside its name. While
 * `groupReminders` is on they have Group reminders ({ tab: 'group' },
 * screens/messages/GroupTab): one message to a chosen group of clients. While
 * the app writes letters, Letters ({ tab: 'letters' },
 * screens/letters/LettersTab) lists every proposal and letter.
 *
 * The container (03_UI_Spec §7.1): useCommunicationsScreen() holds the reads,
 * the route, the search and the filter; CommunicationsScreenView draws what
 * it returns.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { CommunicationsScreenView } from './CommunicationsScreenView'
import { useCommunicationsScreen } from './useCommunicationsScreen'

export default function CommunicationsScreen({ params }: ScreenProps): JSX.Element {
  return <CommunicationsScreenView {...useCommunicationsScreen(params)} />
}
