/**
 * The client file's Onboarding tab (block 11G, 08 §9; 02_AppFlow §11.17): the
 * checklist of a client whose status is Onboarding, or the last they had. It
 * is there while the `onboarding` switch is on. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useClientOnboardingTab()
 * holds the reads and the changes; ClientOnboardingTabView draws what it
 * returns, and its dialog slot gets the reason or the files being asked for.
 */
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientOnboardingTabView } from './ClientOnboardingTabView'
import { ReasonDialog } from './ReasonDialog'
import { StepFilesDialog } from './StepFilesDialog'
import { useClientOnboardingTab } from './useClientOnboardingTab'

export default function ClientOnboardingTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useClientOnboardingTab(clientId)
  const { asked } = t
  return (
    <ClientOnboardingTabView
      {...t}
      dialog={
        asked?.what === 'files' ? (
          <StepFilesDialog clientId={clientId} step={asked.step} put={(ids) => t.put(asked.step, ids)} busy={t.busy} onClose={t.closeAsk} />
        ) : asked ? (
          <ReasonDialog ask={asked} left={t.onboarding?.left ?? []} answer={t.answer} busy={t.busy} onClose={t.closeAsk} />
        ) : null
      }
    />
  )
}
