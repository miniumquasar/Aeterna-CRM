/**
 * The client file's HMRC tab (`clientFile { tab: 'hmrc' }`; 07 §30.2; staff
 * for their own clients, managers and partners for all, enforced in main).
 * A thin container (CLAUDE.md, State Separation): the state and actions are
 * useClientHmrc()'s and the drawing is AuthorisationView's. The Request
 * authorisation dialog joins it with P8.29. Owned by the integrations domain.
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { AuthorisationView } from './client/AuthorisationView'
import { useClientHmrc } from './client/useClientHmrc'

export default function ClientHmrcTab({ clientId }: ClientFileTabProps): JSX.Element {
  return <AuthorisationView {...useClientHmrc(clientId)} />
}
