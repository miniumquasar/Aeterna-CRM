/**
 * The Assistant screen: state and actions for AssistantScreenView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * integrations domain.
 *
 * useAssistantScreen(params) holds the screen:
 *  - the assistant's status from useAiStatus (kit.tsx), checked on open and
 *    every 10 seconds until it is ready, so starting Ollama shows without a
 *    click; the header's words for it, and the set-up panel's props while it
 *    isn't ready;
 *  - `assistant.conversations` for the past conversations, and
 *    `assistant.deleteConversation` once the person says so, with its toast;
 *    deleting the one open starts a new one;
 *  - the conversation open (from the address, or chosen) and the client it is
 *    about: the one named in the address (`clients.get`, opened from a
 *    client file) until another is chosen. New conversation and opening a
 *    past one put the address right.
 *
 * useAssistantConversation(props) holds the conversation panel, which the
 * container keys by the conversation open, so it starts afresh with each:
 *  - `assistant.conversation` for a past one, with the messages sent since it
 *    was read;
 *  - `assistant.chat` to ask, with the question typed (Enter sends) or a
 *    suggestion; the wait for the answer, why it couldn't answer (and a fresh
 *    status check), the log kept scrolled to the newest message and the box
 *    focused again after an answer;
 *  - which messages' look-ups are open.
 *
 * Asking invalidates through CHAT_QUERIES and a delete through
 * CONVERSATION_LIST_QUERIES, both part of ASSISTANT_QUERIES; neither reads
 * the status again, whose check of Ollama would hold the answer back.
 *
 *   const s = useAssistantScreen(params)
 *   <AssistantScreenView {...s} setup={s.setup && <AssistantSetup {...s.setup} />} conversation={<Conversation key={s.conversationKey} {...s.conversation} />} />
 */
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { ASSISTANT_SUGGESTIONS, type AiPullProgress, type AiStatus, type AssistantConversation, type AssistantMessage } from '@shared/contracts/integrations'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDateTime } from '@renderer/lib/format'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useAiStatus } from './kit'

/** After a question and its answer: the list (its count and order) and the conversation. Part of ASSISTANT_QUERIES. */
export const CHAT_QUERIES: readonly Channel[] = ['assistant.conversations', 'assistant.conversation']
/** After a delete: the list only; the conversation deleted is closed, not read again. Part of ASSISTANT_QUERIES. */
export const CONVERSATION_LIST_QUERIES: readonly Channel[] = ['assistant.conversations']

/** A client a conversation is about. */
export type AssistantClient = { id: number; name: string; code: string }

/** What the conversation panel is given; the container keys it by `conversationKey`. */
export interface AssistantConversationProps {
  ready: boolean
  conversationId: number | null
  client: AssistantClient | null
  onClient: (client: AssistantClient | null) => void
  onStarted: (id: number) => void
  /** The assistant couldn't answer: check its status again. */
  onProblem: () => void
}

/** The status: being checked, couldn't be checked (with Try again), or known. */
export type AssistantStatusView = { state: 'checking' } | { state: 'problem'; error: unknown; retry: () => void; retrying: boolean } | { state: 'known' }

/** The set-up panel's props, while the assistant isn't ready on this PC. */
export interface AssistantSetupProps {
  status: AiStatus
  checking: boolean
  finished: AiPullProgress | null
  onCheck: () => void
}

/** The past conversations: couldn't be read (with Try again), being read, none yet, or the list. */
export type ConversationListView = { state: 'error'; error: unknown; retry: () => void } | { state: 'loading' } | { state: 'empty' } | { state: 'ready'; items: readonly AssistantConversation[] }

export interface ConversationListState {
  /** '2 kept', or undefined while there are none. */
  subtitle: string | undefined
  view: ConversationListView
  /** The conversation open, marked in the list. */
  current: number | null
  open: (conversation: AssistantConversation) => void
  /** Asks first; once deleted, the one open makes way for a new conversation. */
  remove: (conversation: AssistantConversation) => void
}

