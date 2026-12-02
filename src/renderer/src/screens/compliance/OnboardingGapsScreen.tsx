/**
 * Onboarding gaps: every current client still missing something it must
 * have on file (by type of client and service), with a chip per
 * requirement and its count, filters by type and who looks after them,
 * Copy as table, Recheck all clients, and Provided / Waived (with a
 * reason) on each gap, kept on recheck. Owned by the compliance domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useOnboardingGapsScreen()
 * holds the list, the recheck, the filters, the gap being marked and where
 * everything goes; this draws OnboardingGapsScreenView with what it
 * returns, filling the dialog slot with MarkDialog while a gap is being
 * marked. MarkDialog draws MarkDialogView from useMarkDialog().
 */
import type { Requirement } from '@shared/contracts/compliance'
import { MarkDialogView, OnboardingGapsScreenView } from './OnboardingGapsScreenView'
import { useMarkDialog, useOnboardingGapsScreen } from './useOnboardingGapsScreen'

export default function OnboardingGapsScreen(): JSX.Element {
  const s = useOnboardingGapsScreen()
  return <OnboardingGapsScreenView {...s} dialog={s.marking && <MarkDialog row={s.marking.row} gap={s.marking.gap} onClose={s.closeMark} />} />
}

// ── Provided or waived ──────────────────────────────────────────────────────

/** The two ways to close a gap by hand, with the reason it is asked for. */
export function MarkDialog({ row, gap, onClose }: { row: { client: { id: number; name: string } }; gap: Requirement; onClose: () => void }): JSX.Element {
  return <MarkDialogView {...useMarkDialog(row, gap, onClose)} />
}
