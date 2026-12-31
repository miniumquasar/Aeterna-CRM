/**
 * Settings → Enquiries and messages: state and actions for
 * EnquiriesSectionView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the intake domain, with the messages domain's
 * senders.
 *
 * The channels:
 *  - `intake.settings`: how many days a lost enquiry and a held message are
 *    kept;
 *  - `intake.saveSettings` (partners): a shorter period that brings some due
 *    at once is answered with how many, and saved only once that is agreed to;
 *  - `messages.senders` and `messages.forgetSender`: the senders that are
 *    blocked, and those a client is offered first for; read again when a
 *    message is dealt with.
 *
 *   const e = useEnquiriesSection()
 *   if (e.state === 'ready') <EnquiriesSectionView {...e} />
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { IntakePeriods } from '@shared/contracts/intake'
import type { MessageSender } from '@shared/contracts/messages'
import { LOST_ENQUIRY_DAYS } from '@shared/domain/intake'
import { HELD_MESSAGE_DAYS } from '@shared/domain/messages'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { useConfirm } from '@renderer/stores/confirm'
import { useActor } from '@renderer/stores/session'
import { toast } from '@renderer/stores/toast'

/** What a changed period makes stale: itself, and every day something is erased on. */
const PERIOD_QUERIES: readonly Channel[] = ['intake.settings', 'enquiries.list', 'enquiries.get', 'messages.held', 'messages.get']
const LIMITS: Record<keyof IntakePeriods, { min: number; max: number }> = { lostDays: LOST_ENQUIRY_DAYS, heldDays: HELD_MESSAGE_DAYS }

/** What a shorter period erases, in words. */
export function dueWords({ enquiries, messages }: { enquiries: number; messages: number }): string {
  const parts = [enquiries > 0 ? plural(enquiries, 'lost enquiry', 'lost enquiries') : null, messages > 0 ? plural(messages, 'waiting message') : null].filter(Boolean)
  const one = enquiries + messages === 1
  return `${parts.join(' and ')} ${one ? 'has' : 'have'} been kept longer than that already. ${one ? 'It is' : 'They are'} erased within a day, for good.`
}

export interface EnquiriesSectionReady {
  state: 'ready'
  /** Whether this person may change the periods: a partner. */
  mayChange: boolean
  /** The boxes, as typed. */
  days: Record<keyof IntakePeriods, string>
  setDays: (period: keyof IntakePeriods, text: string) => void
  limits: typeof LIMITS
  error: (period: keyof IntakePeriods) => string | null
  problem: string | null
  /** Something was typed that isn't saved. */
  changed: boolean
  saving: boolean
  save: () => void
  /** Undefined while they are being read. */
  senders: MessageSender[] | undefined
  sendersProblem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  forget: (sender: MessageSender) => void
  forgetting: boolean
}

export type EnquiriesSectionState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | EnquiriesSectionReady

export function useEnquiriesSection(): EnquiriesSectionState {
  const mayChange = roleAtLeast(useActor()?.role, 'partner')
  const periods = useApiQuery('intake.settings', undefined)
  const senders = useApiQuery('messages.senders', undefined)
  const queryClient = useQueryClient()
  useApiEvent('messages.changed', () => void queryClient.invalidateQueries({ queryKey: ['messages.senders'] }))
  const confirm = useConfirm()
  const refusals = useFormErrors()
  const saving = useApiMutation('intake.saveSettings', { invalidates: PERIOD_QUERIES })
  const forgetting = useApiMutation('messages.forgetSender', { invalidates: ['messages.senders', 'messages.candidates'] })
  const [typed, setTyped] = useState<Partial<Record<keyof IntakePeriods, string>>>({})
  const [wrong, setWrong] = useState<Partial<Record<keyof IntakePeriods, string>>>({})

  if (periods.isError) return { state: 'error', error: periods.error, retry: () => void periods.refetch(), retrying: periods.isFetching }
  if (!periods.data) return { state: 'loading' }
  const now = periods.data
  const days = { lostDays: typed.lostDays ?? String(now.lostDays), heldDays: typed.heldDays ?? String(now.heldDays) }

  const save = async (): Promise<void> => {
    const next: Partial<IntakePeriods> = {}
    const bad: typeof wrong = {}
    for (const period of ['lostDays', 'heldDays'] as const) {
      const { min, max } = LIMITS[period]
      const n = /^\d{1,4}$/.test(days[period].trim()) ? Number(days[period]) : NaN
      if (n >= min && n <= max) next[period] = n
      else bad[period] = `Enter a number of days from ${min} to ${max}.`
    }
    setWrong(bad)
    if (Object.keys(bad).length > 0) return
    refusals.reset()
    try {
      const answer = await saving.mutateAsync(next)
      if ('confirm' in answer) {
        if (!(await confirm({ title: 'Erase some of them now?', body: dueWords(answer.confirm), confirmLabel: 'Save and erase', tone: 'danger' }))) return
        await saving.mutateAsync({ ...next, confirm: true })
      }
      setTyped({})
      toast.success('Saved')
    } catch (err) {
      refusals.fail(err)
    }
  }

  return {
    state: 'ready',
    mayChange,
    days,
    setDays: (period, text) => {
      setTyped((before) => ({ ...before, [period]: text }))
      setWrong(({ [period]: _gone, ...rest }) => rest)
      refusals.clear(period)
    },
    limits: LIMITS,
    error: (period) => wrong[period] ?? refusals.errors[period] ?? null,
    problem: refusals.problem,
    changed: days.lostDays !== String(now.lostDays) || days.heldDays !== String(now.heldDays),
    saving: saving.isPending,
    save: () => void save(),
    senders: senders.data,
    sendersProblem: senders.isError ? { error: senders.error, retry: () => void senders.refetch(), retrying: senders.isFetching } : null,
    forget: (sender) => {
      const blocked = sender.rule === 'blocked'
      forgetting.mutate(
        { id: sender.id },
        {
          onSuccess: () => toast.success(blocked ? `${sender.address} is unblocked` : `${sender.address} is forgotten`, { description: blocked ? 'Their next message waits on the review list.' : 'Nobody is offered first for their next message.' }),
          onError: (err) => toast.error(blocked ? 'The sender wasn’t unblocked' : 'The sender wasn’t forgotten', { description: errorMessage(err) })
        }
      )
    },
    forgetting: forgetting.isPending
  }
}
