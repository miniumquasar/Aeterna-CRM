/**
 * Communications → Templates: the practice's templates with their merge
 * fields. Everyone sees them; partners and managers add, change and delete
 * their own, and reset a built-in one to its original wording. A template
 * is previewed as it would read for a chosen client. Owned by the comms domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useTemplatesTab() and
 * useTemplateDialog() hold the state and the calls, and TemplatesTabView and
 * TemplateDialogView draw them.
 */
import type { EmailTemplate } from '@shared/contracts/comms'
import { Loading, LoadProblem } from '@renderer/components/ui'
import { TemplateDialogView, TemplatesTabView } from './TemplatesTabView'
import { useTemplateDialog, useTemplatesTab } from './useTemplatesTab'

export default function TemplatesTab(): JSX.Element {
  const s = useTemplatesTab()
  if (s.problem) return <LoadProblem title="The templates couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
  if (!s.templates) return <Loading label="Loading the templates…" />
  return (
    <TemplatesTabView templates={s.templates} canChange={s.canChange} onNew={s.openNew} onOpen={s.openTemplate}>
      {s.open && <TemplateDialog template={s.open.template} canChange={s.canChange} onClose={s.close} />}
    </TemplatesTabView>
  )
}

/** Drawn only while open, so what was typed starts afresh each time. */
export function TemplateDialog({ template, canChange, onClose }: { template: EmailTemplate | null; canChange: boolean; onClose: () => void }): JSX.Element {
  return <TemplateDialogView {...useTemplateDialog(template, canChange, onClose)} />
}
