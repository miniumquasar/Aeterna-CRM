/**
 * The dialog a link asked Billing to open (an invoice from Go to…, a new
 * invoice or receipt for a client), kept in a store so a route change can
 * ask for it without a render-time side effect. Owned by the work domain.
 */
import { create } from 'zustand'
import type { ReceiptRow } from '@shared/contracts/work'
import type { InvoicePrefill } from './InvoiceEditor'

export type BillingDialogRequest = { kind: 'invoice'; id: number } | { kind: 'newInvoice'; prefill?: InvoicePrefill } | { kind: 'receipt'; receipt: ReceiptRow | null; prefill?: { clientId?: number | null; invoiceId?: number | null } } | { kind: 'settings' }

export interface BillingState {
  dialog: BillingDialogRequest | null
  set(patch: Partial<Omit<BillingState, 'set' | 'reset'>>): void
  reset(): void
}

export const useBillingState = create<BillingState>((set) => ({
  dialog: null,
  set: (patch) => set(patch),
  reset: () => set({ dialog: null })
}))
