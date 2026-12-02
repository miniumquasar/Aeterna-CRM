/**
 * "Update the client from Companies House": state and actions for
 * UpdateFromCompaniesHouseDialogView.tsx, which draws what this returns
 * (03_UI_Spec §7.1, OD-2 strict). Owned by the integrations domain.
 *
 * The channels:
 *  - `companiesHouse.preview`: what the register says against what the
 *    client record holds, field by field, read afresh each time the dialog
 *    opens and not retried on its own (Try again reads it again);
 *  - `companiesHouse.applyToClient`: brings in the ticked fields as the
 *    person's own change, with its toasts, invalidating through
 *    CH_APPLY_QUERIES; the client's deadlines follow, and the dialog closes
 *    once it has worked.
 *
 * Also here: which fields are ticked. Only fields that differ can be chosen;
 * until the person ticks something, those that differ are ticked, except the
 * name (the practice's own spelling usually stands).
 *
 *   const s = useUpdateFromCompaniesHouseDialog(clientId, clientName, onClose)
 *   <UpdateFromCompaniesHouseDialogView {...s} />
 */
import { useState } from 'react'
import type { ChUpdateFieldId, ChUpdatePreview } from '@shared/contracts/integrations'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { COMPANIES_HOUSE_QUERIES } from './kit'

/** Refreshed once a client is updated from the register: the Companies House reads, and the client's registers and onboarding gaps, which the record feeds. */
export const CH_APPLY_QUERIES: readonly Channel[] = [...COMPANIES_HOUSE_QUERIES, 'clients.registers', 'onboarding.forClient']

export interface UpdateFromCompaniesHouseDialogState {
  /** The client's name, as the dialog words it. */
  clientName: string
  /** Close the dialog (Cancel, Escape, or once the update has worked). */
  onClose: () => void
  /** Companies House is still being read. */
  loading: boolean
  /** The register couldn't be read. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** What the register says against the record, once it has come. */
  preview: ChUpdatePreview | undefined
  /** No field differs: the record already matches Companies House. */
  nothingToChange: boolean
  /** The fields ticked to bring in. */
  chosen: ReadonlySet<ChUpdateFieldId>
  /** Tick or untick a field. */
  toggle: (field: ChUpdateFieldId, on: boolean) => void
  /** The update is being applied. */
  applying: boolean
  /** Bring in what is ticked (nothing happens while nothing is). */
  apply: () => void
}

export function useUpdateFromCompaniesHouseDialog(clientId: number, clientName: string, onClose: () => void): UpdateFromCompaniesHouseDialogState {
  const preview = useApiQuery('companiesHouse.preview', { clientId }, { staleTime: 0, retry: false })
  // null until the person ticks something: the fields that differ (but not the name) are ticked to begin with.
  const [ticked, setTicked] = useState<Set<ChUpdateFieldId> | null>(null)
  const chosen = ticked ?? new Set<ChUpdateFieldId>((preview.data?.fields ?? []).filter((f) => f.changes && f.field !== 'name').map((f) => f.field))
  const apply = useApiMutation('companiesHouse.applyToClient', {
    invalidates: CH_APPLY_QUERIES,
    onSuccess: (r) => {
      toast.success(r.applied.length ? `${clientName} updated from Companies House` : 'Nothing to change', { description: r.applied.length && (r.deadlines.added || r.deadlines.removed || r.deadlines.updated) ? `Deadlines worked out again: ${r.deadlines.added} added, ${r.deadlines.removed} removed, ${r.deadlines.updated} changed.` : undefined })
      onClose()
    },
    onError: (e) => toast.error('The client couldn’t be updated', { description: e.message })
  })

  return {
    clientName,
    onClose,
    loading: preview.isPending,
    problem: preview.isError ? { error: preview.error, retry: () => void preview.refetch(), retrying: preview.isFetching } : null,
    preview: preview.data,
    nothingToChange: !(preview.data?.fields ?? []).some((f) => f.changes),
    chosen,
    toggle: (field, on) => {
      const next = new Set(chosen)
      if (on) next.add(field)
      else next.delete(field)
      setTicked(next)
    },
    applying: apply.isPending,
    apply: () => {
      if (chosen.size) apply.mutate({ clientId, fields: [...chosen] })
    }
  }
}
