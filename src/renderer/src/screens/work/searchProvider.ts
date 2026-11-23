/**
 * Tasks and invoices in Go to… (Ctrl+K): an invoice number ('INV-0042'), a
 * client's name or a reference finds its invoices, each opening in Billing;
 * a few words find open tasks, each opening on the Tasks screen; "my
 * tasks", "overdue tasks" and "unbilled" open the lists filtered. Owned by
 * the work domain.
 */
import { CircleCheck, Hourglass, ListChecks, Receipt } from 'lucide-react'
import { INVOICE_KIND_LABELS, INVOICE_STANDING_LABELS, taskDueWords } from '@shared/contracts/work'
import { formatCivilDate } from '@shared/domain/dates'
import { call } from '@renderer/lib/api'
import { formatAmountText } from '@renderer/lib/format'
import { SearchFailed } from '@renderer/navigation/searchFailed'
import type { SearchProvider, SearchResult } from '@renderer/navigation/searchProviders'

const SHORTCUTS: Array<{ match: RegExp; title: string; subtitle: string; perform: SearchResult['perform']; icon: SearchResult['icon'] }> = [
  { match: /^(my|mine)\b/, title: 'My tasks', subtitle: 'Open tasks given to you', icon: ListChecks, perform: (ctx) => ctx.navigate('tasks', { assignee: 'me' }) },
  { match: /^over/, title: 'Overdue invoices', subtitle: 'Open invoices past their due date', icon: Receipt, perform: (ctx) => ctx.navigate('billing', { tab: 'owed' }) },
  { match: /^unbill/, title: 'Unbilled work', subtitle: 'Work in progress not yet on an invoice', icon: Hourglass, perform: (ctx) => ctx.navigate('wip') },
  { match: /^(owed|receiv)/, title: 'Owed by client', subtitle: 'Who owes what, aged', icon: Receipt, perform: (ctx) => ctx.navigate('billing', { tab: 'owed' }) }
]

export const workSearchProvider: SearchProvider = {
  id: 'work',
  heading: 'Tasks and invoices',
  minQueryLength: 2,
  async search(query): Promise<readonly SearchResult[]> {
    const text = query.trim()
    if (!text) return []
    const lower = text.toLowerCase()
    const shortcuts: SearchResult[] = SHORTCUTS.filter((s) => s.match.test(lower)).map((s) => ({ id: `work:${s.title}`, title: s.title, subtitle: s.subtitle, icon: s.icon, hint: 'Work', perform: s.perform }))
    let invoices: Awaited<ReturnType<typeof call<'invoices.list'>>> | null = null
    let tasks: Awaited<ReturnType<typeof call<'tasks.list'>>> | null = null
    try {
      ;[invoices, tasks] = await Promise.all([call('invoices.list', { filter: 'all', search: text, limit: 5 }), call('tasks.list', { search: text, limit: 5 })])
    } catch (cause) {
      // Signed out, or the main process is busy: Go to… says so under the
      // heading, keeps the shortcuts and shows the other providers' results.
      throw new SearchFailed(shortcuts, { cause })
    }
    return [
      ...shortcuts,
      ...invoices.rows.map(
        (i): SearchResult => ({
          id: `work:invoice:${i.id}`,
          title: `${i.number ?? `Draft ${INVOICE_KIND_LABELS[i.kind].toLowerCase()}`} · ${i.client.name}`,
          subtitle: `${formatAmountText(i.grossPence)} · ${INVOICE_STANDING_LABELS[i.standing]}${i.invoiceDate ? ` · ${formatCivilDate(i.invoiceDate)}` : ''}`,
          icon: Receipt,
          hint: i.client.code,
          perform: (ctx) => ctx.navigate('billing', { tab: 'invoices', invoice: i.id })
        })
      ),
      ...tasks.rows.map(
        (t): SearchResult => ({
          id: `work:task:${t.id}`,
          title: t.title,
          subtitle: [t.client?.name, taskDueWords(t.dueDate, tasks!.today), t.assignee?.name].filter(Boolean).join(' · '),
          icon: CircleCheck,
          hint: t.client?.code ?? 'Task',
          perform: (ctx) => ctx.navigate('tasks', { task: t.id })
        })
      )
    ]
  }
}
