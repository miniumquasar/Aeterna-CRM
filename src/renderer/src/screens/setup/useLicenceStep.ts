/**
 * The first-run wizard's Trial or licence step: state and actions for
 * LicenceStepView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the licence domain.
 *
 * The channels:
 *  - `licence.status` (through useLicenceStatus()): the licence on this PC,
 *    whether its trial was chosen or used, and whether keys can be checked;
 *  - `licence.chooseTrial`: start the 60-day free trial, recorded so the
 *    wizard knows the step is done, with its toasts, invalidating through
 *    LICENCE_TRIAL_QUERIES, then on to the next step.
 *
 * Also here: whether the trial on this PC is already used (then only the key
 * is offered) or already chosen (then Continue just carries on), the card
 * chosen, and the wizard's Back, Skip and Continue. Entering a key is
 * KeyEntry's own (components/licence/KeyEntry.tsx), which invalidates for
 * itself.
 *
 *   const s = useLicenceStep({ next, back, isFirst })
 *   <LicenceStepView {...s} />
 */
import { useState } from 'react'
import type { LicenceStatus } from '@shared/contracts/licence'
import { formatCivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { useLicenceStatus } from '@renderer/components/licence/useLicence'
import { toast } from '@renderer/components/ui'
import { useApiMutation, type ApiCallError } from '@renderer/lib/api'
import type { SetupStepProps } from './steps'

/** What starting the trial makes stale: the licence's status, and the wizard's, which records the step as done. */
export const LICENCE_TRIAL_QUERIES: readonly Channel[] = ['licence.status', 'setup.status']

/** The two cards: start (or carry on with) the free trial, or enter a licence key. */
export type LicenceChoice = 'trial' | 'key'

export interface LicenceStepState {
  /** The licence is being read for the first time. */
  loading: boolean
  /** The licence couldn't be read, with its error and a way to ask again. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The licence's status, once read. */
  licence: LicenceStatus | undefined
  /** The free trial on this PC is over, so only the key is offered. */
  trialUsed: boolean
  /** The free trial was chosen before (recorded), so its button just carries on. */
  trialChosen: boolean
  /** The card chosen. */
  choice: LicenceChoice
  choose: (choice: LicenceChoice) => void
  /** The trial is being started. */
  starting: boolean
  /** Start the free trial and move on, or, once it was chosen, just move on. */
  startTrial: () => void
  /** On to the next step: Continue, Skip for now, or once a key is entered. */
  next: () => void
  back: () => void
  /** Back is disabled on the first step that can be shown. */
  isFirst: boolean
}

export function useLicenceStep({ next, back, isFirst }: Pick<SetupStepProps, 'next' | 'back' | 'isFirst'>): LicenceStepState {
  const status = useLicenceStatus()
  const s = status.data
  // The trial always comes first, so grace and read-only both mean it is over.
  const trialUsed = s?.state === 'trial_expired' || s?.state === 'expired' || s?.state === 'grace'
  const trialChosen = !!s?.trialChosenAt
  // Until a card is picked, the key on a PC whose trial is used, the trial otherwise.
  const [picked, setPicked] = useState<LicenceChoice | null>(null)
  const start = useApiMutation('licence.chooseTrial', {
    invalidates: LICENCE_TRIAL_QUERIES,
    onSuccess: (after) => {
      toast.success('The free trial is on', { description: `Every feature until ${formatCivilDate(after.validUntil)}.` })
      next()
    },
    onError: (err) => void toast.error('The trial couldn’t be started', { description: err.message })
  })

  return {
    loading: status.isPending,
    problem: status.isError ? { error: status.error, retry: () => void status.refetch(), retrying: status.isFetching } : null,
    licence: s,
    trialUsed,
    trialChosen,
    choice: picked ?? (trialUsed ? 'key' : 'trial'),
    choose: setPicked,
    starting: start.isPending,
    startTrial: () => (trialChosen ? next() : start.mutate(undefined)),
    next,
    back,
    isFirst
  }
}
