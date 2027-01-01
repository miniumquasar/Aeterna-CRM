/**
 * The clients being onboarded: state and actions for OnboardingTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * intake domain.
 *
 * The channel: `clientOnboarding.list`, the open checklists of the clients
 * this person sees, read again when one changes on this PC. The switch above
 * the list narrows it here: everyone, those with something stalled, those
 * with something to look at, and those who are ready.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { OnboardingRow } from '@shared/contracts/onboarding'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { ALWAYS_READ } from './onboardingKit'

export const ONBOARDING_VIEWS = ['all', 'stalled', 'toVerify', 'ready'] as const
export type OnboardingView = (typeof ONBOARDING_VIEWS)[number]

const IN_VIEW: Record<OnboardingView, (row: OnboardingRow) => boolean> = { all: () => true, stalled: (r) => r.stalled.length > 0, toVerify: (r) => r.toVerify > 0, ready: (r) => r.ready }

export interface OnboardingTabState {
  /** Undefined while they are being read. */
  rows: OnboardingRow[] | undefined
  /** How many there are at all. */
  total: number
  view: OnboardingView
  setView: (view: OnboardingView) => void
  counts: Record<OnboardingView, number>
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  openClient: (row: OnboardingRow) => void
}

export function useOnboardingTab(): OnboardingTabState {
  const [view, setView] = useState<OnboardingView>('all')
  const found = useApiQuery('clientOnboarding.list', undefined, ALWAYS_READ)
  const queryClient = useQueryClient()
  useApiEvent('clientOnboarding.changed', () => void queryClient.invalidateQueries({ queryKey: ['clientOnboarding.list'] }))
  const all = found.data ?? []
  return {
    rows: found.data && all.filter(IN_VIEW[view]),
    total: all.length,
    view,
    setView,
    counts: Object.fromEntries(ONBOARDING_VIEWS.map((v) => [v, all.filter(IN_VIEW[v]).length])) as Record<OnboardingView, number>,
    problem: found.isError && !found.data ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    openClient: (row) => navigate('clientFile', { clientId: row.client.id, tab: 'onboarding' })
  }
}
