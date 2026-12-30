/**
 * Go to… (Ctrl+K) asks each provider in turn. A domain that wants its
 * records in Go to… fills its own provider (pre-wired here):
 *
 *   clients      screens/clients/searchProvider.ts     clients, codes, company numbers, other names
 *   enquiries    screens/enquiries/searchProvider.ts   people who have asked and aren't clients, while enquiries are switched on
 *   references   screens/practice/searchProvider.ts    whose reference is this?
 *   compliance   screens/compliance/searchProvider.ts  deadlines
 *   work         screens/work/searchProvider.ts        tasks and invoices
 *   files        screens/files/searchProvider.ts       the list of every client's files, while client folders are switched on
 */
import type { LucideIcon } from 'lucide-react'
import type { Role } from '@shared/domain/roles'
import type { FilesAndMessagesSwitches } from '@shared/files-and-messages'
import { currentSwitches } from '../lib/switches'
import { clientsSearchProvider } from '../screens/clients/searchProvider'
import { complianceSearchProvider } from '../screens/compliance/searchProvider'
import { enquiriesSearchProvider } from '../screens/enquiries/searchProvider'
import { filesSearchProvider } from '../screens/files/searchProvider'
import { referencesSearchProvider } from '../screens/practice/searchProvider'
import { workSearchProvider } from '../screens/work/searchProvider'
import { canOpen } from './nav'
import { ROUTES, type RouteId, type RouteParams } from './routes'

export interface SearchContext {
  role: Role
  /** Whether this is a development build (development-only routes appear). */
  dev: boolean
  navigate: (id: RouteId, params?: RouteParams) => void
}

export interface SearchResult {
  /** Unique across all providers: '<provider>:<id>'. */
  id: string
  title: string
  subtitle?: string
  icon?: LucideIcon
  /** A short tag at the right ('CL0042', 'Screen'). */
  hint?: string
  perform(ctx: SearchContext): void
}

export interface SearchProvider {
  id: string
  /** The heading over its results. */
  heading: string
  /**
   * What it searches, for the line Go to… shows when the search fails
   * ("Clients couldn’t be searched just now"); the heading when left out.
   */
  noun?: string
  /** Characters needed before it is asked (0: it answers an empty query too). */
  minQueryLength: number
  /**
   * Throws when the search fails (signed out, the main process busy), so Go
   * to… can say so under the heading instead of "Nothing matches …"; a
   * provider with results it can still show (its shortcuts) throws a
   * SearchFailed (navigation/searchFailed.ts) carrying them.
   */
  search(query: string, ctx: SearchContext): readonly SearchResult[] | Promise<readonly SearchResult[]>
}

/** A provider imports it from './searchFailed', never from here (that would be an import cycle). */
export { SearchFailed } from './searchFailed'

function score(text: string, query: string): number {
  const t = text.toLowerCase()
  const q = query.toLowerCase().trim()
  if (!q) return 1
  if (t.startsWith(q)) return 3
  if (t.split(/[\s&,-]+/).some((w) => w.startsWith(q))) return 2
  return t.includes(q) ? 1 : 0
}

export const routesSearchProvider: SearchProvider = {
  id: 'screens',
  heading: 'Screens',
  minQueryLength: 0,
  search(query, ctx) {
    return ROUTES.filter((r) => canOpen(r, ctx.role, ctx.dev) && !r.requiredParams?.length)
      .map((r) => ({ r, s: Math.max(score(r.title, query), ...(r.keywords ?? []).map((k) => score(k, query) - 0.5)) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, query.trim() ? 8 : ROUTES.length)
      .map(({ r }) => ({
        id: `screens:${r.id}`,
        title: r.title,
        subtitle: r.description,
        icon: r.icon,
        hint: 'Screen',
        perform: (c: SearchContext) => c.navigate(r.id)
      }))
  }
}

/**
 * The providers for a copy's switches, asked in this order; results show in
 * this order. The enquiries' and the files' are there only while their
 * switches are on (blocks 11C and 11B): with them off, Go to… is as it always
 * was.
 */
export function searchProvidersFor(switches: FilesAndMessagesSwitches): readonly SearchProvider[] {
  return [
    clientsSearchProvider,
    ...(switches.enquiries ? [enquiriesSearchProvider] : []),
    referencesSearchProvider,
    complianceSearchProvider,
    workSearchProvider,
    ...(switches.clientFolders ? [filesSearchProvider] : []),
    routesSearchProvider
  ]
}

/** The providers this copy asks. */
export const SEARCH_PROVIDERS: readonly SearchProvider[] = searchProvidersFor(currentSwitches())
