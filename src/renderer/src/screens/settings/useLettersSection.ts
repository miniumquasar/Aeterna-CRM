/**
 * Settings → Proposals and letters: state and actions for
 * LettersSectionView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the intake domain.
 *
 * The channels: `letters.settings`, the fee table, the wording of each kind,
 * whether fees are before VAT and how long a proposal stays open; and
 * `letters.saveSettings` (partners), which takes the parts that changed: the
 * whole fee table when a line of it is moved, changed, added or gone.
 */
import { useState } from 'react'
import type { LetterSettings, SaveLetterSettings } from '@shared/contracts/letters'
import { LETTER_LIMITS, blanksIn, type FeeItem, type LetterKind, type LetterWording } from '@shared/domain/letters'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useActor } from '@renderer/stores/session'
import { toast } from '@renderer/stores/toast'

/** What a change makes stale: the settings, and what a new letter starts with. */
const SETTINGS_QUERIES: readonly Channel[] = ['letters.settings', 'letters.start']

/** The dialog that is open: a line of the fee table ('new' for one being added), or the wording of a kind. */
export type LettersEditing = { what: 'fee'; fee: FeeItem | 'new' } | { what: 'wording'; kind: LetterKind }

export interface LettersSectionReady {
  state: 'ready'
  /** Whether this person may change them: a partner. */
  mayChange: boolean
  settings: LetterSettings
  /** The kinds whose wording still has a blank to fill in. */
  unwritten: ReadonlySet<LetterKind>
  move: (fee: FeeItem, by: -1 | 1) => void
  editing: LettersEditing | null
  edit: (what: LettersEditing) => void
  closeEdit: () => void
  /** Saves the fee table as the dialog gives it. Throws the refusal. */
  saveFees: (fees: FeeItem[]) => Promise<void>
  /** Saves the wording of a kind. Throws the refusal. */
  saveWording: (kind: LetterKind, wording: LetterWording) => Promise<void>
  setPlusVat: (on: boolean) => void
  /** The box, as typed. */
  days: string
  setDays: (text: string) => void
  limits: { min: number; max: number }
  daysError: string | null
  daysChanged: boolean
  saveDays: () => void
  saving: boolean
}

export type LettersSectionState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | LettersSectionReady

export function useLettersSection(): LettersSectionState {
  const mayChange = roleAtLeast(useActor()?.role, 'partner')
  const found = useApiQuery('letters.settings', undefined)
  const saving = useApiMutation('letters.saveSettings', { invalidates: SETTINGS_QUERIES })
  const [editing, setEditing] = useState<LettersEditing | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [daysError, setDaysError] = useState<string | null>(null)

  if (found.isError && !found.data) return { state: 'error', error: found.error, retry: () => void found.refetch(), retrying: found.isFetching }
  if (!found.data) return { state: 'loading' }
  const now = found.data
  const days = typed ?? String(now.openDays)
  const limits = LETTER_LIMITS.days
  const saved = async (change: SaveLetterSettings): Promise<void> => {
    await saving.mutateAsync(change)
    setEditing(null)
  }
  const quietly = (change: SaveLetterSettings, wrong: string): void => saving.mutate(change, { onError: (err) => toast.error(wrong, { description: errorMessage(err) }) })

  return {
    state: 'ready',
    mayChange,
    settings: now,
    unwritten: new Set((Object.keys(now.wording) as LetterKind[]).filter((kind) => blanksIn(`${now.wording[kind].title}\n${now.wording[kind].body}`) > 0)),
    move: (fee, by) => {
      const from = now.fees.findIndex((f) => f.key === fee.key)
      const fees = now.fees.filter((f) => f.key !== fee.key)
      fees.splice(from + by, 0, fee)
      quietly({ fees }, `“${fee.label}” wasn’t moved`)
    },
    editing,
    edit: setEditing,
    closeEdit: () => setEditing(null),
    saveFees: (fees) => saved({ fees }),
    saveWording: (kind, wording) => saved({ wording: { [kind]: wording } }),
    setPlusVat: (plusVat) => quietly({ plusVat }, 'It wasn’t changed'),
    days,
    setDays: (text) => {
      setTyped(text)
      setDaysError(null)
    },
    limits,
    daysError,
    daysChanged: days.trim() !== String(now.openDays),
    saveDays: () => {
      const openDays = /^\d{1,3}$/.test(days.trim()) ? Number(days) : NaN
      if (!(openDays >= limits.min && openDays <= limits.max)) return setDaysError(`Enter a number of days from ${limits.min} to ${limits.max}.`)
      saving.mutate(
        { openDays },
        {
          onSuccess: () => {
            setTyped(null)
            toast.success('Saved')
          },
          onError: (err) => setDaysError(errorMessage(err))
        }
      )
    },
    saving: saving.isPending
  }
}
