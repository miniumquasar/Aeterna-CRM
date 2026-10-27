/**
 * Communications: every client's conversation in one place. Conversations:
 * the clients with recent or open communications, follow-ups needing a look
 * first, searchable, beside the chosen client's timeline with the ways to
 * write to them or log something; Templates beside it. A link can ask for a
 * client and a dialog: { clientId, compose: 'email' | 'whatsapp', log: 'call'
 * | 'meeting' | 'note', tab: 'templates' }. Owned by the comms domain.
 */
import { Suspense, lazy, useEffect } from 'react'
import { CalendarClock, FileText, MessagesSquare, Search } from 'lucide-react'
import { CONVERSATION_FILTERS, CONVERSATION_FILTER_LABELS, COMM_CHANNELS, type CommChannel, type ConversationFilter } from '@shared/contracts/comms'
import { EmptyState, GlassBadge, GlassCard, GlassPanel, Loading, LoadProblem, PageHeader, SearchInput, Segmented, Tabs } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { formatDate, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { ClientConversation } from './ClientConversation'
import { ConversationList } from './ConversationList'
import { useCommsState } from './commsState'

const TemplatesTab = lazy(() => import('./TemplatesTab'))

const TABS = [
  { id: 'conversations', label: 'Conversations', icon: MessagesSquare },
  { id: 'templates', label: 'Templates', icon: FileText }
] as const

export default function CommunicationsScreen({ params }: ScreenProps): JSX.Element {
  const state = useCommsState()
  const clientId = typeof params.clientId === 'number' && params.clientId > 0 ? params.clientId : null
  const tab = params.tab === 'templates' ? 'templates' : 'conversations'

  // A link's request for a dialog, kept until the client's conversation opens it; the address then names only the client.
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const p = JSON.parse(paramsKey) as Record<string, string | number>
    const id = typeof p.clientId === 'number' && p.clientId > 0 ? p.clientId : null
    if (!id) return
    const s = useCommsState.getState()
    if (p.compose === 'email' || p.compose === 'whatsapp') s.set({ dialog: { kind: 'compose', mode: p.compose, clientId: id } })
    else if (typeof p.log === 'string' && (COMM_CHANNELS as readonly string[]).includes(p.log)) s.set({ dialog: { kind: 'log', channel: p.log as CommChannel, clientId: id } })
    else return
    navigate('communications', { clientId: id }, { replace: true })
  }, [paramsKey])

  return (
    <>
      <PageHeader title="Communications" subtitle="Every client conversation in one place: emails, WhatsApp messages, calls, meetings and notes, with follow-ups" icon={MessagesSquare} />
      <Tabs label="Communications" tabs={TABS} value={tab} onChange={(id) => navigate('communications', id === 'templates' ? { tab: 'templates' } : clientId ? { clientId } : {}, { replace: true })}>
        {tab === 'templates' ? (
          <Suspense fallback={<Loading />}>
            <TemplatesTab />
          </Suspense>
        ) : (
          <Conversations clientId={clientId} search={state.search} filter={state.filter} onSearch={(v) => state.set({ search: v })} onFilter={(f) => state.set({ filter: f })} />
        )}
      </Tabs>
    </>
  )
}

function Conversations({ clientId, search, filter, onSearch, onFilter }: { clientId: number | null; search: string; filter: ConversationFilter; onSearch: (v: string) => void; onFilter: (f: ConversationFilter) => void }): JSX.Element {
  const query = useDebounced(search.trim(), 200)
  const list = useApiQuery('comms.conversations', { search: query, filter })
  const select = (id: number): void => navigate('communications', { clientId: id }, { replace: true })
  return (
    <div className="grid grid-cols-1 gap-[var(--gap-section)] lg:grid-cols-[21rem_minmax(0,1fr)]">
      <GlassPanel as="aside" padding="sm" aria-label="Clients with conversations" className="flex flex-col gap-3 self-start lg:sticky lg:top-0 lg:max-h-[calc(100vh-13rem)]">
        <SearchInput label="Find a conversation" placeholder="Client name, code or words" value={search} onChange={onSearch} size="sm" />
        <Segmented size="sm" fullWidth label="Which conversations" value={filter} onChange={onFilter} options={CONVERSATION_FILTERS.map((f) => ({ value: f, label: CONVERSATION_FILTER_LABELS[f] }))} />
        {list.data && list.data.attention > 0 && (
          <GlassBadge tone="danger" dot size="sm" className="self-start">
            {list.data.attention === 1 ? '1 client to follow up' : `${list.data.attention} clients to follow up`}
          </GlassBadge>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {list.isError ? (
            <LoadProblem size="sm" title="The conversations couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
          ) : !list.data ? (
            <Loading size="sm" label="Loading conversations…" />
          ) : list.data.rows.length === 0 ? (
            <QuietEmpty icon={Search} title={query || filter !== 'all' ? 'No conversation matches' : 'No conversations yet'} body={query || filter !== 'all' ? 'Try other words, or show All.' : 'Choose a client on the right to start one.'} />
          ) : (
            <ConversationList rows={list.data.rows} selectedId={clientId} onSelect={select} />
          )}
        </div>
        <ClientPicker label="Start with a client" value={null} onChange={(c) => c && select(c.id)} />
      </GlassPanel>
      <section className="min-w-0" aria-label="Conversation">
        {clientId ? <ClientConversation clientId={clientId} place="screen" /> : <PracticeOverview onSelect={select} />}
      </section>
    </div>
  )
}

function PracticeOverview({ onSelect }: { onSelect: (clientId: number) => void }): JSX.Element {
  const due = useApiQuery('comms.conversations', { filter: 'followUps' })
  const rows = (due.data?.rows ?? []).filter((r) => r.attention)
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <GlassCard title="To follow up" subtitle={due.data ? (rows.length ? `${plural(rows.length, 'client')} with a follow-up due today or overdue` : 'Nothing due today') : undefined} padding="sm" tone={rows.some((r) => r.overdueFollowUps > 0) ? 'warning' : 'default'}>
        {due.isError ? (
          <LoadProblem size="sm" title="The follow-ups couldn’t be loaded" error={due.error} onRetry={() => void due.refetch()} retrying={due.isFetching} />
        ) : !due.data ? (
          <Loading size="sm" label="Loading follow-ups…" />
        ) : rows.length === 0 ? (
          <QuietEmpty icon={CalendarClock} title="Nothing to follow up today" body="Follow-ups set on calls, meetings and messages show here on the day they fall due." />
        ) : (
          <ul className="flex flex-col divide-y divide-line/40" aria-label="Follow-ups due">
            {rows.map((r) => (
              <li key={r.client.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <button type="button" className="min-w-0 truncate text-left font-medium text-fg hover:text-accent-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus" onClick={() => onSelect(r.client.id)}>
                  {r.client.name}
                </button>
                <span className="flex items-center gap-2 text-xs text-fg-muted">
                  {r.nextFollowUpOn && <span>{r.overdueFollowUps > 0 ? `Was due ${formatDate(r.nextFollowUpOn)}` : 'Due today'}</span>}
                  <GlassBadge tone={r.overdueFollowUps > 0 ? 'danger' : 'warning'} dot size="sm">
                    {r.openFollowUps === 1 ? '1 follow-up' : `${r.openFollowUps} follow-ups`}
                  </GlassBadge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </GlassCard>
      <EmptyState icon={MessagesSquare} title="Choose a client to see their conversation" body="Every email, WhatsApp message, call, meeting and note with a client is kept together, newest first. Pick one from the list, or find any client with “Start with a client”. The client file’s Email and Log a call buttons come here too." />
    </div>
  )
}
