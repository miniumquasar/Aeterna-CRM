/**
 * Chasers due: state and actions for ChasersTabView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the intake domain.
 *
 * The channels: `clientOnboarding.chasers`, the clients being onboarded who
 * are to be asked again, read again when a checklist changes on this PC; and
 * `clientOnboarding.asked`, once a reminder has gone, or when a person says
 * that they asked some other way. The reminder itself is written in the
 * comms domain's dialog, from the practice's Onboarding reminder template
 * with what the client owes filled in, and a person sends it.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { OnboardingChaser } from '@shared/contracts/onboarding'
import { useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import type { ComposeMode } from '@renderer/screens/comms/ComposeDialog'
import { ALWAYS_READ, ONBOARDING_QUERIES } from './onboardingKit'

export interface ChasersTabState {
  /** Undefined while they are being read. */
  chasers: OnboardingChaser[] | undefined
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  openClient: (chaser: OnboardingChaser) => void
  /** The reminder that is being written. */
  writing: { chaser: OnboardingChaser; mode: ComposeMode } | null
  write: (chaser: OnboardingChaser, mode: ComposeMode) => void
  closeWriting: () => void
  /** They were asked: by the reminder that has just gone, or some other way. */
  asked: (chaser: OnboardingChaser) => void
  busy: boolean
}

export function useChasersTab(): ChasersTabState {
  const found = useApiQuery('clientOnboarding.chasers', undefined, ALWAYS_READ)
  const queryClient = useQueryClient()
  useApiEvent('clientOnboarding.changed', () => void queryClient.invalidateQueries({ queryKey: ['clientOnboarding.chasers'] }))
  const note = useApiMutation('clientOnboarding.asked', { invalidates: ONBOARDING_QUERIES })
  const [writing, setWriting] = useState<ChasersTabState['writing']>(null)
  return {
    chasers: found.data,
    problem: found.isError && !found.data ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    openClient: (chaser) => navigate('clientFile', { clientId: chaser.client.id, tab: 'onboarding' }),
    writing,
    write: (chaser, mode) => setWriting({ chaser, mode }),
    closeWriting: () => setWriting(null),
    asked: (chaser) => note.mutate({ clientId: chaser.client.id, stepIds: chaser.steps.map((s) => s.id) }, { onError: (err) => toast.error('That they were asked wasn’t noted', { description: err.message }) }),
    busy: note.isPending
  }
}
