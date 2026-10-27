/**
 * Home's quick actions: Add a client, New task, Log a call (choose the
 * client, then the conversation opens with the call form) and, for partners
 * and managers, Back up now. Saves respect the licence (WriteButton);
 * backups stay open while read-only.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DatabaseBackup, ListPlus, PhoneCall, UserPlus } from 'lucide-react'
import { roleAtLeast } from '@shared/domain/roles'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassModal, toast } from '@renderer/components/ui'
import { useApiMutation } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { QuickAddDialog } from '@renderer/screens/clients/QuickAddDialog'
import { TaskDialog } from '@renderer/screens/work/TaskDialog'

type Open = 'client' | 'task' | 'call' | null

const HOME_QUERIES = ['home.summary', 'tasks.list', 'tasks.summary', 'clients.list', 'clients.search', 'backup.status', 'activity.day', 'activity.health'] as const

export function QuickActions({ compact = false }: { compact?: boolean }): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const queryClient = useQueryClient()
  const [open, setOpen] = useState<Open>(null)
  const [callClient, setCallClient] = useState<{ id: number; name: string; code: string } | null>(null)
  const backUp = useApiMutation('backup.create', {
    invalidates: ['backup.status', 'backup.list', 'home.summary', 'activity.health'],
    onSuccess: (r) => toast.success('Backup made', { description: r.fellBack ?? r.backup.fileName }),
    onError: (e) => toast.error('The backup couldn’t be made', { description: e.message })
  })
  const close = (): void => {
    setOpen(null)
    for (const c of HOME_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
  }
  const size = compact ? 'sm' : 'md'
  return (
    <>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick actions" data-print="hide">
        <WriteButton size={size} variant="primary" icon={UserPlus} onClick={() => setOpen('client')} data-testid="home-add-client">
          Add a client
        </WriteButton>
        <WriteButton size={size} icon={ListPlus} onClick={() => setOpen('task')} data-testid="home-new-task">
          New task
        </WriteButton>
        <WriteButton size={size} icon={PhoneCall} onClick={() => setOpen('call')} data-testid="home-log-call">
          Log a call
        </WriteButton>
        {manager && (
          <GlassButton size={size} icon={DatabaseBackup} loading={backUp.isPending} onClick={() => backUp.mutate(undefined)} data-testid="home-back-up">
            Back up now
          </GlassButton>
        )}
      </div>
      {open === 'client' && <QuickAddDialog onClose={close} />}
      {open === 'task' && <TaskDialog task={null} prefill={{}} onClose={close} showClientLink />}
      <GlassModal
        open={open === 'call'}
        onClose={close}
        title="Log a call"
        description="Choose the client. The call form opens on their conversation."
        size="sm"
        onSubmit={(e) => {
          e.preventDefault()
          if (!callClient) return
          const id = callClient.id
          close()
          setCallClient(null)
          navigate('communications', { clientId: id, log: 'call' })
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
        <ClientPicker label="Client" value={callClient} onChange={setCallClient} />
      </GlassModal>
    </>
  )
}
