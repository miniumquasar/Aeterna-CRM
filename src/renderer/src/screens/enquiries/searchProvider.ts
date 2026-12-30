/**
 * Enquiries in Go to… (Ctrl+K): each by its name, its contact, its address,
 * its numbers or what they want, as the Enquiries list searches, whatever
 * became of it; and the list itself, which is a tab of the Clients screen and
 * not a route of its own. It is one of Go to…'s providers only while the
 * `enquiries` switch is on (searchProvidersFor(), navigation/
 * searchProviders.ts). Owned by the intake domain.
 */
import { Inbox } from 'lucide-react'
import { ENQUIRY_STATUS_LABELS } from '@shared/domain/intake'
import { call } from '@renderer/lib/api'
import { SearchFailed } from '@renderer/navigation/searchFailed'
import type { SearchProvider, SearchResult } from '@renderer/navigation/searchProviders'

/** The most enquiries shown. */
const MOST_SHOWN = 6

const THE_LIST: SearchResult = {
  id: 'enquiries:list',
  title: 'Enquiries',
  subtitle: 'People who have asked about your services and aren’t clients',
  icon: Inbox,
  hint: 'Screen',
  perform: (ctx) => ctx.navigate('clients', { tab: 'enquiries' })
}

/** What the list is found by, each by how it starts. */
const WORDS = ['enquiries', 'enquiry', 'prospects', 'leads']

export const enquiriesSearchProvider: SearchProvider = {
  id: 'enquiries',
  heading: 'Enquiries',
  minQueryLength: 1,
  async search(query): Promise<readonly SearchResult[]> {
    const text = query.trim()
    if (!text) return []
    const list = WORDS.some((word) => word.startsWith(text.toLowerCase())) ? [THE_LIST] : []
    try {
      const found = await call('enquiries.list', { status: 'all', text, page: 1 })
      return [
        ...list,
        ...found.rows.slice(0, MOST_SHOWN).map((row) => ({
          id: `enquiries:${row.id}`,
          title: row.name,
          subtitle: [ENQUIRY_STATUS_LABELS[row.status], row.contactName ?? row.wants].filter(Boolean).join(' · '),
          icon: Inbox,
          perform: (ctx: Parameters<SearchResult['perform']>[0]) => ctx.navigate('enquiry', { enquiryId: row.id })
        }))
      ]
    } catch (cause) {
      // The way to the list is still shown, under the line that says the search failed.
      throw new SearchFailed(list, { cause })
    }
  }
}
