/**
 * Clients in Go to… (Ctrl+K): found by name, trading name or another name,
 * code, company number, a reference, or a person at the client — the same
 * search as the client list. A client the practice no longer acts for says
 * so (Former client, Ceased, Dissolved). Owned by the clients domain.
 */
import { FolderOpen, FolderX } from 'lucide-react'
import { CLIENT_TYPE_LABELS } from '@shared/contracts/clients'
import { call } from '@renderer/lib/api'
import type { SearchProvider, SearchResult } from '@renderer/navigation/searchProviders'

export const clientsSearchProvider: SearchProvider = {
  id: 'clients',
  heading: 'Clients',
  minQueryLength: 1,
  async search(query): Promise<readonly SearchResult[]> {
    const text = query.trim()
    if (!text) return []
    // A failed search (signed out, the main process busy) throws, so Go to…
    // says so under the heading and still shows the other providers' results.
    const found = await call('clients.search', { query: text, limit: 8 })
    return found.map((c) => ({
      id: `clients:${c.id}`,
      title: c.name,
      subtitle: [c.noLonger, c.matchedOn ?? CLIENT_TYPE_LABELS[c.type]].filter(Boolean).join(' · '),
      icon: c.noLonger ? FolderX : FolderOpen,
      hint: c.code,
      perform: (ctx) => ctx.navigate('clientFile', { clientId: c.id })
    }))
  }
}
