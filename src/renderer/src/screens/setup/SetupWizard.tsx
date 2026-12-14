/**
 * The first-run wizard: firm details, first partner, recovery sheet, vault
 * passphrase, trial or licence, workbook import, then ready. Before anyone
 * can sign in it starts at the firm (or the partner, once the firm is
 * saved); once the first partner exists it carries on at the step it was
 * showing, which it records as it goes (setup.progress). Owned by the auth
 * domain; each step is a slot its domain fills (steps.ts). While nobody can
 * sign in, the backup domain's RestoreOffer (restore from a backup instead,
 * on a new PC) sits under the steps; keep it.
 *
 * With the firstRunChoice switch on (src/shared/several-pcs.ts, off until
 * P9.10), a PC where nobody can sign in and no firm is saved is first asked
 * whether the practice already uses AETERNA CRM (FirstRunChoice, 07 §41 and
 * §56.1). The question is not a step: Yes opens the restore dialog, and No
 * starts the steps at Firm details, either as they stand or with Import
 * straight after the first partner. Once the firm is saved it doesn't return.
 *
 * With the networkFolders switch on (off until P9.59), Yes also offers the
 * practice's network folder (way 2, 07 §56.3), which opens the practice
 * already there and restarts the app into it, and a new practice is then
 * asked where its data will live (DataPlaceChoice, question 2 of 07 §56.1),
 * before Firm details: on this PC, or in a shared network folder, which
 * restarts the app into the folder (every call in useNetworkFolder.ts). It is
 * not a step either. Once the data folder is a shared network folder
 * (`data.location`), the place is chosen, so neither question is asked. With
 * the switch off, Yes offers only the backup file, question 2 is skipped
 * (only one place is built) and nothing is read.
 *
 * The container (03_UI_Spec §7.1): useSetupWizard() holds the query, the
 * progress it records, where the data lives (useNetworkFolder()) and the
 * wizard's state; this picks Loading or LoadProblem in the wizard's frame,
 * for setup or for where the data is, or SetupWizardView with what the hook
 * returns.
 */
import type { AuthStatus } from '@shared/contracts/auth'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { Loading, LoadProblem } from '@renderer/components/ui'
import { SetupFrame, SetupWizardView } from './SetupWizardView'
import { useSetupWizard } from './useSetupWizard'

export interface SetupWizardProps {
  status: AuthStatus
  /** Ask the first-run question (07 §41); the switch's value unless a test says otherwise. */
  firstRunChoice?: boolean
  /** Ask where a new practice's data will live (07 §56.1, question 2); the switch's value unless a test says otherwise. */
  networkFolders?: boolean
}

export function SetupWizard({ status, firstRunChoice = SEVERAL_PCS.firstRunChoice, networkFolders = SEVERAL_PCS.networkFolders }: SetupWizardProps): JSX.Element {
  const w = useSetupWizard(status, firstRunChoice, networkFolders)
  if (w.state === 'loading') {
    return (
      <SetupFrame>
        <Loading label="Opening setup…" />
      </SetupFrame>
    )
  }
  if (w.state === 'error') {
    return (
      <SetupFrame>
        <LoadProblem title="Setup couldn’t be opened" error={w.error} onRetry={w.retry} retrying={w.retrying} />
      </SetupFrame>
    )
  }
  if (w.state === 'locating') {
    return (
      <SetupFrame>
        <Loading label="Reading where the data is…" />
      </SetupFrame>
    )
  }
  if (w.state === 'locationError') {
    return (
      <SetupFrame>
        <LoadProblem title="The data folder couldn’t be read" error={w.error} onRetry={w.retry} retrying={w.retrying} />
      </SetupFrame>
    )
  }
  return <SetupWizardView {...w} />
}
