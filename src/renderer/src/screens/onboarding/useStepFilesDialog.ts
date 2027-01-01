/**
 * Choosing files of the client's to put on a step: state and actions for
 * StepFilesDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the intake domain.
 *
 * The channel: `files.list`, the client's files. Those that are missing from
 * their folder, and those that are on the step already, aren't offered.
 */
import { useState } from 'react'
import type { ClientFile } from '@shared/contracts/files'
import type { OnboardingStep } from '@shared/contracts/onboarding'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'

export interface StepFilesDialogProps {
  clientId: number
  step: OnboardingStep
  /** Puts them on the step. */
  put: (fileIds: number[]) => void
  busy: boolean
  onClose: () => void
}

export interface StepFilesDialogState {
  /** The step's name. */
  label: string
  /** The newest first, and those the search finds. */
  files: readonly ClientFile[]
  loading: boolean
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  search: string
  setSearch: (text: string) => void
  ticked: ReadonlySet<number>
  toggle: (id: number) => void
  put: () => void
  busy: boolean
  onClose: () => void
}

export function useStepFilesDialog({ clientId, step, put, busy, onClose }: StepFilesDialogProps): StepFilesDialogState {
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set())
  const [search, setSearch] = useState('')
  const list = useApiQuery('files.list', { clientId })
  const there = new Set(step.files.map((f) => f.fileId))
  const words = search.toLocaleLowerCase('en-GB').split(/\s+/).filter(Boolean)
  return {
    label: step.label,
    files: (list.data?.files ?? [])
      .filter((f) => f.state !== 'missing' && !there.has(f.id) && words.every((w) => `${f.fileName} ${f.folder}`.toLocaleLowerCase('en-GB').includes(w)))
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt)),
    loading: list.isLoading,
    problem: list.isError && !list.data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    search,
    setSearch,
    ticked,
    toggle: (id) => setTicked((before) => new Set(before.has(id) ? [...before].filter((x) => x !== id) : [...before, id])),
    put: () => put([...ticked]),
    busy,
    onClose
  }
}
