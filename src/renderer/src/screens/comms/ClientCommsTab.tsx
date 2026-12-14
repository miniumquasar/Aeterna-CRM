/**
 * The client file's Communications tab: the client's conversation, with the
 * ways to write to them or log something, and a way to the Communications
 * screen. Owned by the comms domain.
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientConversation } from './ClientConversation'

export default function ClientCommsTab({ clientId }: ClientFileTabProps): JSX.Element {
  return <ClientConversation clientId={clientId} place="clientFile" />
}