export interface AssistantScreenState {
  /** The header's line: checking, ready (with the model), or not ready. */
  subtitle: string
  startNew: () => void
  /** New conversation is off while nothing is open or chosen. */
  newDisabled: boolean
  status: AssistantStatusView
  /** For the container's AssistantSetup; null once the assistant is ready (or before its status is known). */
  setup: AssistantSetupProps | null
  list: ConversationListState
  /** The conversation panel's key: it starts afresh with each conversation. */
  conversationKey: number | 'new'
  conversation: AssistantConversationProps
}

export function useAssistantScreen(params: ScreenProps['params']): AssistantScreenState {
  // Checked on open, and every 10 seconds until it is ready, so starting Ollama shows without a click.
  const ai = useAiStatus(10_000)
  const confirm = useConfirm()
  const [conversationId, setConversationId] = useState<number | null>(typeof params.conversation === 'number' ? params.conversation : null)
  // undefined: nothing chosen yet, so the client named in the address (opened from a client file) applies.
  const [chosenClient, setClient] = useState<AssistantClient | null | undefined>(undefined)
  const initialClientId = typeof params.clientId === 'number' ? params.clientId : null
  const clientFromRoute = useApiQuery('clients.get', { id: initialClientId ?? 0 }, { enabled: initialClientId !== null && chosenClient === undefined })
  const client: AssistantClient | null = chosenClient !== undefined ? chosenClient : clientFromRoute.data ? { id: clientFromRoute.data.id, name: clientFromRoute.data.name, code: clientFromRoute.data.code } : null

  const conversations = useApiQuery('assistant.conversations', undefined)
  const deleteConversation = useApiMutation('assistant.deleteConversation', { invalidates: CONVERSATION_LIST_QUERIES, onError: (e) => toast.error('The conversation couldn’t be deleted', { description: e.message }) })

  const startNew = (): void => {
    setConversationId(null)
    setClient(null)
    navigate('assistant', {}, { replace: true })
  }
  const open = (c: AssistantConversation): void => {
    setConversationId(c.id)
    setClient(c.client)
    navigate('assistant', { conversation: c.id }, { replace: true })
  }
  const remove = async (c: AssistantConversation): Promise<void> => {
    if (await confirm({ title: 'Delete this conversation?', body: `“${c.title}” and its answers go. Any task the assistant added stays.`, confirmLabel: 'Delete', tone: 'danger' })) {
      deleteConversation.mutate({ id: c.id }, { onSuccess: () => c.id === conversationId && startNew() })
    }
  }

  const items = conversations.data ?? null
  const status: AssistantStatusView = !ai.status && ai.error ? { state: 'problem', error: ai.error, retry: ai.refresh, retrying: ai.checking } : !ai.status ? { state: 'checking' } : { state: 'known' }

  return {
    subtitle: !ai.status ? 'Checking that it can run on this PC…' : ai.ready ? `Runs on this PC with Ollama (${ai.status.model}), with your access. Nothing you ask leaves it.` : 'Not ready on this PC yet: see what to do below.',
    startNew,
    newDisabled: conversationId === null && !client,
    status,
    setup: ai.status && !ai.ready ? { status: ai.status, checking: ai.checking, finished: ai.finished, onCheck: ai.refresh } : null,
    list: {
      subtitle: items?.length ? `${items.length} kept` : undefined,
      view: conversations.isError ? { state: 'error', error: conversations.error, retry: () => void conversations.refetch() } : !items ? { state: 'loading' } : items.length === 0 ? { state: 'empty' } : { state: 'ready', items },
      current: conversationId,
      open,
      remove: (c) => void remove(c)
    },
    conversationKey: conversationId ?? 'new',
    conversation: { ready: ai.ready, conversationId, client, onClient: setClient, onStarted: (id) => setConversationId(id), onProblem: ai.refresh }
  }
}

/** The question box, in the person's own conversation (or a new one). */
export interface AssistantFormState {
  /** The client it is about, with Change before the first question; null when none is chosen. */
  about: { name: string; change: (() => void) | null } | null
  /** No client chosen before the first question: the container's ClientPicker shows. */
  pickClient: boolean
  text: string
  setText: (text: string) => void
  /** Enter sends; Shift and Enter starts a new line. */
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  send: () => void
  placeholder: string
  /** The box is off while the assistant isn't ready or is answering. */
  disabled: boolean
  /** Send is off with nothing typed, while answering, or while the assistant isn't ready. */
  sendDisabled: boolean
  sending: boolean
}

