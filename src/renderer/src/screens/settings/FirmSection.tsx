/**
 * Settings → Firm details: the practice's name, address, contact details
 * and references (company number, VAT number, UTR, PAYE reference). They
 * appear on reports, letters and the recovery sheet. Partners and managers
 * change them; everyone else sees them. A reference that doesn't pass its
 * check is kept, with a note. Owned by the auth domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useFirmSection() reads the
 * details, and this picks the loading or problem state, the empty state or
 * FirmReadOnlyView for someone who can't change them, or the form. The
 * form, keyed by the details saved so it starts afresh from them, draws
 * FirmSectionView from useFirmForm().
 */
import { Building } from 'lucide-react'
import type { FirmView } from '@shared/contracts/auth'
import { EmptyState, Loading, LoadProblem } from '@renderer/components/ui'
import { FirmReadOnlyView, FirmSectionView } from './FirmSectionView'
import { useFirmForm, useFirmSection } from './useFirmSection'

export default function FirmSection(): JSX.Element {
  const s = useFirmSection()
  if (s.state === 'loading') return <Loading label="Loading the firm’s details…" />
  if (s.state === 'error') return <LoadProblem title={s.title} error={s.error} onRetry={s.retry} retrying={s.retrying} />
  if (s.state === 'empty') return <EmptyState size="sm" icon={Building} title="No firm details yet" body="A partner or manager adds them here." />
  if (s.state === 'readOnly') return <FirmReadOnlyView groups={s.groups} openPracticeDetails={s.openPracticeDetails} />
  return <FirmForm key={s.formKey} view={s.view} />
}

function FirmForm({ view }: { view: FirmView }): JSX.Element {
  return <FirmSectionView {...useFirmForm(view)} />
}
