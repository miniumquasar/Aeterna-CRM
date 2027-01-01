/**
 * Communications, drawn: the header and the Conversations and Templates
 * tabs. Conversations shows the search, the filter, how many clients to
 * follow up, and the clients with recent or open communications (follow-ups
 * needing a look first), with a way to start with any client, beside the
 * chosen client's conversation; or, with no client chosen, the follow-ups due
 * today and the invitation to choose one. For those it is for, the Review
 * list is a tab too, with how many messages wait (block 11C), and so are whom
 * to ask again (block 11G) and the group reminders (block 11E). Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useCommunicationsScreen(). Owned by the comms domain.
 */
import { Suspense, lazy } from 'react'
import { BellRing, CalendarClock, FilePen, FileText, MailQuestion, MessagesSquare, Search, Send } from 'lucide-react'
import { CONVERSATION_FILTERS, CONVERSATION_FILTER_LABELS } from '@shared/domain/comms'
import { EmptyState, GlassBadge, GlassCard, GlassPanel, Loading, LoadProblem, PageHeader, SearchInput, Segmented, Tabs, type TabItem } from '@renderer/components/ui'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { ClientConversation } from './ClientConversation'
import { ConversationList } from './ConversationList'
import type { CommunicationsScreenState } from './useCommunicationsScreen'

const TemplatesTab = lazy(() => import('./TemplatesTab'))
const ReviewTab = lazy(() => import('@renderer/screens/messages/ReviewTab'))
const ChasersTab = lazy(() => import('@renderer/screens/onboarding/ChasersTab'))
const LettersTab = lazy(() => import('@renderer/screens/letters/LettersTab'))
const GroupTab = lazy(() => import('@renderer/screens/messages/GroupTab'))

const TABS = [
  { id: 'conversations', label: 'Conversations', icon: MessagesSquare },
  { id: 'templates', label: 'Templates', icon: FileText }
] as const

/** Between them stand the review list, conversations not yet anyone's, whom to ask again, and the group reminders, where there are any. */
const tabsFor = ({ reviews, waiting, onboards, toAsk, writes, sendsToGroups }: CommunicationsScreenState): readonly TabItem[] => [
  TABS[0],
  ...(reviews ? [{ id: 'review', label: 'Review list', icon: MailQuestion, ...(waiting ? { badge: formatCount(waiting) } : {}) }] : []),
  ...(onboards ? [{ id: 'chasers', label: 'Chasers due', icon: BellRing, ...(toAsk ? { badge: formatCount(toAsk) } : {}) }] : []),
  ...(writes ? [{ id: 'letters', label: 'Letters', icon: FilePen }] : []),
  ...(sendsToGroups ? [{ id: 'group', label: 'Group reminders', icon: Send }] : []),
  TABS[1]
]

const FILTER_OPTIONS = CONVERSATION_FILTERS.map((f) => ({ value: f, label: CONVERSATION_FILTER_LABELS[f] }))

export function CommunicationsScreenView(s: CommunicationsScreenState): JSX.Element {
  return (
    <>
      <PageHeader title="Communications" subtitle="Every client conversation in one place: emails, WhatsApp messages, calls, meetings and notes, with follow-ups" icon={MessagesSquare} />
      <Tabs label="Communications" tabs={tabsFor(s)} value={s.tab} onChange={s.chooseTab}>
        {s.tab !== 'conversations' ? (
          <Suspense fallback={<Loading />}>{s.tab === 'review' ? <ReviewTab /> : s.tab === 'chasers' ? <ChasersTab /> : s.tab === 'letters' ? <LettersTab /> : s.tab === 'group' ? <GroupTab /> : <TemplatesTab />}</Suspense>
        ) : (
          <Conversations {...s} />
        )}
      </Tabs>
    </>
  )
}

function Conversations(s: CommunicationsScreenState): JSX.Element {
  const { list } = s
  return (
    <div className="grid grid-cols-1 gap-[var(--gap-section)] lg:grid-cols-[21rem_minmax(0,1fr)]">
      <GlassPanel as="aside" padding="sm" aria-label="Clients with conversations" className="flex flex-col gap-3 self-start lg:sticky lg:top-0 lg:max-h-[calc(100vh-13rem)]">
        <SearchInput label="Find a conversation" placeholder="Client name, code or words" value={s.search} onChange={s.setSearch} size="sm" />
        <Segmented size="sm" fullWidth label="Which conversations" value={s.filter} onChange={s.setFilter} options={FILTER_OPTIONS} />
        {list && list.attention > 0 && (
          <GlassBadge tone="danger" dot size="sm" className="self-start">
            {list.attention === 1 ? '1 client to follow up' : `${list.attention} clients to follow up`}
          </GlassBadge>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {s.listProblem ? (
            <LoadProblem size="sm" title="The conversations couldn’t be loaded" error={s.listProblem.error} onRetry={s.listProblem.retry} retrying={s.listProblem.retrying} />
          ) : !list ? (
            <Loading size="sm" label="Loading conversations…" />
          ) : list.rows.length === 0 ? (
            <QuietEmpty icon={Search} title={s.narrowed ? 'No conversation matches' : 'No conversations yet'} body={s.narrowed ? 'Try other words, or show All.' : 'Choose a client below to start one.'} />
          ) : (
            <ConversationList rows={list.rows} selectedId={s.clientId} onSelect={s.select} />
          )}
        </div>
        <ClientPicker label="Start with a client" value={null} onChange={(c) => c && s.select(c.id)} />
      </GlassPanel>
      <section className="min-w-0" aria-label="Conversation">
        {s.clientId ? <ClientConversation clientId={s.clientId} place="screen" /> : <PracticeOverview {...s} />}
      </section>
    </div>
  )
}

function PracticeOverview({ due, dueProblem, select }: CommunicationsScreenState): JSX.Element {
  const rows = due ?? []
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <GlassCard title="To follow up" subtitle={due ? (rows.length ? `${plural(rows.length, 'client')} with a follow-up due today or overdue` : 'Nothing due today') : undefined} padding="sm" tone={rows.some((r) => r.overdueFollowUps > 0) ? 'warning' : 'default'}>
        {dueProblem ? (
          <LoadProblem size="sm" title="The follow-ups couldn’t be loaded" error={dueProblem.error} onRetry={dueProblem.retry} retrying={dueProblem.retrying} />
        ) : !due ? (
          <Loading size="sm" label="Loading follow-ups…" />
        ) : rows.length === 0 ? (
          <QuietEmpty icon={CalendarClock} title="Nothing to follow up today" body="Follow-ups set on calls, meetings and messages show here on the day they fall due." />
        ) : (
          <ul className="hairline flex flex-col divide-y" aria-label="Follow-ups due">
            {rows.map((r) => (
              <li key={r.client.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <button type="button" className="min-w-0 truncate text-left font-medium text-fg hover:text-accent-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus" onClick={() => select(r.client.id)}>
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
