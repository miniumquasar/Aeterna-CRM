/**
 * Where Communications was left (the search, the filter, the tab), kept
 * while the app is open, so coming back from a client file finds it as it
 * was; and the dialog a link asked for. Owned by the comms domain.
 */
import { create } from 'zustand'
import type { CommChannel, ConversationFilter } from '@shared/contracts/comms'

/** The dialog a link asked for: write an email or WhatsApp message, or log a call, meeting or note. */
export type CommsDialogRequest = { kind: 'compose'; mode: 'email' | 'whatsapp'; clientId: number } | { kind: 'log'; channel: CommChannel; clientId: number }

export interface CommsState {
  search: string
  filter: ConversationFilter
  tab: 'conversations' | 'templates'
  dialog: CommsDialogRequest | null
  set(patch: Partial<Omit<CommsState, 'set' | 'reset'>>): void
  reset(): void
}

const START = { search: '', filter: 'all' as const, tab: 'conversations' as const, dialog: null }

export const useCommsState = create<CommsState>((set) => ({
  ...START,
  set: (patch) => set(patch),
  reset: () => set({ ...START })
}))
