/**
 * The toasts on show, and the `toast` API that adds them:
 *
 *   toast.success('Client saved')
 *   toast.error('The backup couldn’t be made', { description: err.message })
 *
 * The store lives here, outside the design system (GAP-UI-15, P3.50), so
 * `components/ui/Toast.tsx` only draws what it is given. At most five are
 * kept; the oldest goes first. The toast's types are ToastStack's prop types,
 * defined in `components/ui/Toast.tsx` and handed on from here, so their
 * importers take them from the store as before (P3.170t).
 */
import { create } from 'zustand'
import type { ToastItem, ToastOptions, ToastTone } from '../components/ui/Toast'

export type { ToastItem, ToastOptions, ToastTone }

const useToastStore = create<{ items: ToastItem[]; add(t: ToastItem): void; remove(id: number): void }>((set) => ({
  items: [],
  add: (t) => set((s) => ({ items: [...s.items.slice(-4), t] })),
  remove: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) }))
}))

let nextId = 1

function show(tone: ToastTone, message: string, options: ToastOptions = {}): number {
  const id = nextId++
  useToastStore.getState().add({ id, tone, message, ...options })
  return id
}

export const toast = {
  success: (message: string, options?: ToastOptions) => show('success', message, options),
  info: (message: string, options?: ToastOptions) => show('info', message, options),
  warning: (message: string, options?: ToastOptions) => show('warning', message, options),
  error: (message: string, options?: ToastOptions) => show('error', message, options),
  dismiss: (id: number) => useToastStore.getState().remove(id)
}

/** The toasts on show, oldest first; re-renders when one comes or goes. */
export function useToasts(): ToastItem[] {
  return useToastStore((s) => s.items)
}

/** Test-only: empties the store, so one test's toasts never reach the next (tests/helpers/renderer-setup.ts). */
export function resetToastsForTests(): void {
  useToastStore.setState({ items: [] })
}
