/**
 * The assistant: a conversation with the model on this computer (Ollama),
 * with look-ups into the practice's records — clients, deadlines, tasks,
 * money, AML, Companies House — and exactly the access of the person signed
 * in. Before anything else it checks that it can run here; when it can't,
 * it says what is missing and how to put it right instead of failing on the
 * first question. Conversations are kept and can be read again; partners
 * and managers can read everyone's.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, MessageSquarePlus, Search, Send, Sparkles, Trash2, User, Wrench } from 'lucide-react'
import { ASSISTANT_SUGGESTIONS, type AssistantConversation, type AssistantMessage, type AssistantToolCall } from '@shared/contracts/integrations'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassBadge, GlassButton, GlassCard, GlassPanel, LoadProblem, Loading, PageHeader, TextArea, Tooltip, toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatDateTime, formatRelative } from '@renderer/lib/format'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { AssistantSetup, useAiStatus } from './kit'

type Client = { id: number; name: string; code: string }

export default function AssistantScreen({ params }: ScreenProps): JSX.Element {
  // Checked on open, and every 10 seconds until it is ready, so starting Ollama shows without a click.
  const ai = useAiStatus(10_000)
  const [conversationId, setConversationId] = useState<number | null>(typeof params.conversation === 'number' ? params.conversation : null)
  // undefined: nothing chosen yet, so the client named in the address (opened from a client file) applies.
  const [chosenClient, setClient] = useState<Client | null | undefined>(undefined)
  const initialClientId = typeof params.clientId === 'number' ? params.clientId : null
  const clientFromRoute = useApiQuery('clients.get', { id: initialClientId ?? 0 }, { enabled: initialClientId !== null && chosenClient === undefined })
  const client: Client | null = chosenClient !== undefined ? chosenClient : clientFromRoute.data ? { id: clientFromRoute.data.id, name: clientFromRoute.data.name, code: clientFromRoute.data.code } : null

  const conversations = useApiQuery('assistant.conversations', undefined)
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

  return (
    <>
      <PageHeader
        title="Assistant"
        subtitle={!ai.status ? 'Checking that it can run on this PC…' : ai.ready ? `Runs on this PC with Ollama (${ai.status.model}), with your access. Nothing you ask leaves it.` : 'Not ready on this PC yet: see what to do below.'}
        icon={Sparkles}
        actions={
          <GlassButton icon={MessageSquarePlus} onClick={startNew} disabled={conversationId === null && !client}>
            New conversation
          </GlassButton>
        }
      />
      {!ai.status && ai.error ? (
        <LoadProblem title="The assistant couldn’t be checked" error={ai.error} onRetry={ai.refresh} retrying={ai.checking} />
      ) : !ai.status ? (
        <Loading label="Checking the assistant…" />
      ) : (
        <div className="grid grid-cols-1 gap-[var(--gap-section)] lg:grid-cols-[18rem_minmax(0,1fr)]">
          <ConversationList conversations={conversations.data ?? null} error={conversations.isError ? conversations.error : null} onRetry={() => void conversations.refetch()} current={conversationId} onOpen={open} onDeleted={(id) => id === conversationId && startNew()} />
          <div className="flex min-w-0 flex-col gap-[var(--gap-section)]">
            {!ai.ready && <AssistantSetup status={ai.status} checking={ai.checking} finished={ai.finished} onCheck={ai.refresh} />}
            <Conversation key={conversationId ?? 'new'} ready={ai.ready} conversationId={conversationId} client={client} onClient={setClient} onStarted={(id) => setConversationId(id)} onProblem={ai.refresh} />
          </div>
        </div>
      )}
    </>
  )
}

function ConversationList({ conversations, error, onRetry, current, onOpen, onDeleted }: { conversations: AssistantConversation[] | null; error: unknown; onRetry: () => void; current: number | null; onOpen: (c: AssistantConversation) => void; onDeleted: (id: number) => void }): JSX.Element {
  const confirm = useConfirm()
  const remove = useApiMutation('assistant.deleteConversation', { invalidates: ['assistant.conversations'], onError: (e) => toast.error('The conversation couldn’t be deleted', { description: e.message }) })
  return (
    <GlassCard title="Conversations" subtitle={conversations?.length ? `${conversations.length} kept` : undefined} padding="sm" className="lg:sticky lg:top-0 lg:self-start">
      {error ? (
        <LoadProblem size="sm" title="Past conversations couldn’t be read" error={error} onRetry={onRetry} />
      ) : !conversations ? (
        <Loading size="sm" label="Loading conversations…" />
      ) : conversations.length === 0 ? (
        <p className="px-2 py-3 text-[13px] text-fg-muted">Nothing yet. Each conversation is kept here so it can be read again.</p>
      ) : (
        <ul className="flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto" aria-label="Past conversations">
          {conversations.map((c) => (
            <li key={c.id} className="group flex items-start gap-1">
              <button
                type="button"
                onClick={() => onOpen(c)}
                aria-current={c.id === current ? 'true' : undefined}
                className={cx('min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left hover:bg-fg/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus', c.id === current && 'bg-accent-soft')}
              >
                <span className="block truncate text-sm font-medium text-fg">{c.title}</span>
                <span className="block truncate text-xs text-fg-muted">
                  {formatRelative(c.updatedAt)} · {c.messages} message{c.messages === 1 ? '' : 's'}
                  {c.client ? ` · ${c.client.name}` : ''}
                  {!c.mine ? ` · ${c.owner.name}` : ''}
                </span>
              </button>
              <Tooltip content="Delete this conversation" describe={false}>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  iconOnly
                  icon={Trash2}
                  aria-label={`Delete the conversation “${c.title}”`}
                  className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100"
                  onClick={async () => {
                    if (await confirm({ title: 'Delete this conversation?', body: `“${c.title}” and its answers go. Any task the assistant added stays.`, confirmLabel: 'Delete', tone: 'danger' })) {
                      remove.mutate({ id: c.id }, { onSuccess: () => onDeleted(c.id) })
                    }
                  }}
                />
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  )
}

function Conversation({ ready, conversationId, client, onClient, onStarted, onProblem }: { ready: boolean; conversationId: number | null; client: Client | null; onClient: (c: Client | null) => void; onStarted: (id: number) => void; onProblem: () => void }): JSX.Element {
  const detail = useApiQuery('assistant.conversation', { id: conversationId ?? 0 }, { enabled: conversationId !== null })
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [text, setText] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const shown = conversationId !== null && detail.data ? [...detail.data.items, ...messages.filter((m) => !detail.data!.items.some((d) => d.id === m.id))] : messages
  const mine = conversationId === null || detail.data?.mine !== false

  const chat = useApiMutation('assistant.chat', {
    invalidates: ['assistant.conversations', 'assistant.conversation'],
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

  return (
    <GlassCard title={conversationId !== null && detail.data ? detail.data.title : 'Ask the assistant'} subtitle={conversationId !== null && detail.data ? `Started ${formatDateTime(detail.data.startedAt)}${!detail.data.mine ? ` by ${detail.data.owner.name}` : ''}` : 'About clients, deadlines, tasks, money, AML and Companies House. It can be wrong: check what matters.'} padding="sm" data-testid="assistant-chat">
      <div className="flex flex-col gap-4">
        {conversationId !== null && detail.isError && <LoadProblem size="sm" title="The conversation couldn’t be read" error={detail.error} onRetry={() => void detail.refetch()} />}
        {conversationId !== null && detail.isPending && <Loading size="sm" label="Loading the conversation…" />}
        <div ref={log} className="flex max-h-[55vh] min-h-[12rem] flex-col gap-4 overflow-y-auto px-1 py-1" role="log" aria-live="polite" aria-label="The conversation">
          {shown.length === 0 && (conversationId === null || !detail.isPending) && (
            ready ? (
              <div className="flex flex-col gap-3 py-2">
                <QuietEmpty icon={Sparkles} title="What would you like to know?" body="Try one of these, or type your own question. Name a client, or choose one below, to ask about them." />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-print="hide">
                  {ASSISTANT_SUGGESTIONS.map((s) => (
                    <GlassButton key={s} size="sm" variant="secondary" className="justify-start text-left" onClick={() => send(s)}>
                      {s}
                    </GlassButton>
                  ))}
                </div>
              </div>
            ) : (
              <p className="py-6 text-center text-[13px] text-fg-muted">Once the assistant is ready on this PC, your questions go here.</p>
            )
          )}
          {shown.map((m) => (
            <Message key={m.id} message={m} />
          ))}
          {chat.isPending && (
            <div className="flex items-center gap-2 text-sm text-fg-muted" role="status">
              <Loading size="sm" inline label="Thinking…" />
            </div>
          )}
        </div>
        {failed && (
          <p className="text-sm text-danger" role="alert">
            {failed}
          </p>
        )}
        {mine ? (
          <form
            className="flex flex-col gap-3 border-t border-line/10 pt-3"
            onSubmit={(e) => {
              e.preventDefault()
              send()
            }}
            data-print="hide"
          >
            {client ? (
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
                <Search size={14} aria-hidden />
                About
                <GlassBadge tone="accent">{client.name}</GlassBadge>
                {conversationId === null && (
                  <GlassButton size="sm" variant="ghost" onClick={() => onClient(null)}>
                    Change
                  </GlassButton>
                )}
              </div>
            ) : (
              conversationId === null && <ClientPicker label="About a client (optional)" value={null} onChange={onClient} />
            )}
            <div className="flex items-end gap-2">
              <TextArea
                ref={input}
                aria-label="Your question for the assistant"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                }}
                placeholder={ready ? 'Ask about your clients, deadlines, tasks or money…' : 'The assistant isn’t ready on this PC yet.'}
                disabled={!ready || chat.isPending}
                rows={2}
                className="flex-1"
              />
              <WriteButton type="submit" variant="primary" icon={Send} disabled={!text.trim() || chat.isPending || !ready} loading={chat.isPending} aria-label="Send" data-testid="ai-send">
                Send
              </WriteButton>
            </div>
            <p className="text-xs text-fg-subtle">Enter sends; Shift and Enter starts a new line. The assistant makes at most three look-ups for one question.</p>
          </form>
        ) : (
          <p className="border-t border-line/10 pt-3 text-[13px] text-fg-muted">Another person’s conversation: you can read it, not carry it on. Start your own with New conversation.</p>
        )}
      </div>
    </GlassCard>
  )
}

function Message({ message }: { message: AssistantMessage }): JSX.Element {
  const isUser = message.role === 'user'
  return (
    <div className={cx('flex w-full gap-3', isUser ? 'flex-row-reverse' : 'flex-row')} data-testid={`ai-message-${message.role}`}>
      <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl', isUser ? 'bg-accent-soft text-accent-text' : 'glass-raised text-fg-muted')} aria-hidden>
        {isUser ? <User size={14} /> : <Sparkles size={14} />}
      </span>
      <div className={cx('flex min-w-0 max-w-[85%] flex-col gap-1', isUser ? 'items-end' : 'items-start')}>
        <GlassPanel tone={isUser ? 'accent' : 'raised'} padding="sm" radius="xl" className="whitespace-pre-line text-sm leading-6 text-fg">
          {message.content}
        </GlassPanel>
        {!isUser && message.toolCalls && message.toolCalls.length > 0 && <ToolCalls calls={message.toolCalls} />}
        <span className="px-1 text-xs text-fg-subtle">
          {new Date(message.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
          {message.model ? ` · ${message.model}` : ''}
        </span>
      </div>
    </div>
  )
}

function ToolCalls({ calls }: { calls: AssistantToolCall[] }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-1">
      <button type="button" className="inline-flex items-center gap-1.5 rounded-md text-xs text-fg-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Wrench size={12} aria-hidden />
        {calls.length === 1 ? calls[0].summary : `${calls.length} look-ups`}
        {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
      </button>
      {open && (
        <ul className="flex flex-col gap-1.5">
          {calls.map((c, i) => (
            <li key={i} className="rounded-lg bg-fg/[0.04] p-2 text-xs">
              <p className="font-medium text-fg">{c.summary}</p>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-sans text-[11px] leading-4 text-fg-muted">{Array.isArray(c.result) && c.result.length === 0 ? 'Nothing found.' : typeof c.result === 'string' ? c.result : JSON.stringify(c.result, null, 1)}</pre>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
