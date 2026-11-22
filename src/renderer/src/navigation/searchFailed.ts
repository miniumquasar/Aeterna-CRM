/**
 * A failed Go to… search that still has results to show, such as a
 * provider's shortcuts (GAP-AF-06). Kept apart from searchProviders.ts,
 * which imports every provider: a provider that imported the class from
 * there would close an import cycle, and whichever of the two loaded first
 * would see the other half-made (a provider missing from SEARCH_PROVIDERS).
 * This file imports nothing at run time.
 */
import type { SearchResult } from './searchProviders'

export class SearchFailed extends Error {
  constructor(readonly partial: readonly SearchResult[] = [], options?: { cause?: unknown }) {
    super('The search failed', options)
    this.name = 'SearchFailed'
  }
}