export interface AssistantConversationState {
  title: string
  subtitle: string
  /** A past conversation couldn't be read; Try again reads it again. */
  problem: { error: unknown; retry: () => void } | null
  /** A past conversation is being read. */
  loading: boolean
  /** The log, kept scrolled to the newest message. */
  log: RefObject<HTMLDivElement>
  /** The question box, focused again after an answer. */
  input: RefObject<HTMLTextAreaElement>
  messages: readonly AssistantMessage[]
  /** Nothing to show yet: the suggestions once the assistant is ready, or where questions go before; null once there is something (or while it is read). */
  empty: 'suggestions' | 'not_ready' | null
  suggestions: readonly string[]
  /** Sends a suggestion as the question. */
  ask: (question: string) => void
  /** Waiting for the answer. */
  thinking: boolean
  /** Why the assistant couldn't answer. */
  failed: string | null
  /** The messages whose look-ups are open. */
  lookupsOpen: ReadonlySet<number>
  toggleLookups: (messageId: number) => void
  /** Null in another person's conversation, which can be read, not carried on. */
  form: AssistantFormState | null
}

export function useAssistantConversation({ ready, conversationId, client, onClient, onStarted, onProblem }: AssistantConversationProps): AssistantConversationState {
  const detail = useApiQuery('assistant.conversation', { id: conversationId ?? 0 }, { enabled: conversationId !== null })
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [text, setText] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const [lookupsOpen, setLookupsOpen] = useState<ReadonlySet<number>>(() => new Set())
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const read = conversationId !== null ? detail.data : undefined
  const shown = read ? [...read.items, ...messages.filter((m) => !read.items.some((d) => d.id === m.id))] : messages
  const mine = conversationId === null || detail.data?.mine !== false

  const chat = useApiMutation('assistant.chat', {
    invalidates: CHAT_QUERIES,
    onSuccess: (r) => {
      setMessages((prev) => [...prev, r.user, r.reply])
      if (conversationId === null) onStarted(r.conversationId)
      window.setTimeout(() => input.current?.focus(), 50)
    },
    onError: (e) => {
      setFailed(e.message)
      onProblem()
    }
  })

  // Keep the newest message in view by scrolling the log itself: scrollIntoView would also scroll the
  // main panel, so the screen would open scrolled.
  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [shown.length, chat.isPending])

  const send = (message = text): void => {
    const m = message.trim()
    if (!m || chat.isPending || !ready) return
    setFailed(null)
    setText('')
    chat.mutate({ conversationId, message: m, clientId: client?.id ?? null })
  }

  const toggleLookups = (id: number): void =>
    setLookupsOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  return {
    title: read ? read.title : 'Ask the assistant',
    subtitle: read ? `Started ${formatDateTime(read.startedAt)}${!read.mine ? ` by ${read.owner.name}` : ''}` : 'About clients, deadlines, tasks, money, AML and Companies House. It can be wrong: check what matters.',
    problem: conversationId !== null && detail.isError ? { error: detail.error, retry: () => void detail.refetch() } : null,
    loading: conversationId !== null && detail.isPending,
    log,
    input,
    messages: shown,
    empty: shown.length === 0 && (conversationId === null || !detail.isPending) ? (ready ? 'suggestions' : 'not_ready') : null,
    suggestions: ASSISTANT_SUGGESTIONS,
    ask: (question) => send(question),
    thinking: chat.isPending,
    failed,
    lookupsOpen,
    toggleLookups,
    form: mine
      ? {
          about: client ? { name: client.name, change: conversationId === null ? () => onClient(null) : null } : null,
          pickClient: !client && conversationId === null,
          text,
          setText,
          onKeyDown: (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          },
          send: () => send(),
          placeholder: ready ? 'Ask about your clients, deadlines, tasks or money…' : 'The assistant isn’t ready on this PC yet.',
          disabled: !ready || chat.isPending,
          sendDisabled: !text.trim() || chat.isPending || !ready,
          sending: chat.isPending
        }
      : null
  }
}
