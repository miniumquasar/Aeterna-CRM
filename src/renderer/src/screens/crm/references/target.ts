import { create } from 'zustand'

/** Which client the References screen should open on (set by other screens before navigating). */
export const useReferenceTarget = create<{ clientRef: string | null; setClientRef: (clientRef: string | null) => void }>((set) => ({
  clientRef: null,
  setClientRef: (clientRef) => set({ clientRef })
}))
