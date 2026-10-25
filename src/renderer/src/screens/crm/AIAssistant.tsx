/**
 * The assistant: a conversation with the model on this computer (Ollama), with
 * the practice's tools — finding clients, deadlines and tasks, adding a task,
 * saving a client's template — and exactly the access of the person signed in.
 * Before anything else it checks that it can run here; when it can't, it says
 * what is missing and how to put it right, instead of failing on the first
 * question.
 */

import React, { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Sparkles, Send, Trash2, Plus, ChevronDown, ChevronRight,
  User, Loader2, Settings2, X, Search, Wrench
} from 'lucide-react'
import { cn } from '../../lib/utils'
import type { AiMessage, AiSession } from '@shared/types'
import { AssistantSetup } from '@renderer/components/assistant/AssistantPanels'
import { useAiStatus } from '@renderer/components/assistant/ai-status'

// ─── Types ────────────────────────────────────────────────────────────────────
interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  toolCalls?: Array<{ tool: string; args: Record<string, unknown>; result: unknown }>
  timestamp: string
}

function makeSessionId(): string {
  return `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

// ─── Tool call expandable block ───────────────────────────────────────────────
function ToolCallBlock({ calls }: { calls: Array<{ tool: string; args: Record<string, unknown>; result: unknown }> }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="mt-2">
      <button
        onClick={() => setExpanded(v => !v)}
        className="flex items-center gap-1.5 text-[10px] font-semibold px-2 py-1 rounded-lg transition-colors"
        style={{ background: 'rgba(167,139,250,0.1)', color: 'rgba(167,139,250,0.9)' }}
      >
        <Wrench aria-hidden size={10} />
        {calls.length} tool call{calls.length > 1 ? 's' : ''}
        {expanded ? <ChevronDown aria-hidden size={10} /> : <ChevronRight aria-hidden size={10} />}
      </button>
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            {calls.map((call, i) => (
              <div
                key={i}
                className="mt-1.5 rounded-xl p-3 text-[10px] font-mono"
                style={{
                  background: 'rgba(15,20,40,0.6)',
                  border: '1px solid rgba(167,139,250,0.15)',
                }}
              >
                <p style={{ color: '#a78bfa' }}>{call.tool}({JSON.stringify(call.args)})</p>
                <p className="mt-1" style={{ color: 'rgba(148,163,184,0.8)' }}>
                  {JSON.stringify(call.result, null, 2).slice(0, 300)}
                  {JSON.stringify(call.result).length > 300 ? '…' : ''}
                </p>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ─── Message bubble ───────────────────────────────────────────────────────────
function MessageBubble({ msg }: { msg: ChatMessage }) {
  const isUser = msg.role === 'user'

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={cn('flex gap-3 w-full', isUser ? 'flex-row-reverse' : 'flex-row')}
    >
      {/* Avatar */}
      <div
        className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5"
        style={
          isUser
            ? { background: 'linear-gradient(135deg, #6366f1, #8b5cf6)', boxShadow: '0 0 12px rgba(99,102,241,0.4)' }
            : { background: 'linear-gradient(135deg, rgba(167,139,250,0.2), rgba(99,102,241,0.2))', border: '1px solid rgba(167,139,250,0.25)' }
        }
      >
        {isUser ? <User aria-hidden size={13} className="text-white" /> : <Sparkles aria-hidden size={13} style={{ color: '#a78bfa' }} />}
      </div>

      {/* Content */}
      <div className={cn('flex-1 min-w-0', isUser ? 'items-end' : 'items-start', 'flex flex-col')}>
        <div
          className="rounded-2xl px-4 py-3 max-w-[85%] text-sm leading-relaxed"
          style={
            isUser
              ? {
                  background: 'linear-gradient(135deg, rgba(99,102,241,0.25), rgba(139,92,246,0.2))',
                  border: '1px solid rgba(99,102,241,0.25)',
                  color: 'rgba(226,232,244,0.9)',
                  alignSelf: 'flex-end',
                }
              : {
                  background: 'rgba(6,10,26,0.7)',
                  border: '1px solid rgba(99,130,255,0.12)',
                  color: 'rgba(199,210,254,0.9)',
                }
          }
        >
          {/* Render content with basic markdown-like line breaks */}
          {msg.content.split('\n').map((line, i) => (
            <span key={i}>
              {line}
              {i < msg.content.split('\n').length - 1 && <br />}
            </span>
          ))}
        </div>

        {/* Tool calls */}
        {!isUser && msg.toolCalls && msg.toolCalls.length > 0 && (
          <div className={cn('mt-1', isUser ? 'self-end' : 'self-start')}>
            <ToolCallBlock calls={msg.toolCalls} />
          </div>
        )}

        <p className="text-[9px] mt-1 px-1" style={{ color: 'rgba(148,163,184,0.8)' }}>
          {new Date(msg.timestamp).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
        </p>
      </div>
    </motion.div>
  )
}

// ─── Suggestion chips ─────────────────────────────────────────────────────────
const SUGGESTIONS = [
  'Which clients have overdue filings?',
  'Show me tasks due this week',
  'How many active clients do we have by category?',
  'Draft a self assessment reminder for a client',
  'List all clients approaching a VAT deadline',
  'Create a task for reviewing Smith Ltd accounts',
]

// ─── Main Component ───────────────────────────────────────────────────────────
export function AIAssistant(): React.JSX.Element {
  const [sessionId, setSessionId] = useState(() => makeSessionId())
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [sessions, setSessions] = useState<AiSession[]>([])
  const [showSidebar, setShowSidebar] = useState(false)
  const [clientRef, setClientRef] = useState('')
  const [clientSearch, setClientSearch] = useState('')
  const [clientResults, setClientResults] = useState<Array<{ ref: string; client_name: string }>>([])
  const [showClientPicker, setShowClientPicker] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // Checked on open, and every 10 seconds until it is ready, so starting Ollama shows without a click.
  const { status, error: statusError, checking, finished, refresh } = useAiStatus(10_000)
  const ready = status?.state === 'ready'

  // Auto scroll to bottom
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  // Load session list
  const loadSessions = async () => {
    const result = await window.api.aiListSessions()
    setSessions(result)
  }

  useEffect(() => { loadSessions() }, [])

  // Client search debounce
  useEffect(() => {
    if (clientSearch.length < 2) { setClientResults([]); return }
    const timer = setTimeout(async () => {
      const clients = await window.api.getClients()
      const q = clientSearch.toLowerCase()
      setClientResults(
        clients
          .filter(c => c.client_name.toLowerCase().includes(q) || (c.ref ?? '').toLowerCase().includes(q))
          .slice(0, 8)
          .map(c => ({ ref: c.ref ?? '', client_name: c.client_name }))
      )
    }, 300)
    return () => clearTimeout(timer)
  }, [clientSearch])

  const sendMessage = async (text?: string) => {
    const msg = (text ?? input).trim()
    if (!msg || loading || !ready) return

    setInput('')
    const userMsg: ChatMessage = { role: 'user', content: msg, timestamp: new Date().toISOString() }
    setMessages(prev => [...prev, userMsg])
    setLoading(true)

    try {
      const history = messages.map(m => ({ role: m.role as 'user' | 'assistant', content: m.content }))
      const result = await window.api.aiChat({
        sessionId,
        message: msg,
        clientRef: clientRef || undefined,
        history
      })

      if (result.success && result.response) {
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: result.response!,
          toolCalls: result.toolCalls,
          timestamp: new Date().toISOString()
        }])
      } else {
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: result.error ?? 'The assistant couldn’t answer. Try again.',
          timestamp: new Date().toISOString()
        }])
        void refresh()
      }
    } catch {
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: 'The assistant couldn’t be reached. Check that Ollama is running, then try again.',
        timestamp: new Date().toISOString()
      }])
      void refresh()
    }

    setLoading(false)
    loadSessions()
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  const startNewSession = () => {
    setSessionId(makeSessionId())
    setMessages([])
    setClientRef('')
    setClientSearch('')
  }

  const loadSession = async (sid: string) => {
    setSessionId(sid)
    const history = await window.api.aiGetHistory(sid)
    setMessages(
      (history as AiMessage[]).map(h => ({
        role: h.role as 'user' | 'assistant',
        content: h.content,
        toolCalls: h.metadata ? (() => { try { return JSON.parse(h.metadata!) } catch { return undefined } })() : undefined,
        timestamp: h.created_at
      }))
    )
    setShowSidebar(false)
  }

  const deleteSession = async (sid: string) => {
    await window.api.aiDeleteSession(sid)
    if (sid === sessionId) startNewSession()
    loadSessions()
  }

  return (
    <div className="h-full flex overflow-hidden" style={{ background: 'transparent' }}>
      <h1 id="screen-title" tabIndex={-1} className="sr-only">AI assistant</h1>
      {/* ── Session History Sidebar ─────────────────────────────────────────── */}
      <AnimatePresence>
        {showSidebar && (
          <motion.aside
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 260, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="flex flex-col border-r overflow-hidden flex-shrink-0"
            style={{
              background: 'rgba(4,8,22,0.6)',
              borderColor: 'rgba(99,130,255,0.1)',
            }}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'rgba(99,130,255,0.1)' }}>
              <p className="text-xs font-bold" style={{ color: 'rgba(167,139,250,0.9)' }}>History</p>
              <button type="button" onClick={() => setShowSidebar(false)} className="text-slate-400 hover:text-slate-200" aria-label="Hide past conversations">
                <X aria-hidden size={14} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar">
              {sessions.length === 0 && (
                <p className="text-[10px] text-center mt-8" style={{ color: 'rgba(148,163,184,0.8)' }}>No past sessions</p>
              )}
              {sessions.map(s => (
                <div
                  key={s.session_id}
                  className={cn(
                    'group flex items-start gap-2 px-3 py-2 rounded-xl transition-colors',
                    s.session_id === sessionId ? 'bg-indigo-500/10 border border-indigo-500/20' : 'hover:bg-white/5'
                  )}
                >
                  <button
                    type="button"
                    className="flex-1 min-w-0 text-left"
                    onClick={() => loadSession(s.session_id)}
                    aria-current={s.session_id === sessionId ? 'true' : undefined}
                  >
                    <p className="text-[11px] font-medium truncate" style={{ color: 'rgba(199,210,254,0.8)' }}>
                      {s.first_message ?? 'New conversation'}
                    </p>
                    <p className="text-[9px] mt-0.5" style={{ color: 'rgba(148,163,184,0.8)' }}>
                      {new Date(s.started_at).toLocaleDateString('en-GB')} · {s.message_count} message{s.message_count === 1 ? '' : 's'}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteSession(s.session_id)}
                    aria-label={`Delete the conversation “${s.first_message ?? 'New conversation'}”`}
                    className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 p-1 rounded hover:bg-red-500/15 text-slate-400 hover:text-red-300 transition-all flex-shrink-0"
                  >
                    <Trash2 aria-hidden size={10} />
                  </button>
                </div>
              ))}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* ── Main Chat Area ──────────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <div
          className="flex items-center gap-3 px-5 py-3 border-b flex-shrink-0"
          style={{ background: 'rgba(4,8,22,0.5)', borderColor: 'rgba(99,130,255,0.1)' }}
        >
          <button
            onClick={() => setShowSidebar(v => !v)}
            className="p-1.5 rounded-lg hover:bg-white/8 transition-colors"
            style={{ color: 'rgba(148,163,184,0.8)' }}
            title="Conversation history"
          >
            <Settings2 aria-hidden size={15} />
          </button>

          <div className="flex items-center gap-2 flex-1">
            <div
              className="w-7 h-7 rounded-xl flex items-center justify-center"
              style={{ background: 'linear-gradient(135deg, rgba(167,139,250,0.3), rgba(99,102,241,0.3))', border: '1px solid rgba(167,139,250,0.3)' }}
            >
              <Sparkles aria-hidden size={13} style={{ color: '#a78bfa' }} />
            </div>
            <div>
              <p className="text-sm font-bold" style={{ color: 'rgba(199,210,254,0.9)' }}>The assistant</p>
              <p className="text-[10px]" style={{ color: 'rgba(148,163,184,0.8)' }} data-testid="ai-header-state">
                {!status ? 'Checking that it can run here…' : ready ? `Runs on this computer with Ollama (${status.model}), with your access. Nothing you ask leaves it.` : 'Not ready on this computer yet: see what to do below.'}
              </p>
            </div>
          </div>

          {/* Client context selector */}
          <div className="relative">
            <button
              onClick={() => setShowClientPicker(v => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] transition-colors"
              style={{
                background: clientRef ? 'rgba(99,102,241,0.15)' : 'rgba(15,20,40,0.5)',
                border: `1px solid ${clientRef ? 'rgba(99,102,241,0.3)' : 'rgba(99,130,255,0.15)'}`,
                color: clientRef ? 'rgba(199,210,254,0.9)' : 'rgba(148,163,184,0.8)',
              }}
            >
              <Search aria-hidden size={11} />
              {clientRef || 'No client context'}
            </button>

            <AnimatePresence>
              {showClientPicker && (
                <motion.div
                  initial={{ opacity: 0, y: -4, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  className="absolute right-0 top-full mt-2 w-72 rounded-xl overflow-hidden z-50"
                  style={{
                    background: 'rgba(6,10,26,0.96)',
                    backdropFilter: 'blur(24px)',
                    border: '1px solid rgba(99,130,255,0.2)',
                    boxShadow: '0 24px 48px rgba(0,0,0,0.6)',
                  }}
                >
                  <div className="p-2">
                    <input
                      autoFocus
                      aria-label="Find a client"
                      value={clientSearch}
                      onChange={e => setClientSearch(e.target.value)}
                      placeholder="Search client…"
                      className="w-full bg-transparent text-sm outline-none px-3 py-2 rounded-lg"
                      style={{
                        background: 'rgba(15,20,40,0.6)',
                        border: '1px solid rgba(99,130,255,0.15)',
                        color: 'rgba(226,232,244,0.9)',
                      }}
                    />
                  </div>
                  {clientRef && (
                    <button
                      onClick={() => { setClientRef(''); setClientSearch(''); setShowClientPicker(false) }}
                      className="w-full text-left px-4 py-2 text-[11px] hover:bg-red-500/10 transition-colors"
                      style={{ color: '#f87171' }}
                    >
                      Clear client context
                    </button>
                  )}
                  <div className="max-h-48 overflow-y-auto">
                    {clientResults.map(c => (
                      <button
                        key={c.ref}
                        onClick={() => { setClientRef(c.ref); setClientSearch(''); setShowClientPicker(false) }}
                        className="w-full text-left px-4 py-2.5 text-[11px] hover:bg-white/5 transition-colors"
                        style={{ color: 'rgba(199,210,254,0.85)' }}
                      >
                        <span className="font-semibold">{c.client_name}</span>
                        <span className="ml-2 opacity-50">{c.ref}</span>
                      </button>
                    ))}
                    {clientSearch.length >= 2 && clientResults.length === 0 && (
                      <p className="text-center py-4 text-[10px]" style={{ color: 'rgba(148,163,184,0.8)' }}>No clients found</p>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* New conversation */}
          <button
            onClick={startNewSession}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-colors"
            style={{
              background: 'rgba(99,102,241,0.15)',
              border: '1px solid rgba(99,102,241,0.25)',
              color: 'rgba(167,139,250,0.9)',
            }}
          >
            <Plus aria-hidden size={12} />
            New
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 custom-scrollbar">
          {status && !ready && (
            <AssistantSetup status={status} checking={checking} finished={finished} onCheck={() => void refresh()} />
          )}
          {!status && statusError && (
            <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100/90" role="alert">
              <span className="flex-1">{statusError}</span>
              <button type="button" className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-white/80 hover:bg-white/[0.06]" onClick={() => void refresh()} disabled={checking}>
                Check again
              </button>
            </div>
          )}

          {messages.length === 0 && ready && (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex flex-col items-center justify-center h-full gap-6 text-center pb-16"
            >
              <div
                className="w-20 h-20 rounded-3xl flex items-center justify-center"
                style={{
                  background: 'linear-gradient(135deg, rgba(167,139,250,0.15), rgba(99,102,241,0.15))',
                  border: '1px solid rgba(167,139,250,0.2)',
                  boxShadow: '0 0 48px rgba(167,139,250,0.1)',
                }}
              >
                <Sparkles aria-hidden size={32} style={{ color: '#a78bfa' }} />
              </div>
              <div>
                <p className="text-xl font-bold mb-2" style={{ color: 'rgba(199,210,254,0.9)' }}>
                  Ask the assistant
                </p>
                <p className="text-sm max-w-sm" style={{ color: 'rgba(148,163,184,0.8)' }}>
                  Ask about clients, deadlines and tasks, or have it draft a client email. It runs on this computer, and can be wrong: check what matters.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 max-w-lg w-full">
                {SUGGESTIONS.map(s => (
                  <button
                    key={s}
                    onClick={() => sendMessage(s)}
                    className="text-left px-3 py-2.5 rounded-xl text-[11px] transition-colors"
                    style={{
                      background: 'rgba(6,10,26,0.6)',
                      border: '1px solid rgba(99,130,255,0.12)',
                      color: 'rgba(148,163,184,0.8)',
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </motion.div>
          )}

          {messages.map((msg, i) => (
            <MessageBubble key={i} msg={msg} />
          ))}

          {loading && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex gap-3"
            >
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{ background: 'linear-gradient(135deg, rgba(167,139,250,0.2), rgba(99,102,241,0.2))', border: '1px solid rgba(167,139,250,0.25)' }}
              >
                <Sparkles aria-hidden size={13} style={{ color: '#a78bfa' }} />
              </div>
              <div
                className="flex items-center gap-2 px-4 py-3 rounded-2xl"
                style={{ background: 'rgba(6,10,26,0.7)', border: '1px solid rgba(99,130,255,0.12)' }}
              >
                <Loader2 aria-hidden size={13} className="animate-spin" style={{ color: '#a78bfa' }} />
                <span className="text-sm" style={{ color: 'rgba(148,163,184,0.8)' }}>Thinking…</span>
              </div>
            </motion.div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div
          className="px-5 py-4 border-t flex-shrink-0"
          style={{ background: 'rgba(4,8,22,0.5)', borderColor: 'rgba(99,130,255,0.1)' }}
        >
          {clientRef && (
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[10px]" style={{ color: 'rgba(148,163,184,0.8)' }}>Context:</span>
              <span
                className="text-[10px] px-2 py-0.5 rounded-full font-semibold"
                style={{ background: 'rgba(99,102,241,0.15)', color: 'rgba(167,139,250,0.9)', border: '1px solid rgba(99,102,241,0.2)' }}
              >
                {clientRef}
              </span>
            </div>
          )}
          <div
            className="flex items-end gap-3 rounded-2xl p-3"
            style={{
              background: 'rgba(6,10,26,0.7)',
              border: '1px solid rgba(99,130,255,0.15)',
            }}
          >
            <textarea
              ref={inputRef}
              aria-label="Your question for the assistant"
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() }
              }}
              placeholder={
                ready
                  ? 'Ask about your clients, deadlines or tasks…'
                  : status
                    ? 'The assistant isn’t ready on this computer yet.'
                    : statusError
                      ? 'The assistant couldn’t be checked: see the message above.'
                      : 'Checking that the assistant can run here…'
              }
              disabled={!ready}
              rows={1}
              style={{
                color: 'rgba(226,232,244,0.9)',
                resize: 'none',
                minHeight: 36,
                maxHeight: 140,
              }}
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400 leading-relaxed custom-scrollbar"
            />
            <button
              onClick={() => sendMessage()}
              disabled={!input.trim() || loading || !ready}
              aria-label="Send"
              data-testid="ai-send"
              className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-all"
              style={{
                background: input.trim() && !loading
                  ? 'linear-gradient(135deg, #6366f1, #8b5cf6)'
                  : 'rgba(99,102,241,0.1)',
                boxShadow: input.trim() && !loading ? '0 0 16px rgba(99,102,241,0.4)' : 'none',
                opacity: !input.trim() || loading ? 0.5 : 1,
              }}
            >
              {loading
                ? <Loader2 aria-hidden size={14} className="animate-spin text-white" />
                : <Send aria-hidden size={14} className="text-white" />
              }
            </button>
          </div>
          <p className="text-[10px] text-center mt-2" style={{ color: 'rgba(148,163,184,0.8)' }}>
            Enter sends; Shift and Enter starts a new line.
          </p>
        </div>
      </div>
    </div>
  )
}
