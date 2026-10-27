/**
 * Where the Work in progress screen was left (which entries, which client
 * and person, the search) and the dialog a link asked for, kept while the
 * app is open. Owned by the work domain.
 */
import { create } from 'zustand'
import type { WipEntry, WipView } from '@shared/contracts/work'

export type WipDialogRequest = { kind: 'new'; clientId?: number | null } | { kind: 'edit'; entry: WipEntry }

export interface WipState {
  show: WipView
  clientId: number | null
  personId: number | null
  search: string
  dialog: WipDialogRequest | null
  set(patch: Partial<Omit<WipState, 'set' | 'reset'>>): void
  reset(): void
}

const START = { show: 'unbilled' as WipView, clientId: null, personId: null, search: '', dialog: null }

export const useWipState = create<WipState>((set) => ({
  ...START,
  set: (patch) => set(patch),
  reset: () => set({ ...START })
}))
