/**
 * Home's quick actions, drawn: Add a client, New task, Log a call (choose
 * the client, then the conversation opens with the call form) and, for
 * partners and managers, Back up now. Saves respect the licence
 * (WriteButton); backups stay open while read-only.
 *
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useQuickActions(), and its dialog slot gets Add
 * a client or New task while one is open, which the container fills. Owned
 * by the insights domain.
 */
import type { ReactNode } from 'react'
import { DatabaseBackup, ListPlus, PhoneCall, UserPlus } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassModal } from '@renderer/components/ui'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import type { QuickActionsState } from './useQuickActions'

export interface QuickActionsViewProps extends QuickActionsState {
  /** Add a client or New task, while one is open; the container fills it. */
  dialog?: ReactNode
}

export function QuickActionsView({
  size,
  canBackUp,
  backingUp,
  backUp,
  open,
  addClient,
  newTask,
  logCall,
  close,
  callClient,
  chooseCallClient,
  submitCall,
  dialog
}: QuickActionsViewProps): JSX.Element {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick actions" data-print="hide">
        <WriteButton size={size} variant="primary" icon={UserPlus} onClick={addClient} data-testid="home-add-client">
          Add a client
        </WriteButton>
        <WriteButton size={size} icon={ListPlus} onClick={newTask} data-testid="home-new-task">
          New task
        </WriteButton>
        <WriteButton size={size} icon={PhoneCall} onClick={logCall} data-testid="home-log-call">
          Log a call
        </WriteButton>
        {canBackUp && (
          <GlassButton size={size} icon={DatabaseBackup} loading={backingUp} onClick={backUp} data-testid="home-back-up">
            Back up now
          </GlassButton>
        )}
      </div>
      {dialog}
      <GlassModal
        open={open === 'call'}
        onClose={close}
        title="Log a call"
        description="Choose the client. The call form opens on their conversation."
        size="sm"
        onSubmit={(e) => {
          e.preventDefault()
          submitCall()
        }}
        footer={
          <>
            <GlassButton variant="ghost" onClick={close}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" disabled={!callClient}>
              Log the call
            </GlassButton>
          </>
        }
      >
        <ClientPicker label="Client" value={callClient} onChange={chooseCallClient} />
      </GlassModal>
    </>
  )
}
