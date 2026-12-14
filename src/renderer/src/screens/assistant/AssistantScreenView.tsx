/**
 * The Assistant screen, drawn: the header with New conversation, the status
 * being checked or its problem (with Try again), the past conversations
 * (each with Delete), the set-up panel's place while the assistant isn't
 * ready, and the conversation: its messages with their look-ups, the
 * suggestions, the wait for an answer, why it couldn't answer, and the
 * question box with the client it is about. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useAssistantScreen() and useAssistantConversation(); the container fills
 * the set-up panel, the conversation and the client picker, which read for
 * themselves. Owned by the integrations domain.
 */
import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight, MessageSquarePlus, Search, Send, Sparkles, Trash2, User, Wrench } from 'lucide-react'
import type { AssistantMessage, AssistantToolCall } from '@shared/contracts/integrations'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassBadge, GlassButton, GlassCard, GlassPanel, LoadProblem, Loading, PageHeader, TextArea, Tooltip } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatRelative } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import type { AssistantConversationState, AssistantScreenState, ConversationListState } from './useAssistantScreen'

export interface AssistantScreenViewProps extends Pick<AssistantScreenState, 'subtitle' | 'startNew' | 'newDisabled' | 'status' | 'list'> {
  /** The set-up panel, while the assistant isn't ready on this PC (the container's AssistantSetup). */
  setup?: ReactNode
  /** The conversation panel (the container's, keyed by the conversation open). */
  conversation: ReactNode
}

export function AssistantScreenView({ subtitle, startNew, newDisabled, status, list, setup, conversation }: AssistantScreenViewProps): JSX.Element {
  return (
    <>
      <PageHeader
        title="Assistant"
        subtitle={subtitle}
        icon={Sparkles}
        actions={
          <GlassButton icon={MessageSquarePlus} onClick={startNew} disabled={newDisabled}>
            New conversation
          </GlassButton>
        }
      />
      {status.state === 'problem' ? (
        <LoadProblem title="The assistant couldn’t be checked" error={status.error} onRetry={status.retry} retrying={status.retrying} />
      ) : status.state === 'checking' ? (
        <Loading label="Checking the assistant…" />
      ) : (
        <div className="grid grid-cols-1 gap-[var(--gap-section)] lg:grid-cols-[18rem_minmax(0,1fr)]">
          <ConversationList {...list} />
          <div className="flex min-w-0 flex-col gap-[var(--gap-section)]">
            {setup}
            {conversation}
          </div>
        </div>
      )}
    </>
  )
}

function ConversationList({ subtitle, view, current, open, remove }: ConversationListState): JSX.Element {
  return (
    <GlassCard title="Conversations" subtitle={subtitle} padding="sm" className="lg:sticky lg:top-0 lg:self-start">
      {view.state === 'error' ? (
        <LoadProblem size="sm" title="Past conversations couldn’t be read" error={view.error} onRetry={view.retry} />
      ) : view.state === 'loading' ? (
        <Loading size="sm" label="Loading conversations…" />
      ) : view.state === 'empty' ? (
        <p className="px-2 py-3 text-[13px] text-fg-muted">Nothing yet. Each conversation is kept here so it can be read again.</p>
      ) : (
        <ul className="flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto" aria-label="Past conversations">
          {view.items.map((c) => (
            <li key={c.id} className="group flex items-start gap-1">
              <button
                type="button"
                onClick={() => open(c)}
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
                  onClick={() => remove(c)}
                />
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  )
}

export interface ConversationViewProps extends AssistantConversationState {
  /** The client picker, shown before the first question while no client is chosen (the container's ClientPicker). */
  clientPicker: ReactNode
}

export function ConversationView({ title, subtitle, problem, loading, log, input, messages, empty, suggestions, ask, thinking, failed, lookupsOpen, toggleLookups, form, clientPicker }: ConversationViewProps): JSX.Element {
  return (
    <GlassCard title={title} subtitle={subtitle} padding="sm" data-testid="assistant-chat">
      <div className="flex flex-col gap-4">
        {problem && <LoadProblem size="sm" title="The conversation couldn’t be read" error={problem.error} onRetry={problem.retry} />}
        {loading && <Loading size="sm" label="Loading the conversation…" />}
        <div ref={log} className="flex max-h-[55vh] min-h-[12rem] flex-col gap-4 overflow-y-auto px-1 py-1" role="log" aria-live="polite" aria-label="The conversation">
          {empty === 'suggestions' && (
            <div className="flex flex-col gap-3 py-2">
              <QuietEmpty icon={Sparkles} title="What would you like to know?" body="Try one of these, or type your own question. Name a client, or choose one below, to ask about them." />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-print="hide">
                {suggestions.map((s) => (
                  <GlassButton key={s} size="sm" variant="secondary" className="justify-start text-left" onClick={() => ask(s)}>
                    {s}
                  </GlassButton>
                ))}
              </div>
            </div>
          )}
          {empty === 'not_ready' && <p className="py-6 text-center text-[13px] text-fg-muted">Once the assistant is ready on this PC, your questions go here.</p>}
          {messages.map((m) => (
            <Message key={m.id} message={m} lookupsOpen={lookupsOpen.has(m.id)} onToggleLookups={() => toggleLookups(m.id)} />
          ))}
          {thinking && (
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
        {form ? (
          <form
            className="hairline flex flex-col gap-3 border-t pt-3"
            onSubmit={(e) => {
              e.preventDefault()
              form.send()
            }}
            data-print="hide"
          >
            {form.about ? (
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
                <Search size={14} aria-hidden />
                About
                <GlassBadge tone="accent">{form.about.name}</GlassBadge>
                {form.about.change && (
                  <GlassButton size="sm" variant="ghost" onClick={form.about.change}>
                    Change
                  </GlassButton>
                )}
              </div>
            ) : (
              form.pickClient && clientPicker
            )}
            <div className="flex items-end gap-2">
              <TextArea
                ref={input}
                aria-label="Your question for the assistant"
                value={form.text}
                onChange={(e) => form.setText(e.target.value)}
                onKeyDown={form.onKeyDown}
                placeholder={form.placeholder}
                disabled={form.disabled}
                rows={2}
                className="flex-1"
              />
              <WriteButton type="submit" variant="primary" icon={Send} disabled={form.sendDisabled} loading={form.sending} aria-label="Send" data-testid="ai-send">
                Send
              </WriteButton>
            </div>
            <p className="text-xs text-fg-subtle">Enter sends; Shift and Enter starts a new line. The assistant makes at most three look-ups for one question.</p>
          </form>
        ) : (
          <p className="hairline border-t pt-3 text-[13px] text-fg-muted">Another person’s conversation: you can read it, not carry it on. Start your own with New conversation.</p>
        )}
      </div>
    </GlassCard>
  )
}

function Message({ message, lookupsOpen, onToggleLookups }: { message: AssistantMessage; lookupsOpen: boolean; onToggleLookups: () => void }): JSX.Element {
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
        {!isUser && message.toolCalls && message.toolCalls.length > 0 && <ToolCalls calls={message.toolCalls} open={lookupsOpen} onToggle={onToggleLookups} />}
        <span className="px-1 text-xs text-fg-subtle">
          {new Date(message.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
          {message.model ? ` · ${message.model}` : ''}
        </span>
      </div>
    </div>
  )
}

function ToolCalls({ calls, open, onToggle }: { calls: AssistantToolCall[]; open: boolean; onToggle: () => void }): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <button type="button" className="inline-flex items-center gap-1.5 rounded-md text-xs text-fg-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus" aria-expanded={open} onClick={onToggle}>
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
