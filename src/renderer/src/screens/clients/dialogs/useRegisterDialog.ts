/**
 * The saves and removals behind a register dialog on the Registers tab
 * (RegisterDialogs.tsx): one save channel and one remove channel, both
 * invalidating through CLIENT_QUERIES, the field errors main names, and the
 * danger question asked before a removal. Each dialog keeps its own fields
 * and the checks it makes before sending (03_UI_Spec §7.1). Owned by the
 * clients domain.
 *
 *   const r = useRegisterDialog({ save: 'clients.savePayrollScheme', remove: 'clients.removePayrollScheme' }, onClose)
 *   r.save(req, (saved) => `PAYE scheme ${saved.payeReference} added`)
 *   r.remove({ id }, { title, body, confirmLabel, done: 'PAYE scheme removed' })
 *
 * A save or removal that goes through shows its toast and closes the dialog;
 * one main refuses shows under the field it names, or above the buttons.
 */
import type { ReactNode } from 'react'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation } from '@renderer/lib/api'
import { useFormErrors, type FormErrors } from '../kit/form'
import { CLIENT_QUERIES } from '../kit/ui'

/** What the remove button asks, and the toast once the line is gone. */
export interface RemoveQuestion {
  title: string
  body: ReactNode
  confirmLabel: string
  done: string
}

export interface RegisterDialog<S extends Channel, R extends Channel> {
  form: FormErrors
  saving: boolean
  removing: boolean
  /** Sends the save; `said` words the toast from what main saved. */
  save: (req: Req<S>, said: (saved: Res<S>) => string) => void
  /** Asks first, then sends the removal. */
  remove: (req: Req<R>, question: RemoveQuestion) => Promise<void>
}

export function useRegisterDialog<S extends Channel, R extends Channel>(channels: { save: S; remove: R }, onClose: () => void): RegisterDialog<S, R> {
  const form = useFormErrors()
  const confirm = useConfirm()
  const saveCall = useApiMutation(channels.save, { invalidates: CLIENT_QUERIES })
  const removeCall = useApiMutation(channels.remove, { invalidates: CLIENT_QUERIES })

  const save = (req: Req<S>, said: (saved: Res<S>) => string): void => {
    saveCall.mutate(req, {
      onSuccess: (saved) => {
        toast.success(said(saved))
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }

  const remove = async (req: Req<R>, q: RemoveQuestion): Promise<void> => {
    const ok = await confirm({ title: q.title, body: q.body, confirmLabel: q.confirmLabel, tone: 'danger' })
    if (!ok) return
    removeCall.mutate(req, {
      onSuccess: () => {
        toast.success(q.done)
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }

  return { form, saving: saveCall.isPending, removing: removeCall.isPending, save, remove }
}
