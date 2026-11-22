/**
 * The toasts on show, and the `toast` API that adds them:
 *
 *   toast.success('Client saved')
 *   toast.error('The backup couldn’t be made', { description: err.message })
 *
 * The store lives here, outside the design system (GAP-UI-15, P3.50), so
 * `components/ui/Toast.tsx` only draws what it is given. At most five are
 * kept; the oldest goes first.
 */
import { create } from 'zustand'

export type ToastTone = 'success' | 'info' | 'warning' | 'error'

/**
 * @prop description A second line.
 * @prop durationMs  How long it shows; 0 keeps it until dismissed. Defaults to 5,000 (errors 9,000).
 * @prop action      One button, e.g. { label: 'Undo', onClick }.
 */
export interface ToastOptions {
  description?: string
  durationMs?: number
  action?: { label: string; onClick: () => void }
}

export interface ToastItem extends ToastOptions {
  id: number
  tone: ToastTone
  message: string
}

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
