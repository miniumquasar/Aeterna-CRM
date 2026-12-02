/**
 * The client file's Companies House tab: the company as the register has it
 * now — profile, filing dates, officers, people with significant control
 * and filing history — with Update the client from Companies House; what
 * the daily check and the stream have noticed about it; and, without the
 * firm's API key, what was last seen and how to add the key. Owned by the
 * integrations domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientCompaniesHouseTab()
 * reads the client and what the app holds about the company, and this picks
 * the problem or loading state, the way to add a company number, or, once
 * the record has one, Company, which reads the register through
 * useCompaniesHouseCompany() and draws ClientCompaniesHouseTabView with what
 * it returns.
 */
import { Loading } from '@renderer/components/ui'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem } from '@renderer/screens/clients/kit/ui'
import { ClientCompaniesHouseTabView, NoCompanyNumberView } from './ClientCompaniesHouseTabView'
import { useClientCompaniesHouseTab, useCompaniesHouseCompany, type ClientCompaniesHouseCompany } from './useClientCompaniesHouseTab'

export default function ClientCompaniesHouseTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useClientCompaniesHouseTab(clientId)
  if (t.state === 'error') return <ClientProblem error={t.error} onRetry={t.retry} retrying={t.retrying} what={t.what} />
  if (t.state === 'loading') return <Loading label="Loading Companies House…" />
  if (t.state === 'noNumber') return <NoCompanyNumberView clientName={t.clientName} problem={t.problem} openOverview={t.openOverview} />
  return <Company {...t} />
}

/** The company on the record: the register is read only once the client and the company are. */
function Company(company: ClientCompaniesHouseCompany): JSX.Element {
  return <ClientCompaniesHouseTabView {...useCompaniesHouseCompany(company)} />
}
