/**
 * The client file's HMRC tab (`clientFile { tab: 'hmrc' }`; 07 §30.2; staff
 * for their own clients, managers and partners for all, enforced in main).
 * A thin container (CLAUDE.md, State Separation): the state and actions are
 * useClientHmrc()'s and the drawing is AuthorisationView's; the Request
 * authorisation dialog (07 §30.4) opens on its requestTarget, with
 * useRequestAuthorisation() behind RequestAuthorisationDialog. Owned by the
 * integrations domain.
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { AuthorisationView } from './client/AuthorisationView'
import { RequestAuthorisationDialog } from './client/RequestAuthorisationDialog'
import { useClientHmrc } from './client/useClientHmrc'
import { useRequestAuthorisation, type UseRequestAuthorisationArgs } from './client/useRequestAuthorisation'

export default function ClientHmrcTab({ clientId }: ClientFileTabProps): JSX.Element {
  const s = useClientHmrc(clientId)
  return (
    <>
      <AuthorisationView {...s} />
      {s.state === 'ready' && s.requestTarget && (
        <RequestAuthorisation key={`${s.requestTarget.service}:${s.requestTarget.agentType ?? ''}`} clientId={clientId} target={s.requestTarget} connections={s.connections} onClose={s.closeRequest} />
      )}
    </>
  )
}

function RequestAuthorisation(props: UseRequestAuthorisationArgs): JSX.Element {
  return <RequestAuthorisationDialog {...useRequestAuthorisation(props)} />
}
