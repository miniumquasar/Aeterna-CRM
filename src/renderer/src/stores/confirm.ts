/**
 * The questions waiting for an answer, and the `confirmAction` API that asks
 * them:
 *
 *   if (await confirmAction({ title: 'Remove this contact?', confirmLabel: 'Remove contact', tone: 'danger' })) …
 *
 * The store lives here, outside the design system (GAP-UI-15, P3.51), so
 * `components/ui/Confirm.tsx` only draws the question it is given. Questions
 * are asked one at a time, in the order they came.
 */
import { useCallback, type ReactNode } from 'react'
import { create } from 'zustand'

/**
 * @prop title         The question, short: 'Remove this contact?'
 * @prop body          What happens, naming what goes.
 * @prop confirmLabel  The button that goes ahead, named for what it does: 'Remove contact'.
 * @prop cancelLabel   Defaults to 'Cancel'.
 * @prop tone          'danger' for something that removes or can't be undone.
 */
export interface ConfirmOptions {
  title: string
  body?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  tone?: 'default' | 'danger'
}

export interface PendingConfirm {
  id: number
  options: ConfirmOptions
  resolve: (answer: boolean) => void
}

const useConfirmStore = create<{ queue: PendingConfirm[]; push(p: PendingConfirm): void; done(id: number): void }>((set) => ({
  queue: [],
  push: (p) => set((s) => ({ queue: [...s.queue, p] })),
  done: (id) => set((s) => ({ queue: s.queue.filter((p) => p.id !== id) }))
}))

let nextId = 1

/** Asks the question; resolves true for the button that goes ahead, false otherwise. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => useConfirmStore.getState().push({ id: nextId++, options, resolve }))
}

/** The same, as a stable callback for components. */
export function useConfirm(): (options: ConfirmOptions) => Promise<boolean> {
  return useCallback((options: ConfirmOptions) => confirmAction(options), [])
}

/** The question on show (the oldest waiting), if any; re-renders when it changes. */
export function usePendingConfirm(): PendingConfirm | undefined {
  return useConfirmStore((s) => s.queue[0])
}

/** Answers a waiting question and takes it off the queue. */
export function answerConfirm(pending: PendingConfirm, answer: boolean): void {
  useConfirmStore.getState().done(pending.id)
  pending.resolve(answer)
}
