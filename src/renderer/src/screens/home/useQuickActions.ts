/**
 * Home's quick actions: state and actions for QuickActionsView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * insights domain.
 *
 * useQuickActions() holds which dialog is open (Add a client, New task or
 * Log a call), closing it and reading Home again through
 * QUICK_ACTION_QUERIES, Log a call's chosen client and Log the call (the
 * conversation opens with the call form), whether Back up now shows
 * (partners and managers) and Back up now itself: `backup.create`,
 * invalidating through BACK_UP_QUERIES, with the same toasts. The buttons
 * are small in a compact header.
 *
 *   const actions = useQuickActions(props)
 *   <QuickActionsView {...actions} dialog={actions.open === 'client' ? <QuickAddDialog onClose={actions.close} /> : …} />
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { BACKUP_QUERIES } from '@renderer/components/system/backups/backupQueries'
import type { ButtonSize } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useApiMutation } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { HEALTH_QUERIES } from '@renderer/screens/activity/useTodayTab'
import { CLIENT_QUERIES } from '@renderer/screens/clients/kit/ui'
import { WORK_QUERIES } from '@renderer/screens/work/useWorkKit'
import { HOME_SUMMARY_QUERIES } from './useHomeScreen'

/**
 * What Home reads again when a quick action's dialog closes: the summary, the
 * clients and tasks a dialog may have added, the backups line, the health
 * line and the day's activity (`activity.day`, which no domain constant
 * names).
 */
export const QUICK_ACTION_QUERIES: readonly Channel[] = [...HOME_SUMMARY_QUERIES, ...CLIENT_QUERIES, ...WORK_QUERIES, ...BACKUP_QUERIES, ...HEALTH_QUERIES, 'activity.day']

/** What Back up now makes stale: the backups, Home's summary and the health line. */
export const BACK_UP_QUERIES: readonly Channel[] = [...BACKUP_QUERIES, ...HOME_SUMMARY_QUERIES, ...HEALTH_QUERIES]

export interface QuickActionsProps {
  /** Small buttons, for a compact header. */
  compact?: boolean
}

/** The dialog open: Add a client, New task, Log a call, or none. */
export type QuickActionsOpen = 'client' | 'task' | 'call' | null

/** The client Log a call opens the conversation of. */
export interface CallClient {
  id: number
  name: string
  code: string
}

export interface QuickActionsState {
  /** The buttons' size: small in a compact header. */
  size: ButtonSize
  /** Partners and managers see Back up now. */
  canBackUp: boolean
  /** Back up now is running. */
  backingUp: boolean
  backUp: () => void
  /** The dialog open. */
  open: QuickActionsOpen
  addClient: () => void
  newTask: () => void
  logCall: () => void
  /** Closes the dialog open and reads Home again. */
  close: () => void
  /** Log a call's client, or null until one is chosen. */
  callClient: CallClient | null
  chooseCallClient: (client: CallClient | null) => void
  /** Log the call: closes, forgets the client and opens their conversation with the call form. Does nothing until a client is chosen. */
  submitCall: () => void
}

export function useQuickActions({ compact = false }: QuickActionsProps = {}): QuickActionsState {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const queryClient = useQueryClient()
  const [open, setOpen] = useState<QuickActionsOpen>(null)
  const [callClient, setCallClient] = useState<CallClient | null>(null)
  const backUp = useApiMutation('backup.create', {
    invalidates: BACK_UP_QUERIES,
    onSuccess: (r) => toast.success('Backup made', { description: r.fellBack ?? r.backup.fileName }),
    onError: (e) => toast.error('The backup couldn’t be made', { description: e.message })
  })
  const close = (): void => {
    setOpen(null)
    for (const c of QUICK_ACTION_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
  }
  return {
    size: compact ? 'sm' : 'md',
    canBackUp: manager,
    backingUp: backUp.isPending,
    backUp: () => backUp.mutate(undefined),
    open,
    addClient: () => setOpen('client'),
    newTask: () => setOpen('task'),
    logCall: () => setOpen('call'),
    close,
    callClient,
    chooseCallClient: setCallClient,
    submitCall: () => {
      if (!callClient) return
      const id = callClient.id
      close()
      setCallClient(null)
      navigate('communications', { clientId: id, log: 'call' })
    }
  }
}
