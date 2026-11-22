/**
 * Deadlines in Go to… (Ctrl+K): a client's name or code, or a kind of
 * return ('vat', 'accounts', 'confirmation'), finds its open deadlines,
 * soonest first, each opening the client file's Deadlines tab; "my
 * deadlines", "overdue" and "unassigned" open the worklist filtered.
 * Owned by the compliance domain.
 */
import { CalendarClock, CalendarX2 } from 'lucide-react'
import { dueInWords } from '@shared/contracts/compliance'
import { formatCivilDate } from '@shared/domain/dates'
import { call } from '@renderer/lib/api'
import { SearchFailed } from '@renderer/navigation/searchFailed'
import type { SearchProvider, SearchResult } from '@renderer/navigation/searchProviders'

const SHORTCUTS: Array<{ match: RegExp; title: string; subtitle: string; params: Record<string, string> }> = [
  { match: /^(my|mine)\b/, title: 'My deadlines', subtitle: 'Open deadlines looked after by you', params: { assignee: 'me', due: 'all' } },
  { match: /^over/, title: 'Overdue deadlines', subtitle: 'Every open deadline past its due date', params: { due: 'overdue' } },
  { match: /^unassigned/, title: 'Unassigned deadlines', subtitle: 'Open deadlines nobody looks after', params: { assignee: 'unassigned', due: 'all' } }
]

export const complianceSearchProvider: SearchProvider = {
  id: 'deadlines',
  heading: 'Deadlines',
  minQueryLength: 2,
  async search(query): Promise<readonly SearchResult[]> {
    const text = query.trim()
    if (!text) return []
    const lower = text.toLowerCase()
    const shortcuts: SearchResult[] = SHORTCUTS.filter((s) => s.match.test(lower)).map((s) => ({
      id: `deadlines:${s.title}`,
      title: s.title,
      subtitle: s.subtitle,
      icon: CalendarClock,
      hint: 'Deadlines',
      perform: (ctx) => ctx.navigate('deadlines', s.params)
    }))
    let found
    try {
      found = await call('deadlines.list', { due: 'all', search: text, limit: 6 })
    } catch (cause) {
      // Signed out, or the main process is busy: Go to… says so under the
      // heading, keeps the shortcuts and shows the other providers' results.
      throw new SearchFailed(shortcuts, { cause })
    }
    const today = found.today
    return [
      ...shortcuts,
      ...found.rows.map(
        (d): SearchResult => ({
          id: `deadlines:${d.id}`,
          title: `${d.kindLabel} · ${d.client.name}`,
          subtitle: `${d.period} · due ${formatCivilDate(d.dueDate)}, ${dueInWords(d.dueDate, today).toLowerCase()}`,
          icon: d.daysLeft < 0 ? CalendarX2 : CalendarClock,
          hint: d.client.code,
          perform: (ctx) => ctx.navigate('clientFile', { clientId: d.client.id, tab: 'deadlines' })
        })
      )
    ]
  }
}
