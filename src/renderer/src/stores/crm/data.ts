import { create } from 'zustand'
import type { Client, ClientAR } from '@shared/types'

/**
 * Data Store — an in-memory cache of the shared client list plus the two
 * denormalized indices the list UI reads on every render.
 *
 * - `clients`              — the full client list (raw Client rows from
 *                            SQLite).
 * - `arMap`                — client_ref → amount owed, in whole pence, for
 *                            the client list's balance column.
 * - `overdueClientRefs`    — client_refs owing money past its due date
 *                            (the "Late-Paying" filter).
 *
 * The fetch is network-style idempotent — callers can hit `fetchClients()`
 * on every mount and it'll only fire an IPC round-trip if the cache is
 * stale. `invalidateClients()` flips the stale flag after a mutation.
 */

interface DataState {
  clients: Client[]
  arMap: Map<string, number>
  overdueClientRefs: Set<string>
  clientsLoaded: boolean

  fetchClients: (force?: boolean) => Promise<void>
  invalidateClients: () => void
}

export const useDataStore = create<DataState>((set, get) => ({
  clients: [],
  arMap: new Map(),
  overdueClientRefs: new Set(),
  clientsLoaded: false,

  fetchClients: async (force = false) => {
    if (get().clientsLoaded && !force) return

    try {
      const [clients, arList] = await Promise.all([
        window.api.getClients(),
        window.api.getAllClientAR().catch((): ClientAR[] => [])
      ])

      const arMap = new Map<string, number>()
      const overdueClientRefs = new Set<string>()
      for (const ar of arList) {
        if (!ar.client_ref) continue
        arMap.set(ar.client_ref, ar.outstanding_pence)
        if (ar.overdue_pence > 0) overdueClientRefs.add(ar.client_ref)
      }

      set({ clients, arMap, overdueClientRefs, clientsLoaded: true })
    } catch (err) {
      console.error('[DataStore] fetchClients failed:', err)
    }
  },

  invalidateClients: () => set({ clientsLoaded: false })
}))
