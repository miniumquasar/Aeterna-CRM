/**
 * Home's quick actions: Add a client, New task, Log a call (choose the
 * client, then the conversation opens with the call form) and, for partners
 * and managers, Back up now. Saves respect the licence (WriteButton);
 * backups stay open while read-only. Owned by the insights domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useQuickActions() holds
 * which dialog is open, reading Home again when it closes, Log a call's
 * client and Back up now; QuickActionsView draws what it returns, and its
 * dialog slot gets Add a client or New task while one is open.
 */
import { QuickAddDialog } from '@renderer/screens/clients/QuickAddDialog'
import { TaskDialog } from '@renderer/screens/work/TaskDialog'
import { QuickActionsView } from './QuickActionsView'
import { useQuickActions, type QuickActionsProps } from './useQuickActions'

export type { QuickActionsProps } from './useQuickActions'

export function QuickActions(props: QuickActionsProps): JSX.Element {
  const actions = useQuickActions(props)
  return (
    <QuickActionsView
      {...actions}
      dialog={
        <>
          {actions.open === 'client' && <QuickAddDialog onClose={actions.close} />}
          {actions.open === 'task' && <TaskDialog task={null} prefill={{}} onClose={actions.close} showClientLink />}
        </>
      }
    />
  )
}
