/**
 * Communications: state and actions for CommunicationsScreenView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the comms
 * domain.
 *
 * The channel, read twice:
 *  - `comms.conversations` with the search (once typing pauses) and the
 *    filter: the clients with conversations, read while Conversations is the
 *    tab shown;
 *  - `comms.conversations` with the follow-ups filter: the clients to follow
 *    up today, read only while Conversations is shown with no client chosen.
 *
 * Also here: the tab and the client, read from the route ({ clientId, tab });
 * the search and the filter, kept in useCommsState() while the app is open;
 * a link's request for a dialog ({ compose: 'email' | 'whatsapp' } or { log:
 * 'call' | 'meeting' | 'note' }), handed to that store for the client's
 * conversation to open, after which the address names only the client; and
 * where choosing a tab or a client goes.
 *
 *   const s = useCommunicationsScreen(params)
 *   <CommunicationsScreenView {...s} />
 */
import { useEffect } from 'react'
import type { CommChannel, ConversationFilter, ConversationList, ConversationRow } from '@shared/contracts/comms'
import { COMM_CHANNELS } from '@shared/domain/comms'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useCommsState } from './commsState'

export type CommunicationsTab = 'conversations' | 'templates'

/** A read that failed, with its error and a way to ask again. */
export interface CommunicationsProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

export interface CommunicationsScreenState {
  /** The tab shown: Templates when the route asks for it, Conversations otherwise. */
  tab: CommunicationsTab
  /** Shows a tab; going back to Conversations keeps the chosen client. */
  chooseTab: (id: string) => void
  /** The client whose conversation is shown, when the route names one. */
  clientId: number | null
  /** Shows a client's conversation. */
  select: (clientId: number) => void
  /** The search as typed. */
  search: string
  setSearch: (v: string) => void
  filter: ConversationFilter
  setFilter: (f: ConversationFilter) => void
  /** Words (once typing pauses) or a filter narrow the list. */
  narrowed: boolean
  /** The clients with conversations as last read, if any. */
  list: ConversationList | undefined
  /** The conversations couldn't be read. */
  listProblem: CommunicationsProblem | null
  /** The clients with a follow-up due today or overdue as last read, if any. */
  due: readonly ConversationRow[] | undefined
  /** The follow-ups couldn't be read. */
  dueProblem: CommunicationsProblem | null
}

export function useCommunicationsScreen(params: RouteParams): CommunicationsScreenState {
  const state = useCommsState()
  const clientId = typeof params.clientId === 'number' && params.clientId > 0 ? params.clientId : null
  const tab: CommunicationsTab = params.tab === 'templates' ? 'templates' : 'conversations'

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

  // Each read is asked for only while its part of the screen is shown.
  const conversations = tab === 'conversations'
  const query = useDebounced(state.search.trim(), 200)
  const list = useApiQuery('comms.conversations', { search: query, filter: state.filter }, { enabled: conversations })
  const due = useApiQuery('comms.conversations', { filter: 'followUps' }, { enabled: conversations && clientId === null })

  return {
    tab,
    chooseTab: (id) => navigate('communications', id === 'templates' ? { tab: 'templates' } : clientId ? { clientId } : {}, { replace: true }),
    clientId,
    select: (id) => navigate('communications', { clientId: id }, { replace: true }),
    search: state.search,
    setSearch: (v) => state.set({ search: v }),
    filter: state.filter,
    setFilter: (f) => state.set({ filter: f }),
    narrowed: query !== '' || state.filter !== 'all',
    list: list.data,
    listProblem: list.isError ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    due: due.data?.rows.filter((r) => r.attention),
    dueProblem: due.isError ? { error: due.error, retry: () => void due.refetch(), retrying: due.isFetching } : null
  }
}
