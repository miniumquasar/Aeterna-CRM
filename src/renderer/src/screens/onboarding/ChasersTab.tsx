/**
 * Chasers due (block 11G, 08 §9; 02_AppFlow §11.5): the clients being
 * onboarded who owe something and are to be asked again. It is a tab of
 * Communications while the `onboarding` switch is on. Owned by the intake
 * domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useChasersTab() holds the
 * query and what is being written; ChasersTabView draws what it returns, and
 * the reminder is written in the comms domain's own dialog.
 */
import { ComposeDialog } from '@renderer/screens/comms/ComposeDialog'
import { ChasersTabView } from './ChasersTabView'
import { owedText } from './onboardingKit'
import { useChasersTab } from './useChasersTab'

export default function ChasersTab(): JSX.Element {
  const t = useChasersTab()
  const { writing } = t
  return (
    <ChasersTabView
      {...t}
      dialog={
        writing && (
          <ComposeDialog
            clientId={writing.chaser.client.id}
            mode={writing.mode}
            templateKey="onboarding_reminder"
            values={{ onboarding_items: owedText(writing.chaser.steps) }}
            onSent={() => t.asked(writing.chaser)}
            onClose={t.closeWriting}
          />
        )
      }
    />
  )
}
