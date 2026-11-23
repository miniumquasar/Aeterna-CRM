/**
 * Settings → Companies House: how the watch stands, the firm's own API key
 * (sealed; tested before it is saved), the regular check of every live client
 * company, Check now, and the optional stream with its own key and the
 * streams to follow. Partners and managers change these; everyone sees
 * where things stand. Partners and managers also reach the Companies House
 * watch screen from here: the Red flags and Not found tiles and See the red
 * flags (07 §16.2, entry points). Owned by the integrations domain.
 *
 * The container (03_UI_Spec §7.1): useCompaniesHouseSection() holds the
 * queries, events, saves and typed keys; this picks the loading or problem
 * state, or CompaniesHouseSectionView with what the hook returns.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { CompaniesHouseSectionView } from './CompaniesHouseSectionView'
import { useCompaniesHouseSection } from './useCompaniesHouseSection'

export default function CompaniesHouseSection(): JSX.Element {
  const ch = useCompaniesHouseSection()
  if (ch.state === 'loading') return <Loading label="Reading the Companies House settings…" />
  if (ch.state === 'error') return <LoadProblem size="sm" title={ch.title} error={ch.error} onRetry={ch.retry} retrying={ch.retrying} />
  return <CompaniesHouseSectionView {...ch} />
}
