/**
 * Settings → People (partners): everyone who can sign in, with their role
 * and how their sign-in stands; invitations waiting; and how the practice
 * signs people out. Open a person to change their role, turn their access
 * off or on, unlock them, set a temporary password or remove them. Owned by
 * the auth domain.
 *
 * The container (03_UI_Spec §7.1): usePeopleSection() holds the query, the
 * dialogs' state and the actions; this picks the loading or problem state,
 * or PeopleSectionView with what the hook returns.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { PeopleSectionView } from './PeopleSectionView'
import { usePeopleSection } from './usePeopleSection'

export default function PeopleSection(): JSX.Element {
  const s = usePeopleSection()
  if (s.state === 'loading') return <Loading label="Loading people…" />
  if (s.state === 'error') return <LoadProblem title="People couldn’t be loaded" error={s.error} onRetry={s.retry} retrying={s.retrying} />
  return <PeopleSectionView {...s} />
}
