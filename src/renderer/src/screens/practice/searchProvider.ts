/**
 * References in Go to…: whose reference is this? A UTR, VAT number, company
 * number, PAYE or Accounts Office reference, a further reference or one of
 * the practice's own, typed in however it is spaced, finds the client (or
 * the practice) it belongs to. Owned by the references domain.
 */
import { Building, FolderOpen, FolderX } from 'lucide-react'
import { LOOKUP_MIN_LENGTH } from '@shared/contracts/references'
import { call } from '@renderer/lib/api'
import type { SearchProvider, SearchResult } from '@renderer/navigation/searchProviders'

export const referencesSearchProvider: SearchProvider = {
  id: 'references',
  heading: 'Whose reference is this?',
  minQueryLength: LOOKUP_MIN_LENGTH,
  async search(query): Promise<readonly SearchResult[]> {
    const text = query.trim()
    if (text.replace(/[\s.\-/]+/g, '').length < LOOKUP_MIN_LENGTH) return []
    let found
    try {
      found = await call('references.lookup', { query: text, limit: 8 })
    } catch {
      // Signed out, or the main process is busy: Go to… shows the other providers' results.
      return []
    }
    return found.map((m) =>
      m.owner.kind === 'client'
        ? {
            id: `references:${m.id}`,
            title: m.owner.name,
            subtitle: [m.owner.noLonger, `${m.kindLabel} ${m.display}`, m.where].filter(Boolean).join(' · '),
            icon: m.owner.noLonger ? FolderX : FolderOpen,
            hint: m.owner.code,
            perform: (ctx) => ctx.navigate('clientFile', { clientId: (m.owner as { id: number }).id, tab: 'references' })
          }
        : {
            id: `references:${m.id}`,
            title: 'The practice',
            subtitle: `${m.kindLabel} ${m.display} · ${m.where}`,
            icon: Building,
            hint: 'Practice',
            perform: (ctx) => ctx.navigate(m.where === 'Firm details' ? 'settings' : 'practice', m.where === 'Firm details' ? { section: 'firm' } : undefined)
          }
    )
  }
}
