/**
 * Settings → Proposals and letters (block 11H, 08 §10; listed for managers and
 * partners while the app writes letters): the practice's fee table, its own
 * wording for each kind, and how its proposals stand. Owned by the intake
 * domain.
 *
 * The container (03_UI_Spec §7.1): useLettersSection() holds the read and the
 * changes; this picks the loading or problem state, or LettersSectionView with
 * what the hook returns and the dialog that is open.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { FeeDialog } from './FeeDialog'
import { LettersSectionView } from './LettersSectionView'
import { WordingDialog } from './WordingDialog'
import { useLettersSection } from './useLettersSection'

export default function LettersSection(): JSX.Element {
  const l = useLettersSection()
  if (l.state === 'loading') return <Loading label="Loading the fee table and the wording…" />
  if (l.state === 'error') return <LoadProblem size="sm" title="The fee table and the wording couldn’t be loaded" error={l.error} onRetry={l.retry} retrying={l.retrying} />
  const { editing } = l
  return (
    <LettersSectionView
      {...l}
      dialog={
        editing?.what === 'fee' ? (
          <FeeDialog fee={editing.fee === 'new' ? null : editing.fee} fees={l.settings.fees} save={l.saveFees} saving={l.saving} onClose={l.closeEdit} />
        ) : editing ? (
          <WordingDialog kind={editing.kind} wording={l.settings.wording[editing.kind]} save={(w) => l.saveWording(editing.kind, w)} saving={l.saving} onClose={l.closeEdit} />
        ) : null
      }
    />
  )
}
