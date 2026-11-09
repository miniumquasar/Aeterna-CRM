/**
 * The client file's identity confirmation and HMRC's suggestions, their
 * state and actions (07 §30.2, §27.1, §27.3, §27.4; OD-40): the business
 * HMRC returns for the client's VAT number (`hmrcSync.identity`), confirmed
 * once with **This is the client** (`hmrcSync.confirmIdentity`), and each
 * change HMRC's record suggests (`hmrcSync.suggestions`), applied one at a
 * time with the value the person was shown (`hmrcSync.applySuggestion`).
 * For a VAT number more than one live client holds, `chooseVatFiler` names
 * the client that files for it (`hmrcSync.chooseVatFiler`; managers and
 * partners, which main enforces). IdentityView.tsx and SuggestionsView.tsx
 * draw `identity` and `suggestions`; they hold no state of their own
 * (CLAUDE.md, State Separation).
 *
 *   const h = useHmrcIdentity(clientId)
 *   <IdentityView {...h.identity} />
 *   <SuggestionsView {...h.suggestions} />
 *
 * Every call is main's to allow: a refusal (a role, a name HMRC no longer
 * returns, a value that has changed, a write while read-only) comes back as
 * a toast with main's plain sentence (07 §26.3), and leaves what is shown as
 * it was.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Channel } from '@shared/ipc/contract'
import type { HmrcSuggestionId, HmrcSuggestionInfo } from '@shared/contracts/hmrc'
import { toast } from '@renderer/components/ui'
import { apiQueryKey, errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { CLIENT_QUERIES } from '@renderer/screens/clients/kit/ui'
import type { IdentityViewProps } from './IdentityView'
import type { SuggestionsViewProps } from './SuggestionsView'

/** The two reads this hook draws, read again after the identity is confirmed. */
export const HMRC_IDENTITY_QUERIES = ['hmrcSync.identity', 'hmrcSync.suggestions'] as const

/** What an applied suggestion or a named VAT filer can change on the client's file. */
export const HMRC_RECORD_QUERIES: readonly Channel[] = [...CLIENT_QUERIES, 'deadlines.forClient', 'deadlines.list', 'deadlines.summary']

export interface HmrcIdentityState {
  /** IdentityView's props. */
  identity: IdentityViewProps
  /** SuggestionsView's props. */
  suggestions: SuggestionsViewProps
  /** Names `filingClientId` as the client that files for a VAT number more than one live client holds (07 §27.4). */
  chooseVatFiler: (filingClientId: number) => void
  /** While the choice is being saved. */
  choosingVatFiler: boolean
}

export function useHmrcIdentity(clientId: number): HmrcIdentityState {
  const queryClient = useQueryClient()
  const identity = useApiQuery('hmrcSync.identity', { clientId })
  const suggestions = useApiQuery('hmrcSync.suggestions', { clientId })
  const confirmMutation = useApiMutation('hmrcSync.confirmIdentity', { invalidates: HMRC_IDENTITY_QUERIES })
  const applyMutation = useApiMutation('hmrcSync.applySuggestion', { invalidates: HMRC_RECORD_QUERIES })
  const chooseMutation = useApiMutation('hmrcSync.chooseVatFiler', { invalidates: [...HMRC_IDENTITY_QUERIES, ...HMRC_RECORD_QUERIES] })
  const [applying, setApplying] = useState<HmrcSuggestionId | null>(null)

  const confirm = async (businessName: string): Promise<void> => {
    try {
      await confirmMutation.mutateAsync({ clientId, businessName })
      toast.success('Confirmed as this client', { description: `HMRC’s record for ${businessName} can now update the client’s file, one previewed change at a time.` })
    } catch (err) {
      toast.error('The business couldn’t be confirmed', { description: errorMessage(err) })
    }
  }

  const apply = async (suggestion: HmrcSuggestionInfo): Promise<void> => {
    if (applying !== null) return
    setApplying(suggestion.id)
    try {
      const next = await applyMutation.mutateAsync({ clientId, id: suggestion.id, value: suggestion.value })
      queryClient.setQueryData(apiQueryKey('hmrcSync.suggestions', { clientId }), next)
      toast.success('Applied from HMRC', { description: `${suggestion.label}: ${suggestion.to ?? 'updated'}.` })
    } catch (err) {
      toast.error('The suggestion couldn’t be applied', { description: errorMessage(err) })
    } finally {
      setApplying(null)
    }
  }

  const chooseVatFiler = async (filingClientId: number): Promise<void> => {
    try {
      const r = await chooseMutation.mutateAsync({ clientId: filingClientId })
      toast.success('Filing client chosen', { description: r.message })
    } catch (err) {
      toast.error('The filing client couldn’t be chosen', { description: errorMessage(err) })
    }
  }

  const identityProps: IdentityViewProps = identity.isPending
    ? { state: 'loading' }
    : identity.isError
      ? { state: 'error', error: identity.error, retry: () => void identity.refetch(), retrying: identity.isFetching }
      : { state: 'ready', identity: identity.data, confirming: confirmMutation.isPending, onConfirm: (name) => void confirm(name) }

  const suggestionsProps: SuggestionsViewProps = suggestions.isPending
    ? { state: 'loading' }
    : suggestions.isError
      ? { state: 'error', error: suggestions.error, retry: () => void suggestions.refetch(), retrying: suggestions.isFetching }
      : { state: 'ready', suggestions: suggestions.data, applying, onApply: (s) => void apply(s) }

  return {
    identity: identityProps,
    suggestions: suggestionsProps,
    chooseVatFiler: (filingClientId) => void chooseVatFiler(filingClientId),
    choosingVatFiler: chooseMutation.isPending
  }
}
