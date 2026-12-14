/**
 * The client file's HMRC tab (`clientFile { tab: 'hmrc' }`; 07 §30.2; staff
 * for their own clients, managers and partners for all, enforced in main).
 * A thin container (CLAUDE.md, State Separation): the state and actions are
 * useClientHmrc()'s and the drawing is AuthorisationView's; the Request
 * authorisation dialog (07 §30.4) opens on its requestTarget, with
 * useRequestAuthorisation() behind RequestAuthorisationDialog. Under it, the
 * identity confirmation (07 §30.2 *Identity*, §27.1): useHmrcIdentity()'s
 * identity drawn by IdentityView. Below that, the VAT section (07 §30.2):
 * first, only when another live client holds the same VAT number, the choice
 * of filing client (the identity's `shared`, drawn by VatFilerView, with
 * useHmrcIdentity()'s chooseVatFiler for this client; §27.4), then the VAT
 * number check (**Check with HMRC**, useClientVat()'s numberCheck drawn by
 * VatNumberCheckView; §25.1, C9.18), then HMRC's
 * suggestions for the client's file (useHmrcIdentity()'s suggestions drawn
 * by SuggestionsView, §27.3), then useClientVat() with the
 * visual-only ObligationsView, LiabilitiesPaymentsView and PenaltiesView, and
 * the VAT return dialog (07 §30.3) on its returnFor, opened by Prepare VAT
 * return…. After the VAT section, the Income Tax section (07 §30.2, R2):
 * useIncomeTax() drawn by IncomeTaxView. The tab keeps no state of its own.
 * Owned by the integrations domain.
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { AuthorisationView } from './client/AuthorisationView'
import { IdentityView } from './client/IdentityView'
import { RequestAuthorisationDialog } from './client/RequestAuthorisationDialog'
import { SuggestionsView } from './client/SuggestionsView'
import { useClientHmrc } from './client/useClientHmrc'
import { useHmrcIdentity } from './client/useHmrcIdentity'
import { VatFilerView } from './client/VatFilerView'
import { useRequestAuthorisation, type UseRequestAuthorisationArgs } from './client/useRequestAuthorisation'
import { IncomeTaxView } from './itsa/IncomeTaxView'
import { useIncomeTax } from './itsa/useIncomeTax'
import { LiabilitiesPaymentsView } from './vat/LiabilitiesPaymentsView'
import { ObligationsView } from './vat/ObligationsView'
import { VatNumberCheckView } from './vat/VatNumberCheckView'
import { PenaltiesView } from './vat/PenaltiesView'
import { VatReturnDialog } from './vat/VatReturnDialog'
import { useClientVat } from './vat/useClientVat'

export default function ClientHmrcTab({ clientId }: ClientFileTabProps): JSX.Element {
  const s = useClientHmrc(clientId)
  const vat = useClientVat(clientId)
  const hmrc = useHmrcIdentity(clientId)
  const itsa = useIncomeTax(clientId)
  const shared = hmrc.identity.state === 'ready' ? (hmrc.identity.identity.shared ?? null) : null
  return (
    <>
      <AuthorisationView {...s} />
      <div className="mt-4">
        <IdentityView {...hmrc.identity} />
      </div>
      <section className="mt-4 flex flex-col gap-4" aria-label="VAT" data-testid="client-vat">
        {shared && <VatFilerView clientId={clientId} shared={shared} choosing={hmrc.choosingVatFiler} onChoose={() => hmrc.chooseVatFiler(clientId)} />}
        <VatNumberCheckView {...vat} />
        <SuggestionsView {...hmrc.suggestions} />
        <ObligationsView {...vat} />
        <LiabilitiesPaymentsView {...vat} />
        <PenaltiesView {...(vat.state === 'ready' ? vat.penalties : vat)} />
      </section>
      <div className="mt-4">
        <IncomeTaxView {...itsa} />
      </div>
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
