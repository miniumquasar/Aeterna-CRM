/**
 * A client's onboarding checklist: state and actions for
 * ClientOnboardingTabView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the intake domain.
 *
 * The channels: `clientOnboarding.get`, read again when it changes on this
 * PC; `.setStep`, `.addFiles`, `.removeFile` and `.finish`. What takes a
 * reason (a step that isn't needed, making the client Active early) and what
 * takes files is asked for in a dialog, which this says is open.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ClientOnboarding, OnboardingStep, OnboardingStepFile } from '@shared/contracts/onboarding'
import type { StepKind, StepState } from '@shared/domain/onboarding'
import { useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { currentSwitches } from '@renderer/lib/switches'
import { CLIENT_QUERIES } from '@renderer/screens/clients/kit/ui'
import { navigate } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { ALWAYS_READ, ONBOARDING_QUERIES } from './onboardingKit'

/** The dialog that is open: why a step isn't needed, the files to put on one, or why the client is made active now. */
export type OnboardingAsk = { what: 'notNeeded'; step: OnboardingStep } | { what: 'files'; step: OnboardingStep } | { what: 'finish' }

/** The tab a step the app reads off the record is settled on. */
const SETTLED_ON: Partial<Record<StepKind, { tab: string; words: string }>> = {
  engagement_letter: { tab: 'overview', words: 'Open the client’s details' },
  aml: { tab: 'aml', words: 'Open the AML tab' },
  authorisation: { tab: 'references', words: 'Open the References tab' }
}

export interface ClientOnboardingTabState {
  /** Undefined while it is read; null when the client never had one. */
  onboarding: ClientOnboarding | null | undefined
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** Files can be put on a step: client folders are switched on. */
  withFiles: boolean
  set: (step: OnboardingStep, state: StepState) => void
  /** Puts files on a step at once. */
  put: (step: OnboardingStep, fileIds: number[]) => void
  takeOff: (file: OnboardingStepFile) => void
  openFile: (file: OnboardingStepFile) => void
  /** The way to where the app reads a step from; null for one a person settles. */
  elsewhere: (step: OnboardingStep) => { words: string; go: () => void } | null
  finish: () => void
  asked: OnboardingAsk | null
  ask: (ask: OnboardingAsk) => void
  closeAsk: () => void
  /** The dialog's answer. Resolves to a refusal in words, or null when it is done. */
  answer: (reason: string) => Promise<string | null>
  busy: boolean
}

export function useClientOnboardingTab(clientId: number): ClientOnboardingTabState {
  const read = useApiQuery('clientOnboarding.get', { clientId }, ALWAYS_READ)
  const queryClient = useQueryClient()
  useApiEvent('clientOnboarding.changed', () => void queryClient.invalidateQueries({ queryKey: ['clientOnboarding.get'] }))
  const setStep = useApiMutation('clientOnboarding.setStep', { invalidates: ONBOARDING_QUERIES })
  const addFiles = useApiMutation('clientOnboarding.addFiles', { invalidates: ONBOARDING_QUERIES })
  const removeFile = useApiMutation('clientOnboarding.removeFile', { invalidates: ONBOARDING_QUERIES })
  const finish = useApiMutation('clientOnboarding.finish', { invalidates: [...ONBOARDING_QUERIES, ...CLIENT_QUERIES] })
  const open = useApiMutation('files.open')
  const [asked, setAsked] = useState<OnboardingAsk | null>(null)
  const failed = (title: string) => (err: ApiCallError): void => void toast.error(title, { description: err.message })
  const done = (): void => void toast.success('The client is active', { description: 'Their onboarding checklist stays here.' })

  return {
    onboarding: read.data,
    problem: read.isError && read.data === undefined ? { error: read.error, retry: () => void read.refetch(), retrying: read.isFetching } : null,
    withFiles: currentSwitches().clientFolders,
    set: (step, state) => setStep.mutate({ id: step.id, state }, { onError: failed(`“${step.label}” wasn’t changed`) }),
    put: (step, fileIds) => addFiles.mutate({ id: step.id, fileIds }, { onSuccess: () => setAsked(null), onError: failed(`Nothing was put on “${step.label}”`) }),
    takeOff: (file) => removeFile.mutate({ id: file.id }, { onError: failed(`${file.name} wasn’t taken off`) }),
    openFile: (file) => file.fileId !== null && open.mutate({ id: file.fileId }, { onError: failed(`${file.name} couldn’t be opened`) }),
    elsewhere: (step) => {
      if (step.kind === 'record') return { words: 'Open Onboarding gaps', go: () => navigate('onboardingGaps') }
      const at = SETTLED_ON[step.kind]
      return at ? { words: at.words, go: () => navigate('clientFile', { clientId, tab: at.tab }) } : null
    },
    finish: () => finish.mutate({ clientId }, { onSuccess: done, onError: failed('The client wasn’t made active') }),
    asked,
    ask: setAsked,
    closeAsk: () => setAsked(null),
    answer: async (reason) => {
      if (!asked || asked.what === 'files') return null
      try {
        if (asked.what === 'finish') {
          await finish.mutateAsync({ clientId, reason })
          done()
        } else await setStep.mutateAsync({ id: asked.step.id, state: 'not_needed', reason })
        setAsked(null)
        return null
      } catch (err) {
        return (err as ApiCallError).message
      }
    },
    busy: setStep.isPending || addFiles.isPending || removeFile.isPending || finish.isPending
  }
}
