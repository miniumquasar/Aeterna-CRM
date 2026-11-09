/**
 * The client file's HMRC tab (`clientFile { tab: 'hmrc' }`; 07 §30.2; staff
 * for their own clients, managers and partners for all, enforced in main).
 * A thin container (CLAUDE.md, State Separation): the state and actions are
 * useClientHmrc()'s and the drawing is AuthorisationView's; the Request
 * authorisation dialog (07 §30.4) opens on its requestTarget, with
 * useRequestAuthorisation() behind RequestAuthorisationDialog. Below it, the
 * VAT section (07 §30.2): useClientVat() with the visual-only
 * ObligationsView, LiabilitiesPaymentsView and PenaltiesView, and the VAT
 * return dialog (07 §30.3) on its returnFor, opened by Prepare VAT return….
 * Owned by the integrations domain.
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { AuthorisationView } from './client/AuthorisationView'
import { RequestAuthorisationDialog } from './client/RequestAuthorisationDialog'
import { useClientHmrc } from './client/useClientHmrc'
import { useRequestAuthorisation, type UseRequestAuthorisationArgs } from './client/useRequestAuthorisation'
import { LiabilitiesPaymentsView } from './vat/LiabilitiesPaymentsView'
import { ObligationsView } from './vat/ObligationsView'
import { PenaltiesView } from './vat/PenaltiesView'
import { VatReturnDialog } from './vat/VatReturnDialog'
import { useClientVat } from './vat/useClientVat'

export default function ClientHmrcTab({ clientId }: ClientFileTabProps): JSX.Element {
  const s = useClientHmrc(clientId)
  const vat = useClientVat(clientId)
  return (
    <>
      <AuthorisationView {...s} />
      <section className="mt-4 flex flex-col gap-4" aria-label="VAT" data-testid="client-vat">
        <ObligationsView {...vat} />
        <LiabilitiesPaymentsView {...vat} />
        <PenaltiesView {...(vat.state === 'ready' ? vat.penalties : vat)} />
      </section>
      {vat.state === 'ready' && vat.returnFor && (
        <VatReturnDialog key={vat.returnFor.obligationId ?? 'choose'} clientId={clientId} obligationId={vat.returnFor.obligationId} onClose={vat.closeReturn} />
      )}
      {s.state === 'ready' && s.requestTarget && (
        <RequestAuthorisation key={`${s.requestTarget.service}:${s.requestTarget.agentType ?? ''}`} clientId={clientId} target={s.requestTarget} connections={s.connections} onClose={s.closeRequest} />
      )}
    </>
  )
}

function RequestAuthorisation(props: UseRequestAuthorisationArgs): JSX.Element {
  return <RequestAuthorisationDialog {...useRequestAuthorisation(props)} />
}
